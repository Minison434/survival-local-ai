const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sla', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (v) => ipcRenderer.invoke('settings:save', v),
  listModels: () => ipcRenderer.invoke('models:list'),
  listLibrary: () => ipcRenderer.invoke('library:list'),
  resetChat: () => ipcRenderer.invoke('chat:reset'),
  ask: (question, photo) => ipcRenderer.send('ask', { question, photo }),
  cancel: () => ipcRenderer.send('ask:cancel'),
  onAsk: (cb) => ipcRenderer.on('ask:event', (_e, ev) => cb(ev)),
  article: (archive, url, ns) => ipcRenderer.invoke('article:get', { archive, url, ns }),
  pictures: (archive, url) => ipcRenderer.invoke('article:pictures', { archive, url }),
  openPdf: (archive, url) => ipcRenderer.invoke('pdf:open', { archive, url }),
  startIndex: (archive) => ipcRenderer.invoke('index:start', { archive }),
  stopIndex: () => ipcRenderer.invoke('index:stop'),
  onIndex: (cb) => ipcRenderer.on('index:event', (_e, ev) => cb(ev)),
  onSys: (cb) => ipcRenderer.on('sys:status', (_e, ev) => cb(ev)),
});
