'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const ROOT=path.resolve(__dirname,'..');
function runElectron({executable,root=ROOT,args=[],env=process.env,spawnProcess=spawn}){
  return new Promise(resolve=>{
    const childEnv={...env,SPOTIFY_TV_LAUNCHER_RESTART:'1'};delete childEnv.ELECTRON_RUN_AS_NODE;
    const backend=childEnv.DISPLAY?'x11':childEnv.WAYLAND_DISPLAY&&childEnv.XDG_RUNTIME_DIR?'wayland':null;
    if(!backend){process.stderr.write('SPOTIFY_TV_NO_DISPLAY\n');resolve(78);return;}
    let attempts=0,child,finished=false,stopping=false;
    const finish=code=>{if(finished)return;finished=true;process.off('SIGINT',interrupt);process.off('SIGTERM',terminate);resolve(code);};
    const interrupt=()=>{stopping=true;if(child)child.kill('SIGINT');};
    const terminate=()=>{stopping=true;if(child)child.kill('SIGTERM');};
    process.on('SIGINT',interrupt);process.on('SIGTERM',terminate);
    function launch(){
      ++attempts;
      try{child=spawnProcess(executable,[root,`--ozone-platform=${backend}`,...args],{env:childEnv,stdio:'inherit'});}
      catch{process.stderr.write('SPOTIFY_TV_RUNTIME_START_FAILED\n');finish(1);return;}
      child.once('error',()=>{process.stderr.write('SPOTIFY_TV_RUNTIME_START_FAILED\n');finish(1);});
      child.once('exit',(code,signal)=>{
        if(finished)return;
        if(signal){finish(1);return;}
        if(code===75&&attempts<2&&!stopping){launch();return;}
        if(code===75)process.stderr.write('SPOTIFY_TV_COMPONENT_RESTART_LIMIT\n');
        finish(Number.isInteger(code)?code:1);
      });
    }
    launch();
  });
}
async function main(){
  let executable;
  try{
    executable=require('electron');
    const expected=require('./tooling.json').electron.version;
    if(typeof executable!=='string'||fs.readFileSync(path.join(path.dirname(executable),'version'),'utf8').trim()!==expected)throw new Error();
  }catch{process.stderr.write('SPOTIFY_TV_ECS_RUNTIME_MISSING: Run npm ci and npm start to install the pinned playback runtime.\n');process.exitCode=78;return;}
  process.exitCode=await runElectron({executable,args:process.argv.slice(2)});
}
module.exports={runElectron};
if(require.main===module)main().catch(()=>{process.stderr.write('SPOTIFY_TV_RUNTIME_START_FAILED\n');process.exitCode=1;});
