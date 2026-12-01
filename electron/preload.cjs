const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shogirtDesktop', {
  isElectron: true,
  platform: process.platform,
  getDesktopInfo: () => ipcRenderer.invoke('shogirt:get-desktop-info'),
  openExternal: (url) => ipcRenderer.invoke('shogirt:open-external', url),
});
