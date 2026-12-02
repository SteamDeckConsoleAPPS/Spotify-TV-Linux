'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const installPlatform = /*__PLATFORM__*/null;
const installGamepad = /*__GAMEPAD__*/null;
const installPairing = /*__PAIRING__*/null;
const metadata = /*__METADATA__*/null;
try {
  contextBridge.executeInMainWorld({ func: installPlatform, args: [metadata] });
  contextBridge.executeInMainWorld({ func: installGamepad });
  if (metadata.startAtPairing) contextBridge.executeInMainWorld({ func: installPairing });
  ipcRenderer.send('host:status', 'SHIM_READY');
} catch { ipcRenderer.send('host:status', 'SHIM_FAILED'); }
