'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {runElectron}=require('../run-source.cjs');
function fakeSpawn(exits,calls){return(executable,args,options)=>{calls.push({executable,args,options});const child=new EventEmitter();child.kill=()=>true;queueMicrotask(()=>child.emit('exit',exits.shift(),null));return child;};}
test('source launch uses the ECS path, preserves arguments and restarts only once',async()=>{
 const calls=[],before=process.listenerCount('SIGTERM');const status=await runElectron({executable:'/fixture/ecs',root:'/fixture/app',args:['--fullscreen','two words'],env:{DISPLAY:':1',ELECTRON_RUN_AS_NODE:'1'},spawnProcess:fakeSpawn([75,0],calls)});
 assert.equal(status,0);assert.equal(calls.length,2);assert.deepEqual(calls[0].args,['/fixture/app','--ozone-platform=x11','--fullscreen','two words']);
 assert.equal(calls[0].options.env.ELECTRON_RUN_AS_NODE,undefined);assert.equal(calls[0].options.env.SPOTIFY_TV_LAUNCHER_RESTART,'1');assert.equal(process.listenerCount('SIGTERM'),before);
});
test('a persistent restart request cannot create an unbounded source-launch loop',async()=>{
 const calls=[];assert.equal(await runElectron({executable:'/fixture/ecs',env:{DISPLAY:':1'},spawnProcess:fakeSpawn([75,75],calls)}),75);assert.equal(calls.length,2);
});
test('source launch propagates ordinary runtime errors without a sandbox fallback',async()=>{
 const calls=[];assert.equal(await runElectron({executable:'/fixture/ecs',env:{WAYLAND_DISPLAY:'wayland-0',XDG_RUNTIME_DIR:'/fixture/run'},spawnProcess:fakeSpawn([42],calls)}),42);
 assert.equal(calls.length,1);assert.ok(calls[0].args.includes('--ozone-platform=wayland'));assert.ok(calls[0].args.every(arg=>arg!=='--no-sandbox'));
});
