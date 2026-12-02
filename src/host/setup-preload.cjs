'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const installGamepad = /*__GAMEPAD__*/null;
const metadata = /*__METADATA__*/null;
contextBridge.executeInMainWorld({ func: installGamepad });
contextBridge.exposeInMainWorld('spotifySetup', Object.freeze({
  importBootstrap: () => ipcRenderer.invoke('setup:import'),
  openLogin: () => ipcRenderer.invoke('setup:open-login'),
  setFullscreen: enabled => ipcRenderer.invoke('setup:fullscreen', enabled === true),
  onState(callback) {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('setup:state', (_event, state) => callback(state));
  },
}));
