'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {preparePlaybackRuntime}=require('../src/host/playback-runtime.cjs');
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002';
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'spotify-playback-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return path.join(root,'config');}
function provider(version='4.10.3112.0'){
 const calls=[];return{WIDEVINE_CDM_ID:'synthetic-widevine-id',updatesEnabled:false,calls,
  whenReady(ids){calls.push(ids);return Promise.resolve([]);},status(){return{'synthetic-widevine-id':{status:'new',version,private:'never-output'}};}};
}
function options(configDir,components=provider(),extra={}){return{configDir,components,runtimeVersion:'44.10.1',platform:'linux',pid:101,processToken:A,...extra};}
function marker(configDir){return JSON.parse(fs.readFileSync(path.join(configDir,'playback-runtime.json'),'utf8'));}
test('first Linux provisioning requires a real new process; repeated calls in that process cannot bypass it',async t=>{
 const dir=fixture(t),components=provider(),progress=[];
 const first=await preparePlaybackRuntime(options(dir,components,{onProgress:code=>progress.push(code)}));
 assert.deepEqual(first,{status:'restart-required',code:'PLAYBACK_RESTART_REQUIRED',restartRequired:true,componentVersion:'4.10.3112.0',exitCode:75});
 assert.equal(marker(dir).phase,'restart-pending');assert.equal(marker(dir).pid,101);
 const second=await preparePlaybackRuntime(options(dir,components));assert.equal(second.status,'restart-required');
 assert.equal(components.updatesEnabled,true);assert.ok(components.calls.every(ids=>ids.length===1&&ids[0]==='synthetic-widevine-id'));
 assert.ok(progress.includes('PLAYBACK_COMPONENT_AVAILABLE'));assert.equal(fs.statSync(dir).mode&0o777,0o700);assert.equal(fs.statSync(path.join(dir,'playback-runtime.json')).mode&0o777,0o600);
});
test('the next process accepts matching provisioned versions once and later normal launches do not loop',async t=>{
 const dir=fixture(t),components=provider();await preparePlaybackRuntime(options(dir,components));
 const next=await preparePlaybackRuntime(options(dir,components,{pid:102,processToken:B}));assert.equal(next.status,'ready');assert.equal(marker(dir).phase,'ready');
 const later=await preparePlaybackRuntime(options(dir,components,{pid:103}));assert.equal(later.code,'PLAYBACK_READY');assert.equal(later.restartRequired,false);assert.equal(later.exitCode,undefined);
});
test('a reused OS PID with a different process token counts as a new process',async t=>{
 const dir=fixture(t),components=provider();await preparePlaybackRuntime(options(dir,components));
 assert.equal((await preparePlaybackRuntime(options(dir,components,{processToken:B}))).status,'ready');
});
test('component or runtime version changes request one new restart without inventing media support',async t=>{
 const dir=fixture(t);await preparePlaybackRuntime(options(dir));await preparePlaybackRuntime(options(dir,provider(),{pid:102}));
 const update=await preparePlaybackRuntime(options(dir,provider('4.10.4000.0'),{pid:102}));assert.equal(update.status,'restart-required');
 assert.equal((await preparePlaybackRuntime(options(dir,provider('4.10.4000.0'),{pid:103}))).status,'ready');
 assert.equal((await preparePlaybackRuntime(options(dir,provider('4.10.4000.0'),{pid:104,runtimeVersion:'44.10.2'}))).status,'restart-required');
});
test('native provider failure and missing versions never mark a component ready or expose raw errors',async t=>{
 const dir=fixture(t),components=provider();components.whenReady=()=>Promise.reject(Object.assign(new Error('private-service-message'),{code:'private-code'}));
 const result=await preparePlaybackRuntime(options(dir,components));assert.equal(result.code,'PLAYBACK_COMPONENT_FAILED');assert.equal(fs.existsSync(path.join(dir,'playback-runtime.json')),false);
 components.whenReady=()=>Promise.resolve([]);components.status=()=>({'synthetic-widevine-id':{version:'private-value'}});
 assert.equal((await preparePlaybackRuntime(options(dir,components))).code,'PLAYBACK_COMPONENT_FAILED');assert.doesNotMatch(JSON.stringify(result),/private-/);
});
test('the production deadline stays within 30–55 seconds and a hung provider returns a fixed timeout',async t=>{
 const dir=fixture(t),components=provider();components.whenReady=()=>new Promise(()=>{});let duration,cleared=false;
 const timers={setTimeout(fn,ms){duration=ms;queueMicrotask(fn);return 1;},clearTimeout(){cleared=true;}};
 const result=await preparePlaybackRuntime(options(dir,components,{timers}));assert.equal(result.code,'PLAYBACK_COMPONENT_TIMEOUT');assert.equal(duration,45000);assert.equal(cleared,true);
 assert.equal((await preparePlaybackRuntime(options(dir,components,{timeoutMs:1000}))).code,'PLAYBACK_ARGUMENT_INVALID');
});
test('safe corrupt own markers are preserved under quarantine and still require a restart',async t=>{
 const dir=fixture(t);fs.mkdirSync(dir,{mode:0o700});fs.writeFileSync(path.join(dir,'playback-runtime.json'),'not-json-synthetic',{mode:0o600});const progress=[];
 const result=await preparePlaybackRuntime(options(dir,provider(),{onProgress:code=>progress.push(code)}));assert.equal(result.status,'restart-required');
 const invalid=fs.readdirSync(dir).filter(name=>name.startsWith('playback-runtime.invalid-'));assert.equal(invalid.length,1);assert.equal(fs.readFileSync(path.join(dir,invalid[0]),'utf8'),'not-json-synthetic');assert.ok(progress.includes('PLAYBACK_STATE_RECOVERED'));
});
test('links, public marker permissions, hardlinks and oversized markers fail closed without provider calls',async t=>{
 for(const kind of ['symlink','public','hardlink','large']){
  const dir=fixture(t),components=provider();fs.mkdirSync(dir,{mode:0o700});const file=path.join(dir,'playback-runtime.json');
  if(kind==='symlink'){const external=path.join(path.dirname(dir),'external');fs.writeFileSync(external,'synthetic',{mode:0o600});fs.symlinkSync(external,file);}
  if(kind==='public')fs.writeFileSync(file,'synthetic',{mode:0o644});
  if(kind==='hardlink'){fs.writeFileSync(file,'synthetic',{mode:0o600});fs.linkSync(file,path.join(dir,'second'));}
  if(kind==='large')fs.writeFileSync(file,'x'.repeat(2049),{mode:0o600});
  const result=await preparePlaybackRuntime(options(dir,components));assert.equal(result.code,'PLAYBACK_STATE_INVALID');assert.equal(components.calls.length,0);
 }
});
test('parallel and reentrant progress calls share one provider operation',async t=>{
 const dir=fixture(t),components=provider();let finish;components.whenReady=ids=>{components.calls.push(ids);return new Promise(resolve=>{finish=resolve;});};let reentrant;
 const first=preparePlaybackRuntime(options(dir,components,{onProgress:code=>{if(code==='PLAYBACK_COMPONENT_CHECKING')reentrant=preparePlaybackRuntime(options(dir,components));}}));
 const second=preparePlaybackRuntime(options(dir,components));await Promise.resolve();assert.equal(components.calls.length,1);finish([]);
 assert.equal((await first).status,'restart-required');assert.equal((await second).status,'restart-required');assert.equal((await reentrant).status,'restart-required');
});
test('unavailable stock runtime and invalid storage remain explicit failures',async t=>{
 const dir=fixture(t);assert.equal((await preparePlaybackRuntime({configDir:dir,runtimeVersion:'44.8.0'})).code,'PLAYBACK_RUNTIME_UNAVAILABLE');assert.equal(fs.existsSync(dir),false);
 const publicDir=fixture(t);fs.mkdirSync(publicDir,{mode:0o755});assert.equal((await preparePlaybackRuntime(options(publicDir))).code,'PLAYBACK_STATE_INVALID');
 assert.equal((await preparePlaybackRuntime(options('relative'))).code,'PLAYBACK_STATE_INVALID');
});
test('non-Linux providers can become ready without applying the Linux restart rule',async t=>{
 const dir=fixture(t),components=provider();const result=await preparePlaybackRuntime(options(dir,components,{platform:'darwin',onProgress(){throw new Error('ignored-progress');}}));
 assert.equal(result.status,'ready');assert.equal(marker(dir).phase,'ready');assert.equal(result.componentVersion,'4.10.3112.0');
});
