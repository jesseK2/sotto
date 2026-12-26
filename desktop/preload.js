// The tiny bridge between the panel's title bar buttons and the main process.
// Nothing else is exposed: the loaded page gets no Node access.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("sottoPanel", {
  close: () => ipcRenderer.send("panel:close"),
  minimize: () => ipcRenderer.send("panel:minimize"),
  toggleShield: () => ipcRenderer.send("panel:toggle-shield"),
  hidePanel: () => ipcRenderer.send("panel:hide"),
  state: () => ipcRenderer.invoke("panel:state"),
  onState: (fn) => {
    const handler = (_event, state) => fn(state);
    ipcRenderer.on("panel:state", handler);
    return () => ipcRenderer.removeListener("panel:state", handler);
  },
});
