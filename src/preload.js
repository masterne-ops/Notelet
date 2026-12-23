const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('annotatorAPI', {
  getPaths: () => ipcRenderer.invoke('get-paths'),
  openFileDialog: () => ipcRenderer.invoke('open-file-dialog'),
  importLocalFiles: (filePaths) => ipcRenderer.invoke('import-local-files', filePaths),
  captureWebview: (options) => ipcRenderer.invoke('capture-webview', options),
  copyImage: (dataUrl) => ipcRenderer.invoke('copy-image', dataUrl),
  copyText: (text) => ipcRenderer.invoke('copy-text', text),
  saveImage: (payload) => ipcRenderer.invoke('save-image', payload),
  exportSessionZip: (payload) => ipcRenderer.invoke('export-session-zip', payload),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch (_) {
      return file && file.path ? file.path : '';
    }
  }
});
