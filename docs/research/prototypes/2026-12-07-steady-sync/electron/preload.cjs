const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('steadySmoke', {
  record: (label, rollBack) => ipcRenderer.invoke('experiment:record', label, rollBack),
  list: () => ipcRenderer.invoke('experiment:list'),
  onChanged(callback) {
    const listener = (_event, rows) => callback(rows);
    ipcRenderer.on('experiment:changed', listener);
    return () => ipcRenderer.removeListener('experiment:changed', listener);
  },
});
