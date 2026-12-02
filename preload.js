const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  readPaths: (paths) => ipcRenderer.invoke('read-paths', paths),
  pathForFile: (file) => webUtils.getPathForFile(file),
  saveFile: (opts) => ipcRenderer.invoke('save-file', opts),
  selftestDone: (text) => ipcRenderer.invoke('selftest-done', text)
});
