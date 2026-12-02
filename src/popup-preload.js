// Pop-up window bridge: receive the Hub's pop-ups, send button presses back, and size the window to the cards.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("loanvestDesktopPopup", {
  onAlerts: (cb) => {
    const h = (_e, list) => cb(Array.isArray(list) ? list : []);
    ipcRenderer.on("lv:alerts", h);
    return () => ipcRenderer.removeListener("lv:alerts", h);
  },
  act: (id, action, payload) => ipcRenderer.send("lv:act", id, action, payload),
  resize: (height) => ipcRenderer.send("lv:resize", height),
});
