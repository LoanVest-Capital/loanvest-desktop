// Hub window bridge. The website gets exactly these calls and nothing else (no Node, no file access).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("loanvestDesktop", {
  version: "1.0.9",
  setAlerts: (list) => ipcRenderer.send("lv:alerts", list),
  setBadge: (count, overlayDataUrl) => ipcRenderer.send("lv:badge", count, overlayDataUrl ?? null),
  flash: (on) => ipcRenderer.send("lv:flash", !!on),
  idleSeconds: () => ipcRenderer.invoke("lv:idle"),
  // Real-file drag/save for the submission window (1.0.8+). Bytes in, opaque tokens out; no paths are exposed.
  files: {
    prepare: (list) => ipcRenderer.invoke("lv:files-prepare", list),
    fetch: (list) => ipcRenderer.invoke("lv:files-fetch", list),
    drag: (tokens) => ipcRenderer.send("lv:files-drag", tokens),
    save: (tokens, folder) => ipcRenderer.invoke("lv:files-save", tokens, folder),
  },
  onAction: (cb) => {
    const h = (_e, id, action, payload) => cb(id, action, payload);
    ipcRenderer.on("lv:act", h);
    return () => ipcRenderer.removeListener("lv:act", h);
  },
});
