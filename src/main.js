// LoanVest Hub for Windows. A thin frame around https://hub.loanvestcapital.com:
//  - the Hub itself loads from the website, so every Lovable publish shows up on the next refresh
//  - our own pop-ups (the Hub's /desktop-popup page) float over every window when the Hub isn't in front
//  - lives in the system tray, starts with Windows, shows unread counts, flashes on a call
//  - updates itself from GitHub Releases in the background
// Security: the remote site gets no Node access (contextIsolation + sandbox); the preload exposes only a few
// messages; IPC is accepted only from the Hub's own origin; other sites open in the normal browser.
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, powerMonitor, screen, session, shell } = require("electron");
const path = require("path");
const fs = require("fs");

const HUB = "https://hub.loanvestcapital.com";
const HUB_ORIGIN = new URL(HUB).origin;
// Sign-in pages a Hub feature may open in a pop-up window (Outlook / Google connect).
const AUTH_HOSTS = ["login.microsoftonline.com", "login.live.com", "accounts.google.com"];
const ICON = path.join(__dirname, "..", "build", "icon.png");
const TRAY_ICON = path.join(__dirname, "..", "build", "tray.png");

let win = null;          // the Hub
let popup = null;        // the pop-up stack
let tray = null;
let quitting = false;
let lastAlerts = [];
let updateReady = false;

const IS_MAC = process.platform === "darwin";
const isHub = (url) => { try { return new URL(url).origin === HUB_ORIGIN; } catch { return false; } };
const fromHub = (event) => isHub(event.senderFrame?.url ?? "");

// ── Small settings file (window size, first-run) ───────────────────────────────
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
function readSettings() { try { return JSON.parse(fs.readFileSync(settingsFile(), "utf8")); } catch { return {}; } }
function writeSettings(patch) { try { fs.writeFileSync(settingsFile(), JSON.stringify({ ...readSettings(), ...patch })); } catch { /* ignore */ } }

// ── One copy only ───────────────────────────────────────────────────────────────
if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on("second-instance", () => showHub());

if (!IS_MAC) app.setAppUserModelId("com.loanvestcapital.hub");   // Windows: taskbar grouping + notifications
// Calls must ring even before anyone clicks in the window (browsers normally block sound until a click).
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

function showHub() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

function createHub() {
  const s = readSettings();
  const b = s.bounds ?? { width: 1440, height: 900 };
  win = new BrowserWindow({
    ...b, minWidth: 1024, minHeight: 640, show: false, title: "LoanVest Hub", icon: ICON,
    backgroundColor: "#0d1527", autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      backgroundThrottling: false,   // keep the phone and ringtone working while minimized
      spellcheck: true,
    },
  });
  if (s.maximized) win.maximize();
  win.loadURL(HUB);
  // Zoom like Chrome: Ctrl + / Ctrl - / Ctrl 0 and Ctrl + mouse wheel. Remembered between launches.
  const applyZoom = (f) => { const z = Math.min(2, Math.max(0.5, Math.round(f * 100) / 100)); win.webContents.setZoomFactor(z); writeSettings({ zoom: z }); };
  win.webContents.on("did-finish-load", () => { const z = readSettings().zoom; if (typeof z === "number") win.webContents.setZoomFactor(z); });
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown" || !(input.control || input.meta)) return;
    const f = win.webContents.getZoomFactor();
    if (input.key === "=" || input.key === "+") { e.preventDefault(); applyZoom(f + 0.1); }
    else if (input.key === "-") { e.preventDefault(); applyZoom(f - 0.1); }
    else if (input.key === "0") { e.preventDefault(); applyZoom(1); }
  });
  win.webContents.on("zoom-changed", (_e, dir) => { const f = win.webContents.getZoomFactor(); applyZoom(dir === "in" ? f + 0.1 : f - 0.1); });
  // When the Hub (re)loads, reload the pop-up window too so it always has the newest published design.
  win.webContents.on("did-finish-load", () => { if (popup && !popup.isVisible()) popup.webContents.reloadIgnoringCache(); });
  const startHidden = process.argv.includes("--hidden");
  win.once("ready-to-show", () => { if (!startHidden) win.show(); });

  const saveBounds = () => { if (!win.isMaximized() && !win.isMinimized()) writeSettings({ bounds: win.getBounds() }); writeSettings({ maximized: win.isMaximized() }); };
  win.on("resize", saveBounds); win.on("move", saveBounds);

  // Closing the window keeps the Hub running in the tray (calls still ring). Quit from the tray menu.
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault(); win.hide();
    if (!readSettings().trayTipShown) {
      tray?.displayBalloon({ title: "LoanVest Hub is still running", content: "Calls and texts still pop up. Quit from this icon.", iconType: "info" });
      writeSettings({ trayTipShown: true });
    }
  });
  // Pop-ups over other windows only when the Hub isn't the window you're in.
  win.on("focus", () => { win.flashFrame(false); refreshPopup(); });
  win.on("blur", refreshPopup);
  win.on("hide", refreshPopup);
  win.on("show", refreshPopup);
  win.on("minimize", refreshPopup);

  // Stay on the Hub. Other links open in the normal browser.
  win.webContents.on("will-navigate", (e, url) => { if (!isHub(url)) { e.preventDefault(); void shell.openExternal(url); } });
  win.webContents.setWindowOpenHandler(({ url }) => {
    let host = ""; try { host = new URL(url).hostname; } catch { /* bad url */ }
    if (isHub(url) || AUTH_HOSTS.includes(host)) {
      return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: ICON, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } } };
    }
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
}

// ── Pop-up window ───────────────────────────────────────────────────────────────
const POPUP_W = 400;
function createPopup() {
  popup = new BrowserWindow({
    width: POPUP_W, height: 200, show: false, frame: false, transparent: true, resizable: false, movable: false,
    skipTaskbar: true, alwaysOnTop: true, focusable: true, hasShadow: false, fullscreenable: false,
    backgroundColor: "#00000000",
    webPreferences: { preload: path.join(__dirname, "popup-preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  popup.setAlwaysOnTop(true, "screen-saver");
  popup.setVisibleOnAllWorkspaces(true);
  popup.loadURL(`${HUB}/desktop-popup`);
  popup.webContents.on("will-navigate", (e) => e.preventDefault());
  popup.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  popup.webContents.on("did-finish-load", () => popup.webContents.send("lv:alerts", lastAlerts));
  popup.on("closed", () => { popup = null; });
}
function placePopup(height) {
  if (!popup) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const h = Math.max(40, Math.min(height, wa.height - 24));
  popup.setBounds({ x: wa.x + wa.width - POPUP_W - 8, y: IS_MAC ? wa.y + 8 : wa.y + wa.height - h - 8, width: POPUP_W, height: h });
}
function hubInFront() { return !!win && win.isVisible() && !win.isMinimized() && win.isFocused(); }
function refreshPopup() {
  if (!popup) return;
  const show = lastAlerts.length > 0 && !hubInFront();
  if (show && !popup.isVisible()) popup.showInactive();
  if (!show && popup.isVisible()) popup.hide();
}

// ── Messages from the Hub (only from the Hub's own pages) ───────────────────────
ipcMain.on("lv:alerts", (e, list) => {
  if (!fromHub(e) || e.sender !== win?.webContents || !Array.isArray(list)) return;
  lastAlerts = list.slice(0, 4);
  popup?.webContents.send("lv:alerts", lastAlerts);
  refreshPopup();
});
ipcMain.on("lv:badge", (e, count, dataUrl) => {
  if (!fromHub(e) || e.sender !== win?.webContents) return;
  const n = Number(count) || 0;
  try {
    if (IS_MAC) app.dock?.setBadge(n > 0 ? String(n > 99 ? "99+" : n) : "");
    else win.setOverlayIcon(n > 0 && typeof dataUrl === "string" && dataUrl.startsWith("data:image/png") ? nativeImage.createFromDataURL(dataUrl) : null, n > 0 ? `${n} unread` : "");
  } catch { /* ignore */ }
  tray?.setToolTip(n > 0 ? `LoanVest Hub · ${n} unread` : "LoanVest Hub");
});
ipcMain.on("lv:flash", (e, on) => {
  if (!fromHub(e) || e.sender !== win?.webContents) return;
  if (IS_MAC) { if (on && !win.isFocused()) app.dock?.bounce("critical"); return; }
  if (!win.isFocused()) win.flashFrame(!!on); else win.flashFrame(false);
});
// How long this computer has been idle, so the Hub knows whether you're at it (browser tabs stay quiet only then).
ipcMain.handle("lv:idle", (e) => (fromHub(e) && e.sender === win?.webContents ? powerMonitor.getSystemIdleTime() : 0));
// From the pop-up window: a button was pressed → the Hub window does the work.
const ACTIONS = new Set(["answer", "decline", "textInstead", "reply", "open", "call", "dismiss"]);
ipcMain.on("lv:act", (e, id, action, payload) => {
  if (!fromHub(e) || e.sender !== popup?.webContents) return;
  if (typeof id !== "string" || !ACTIONS.has(action)) return;
  win?.webContents.send("lv:act", id, action, typeof payload === "string" ? payload.slice(0, 1000) : undefined);
  if (action === "answer" || action === "open" || action === "call") showHub();
});
ipcMain.on("lv:resize", (e, height) => {
  if (!fromHub(e) || e.sender !== popup?.webContents) return;
  placePopup(Number(height) || 0);
});

// ── Real-file drag out of the Hub (submission window → lender portal) ──────────────
// The Hub sends file bytes it already downloaded (the user's own access); they're written to a private temp folder
// and the Hub gets back opaque tokens. Only paths this code created can ever be dragged or saved. Files are deleted
// after 2 hours (the portal may read them a little after the drop), on quit, and on the next start.
const crypto = require("crypto");
const dragDir = () => path.join(app.getPath("temp"), "loanvest-drag");
const DRAG_TTL_MS = 2 * 60 * 60 * 1000;
const prepared = new Map();   // token → { file, at }
const safeName = (n) => (path.basename(String(n || "")).replace(/[<>:"/\\|?*\x00-\x1F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "document");
function sweepDragFiles(all) {
  const now = Date.now();
  for (const [t, v] of prepared) if (all || now - v.at > DRAG_TTL_MS) { try { fs.rmSync(path.dirname(v.file), { recursive: true, force: true }); } catch { /* ignore */ } prepared.delete(t); }
  if (all) { try { fs.rmSync(dragDir(), { recursive: true, force: true }); } catch { /* ignore */ } }
}
let dragIcon = null;
const getDragIcon = () => (dragIcon ??= nativeImage.createFromPath(ICON).resize({ width: 32, height: 32 }));
ipcMain.handle("lv:files-prepare", (e, list) => {
  if (!fromHub(e) || e.sender !== win?.webContents || !Array.isArray(list) || list.length > 200) return [];
  let total = 0;
  return list.map((f) => {
    try {
      const buf = Buffer.from(f?.data instanceof ArrayBuffer ? new Uint8Array(f.data) : f?.data ?? []);
      total += buf.length;
      if (!buf.length || buf.length > 75 * 1024 * 1024 || total > 600 * 1024 * 1024) return null;
      const dir = path.join(dragDir(), crypto.randomUUID());   // one folder per file keeps the real file name
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, safeName(f.name));
      fs.writeFileSync(file, buf);
      const token = crypto.randomUUID();
      prepared.set(token, { file, at: Date.now() });
      return token;
    } catch { return null; }
  });
});
// 1.0.9: the app downloads the files itself, in parallel (much faster than passing bytes from the page). Only signed
// Supabase Storage links are accepted, so this can't be pointed at anything else.
const okStorageUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === "https:" && x.hostname.endsWith(".supabase.co") && x.pathname.startsWith("/storage/v1/object/sign/"); } catch { return false; } };
function writeDragFile(name, buf) {
  const dir = path.join(dragDir(), crypto.randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, safeName(name));
  fs.writeFileSync(file, buf);
  const token = crypto.randomUUID();
  prepared.set(token, { file, at: Date.now() });
  return token;
}
ipcMain.handle("lv:files-fetch", async (e, list) => {
  if (!fromHub(e) || e.sender !== win?.webContents || !Array.isArray(list) || list.length > 200) return [];
  const { net } = require("electron");
  return Promise.all(list.map(async (f) => {
    try {
      if (!okStorageUrl(f?.url)) return null;
      const r = await net.fetch(String(f.url));
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > 75 * 1024 * 1024) return null;
      return writeDragFile(f.name, buf);
    } catch { return null; }
  }));
});
const filesFor = (tokens) => (Array.isArray(tokens) ? tokens.slice(0, 200).map((t) => prepared.get(String(t))?.file).filter((f) => f && fs.existsSync(f)) : []);
ipcMain.on("lv:files-drag", (e, tokens) => {
  if (!fromHub(e) || e.sender !== win?.webContents) return;
  const files = filesFor(tokens);
  if (!files.length) return;
  try { e.sender.startDrag({ file: files[0], files, icon: getDragIcon() }); } catch { /* ignore */ }
});
ipcMain.handle("lv:files-save", (e, tokens, folder) => {
  if (!fromHub(e) || e.sender !== win?.webContents) return 0;
  const files = filesFor(tokens);
  if (!files.length) return 0;
  const dir = path.join(app.getPath("downloads"), safeName(folder || "LoanVest"));
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files) {
    const base = path.basename(f), ext = path.extname(base), stem = base.slice(0, base.length - ext.length);
    let out = path.join(dir, base), i = 2;
    while (fs.existsSync(out)) out = path.join(dir, `${stem} (${i++})${ext}`);
    fs.copyFileSync(f, out);
  }
  shell.openPath(dir);
  return files.length;
});

// ── Tray ────────────────────────────────────────────────────────────────────────
function startsWithWindows() { return app.getLoginItemSettings().openAtLogin; }
const MOD = IS_MAC ? "Cmd" : "Ctrl";
function setStartWithWindows(on) { app.setLoginItemSettings(IS_MAC ? { openAtLogin: on, openAsHidden: true } : { openAtLogin: on, args: ["--hidden"] }); }
function buildTrayMenu() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open LoanVest Hub", click: showHub },
    { type: "separator" },
    { label: "Zoom", submenu: [
      { label: `Bigger   (${MOD} +)`, click: () => win && win.webContents.setZoomFactor(Math.min(2, win.webContents.getZoomFactor() + 0.1)) },
      { label: `Smaller  (${MOD} -)`, click: () => win && win.webContents.setZoomFactor(Math.max(0.5, win.webContents.getZoomFactor() - 0.1)) },
      { label: `Actual size  (${MOD} 0)`, click: () => win && win.webContents.setZoomFactor(1) },
    ] },
    { label: IS_MAC ? "Open at login" : "Start with Windows", type: "checkbox", checked: startsWithWindows(), click: (i) => { setStartWithWindows(i.checked); } },
    updateReady
      ? { label: "Restart to update", click: () => { quitting = true; require("electron-updater").autoUpdater.quitAndInstall(); } }
      : { label: `Version ${app.getVersion()}`, enabled: false },
    { type: "separator" },
    { label: "Quit LoanVest Hub", click: () => { quitting = true; app.quit(); } },
  ]));
}
function createTray() {
  const img = nativeImage.createFromPath(TRAY_ICON);
  if (IS_MAC) img.setTemplateImage(true);   // menu-bar icon follows light/dark mode
  tray = new Tray(IS_MAC ? img.resize({ width: 18, height: 18 }) : img);
  tray.setToolTip("LoanVest Hub");
  tray.on("click", showHub);
  buildTrayMenu();
}

// ── Updates (GitHub Releases of LoanVest-Capital/loanvest-desktop) ───────────────
function setupUpdates() {
  if (!app.isPackaged) return;
  const { autoUpdater } = require("electron-updater");
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-downloaded", () => { updateReady = true; buildTrayMenu(); });
  // Install updates by themselves: once one is downloaded, restart quietly the first time the computer has
  // been idle 20+ minutes and nothing is ringing or showing (overnight, lunch). Nobody has to click anything.
  setInterval(() => {
    if (!updateReady || lastAlerts.length > 0) return;
    if (powerMonitor.getSystemIdleTime() < 20 * 60) return;
    quitting = true;
    autoUpdater.quitAndInstall(true, true);
  }, 5 * 60 * 1000);
  autoUpdater.on("error", () => { /* try again next time */ });
  const check = () => autoUpdater.checkForUpdates().catch(() => undefined);
  check();
  setInterval(check, 4 * 60 * 60 * 1000);
}

app.whenReady().then(() => {
  // Microphone (phone), notifications and clipboard for the Hub only.
  const allowed = new Set(["media", "notifications", "clipboard-sanitized-write", "clipboard-read", "fullscreen"]);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => cb(isHub(details.requestingUrl || wc.getURL()) && allowed.has(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => isHub(origin || wc?.getURL() || "") && allowed.has(perm));

  if (!readSettings().firstRunDone) { setStartWithWindows(true); writeSettings({ firstRunDone: true }); }
  // Mac: copy, paste, undo, select all and Cmd+Q only work with an app menu.
  if (IS_MAC) Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: "appMenu", submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { type: "separator" }, { label: "Quit LoanVest Hub", accelerator: "Cmd+Q", click: () => { quitting = true; app.quit(); } }] },
    { role: "editMenu" }, { role: "windowMenu" },
  ]));
  createHub();
  createPopup();
  createTray();
  setupUpdates();
  sweepDragFiles(true);
  setInterval(() => sweepDragFiles(false), 10 * 60 * 1000);
  // Pick up a new publish even if nobody refreshes the Hub all day (only while no pop-up is showing).
  setInterval(() => { if (popup && !popup.isVisible() && lastAlerts.length === 0) popup.webContents.reloadIgnoringCache(); }, 30 * 60 * 1000);
  screen.on("display-metrics-changed", () => { if (popup) placePopup(popup.getBounds().height); });
});

app.on("before-quit", () => { quitting = true; });
app.on("will-quit", () => sweepDragFiles(true));
app.on("window-all-closed", () => { /* stay in the tray */ });
app.on("activate", () => showHub());   // Mac: clicking the Dock icon brings the Hub back
