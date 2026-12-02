'use strict';
const fs=require('node:fs');
const path=require('node:path');
const policy=require('./policy.cjs');
const storage=require('./storage.cjs');
const {installGamepadInput}=require('./gamepad-input.cjs');
const {installPairingEntry}=require('./pairing-entry.cjs');
const REQUIRED=['setup.html','setup.js','setup.css','setup-preload.cjs','remote-preload.cjs','playback-runtime.cjs','gamepad-input.cjs','pairing-entry.cjs'];
function check(){
  const files=REQUIRED.map(name=>({name,present:fs.existsSync(path.join(__dirname,name))}));
  const ready=files.every(file=>file.present);
  return{schemaVersion:1,status:ready?'ready':'failed',code:ready?'HOST_FILES_READY':'HOST_FILES_MISSING',readyFor:'playback-setup',frontend:'vidaa',credentialRequired:false,logicalViewport:{width:1280,height:720},files};
}
function captureDelay(args){
  const found=args.find(arg=>arg.startsWith('--capture-after-ms='));if(!found)return null;
  const value=Number(found.slice('--capture-after-ms='.length));
  if(!Number.isInteger(value)||value<1000||value>120000)throw new Error('CAPTURE_ARGUMENT_INVALID');return value;
}
function fixedStatus(code,playback,remote=false,fullscreen=false){
  return{code,remote:remote===true,fullscreen:fullscreen===true,playback:{status:playback.status,code:playback.code,componentVersion:playback.componentVersion||null}};
}
function isSetupSender(event,contents,visible){return visible===true&&event.sender===contents&&event.senderFrame===contents.mainFrame;}
async function launch(){
  process.umask(0o077);
  const {app,BrowserWindow,WebContentsView,session,ipcMain,components,screen}=require('electron');
  const {preparePlaybackRuntime}=require('./playback-runtime.cjs');
  let window,remote,setupVisible=true,preparing=null;
  let playback={status:'checking',code:'PLAYBACK_COMPONENT_CHECKING',componentVersion:null};
  const directory=storage.privateDirectory(storage.configDirectory());
  // New client ID and origin storage are isolated from the earlier LG profile.
  // No old account files or application authorization values are read or copied.
  app.setPath('userData',storage.runtimeDirectory(directory));
  app.setPath('crashDumps',storage.privateDirectory(path.join(directory,'crash-dumps-vidaa')));
  app.commandLine.appendSwitch('disable-logging');app.commandLine.appendSwitch('log-level','3');app.commandLine.appendSwitch('disable-crash-reporter');
  if(!app.requestSingleInstanceLock()){app.quit();return;}
  app.on('second-instance',()=>{if(window&&!window.isDestroyed()){window.show();window.focus();}});
  app.on('window-all-closed',()=>app.quit());
  const events=[];
  const record=code=>{events.push(code);if(events.length>128)events.shift();};
  const status=code=>fixedStatus(code||playback.code,playback,!setupVisible,window&&!window.isDestroyed()&&window.isFullScreen());
  function updateSetup(code){if(window&&!window.isDestroyed())window.webContents.send('setup:state',status(code));}
  function layout(){
    if(!remote||!window||window.isDestroyed()||remote.webContents.isDestroyed())return;
    const [width,height]=window.getContentSize(),viewport=policy.logicalViewport(width,height);
    remote.setBounds(viewport.bounds);remote.webContents.setZoomFactor(viewport.zoomFactor);
  }
  function showSetup(code){
    if(remote){const previous=remote;remote=null;window.contentView.removeChildView(previous);if(!previous.webContents.isDestroyed())previous.webContents.close();}
    setupVisible=true;updateSetup(code);window.webContents.focus();
  }
  function shortcut(event,input){
    if(input.type!=='keyDown')return;
    if(input.key==='F11'){event.preventDefault();window.setFullScreen(!window.isFullScreen());updateSetup();}
    if(input.control&&input.key===','){event.preventDefault();showSetup();}
    if((input.control||input.meta)&&['+','-','=','0'].includes(input.key)){event.preventDefault();layout();}
  }
  try{
    const captureAfter=captureDelay(process.argv);
    await app.whenReady();
    const setupPreload=path.join(directory,'setup-preload-vidaa.cjs'),remotePreload=path.join(directory,'remote-preload-vidaa.cjs');
    storage.writePrivate(setupPreload,policy.buildPreload(fs.readFileSync(path.join(__dirname,'setup-preload.cjs'),'utf8'),{GAMEPAD:installGamepadInput},{}));
    const remoteSession=session.fromPartition(policy.SESSION_PARTITION);
    remoteSession.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,callback)=>{
      const allowed=policy.trustedResource(details.url)||details.url.startsWith('blob:https://api-partner.spotify.com/')||details.url.startsWith('data:');
      if(!allowed)record('RESOURCE_BLOCKED');callback({cancel:!allowed});
    });
    remoteSession.webRequest.onBeforeSendHeaders((details,callback)=>{
      const headers={...details.requestHeaders};
      for(const key of Object.keys(headers))if(key.toLowerCase()==='referer'){
        try{if(policy.trustedResource(headers[key]))headers[key]=`${new URL(headers[key]).origin}/`;else delete headers[key];}catch{delete headers[key];}
      }
      callback({requestHeaders:headers});
    });
    const permissionAllowed=(name,origin)=>['fullscreen','mediaKeySystem'].includes(name)&&policy.trustedResource(origin);
    remoteSession.setPermissionCheckHandler((_contents,name,origin)=>permissionAllowed(name,origin));
    remoteSession.setPermissionRequestHandler((contents,name,callback)=>callback(permissionAllowed(name,contents.getURL())));
    const work=screen.getPrimaryDisplay().workAreaSize,size=policy.initialWindowSize(work.width,work.height);
    window=new BrowserWindow({...size,useContentSize:true,minWidth:320,minHeight:180,fullscreen:process.argv.includes('--fullscreen'),backgroundColor:'#000000',title:'Spotify TV for Linux',autoHideMenuBar:true,
      webPreferences:{preload:setupPreload,contextIsolation:true,sandbox:true,nodeIntegration:false,webviewTag:false,devTools:false}});
    window.setMenu(null);window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('will-navigate',event=>event.preventDefault());window.webContents.on('will-attach-webview',event=>event.preventDefault());window.webContents.on('before-input-event',shortcut);
    window.on('resize',layout);window.on('enter-full-screen',layout);window.on('leave-full-screen',layout);
    window.on('closed',()=>{if(remote&&!remote.webContents.isDestroyed())remote.webContents.close();remote=null;});
    async function openTV(startAtPairing=false){
      if(!policy.canOpenFrontend(playback)||window.isDestroyed())return status();
      if(remote)showSetup();
      storage.writePrivate(remotePreload,policy.buildPreload(fs.readFileSync(path.join(__dirname,'remote-preload.cjs'),'utf8'),{GAMEPAD:installGamepadInput,PAIRING:installPairingEntry},{startAtPairing}));
      const view=new WebContentsView({webPreferences:{preload:remotePreload,session:remoteSession,contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,devTools:false,
        // TV controls and Spotify Connect are user-directed without trusted DOM gestures.
        autoplayPolicy:'no-user-gesture-required',navigateOnDragDrop:false,safeDialogs:true}});
      remote=view;setupVisible=false;updateSetup();window.contentView.addChildView(view);layout();
      view.webContents.setWindowOpenHandler(()=>{record('WINDOW_BLOCKED');return{action:'deny'};});view.webContents.on('will-attach-webview',event=>event.preventDefault());
      for(const name of ['will-navigate','will-redirect'])view.webContents.on(name,(event,url)=>{if(!policy.trustedNavigation(url)){event.preventDefault();record('NAVIGATION_BLOCKED');}});
      view.webContents.on('console-message',event=>{event.preventDefault();record(policy.classifyConsole(event.level,event.message));});
      view.webContents.on('render-process-gone',()=>{record('RENDERER_GONE');if(remote===view)showSetup('HOST_FAILED');});
      view.webContents.on('before-input-event',shortcut);view.webContents.on('zoom-changed',()=>{if(remote===view)layout();});view.webContents.on('did-finish-load',()=>{if(remote===view)layout();});
      try{await view.webContents.loadURL(policy.DEFAULT_TV_URL);if(remote===view){view.webContents.setVisualZoomLevelLimits(1,1).catch(()=>record('ZOOM_LIMIT_FAILED'));layout();view.webContents.focus();}}catch{record('LOAD_FAILED');if(remote===view)showSetup('LOAD_FAILED');}
      return status(setupVisible?'LOAD_FAILED':undefined);
    }
    async function readyPlayback(openAfterReady=false){
      if(preparing)return preparing;
      preparing=(async()=>{
        playback={status:'checking',code:'PLAYBACK_COMPONENT_CHECKING',componentVersion:null};updateSetup();
        let result;
        try{result=await preparePlaybackRuntime({components,configDir:app.getPath('userData'),runtimeVersion:process.versions.electron,onProgress:update=>{
          const code=policy.progressCode(typeof update==='string'?update:update?.code);if(code){playback={...playback,status:'checking',code};updateSetup();}
        }});}catch{result={status:'failed',code:'PLAYBACK_COMPONENT_FAILED',restartRequired:false,componentVersion:null};}
        playback=policy.normalizePlayback(result);updateSetup();
        if(playback.status==='restart-required'){app.exit(75);return status();}
        if(openAfterReady&&policy.canOpenFrontend(playback))return openTV(process.argv.includes('--open-login'));
        return status();
      })().finally(()=>{preparing=null;});
      return preparing;
    }
    const allowed=event=>isSetupSender(event,window.webContents,setupVisible);
    ipcMain.handle('setup:open-login',event=>allowed(event)?openTV(true):fixedStatus('DENIED',playback));
    ipcMain.handle('setup:retry-playback',event=>allowed(event)?readyPlayback(true):fixedStatus('DENIED',playback));
    ipcMain.handle('setup:fullscreen',(event,enabled)=>{if(!allowed(event)||typeof enabled!=='boolean')return fixedStatus('DENIED',playback);window.setFullScreen(enabled);return status();});
    ipcMain.on('host:status',(event,code)=>{if(remote&&event.sender===remote.webContents&&event.senderFrame===remote.webContents.mainFrame&&['INPUT_READY','INPUT_FAILED'].includes(code))record(code);});
    await window.loadFile(path.join(__dirname,'setup.html'));updateSetup();
    if(captureAfter!==null)setTimeout(async()=>{
      if(window.isDestroyed())return;
      try{const image=await(remote&&!remote.webContents.isDestroyed()?remote.webContents:window.webContents).capturePage();storage.writePrivate(path.join(directory,'visual-proof.png'),image.toPNG());record('CAPTURE_SAVED');}catch{record('CAPTURE_FAILED');}
    },captureAfter).unref();
    await readyPlayback(!process.argv.includes('--setup'));
  }catch{if(window&&!window.isDestroyed())showSetup('HOST_FAILED');else{process.stderr.write('HOST_START_FAILED\n');app.exit(1);}}
}
module.exports={check,fixedStatus,isSetupSender,captureDelay};
const electronEntry=process.type==='browser'&&typeof process.versions.electron==='string';
if(require.main===module||electronEntry){
  if(process.argv.includes('--check')){const result=check();process.stdout.write(`${JSON.stringify(result)}\n`);if(electronEntry)require('electron').app.exit(result.status==='ready'?0:1);else process.exitCode=result.status==='ready'?0:1;}
  else if(electronEntry)launch().catch(()=>{process.stderr.write('HOST_START_FAILED\n');require('electron').app.exit(1);});
}
