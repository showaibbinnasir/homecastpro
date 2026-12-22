const { contextBridge, ipcRenderer } = require('electron');

const calls = ['start', 'settings', 'connect', 'cancel', 'forget', 'screens', 'approve', 'capture', 'deny',
  'answered', 'send', 'end', 'awake', 'fullscreen', 'dark', 'copy',
  'display-status', 'display-setup', 'display-remove', 'display-attach', 'display-detach', 'display-arrange'];
const events = ['devices', 'message', 'closed', 'request', 'problem', 'fullscreen'];

contextBridge.exposeInMainWorld('homecast', {
  ...Object.fromEntries(calls.map((name) => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  on: (name, fn) => { if (events.includes(name)) ipcRenderer.on(name, (_, ...args) => fn(...args)); },
});
