'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const installGamepad=/*__GAMEPAD__*/null;
const installPairing=/*__PAIRING__*/null;
const metadata=/*__METADATA__*/null;
try{
  contextBridge.executeInMainWorld({func:installGamepad});
  if(metadata.startAtPairing)contextBridge.executeInMainWorld({func:installPairing});
  ipcRenderer.send('host:status','INPUT_READY');
}catch{ipcRenderer.send('host:status','INPUT_FAILED');}
