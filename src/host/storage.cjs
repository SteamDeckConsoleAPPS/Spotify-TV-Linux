'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
function failure(code){const error=new Error(code);error.code=code;return error;}
function configDirectory(env=process.env,home=os.homedir()){
  const base=env.XDG_CONFIG_HOME||path.join(home,'.config');
  if(!path.isAbsolute(base))throw failure('CONFIG_PATH_INVALID');
  return path.join(base,'spotify-tv-linux');
}
function privateDirectory(directory){
  if(!path.isAbsolute(directory))throw failure('CONFIG_PATH_INVALID');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const st=fs.lstatSync(directory);
  if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==process.getuid())throw failure('CONFIG_PATH_INVALID');
  fs.chmodSync(directory,0o700);return directory;
}
function runtimeDirectory(directory){return privateDirectory(path.join(directory,'chromium-vidaa'));}
function writePrivate(file,value){
  const temporary=`${file}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  const fd=fs.openSync(temporary,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL,0o600);
  try{fs.writeFileSync(fd,value);}finally{fs.closeSync(fd);}
  try{fs.renameSync(temporary,file);fs.chmodSync(file,0o600);}
  catch(error){fs.rmSync(temporary,{force:true});throw error;}
}
module.exports={configDirectory,privateDirectory,runtimeDirectory,writePrivate};
