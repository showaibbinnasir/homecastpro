const { contextBridge, ipcRenderer } = require('electron');

const calls = ['start', 'settings', 'connect', 'cancel', 'forget', 'screens', 'approve', 'capture', 'deny',
  'answered', 'attention', 'send', 'end', 'awake', 'fullscreen', 'dark', 'copy',
  'display-status', 'display-setup', 'display-remove', 'display-attach', 'display-detach', 'display-arrange',
  'notify', 'file-room', 'file-begin', 'file-write', 'file-finish', 'file-abandon', 'file-show',
  'update-check', 'update-install', 'update-cancel', 'update-page'];
const events = ['devices', 'message', 'closed', 'request', 'problem', 'fullscreen', 'update'];

contextBridge.exposeInMainWorld('homecast', {
  ...Object.fromEntries(calls.map((name) => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  on: (name, fn) => { if (events.includes(name)) ipcRenderer.on(name, (_, ...args) => fn(...args)); },
});
