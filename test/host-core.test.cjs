'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {spawnSync}=require('node:child_process');
const policy=require('../src/host/policy.cjs'),storage=require('../src/host/storage.cjs');
const {fixedStatus,isSetupSender,captureDelay}=require('../src/host/main.cjs');
const {installGamepadInput}=require('../src/host/gamepad-input.cjs');
const {installPairingEntry}=require('../src/host/pairing-entry.cjs');
function temporary(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'spotify-vidaa-host-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
const READY={status:'ready',code:'PLAYBACK_READY',restartRequired:false,componentVersion:'4.10.3112.0'};
test('primary entry is public VIDAA with no application credential, identity override or forced playback route',()=>{
  const url=new URL(policy.DEFAULT_TV_URL);
  assert.equal(url.href,'https://api-partner.spotify.com/tvapp?platform=vidaa');
  assert.equal(url.hash,'');assert.deepEqual([...url.searchParams.keys()],['platform']);
  assert.equal(policy.SESSION_PARTITION,'persist:spotify-tv-vidaa');
  assert.equal('parseBootstrap'in policy,false);assert.equal('importBootstrap'in storage,false);assert.equal('loadBootstrap'in storage,false);
});
test('new native profile is empty on first use and does not copy, read or delete legacy account files',t=>{
  const base=storage.privateDirectory(temporary(t)),legacy=path.join(base,'chromium');fs.mkdirSync(legacy);
  const sentinel=path.join(legacy,'account.fixture');fs.writeFileSync(sentinel,'OWNED_LEGACY_ACCOUNT');
  fs.writeFileSync(path.join(base,'bootstrap.json'),'OWNED_LEGACY_APPLICATION_VALUE');
  const original=fs.readFileSync;fs.readFileSync=()=>{throw new Error('ACCOUNT_READ_FORBIDDEN');};
  let current;try{current=storage.runtimeDirectory(base);}finally{fs.readFileSync=original;}
  assert.equal(current,path.join(base,'chromium-vidaa'));assert.deepEqual(fs.readdirSync(current),[]);
  assert.equal(fs.readFileSync(sentinel,'utf8'),'OWNED_LEGACY_ACCOUNT');assert.equal(fs.readFileSync(path.join(base,'bootstrap.json'),'utf8'),'OWNED_LEGACY_APPLICATION_VALUE');
  fs.writeFileSync(path.join(current,'current.fixture'),'OWNED_CURRENT_ACCOUNT');storage.runtimeDirectory(base);
  assert.equal(fs.readFileSync(path.join(current,'current.fixture'),'utf8'),'OWNED_CURRENT_ACCOUNT');
});
test('runtime directories and generated local files remain owner-private and reject directory aliases',t=>{
  const base=temporary(t);assert.equal(storage.configDirectory({XDG_CONFIG_HOME:base}),path.join(base,'spotify-tv-linux'));
  assert.throws(()=>storage.configDirectory({XDG_CONFIG_HOME:'relative'}),{code:'CONFIG_PATH_INVALID'});
  const dir=storage.privateDirectory(path.join(base,'state'));storage.writePrivate(path.join(dir,'owned.txt'),'OWNED');
  assert.equal(fs.statSync(dir).mode&0o777,0o700);assert.equal(fs.statSync(path.join(dir,'owned.txt')).mode&0o777,0o600);
  const alias=path.join(base,'alias');fs.symlinkSync(dir,alias);assert.throws(()=>storage.privateDirectory(alias),{code:'CONFIG_PATH_INVALID'});
});
test('resource policy allows Spotify services and only the actual VIDAA SDK origin among TV SDK hosts',()=>{
  for(const url of ['https://accounts.spotify.com/api/token','https://clienttoken.spotify.com/v1/clienttoken','https://i.scdn.co/image','wss://dealer.spotify.com/socket','https://tvmodules-vidaa.vidaahub.com/deviceapi/vidaatv.js?from=1205107386'])assert.equal(policy.trustedResource(url),true);
  for(const url of ['http://accounts.spotify.com/api/token','https://spotify.com.evil.test/','file:///etc/passwd','https://user@spotify.com/','https://tvmodules-vidaa.vidaahub.com.evil.test/a','https://other.vidaahub.com/a','http://tvmodules-vidaa.vidaahub.com/a','wss://tvmodules-vidaa.vidaahub.com/a','https://example.test/'])assert.equal(policy.trustedResource(url),false);
});
test('main navigation stays on VIDAA frontend including the provider version-switch index',()=>{
  for(const url of [policy.DEFAULT_TV_URL,policy.DEFAULT_TV_URL+'#/npv','https://tv.scdn.co/vidaa/v2/index.html'])assert.equal(policy.trustedNavigation(url),true);
  for(const url of ['https://accounts.spotify.com/login','https://api-partner.spotify.com/tvapp?platform=webos4plus','https://tv.scdn.co/webos4plus/v2/index.html','javascript:alert(1)','https://example.test/'])assert.equal(policy.trustedNavigation(url),false);
});
test('remote frontend gate fails closed until an actual ready result is returned',()=>{
  assert.deepEqual(policy.normalizePlayback(READY),READY);assert.equal(policy.canOpenFrontend(policy.normalizePlayback(READY)),true);
  const cases=[null,{},'ready',{...READY,code:'UNKNOWN'},{...READY,restartRequired:true},{status:'checking',code:'PLAYBACK_COMPONENT_CHECKING'},{status:'failed',code:'PLAYBACK_COMPONENT_FAILED',restartRequired:false},{status:'restart-required',code:'PLAYBACK_RESTART_REQUIRED',restartRequired:true,exitCode:75}];
  for(const result of cases)assert.equal(policy.canOpenFrontend(policy.normalizePlayback(result)),false);
  const restart=policy.normalizePlayback(cases[cases.length-1]);assert.equal(restart.status,'restart-required');assert.equal(restart.exitCode,75);
  assert.equal(policy.normalizePlayback({...cases[cases.length-1],exitCode:0}).status,'failed');
});
test('playback status accepts only fixed codes and bounded version strings without exposing unknown provider errors',()=>{
  const failure=policy.normalizePlayback({status:'failed',code:'OWNED_PRIVATE_PROVIDER_ERROR',componentVersion:'https://private.invalid/?token=OWNED'});
  assert.equal(failure.code,'PLAYBACK_RUNTIME_UNAVAILABLE');assert.equal(failure.componentVersion,null);
  assert.equal(policy.progressCode('PLAYBACK_COMPONENT_DOWNLOADING'),'PLAYBACK_COMPONENT_DOWNLOADING');assert.equal(policy.progressCode('OWNED_RAW_ERROR'),null);
  const state=fixedStatus('PLAYBACK_READY',READY,true,false);assert.deepEqual(Object.keys(state).sort(),['code','fullscreen','playback','remote']);assert.equal(JSON.stringify(state).includes('token'),false);
  assert.equal(policy.classifyConsole('error','EME_NO_SUPPORTED_KEYSYSTEM OWNED_PRIVATE_DETAIL'),'EME_NO_SUPPORTED_KEYSYSTEM');
});
test('only the visible local status main frame can retry setup or open the TV frontend',()=>{
  const frame={},contents={mainFrame:frame},event={sender:contents,senderFrame:frame};
  assert.equal(isSetupSender(event,contents,true),true);assert.equal(isSetupSender(event,contents,false),false);
  assert.equal(isSetupSender({...event,sender:{}},contents,true),false);assert.equal(isSetupSender({...event,senderFrame:{}},contents,true),false);
});
test('Deck and1920 displays render the entire1280x720 TV frame rather than crop an intermediate CSS width',()=>{
  assert.deepEqual(policy.logicalViewport(1280,800),{bounds:{x:0,y:40,width:1280,height:720},zoomFactor:1});
  assert.deepEqual(policy.logicalViewport(1920,1080),{bounds:{x:0,y:0,width:1920,height:1080},zoomFactor:1.5});
  for(const [width,height]of [[960,540],[1440,900],[1000,700],[2560,1440]]){
    const view=policy.logicalViewport(width,height);assert.ok(view.bounds.width<=width&&view.bounds.height<=height);
    assert.ok(Math.abs(view.bounds.width/view.zoomFactor-1280)<1e-8);assert.ok(Math.abs(view.bounds.height/view.zoomFactor-720)<1e-8);
  }
  const size=policy.initialWindowSize(960,540);assert.ok(size.width<=928&&size.height<=492);
  assert.throws(()=>policy.logicalViewport(0,800));
});
test('remote preload serializes only controller and user-selected pairing entry without native TV globals',()=>{
  const source=policy.buildPreload(fs.readFileSync(path.join(__dirname,'../src/host/remote-preload.cjs'),'utf8'),{GAMEPAD:installGamepadInput,PAIRING:installPairingEntry},{startAtPairing:false});
  assert.doesNotThrow(()=>new vm.Script(source));for(const forbidden of ['PalmSystem','PalmServiceBridge','webOSSystem','deviceId','clientSecret'])assert.equal(source.includes(forbidden),false);
  let calls=0,reported;vm.runInNewContext(source,{require:name=>{assert.equal(name,'electron');return{contextBridge:{executeInMainWorld(){calls++;}},ipcRenderer:{send(_channel,code){reported=code;}}};}});
  assert.equal(calls,1);assert.equal(reported,'INPUT_READY');
});
test('local status screen exposes no file importer or credential requirement',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../src/host/setup.html'),'utf8'),preload=fs.readFileSync(path.join(__dirname,'../src/host/setup-preload.cjs'),'utf8');
  assert.equal(/bootstrap|import/i.test(html),false);assert.equal(preload.includes('importBootstrap'),false);assert.equal(preload.includes('retryPlayback'),true);
});
test('headless check creates no user state, starts no browser and requires no account or credential file',t=>{
  const home=temporary(t),result=spawnSync(process.execPath,[path.join(__dirname,'../src/host/main.cjs'),'--check'],{env:{PATH:process.env.PATH,HOME:home,XDG_CONFIG_HOME:path.join(home,'config')},encoding:'utf8',timeout:5000});
  assert.equal(result.status,0);const report=JSON.parse(result.stdout);assert.equal(report.frontend,'vidaa');assert.equal(report.credentialRequired,false);assert.equal(report.readyFor,'playback-setup');
  assert.deepEqual(fs.readdirSync(home),[]);assert.equal(result.stderr,'');
});
test('optional capture remains explicitly bounded and has no default screenshot or shutdown',()=>{
  assert.equal(captureDelay([]),null);assert.equal(captureDelay(['--capture-after-ms=1000']),1000);
  for(const value of ['0','999','120001','1.2','NaN'])assert.throws(()=>captureDelay([`--capture-after-ms=${value}`]));
});

test('fractional window sizes cannot cross the1280px stylesheet breakpoint from independent pixel rounding',()=>{
  for(const [width,height]of [[874,492],[1000,700],[1365,768],[1919,1079],[1441,901]]){
    const view=policy.logicalViewport(width,height);
    assert.equal(view.bounds.width*9,view.bounds.height*16);
    assert.ok(Math.abs(view.bounds.width/view.zoomFactor-1280)<1e-8);
    assert.ok(Math.abs(view.bounds.height/view.zoomFactor-720)<1e-8);
  }
});
