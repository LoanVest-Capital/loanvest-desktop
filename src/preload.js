// Hub window bridge. The website gets exactly these calls and nothing else (no Node, no file access).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("loanvestDesktop", {
  version: "1.0.1",
  setAlerts: (list) => ipcRenderer.send("lv:alerts", list),
  setBadge: (count, overlayDataUrl) => ipcRenderer.send("lv:badge", count, overlayDataUrl ?? null),
  flash: (on) => ipcRenderer.send("lv:flash", !!on),
  idleSeconds: () => ipcRenderer.invoke("lv:idle"),
  onAction: (cb) => {
    const h = (_e, id, action, payload) => cb(id, action, payload);
    ipcRenderer.on("lv:act", h);
    return () => ipcRenderer.removeListener("lv:act", h);
  },
});
