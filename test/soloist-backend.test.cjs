'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { SoloistBackend } = require('../src/main/soloist-backend.cjs');

const TRACK = `spotify:track:${'A'.repeat(22)}`;
function item(title = 'A song') {
  return {uri:TRACK,entity_type:'track',decorations:{identity:{name:title},
    visual_identity:{cover:[{size:'large',url:`https://i.scdn.co/image/${'a'.repeat(40)}`}]},
    parent:{entity:{decorations:{identity:{name:'An album'}}}},
    creators:[{entity:{decorations:{identity:{name:'An artist'}}}}],playback:{duration_ms:210000}}};
}
function snapshot(extra = {}) {
  return {type:'playback_state',status:'playing',item:item(),position:{position_ms:1000,timestamp_ms:Date.now(),speed:1},
    volume:65,options:{shuffle:false,repeat:'off'},
    available_actions:{pause:{},seek:{},skip_next:{},skip_prev:{},shuffle:{},set_repeat:{},add_to_queue:{}},...extra};
}
function fixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'spotify-soloist-test-'));
  const binary = path.join(root,'soloist'), dataDir = path.join(root,'data'), cacheDir = path.join(root,'cache');
  fs.writeFileSync(binary,'owned synthetic executable fixture',{mode:0o700});
  fs.mkdirSync(dataDir,{mode:0o700}); fs.mkdirSync(cacheDir,{mode:0o700});
  const calls = [], sockets = [], children = [];
  class Socket extends EventEmitter {
    constructor(address) {
      super(); this.address=address; this.readyState=0; this.bufferedAmount=0; this.frames=[]; sockets.push(this);
      if (!options.noOpen) setImmediate(()=>{ if(this.readyState===0){ this.readyState=1;this.emit('open'); } });
    }
    send(value) { this.frames.push(JSON.parse(value)); }
    message(value) { this.emit('message',typeof value==='string'?value:JSON.stringify(value)); }
    close() { this.readyState=3; this.emit('close'); }
  }
  function spawn(binaryPath,args,spawnOptions) {
    calls.push({binaryPath,args,options:spawnOptions});
    if(options.throwSpawn) throw new Error('PRIVATE_RAW_ACCOUNT_ERROR');
    const child = new EventEmitter(); child.pid=12345;child.exitCode=null;child.signalCode=null;child.kills=[];
    child.kill=signal=>{child.kills.push(signal);child.signalCode=signal;return true;}; children.push(child);
    if(!options.noDiscovery) {
      fs.writeFileSync(path.join(dataDir,'ws.addr'),options.address||'127.0.0.1\n',{mode:options.discoveryMode||0o600});
      fs.writeFileSync(path.join(dataDir,'ws.port'),options.port||'43210\n',{mode:0o600});
      options.afterDiscovery?.({dataDir,root});
    }
    return child;
  }
  const backend = new SoloistBackend({binary,apiKey:'SYNTHETIC_API_KEY_NOT_REAL',dataDir,cacheDir,spawn,WebSocket:Socket,...options.config});
  t.after(async()=>{ await backend.close();fs.rmSync(root,{recursive:true,force:true}); });
  return {backend,root,binary,dataDir,cacheDir,calls,sockets,children,
    async ready(value=snapshot()) { await backend.start();sockets[0].message({type:'auth_state',logged_in:true,device_name:'Steam Deck'});sockets[0].message(value);return backend.state; }};
}

test('missing configuration does not spawn or expose a secret', async () => {
  let calls=0;
  const b=new SoloistBackend({spawn(){calls++;}});
  assert.equal((await b.start()).status,'needs-setup');
  assert.equal(b.state.errorCode,'SOLOIST_SETUP_REQUIRED');assert.equal(calls,0);await b.close();
});

test('launch is direct, local-only and private, with no inherited loader settings', async t => {
  const f=fixture(t);const state=await f.backend.start();
  assert.equal(state.status,'pairing');assert.equal(f.calls.length,1);
  const call=f.calls[0];assert.equal(call.binaryPath,f.binary);assert.equal(call.options.shell,false);
  assert.deepEqual(call.options.stdio,['ignore','ignore','ignore']);
  assert.deepEqual(call.args,['--device-name','Steam Deck','--api-key','SYNTHETIC_API_KEY_NOT_REAL','--data-dir',f.dataDir,'--cache-dir',f.cacheDir,'--ws','127.0.0.1:0']);
  assert.equal(call.options.env.LD_PRELOAD,undefined);
  assert.equal(f.sockets[0].address,'ws://127.0.0.1:43210');
  assert.equal(fs.statSync(f.dataDir).mode&0o777,0o700);
  assert.ok(!JSON.stringify(state).includes('SYNTHETIC_API_KEY'));
  assert.deepEqual(await f.backend.command({action:'next'}),{ok:false,code:'SOLOIST_NOT_READY'});
});

test('non-executable or symlinked binaries never launch', async t => {
  for(const kind of ['not-executable','symlink']) {
    const f=fixture(t);
    if(kind==='not-executable')fs.chmodSync(f.binary,0o600);
    else {const target=path.join(f.root,'actual');fs.renameSync(f.binary,target);fs.symlinkSync(target,f.binary);}
    assert.equal((await f.backend.start()).errorCode,'SOLOIST_BINARY_INVALID');assert.equal(f.calls.length,0);
  }
});

test('existing endpoint files are not used or deleted', async t => {
  const f=fixture(t);const file=path.join(f.dataDir,'ws.addr');fs.writeFileSync(file,'127.0.0.1',{mode:0o600});
  assert.equal((await f.backend.start()).errorCode,'SOLOIST_DISCOVERY_EXISTS');
  assert.equal(f.calls.length,0);assert.equal(fs.readFileSync(file,'utf8'),'127.0.0.1');
});

test('private storage and discovery ownership/mode/link bounds fail closed', async t => {
  const unsafe=fixture(t);fs.chmodSync(unsafe.dataDir,0o755);
  assert.equal((await unsafe.backend.start()).errorCode,'SOLOIST_STORAGE_INVALID');
  const link=fixture(t,{afterDiscovery({dataDir,root}){
    const file=path.join(dataDir,'ws.port');fs.unlinkSync(file);const target=path.join(root,'port');fs.writeFileSync(target,'43210',{mode:0o600});fs.symlinkSync(target,file);
  }});
  assert.equal((await link.backend.start()).errorCode,'SOLOIST_DISCOVERY_INVALID');
  assert.equal(link.sockets.length,0);
  const mode=fixture(t,{afterDiscovery({dataDir}){fs.chmodSync(path.join(dataDir,'ws.addr'),0o666);}});
  assert.equal((await mode.backend.start()).errorCode,'SOLOIST_DISCOVERY_INVALID');
});

test('non-loopback, malformed and oversized discovery never opens a socket', async t => {
  for(const options of [{address:'0.0.0.0'},{address:'localhost'},{address:'192.0.2.1'},{port:'65536'},{port:'0'},{port:'123456789'}]){
    const f=fixture(t,options);assert.equal((await f.backend.start()).errorCode,'SOLOIST_DISCOVERY_INVALID');
    assert.equal(f.sockets.length,0);assert.deepEqual(f.children[0].kills,['SIGTERM']);
  }
});

test('authentication, entity metadata, queue and available actions produce bounded state', async t => {
  const f=fixture(t);const state=await f.ready();
  assert.equal(state.status,'ready');assert.equal(state.title,'A song');assert.deepEqual(state.artists,['An artist']);
  assert.equal(state.album,'An album');assert.equal(state.volume,0.65);assert.equal(state.playing,true);
  assert.ok(state.capabilities.playPause&&state.capabilities.seek&&state.capabilities.next&&state.capabilities.queue);
  f.sockets[0].message({type:'queue_changed',upcoming:Array.from({length:100},()=>({item:item('Next')}))});
  assert.equal(f.backend.state.queue.length,80);assert.equal(f.backend.state.queue[0].uri,TRACK);
  const detached=f.backend.state;detached.artists.push('mutation');detached.queue[0].artists.push('mutation');detached.capabilities.next=false;
  assert.deepEqual(f.backend.state.artists,['An artist']);assert.deepEqual(f.backend.state.queue[0].artists,['An artist']);assert.equal(f.backend.state.capabilities.next,true);
});

test('querying auth again does not erase playback, while logout clears it', async t => {
  const f=fixture(t);await f.ready();
  f.sockets[0].message({type:'auth_state',logged_in:true,device_name:'Updated device'});
  assert.equal(f.backend.state.title,'A song');assert.equal(f.backend.state.capabilities.seek,true);
  f.sockets[0].message({type:'auth_state',logged_in:false});
  assert.equal(f.backend.state.status,'pairing');assert.equal(f.backend.state.title,'');assert.equal(f.backend.state.playing,false);
  assert.ok(Object.values(f.backend.state.capabilities).every(value=>!value));
});

test('concurrent startup spawns a single owned process', async t => {
  const f=fixture(t);const states=await Promise.all([f.backend.start(),f.backend.start()]);
  assert.equal(f.calls.length,1);assert.equal(states[0].status,'pairing');assert.equal(states[1].status,'pairing');
});

test('buffering can be paused only when the server advertises it', async t => {
  const f=fixture(t);await f.ready(snapshot({status:'buffering',available_actions:{pause:{},skip_next:null,seek:false,shuffle:[]}}));
  assert.equal(f.backend.state.playing,false);assert.equal(f.backend.state.capabilities.playPause,true);
  assert.equal(f.backend.state.capabilities.next,false);assert.equal(f.backend.state.capabilities.seek,false);assert.equal(f.backend.state.capabilities.shuffle,false);
  f.sockets[0].frames=[];assert.deepEqual(await f.backend.command({action:'play-pause'}),{ok:true});
  assert.deepEqual(f.sockets[0].frames,[{type:'command',command:'pause'}]);
});

test('commands use exact official wire names and do not optimistically change state', async t => {
  const f=fixture(t);await f.ready();const socket=f.sockets[0];socket.frames=[];
  for(const request of [{action:'play-pause'},{action:'previous'},{action:'next'},{action:'seek',positionMs:999999},{action:'volume',volume:0.25},{action:'shuffle'},{action:'repeat'},{action:'play-uri',uri:TRACK},{action:'queue'},{action:'queue',uri:TRACK}])
    assert.deepEqual(await f.backend.command(request),{ok:true});
  assert.deepEqual(socket.frames,[
    {type:'command',command:'pause'},{type:'command',command:'skip_prev'},{type:'command',command:'skip_next'},
    {type:'command',command:'seek',position_ms:210000},{type:'command',command:'set_volume',volume:25},
    {type:'command',command:'set_shuffle',enabled:true},{type:'command',command:'set_repeat_track',enabled:false},
    {type:'command',command:'set_repeat_context',enabled:true},{type:'command',command:'play',uri:TRACK},
    {type:'command',command:'get_queue',limit:80},{type:'command',command:'add_to_queue',uri:TRACK}]);
  socket.message({type:'command_result',command:'pause'});
  assert.equal(f.backend.state.playing,true);assert.equal(f.backend.state.volume,0.65);assert.equal(f.backend.state.shuffle,false);assert.equal(f.backend.state.repeat,'off');
});

test('repeat transitions disable the other mode before enabling a new one', async t => {
  const f=fixture(t);await f.ready();const s=f.sockets[0];
  s.message({type:'options_changed',options:{repeat:'context'}});s.frames=[];await f.backend.command({action:'repeat'});
  assert.deepEqual(s.frames,[{type:'command',command:'set_repeat_context',enabled:false},{type:'command',command:'set_repeat_track',enabled:true}]);
  s.message({type:'options_changed',options:{repeat:'track'}});s.frames=[];await f.backend.command({action:'repeat'});
  assert.deepEqual(s.frames,[{type:'command',command:'set_repeat_track',enabled:false},{type:'command',command:'set_repeat_context',enabled:false}]);
});

test('unavailable playback controls and invalid requests send no command', async t => {
  const f=fixture(t);await f.ready(snapshot({available_actions:{}}));const s=f.sockets[0];s.frames=[];
  for(const action of ['play-pause','previous','next','seek','shuffle','repeat']) assert.deepEqual(await f.backend.command({action}),{ok:false,code:'COMMAND_UNAVAILABLE'});
  assert.deepEqual(await f.backend.command({action:'queue',uri:TRACK}),{ok:false,code:'COMMAND_UNAVAILABLE'});
  for(const request of [{action:'search'},{action:'play-uri',uri:'https://example.com'},{action:'volume',volume:2},{action:'queue',uri:`spotify:album:${'B'.repeat(22)}`},{action:'next',extra:'private'}])
    assert.deepEqual(await f.backend.command(request),{ok:false,code:'COMMAND_INVALID'});
  const getter={};Object.defineProperty(getter,'action',{enumerable:true,get(){throw new Error('private');}});
  assert.deepEqual(await f.backend.command(getter),{ok:false,code:'COMMAND_INVALID'});assert.equal(s.frames.length,0);
});

test('output backpressure is bounded and protocol limits drop raw errors', async t => {
  const f=fixture(t);await f.ready();const s=f.sockets[0];s.bufferedAmount=65536;s.frames=[];
  assert.deepEqual(await f.backend.command({action:'next'}),{ok:false,code:'SOLOIST_BUSY'});assert.equal(s.frames.length,0);
  s.bufferedAmount=0;s.message({type:'error',message:'PRIVATE_ACCOUNT_ERROR SYNTHETIC_API_KEY_NOT_REAL'});
  assert.equal(f.backend.state.errorCode,'SOLOIST_COMMAND_REJECTED');
  assert.ok(!JSON.stringify(f.backend.state).includes('PRIVATE_ACCOUNT'));
  s.message('x'.repeat(512*1024+1));assert.equal(f.backend.state.errorCode,'SOLOIST_PROTOCOL_LIMIT');assert.equal(f.backend.state.playing,false);
});

test('metadata and artwork are sanitized without making additional network requests', async t => {
  const f=fixture(t);const track=item('x'.repeat(10000)+'\n');track.decorations.visual_identity.cover[0].url='https://private.example/art?token=SECRET';
  track.decorations.creators=Array.from({length:100},()=>({entity:{decorations:{identity:{name:'x'.repeat(1000)}}}}));
  const state=await f.ready(snapshot({item:track}));
  assert.equal(state.title.length,256);assert.equal(state.artUrl,'');assert.equal(state.artists.length,16);assert.equal(state.artists[0].length,128);
});

test('stale playback proof disables controls and a real snapshot recovers it', async t => {
  const f=fixture(t);await f.ready();const now=Date.now, base=now();
  try {
    Date.now=()=>base+31001;assert.equal(f.backend.state.status,'error');assert.equal(f.backend.state.errorCode,'SOLOIST_STATE_STALE');
    assert.ok(Object.values(f.backend.state.capabilities).every(value=>!value));
    f.sockets[0].message(snapshot());assert.equal(f.backend.state.status,'ready');assert.equal(f.backend.state.errorCode,null);
  }finally{Date.now=now;}
});

test('expired builds and spawn failures report fixed codes only', async t => {
  const expired=fixture(t);await expired.backend.start();expired.children[0].exitCode=10;expired.children[0].emit('exit',10,null);
  assert.equal(expired.backend.state.status,'needs-setup');assert.equal(expired.backend.state.errorCode,'SOLOIST_BUILD_EXPIRED');
  const failed=fixture(t,{throwSpawn:true});assert.equal((await failed.backend.start()).errorCode,'SOLOIST_START_FAILED');
  assert.ok(!JSON.stringify(failed.backend.state).includes('PRIVATE_RAW_ACCOUNT_ERROR'));
});

test('closing pending discovery and connections cancels startup and ignores late events', async t => {
  for(const options of [{noDiscovery:true},{noOpen:true}]) {
    const f=fixture(t,options);const pending=f.backend.start();await new Promise(resolve=>setImmediate(resolve));await f.backend.close();
    assert.equal((await pending).status,'not-running');assert.equal(f.backend.state.status,'not-running');
    f.sockets[0]?.message({type:'auth_state',logged_in:true});assert.equal(f.backend.state.status,'not-running');
    assert.deepEqual(await f.backend.command({action:'next'}),{ok:false,code:'SOLOIST_CLOSED'});
  }
});
