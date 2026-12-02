'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const policy = require('../src/host/policy.cjs');
const storage = require('../src/host/storage.cjs');
const { fixedStatus, isSetupSender, captureDelay } = require('../src/host/main.cjs');
const { installLinuxPlatformShim } = require('../src/host/platform-shim.cjs');
const { installGamepadInput } = require('../src/host/gamepad-input.cjs');
const { installPairingEntry } = require('../src/host/pairing-entry.cjs');
const ENTRY = 'https://api-partner.spotify.com/tvapp?platform=webos4plus#auth=OWNED_SYNTHETIC_FIXTURE';
const bootstrap = entry => `<script>location.href='${entry}';</script>`;
function temporary(t) { const dir=fs.mkdtempSync(path.join(os.tmpdir(),'spotify-host-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir; }
test('bootstrap import parses one restricted HTTPS frontend without evaluating HTML', () => {
  assert.equal(policy.parseBootstrap(bootstrap(ENTRY)),ENTRY);
  for(const entry of ['http://api-partner.spotify.com/tvapp?platform=webos4plus#x','https://api-partner.spotify.com.evil.test/tvapp?platform=webos4plus#x','https://user@api-partner.spotify.com/tvapp?platform=webos4plus#x','https://api-partner.spotify.com/other?platform=webos4plus#x','https://api-partner.spotify.com/tvapp?platform=webos4plus&other=true#x','https://api-partner.spotify.com/tvapp?platform=webos4plus']) assert.throws(()=>policy.parseBootstrap(bootstrap(entry)),{code:'BOOTSTRAP_INVALID'});
  assert.throws(()=>policy.parseBootstrap(bootstrap(ENTRY).repeat(2)),{code:'BOOTSTRAP_INVALID'});
  assert.throws(()=>policy.parseBootstrap('x'.repeat(4097)),{code:'BOOTSTRAP_INVALID'});
});
test('import stores credentials only in owner-private config and an invalid import preserves valid settings',t=>{
  const dir=path.join(temporary(t),'config');
  assert.deepEqual(storage.importBootstrap(dir,bootstrap(ENTRY)),{imported:true});
  assert.equal(storage.loadBootstrap(dir),ENTRY);
  assert.equal(fs.statSync(dir).mode&0o777,0o700);
  assert.equal(fs.statSync(path.join(dir,'bootstrap.json')).mode&0o777,0o600);
  assert.throws(()=>storage.importBootstrap(dir,'not an entry'));
  assert.equal(storage.loadBootstrap(dir),ENTRY);
  fs.chmodSync(path.join(dir,'bootstrap.json'),0o644);
  assert.throws(()=>storage.loadBootstrap(dir),{code:'BOOTSTRAP_STORE_INVALID'});
});
test('config locations and reads reject relative configuration, symlinks, oversized files and foreign store structures',t=>{
  const dir=temporary(t),file=path.join(dir,'owned.html'),link=path.join(dir,'alias');
  assert.equal(storage.configDirectory({XDG_CONFIG_HOME:dir}),path.join(dir,'spotify-tv-linux'));
  assert.throws(()=>storage.configDirectory({XDG_CONFIG_HOME:'relative'}),{code:'CONFIG_PATH_INVALID'});
  fs.writeFileSync(file,bootstrap(ENTRY));fs.symlinkSync(file,link);
  assert.throws(()=>storage.readFile(link,4096));
  fs.writeFileSync(file,'x'.repeat(4097));assert.throws(()=>storage.readFile(file,4096),{code:'LOCAL_FILE_INVALID'});
  storage.privateDirectory(dir);storage.writePrivate(path.join(dir,'bootstrap.json'),JSON.stringify({schemaVersion:1,entry:ENTRY,extra:'OWNED'}));
  assert.throws(()=>storage.loadBootstrap(dir),{code:'BOOTSTRAP_STORE_INVALID'});
});
test('new installation identity is local, random and stable without an external device identity',t=>{
  const dir=storage.privateDirectory(temporary(t));
  const id=storage.loadIdentity(dir);assert.match(id,/^[a-f0-9-]{36}$/);assert.equal(storage.loadIdentity(dir),id);
  assert.equal(fs.statSync(path.join(dir,'linux-device-id')).mode&0o777,0o600);
});
test('resource and navigation policies reject third-party exfiltration and non-HTTPS requests',()=>{
  for(const value of ['https://accounts.spotify.com/api/token','https://clienttoken.spotify.com/v1/clienttoken','https://i.scdn.co/image','wss://dealer.spotify.com/socket']) assert.equal(policy.trustedResource(value),true);
  for(const value of ['http://accounts.spotify.com/api/token','https://spotify.com.evil.test/','file:///etc/passwd','https://user@spotify.com/','https://example.test/']) assert.equal(policy.trustedResource(value),false);
  assert.equal(policy.trustedNavigation(ENTRY),true);assert.equal(policy.trustedNavigation('https://accounts.spotify.com/login'),false);
});
test('fixed status and diagnostic classification never return raw messages, URLs or token values',()=>{
  assert.deepEqual(fixedStatus('READY',true,false),{code:'READY',imported:true,remote:false});
  assert.equal(policy.classifyConsole('error',`Client Secret was not defined ${ENTRY}`),'CLIENT_AUTH_MISSING');
  assert.equal(policy.classifyConsole('error',`EME_NO_SUPPORTED_KEYSYSTEM ${ENTRY}`),'EME_NO_SUPPORTED_KEYSYSTEM');
  assert.equal(policy.classifyConsole(3,ENTRY),'CONSOLE_ERROR');
  assert.deepEqual(policy.classifyHttpResponse(`https://accounts.spotify.com/api/token?secret=OWNED#PRIVATE`,401),{category:'HTTP_ACCOUNT_TOKEN',status:401});
  assert.equal(policy.classifyHttpResponse(ENTRY,999),null);
});
test('only the visible setup main frame can request imports, login entry or fullscreen',()=>{
  const frame={},contents={mainFrame:frame},event={sender:contents,senderFrame:frame};
  assert.equal(isSetupSender(event,contents,true),true);assert.equal(isSetupSender(event,contents,false),false);
  assert.equal(isSetupSender({...event,sender:{}},contents,true),false);assert.equal(isSetupSender({...event,senderFrame:{}},contents,true),false);
});
test('Deck1280x800 letterboxes the original logical1280x720 viewport without cropping',()=>{
  assert.deepEqual(policy.logicalViewport(1280,800),{bounds:{x:0,y:40,width:1280,height:720},zoomFactor:1});
  assert.deepEqual(policy.logicalViewport(1920,1080),{bounds:{x:0,y:0,width:1920,height:1080},zoomFactor:1.5});
  const small=policy.logicalViewport(1000,700);assert.ok(small.bounds.height<=700);assert.ok(small.bounds.width<=1000);
  assert.ok(small.bounds.width/small.zoomFactor>=1280);assert.ok(small.bounds.height/small.zoomFactor>=720);
  assert.throws(()=>policy.logicalViewport(0,800));
});
test('sandboxed preload generation includes own pure installers and no bootstrap credential',()=>{
  const source=policy.buildPreload(fs.readFileSync(path.join(__dirname,'../src/host/remote-preload.cjs'),'utf8'),{PLATFORM:installLinuxPlatformShim,GAMEPAD:installGamepadInput,PAIRING:installPairingEntry},{deviceId:'00000000-0000-4000-8000-000000000001',screenWidth:1280,screenHeight:720});
  assert.doesNotThrow(()=>new vm.Script(source));assert.equal(source.includes('OWNED_SYNTHETIC_FIXTURE'),false);
  assert.throws(()=>policy.buildPreload('not a template',{PLATFORM:installLinuxPlatformShim},{}),{code:'PRELOAD_INVALID'});
});
test('headless check reports packaged files only, creates no user configuration and reads no account state',t=>{
  const home=temporary(t),result=spawnSync(process.execPath,[path.join(__dirname,'../src/host/main.cjs'),'--check'],{env:{PATH:process.env.PATH,HOME:home,XDG_CONFIG_HOME:path.join(home,'config')},encoding:'utf8',timeout:5000});
  assert.equal(result.status,0);const report=JSON.parse(result.stdout);assert.equal(report.readyFor,'setup');assert.equal(report.credentialBundled,false);assert.equal(report.status,'ready');
  assert.deepEqual(fs.readdirSync(home),[]);assert.equal(result.stderr,'');
});

test('optional screenshot is explicitly bounded, with no default capture or app shutdown',()=>{
  assert.equal(captureDelay([]),null);assert.equal(captureDelay(['--capture-after-ms=1000']),1000);
  for(const value of ['0','999','120001','1.2','NaN']) assert.throws(()=>captureDelay([`--capture-after-ms=${value}`]));
});

test('optional package bootstrap initializes only missing local configuration and remains owner-private',t=>{
  const dir=temporary(t),configuration=path.join(dir,'config'),bundle=path.join(dir,'bundled-bootstrap.html');
  fs.writeFileSync(bundle,bootstrap(ENTRY),{mode:0o444});
  assert.equal(storage.inspectBundledBootstrap(bundle),'present');
  assert.equal(storage.loadBootstrapOrBundle(configuration,bundle),ENTRY);
  assert.equal(storage.loadBootstrap(configuration),ENTRY);
  assert.equal(fs.statSync(path.join(configuration,'bootstrap.json')).mode&0o777,0o600);
  const ownEntry=ENTRY.replace('OWNED_SYNTHETIC_FIXTURE','OWNED_LOCAL_IMPORT');
  storage.importBootstrap(configuration,bootstrap(ownEntry));
  assert.equal(storage.loadBootstrapOrBundle(configuration,bundle),ownEntry);
  fs.chmodSync(bundle,0o644);fs.writeFileSync(bundle,'OWNED_MALFORMED_PACKAGE_VALUE');
  assert.equal(storage.loadBootstrapOrBundle(configuration,bundle),ownEntry);
});
test('package fallback rejects malformed, symlink, writable and oversized files without persisting values',t=>{
  const dir=temporary(t),bundle=path.join(dir,'bundled-bootstrap.html'),configuration=path.join(dir,'config');
  assert.equal(storage.loadBootstrapOrBundle(configuration,bundle),null);
  for(const body of ['OWNED_PRIVATE_MARKER','x'.repeat(4097)]) {
    fs.writeFileSync(bundle,body,{mode:0o644});
    assert.throws(()=>storage.loadBootstrapOrBundle(configuration,bundle),{code:'BUNDLED_BOOTSTRAP_INVALID'});
    assert.equal(fs.existsSync(path.join(configuration,'bootstrap.json')),false);
  }
  fs.writeFileSync(bundle,bootstrap(ENTRY));fs.chmodSync(bundle,0o666);
  assert.throws(()=>storage.loadBootstrapOrBundle(configuration,bundle),{code:'BUNDLED_BOOTSTRAP_INVALID'});
  fs.chmodSync(bundle,0o644);const alias=path.join(dir,'alias.html');fs.symlinkSync(bundle,alias);
  assert.throws(()=>storage.loadBootstrapOrBundle(configuration,alias),{code:'BUNDLED_BOOTSTRAP_INVALID'});
});
test('invalid local configuration is never silently replaced by the packaged credential',t=>{
  const dir=temporary(t),bundle=path.join(dir,'bundled-bootstrap.html');
  fs.writeFileSync(bundle,bootstrap(ENTRY),{mode:0o644});
  const configuration=storage.privateDirectory(path.join(dir,'config'));
  storage.writePrivate(path.join(configuration,'bootstrap.json'),'OWNED_INVALID_LOCAL');
  assert.throws(()=>storage.loadBootstrapOrBundle(configuration,bundle),{code:'BOOTSTRAP_STORE_INVALID'});
  assert.equal(fs.readFileSync(path.join(configuration,'bootstrap.json'),'utf8'),'OWNED_INVALID_LOCAL');
});
test('headless credentialBundled flag inspects package metadata only without reading its value',t=>{
  const {check}=require('../src/host/main.cjs'),appPath=temporary(t),bundle=path.join(appPath,'bundled-bootstrap.html');
  assert.equal(check({appPath}).credentialBundled,false);
  fs.writeFileSync(bundle,'OWNED_VALUE_MUST_NOT_BE_READ',{mode:0o444});
  const original=fs.readFileSync;
  fs.readFileSync=()=>{throw new Error('PACKAGE_VALUE_READ_FORBIDDEN');};
  try { const report=check({appPath});assert.equal(report.credentialBundled,true);assert.equal(report.status,'ready');assert.equal(JSON.stringify(report).includes('OWNED_VALUE'),false); }
  finally {fs.readFileSync=original;}
});
