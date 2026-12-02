'use strict';
const bridge=window.spotifySetup,status=document.getElementById('status'),open=document.getElementById('open'),retry=document.getElementById('retry'),fullscreen=document.getElementById('fullscreen'),version=document.getElementById('version');
let full=false;
function apply(state){
  if(!state||typeof state!=='object')return;
  document.body.classList.toggle('remote',state.remote===true);
  full=state.fullscreen===true;fullscreen.textContent=full?'Leave fullscreen':'Enter fullscreen';
  const playback=state.playback||{};
  open.disabled=playback.status!=='ready';retry.disabled=playback.status==='checking';
  const messages={
    PLAYBACK_COMPONENT_CHECKING:'Checking the playback component…',
    PLAYBACK_COMPONENT_DOWNLOADING:'Preparing the playback component. This can take a moment…',
    PLAYBACK_COMPONENT_AVAILABLE:'Playback component available. Finishing setup…',
    PLAYBACK_STATE_RECOVERED:'Playback setup recovered. Checking the component…',
    PLAYBACK_READY:'Playback component ready. Open Spotify TV and sign in normally.',
    PLAYBACK_RESTART_REQUIRED:'Restarting once to activate the playback component…',
    PLAYBACK_COMPONENT_TIMEOUT:'Playback setup timed out. Check your connection and try again.',
    PLAYBACK_COMPONENT_FAILED:'The playback component could not be prepared. Try again.',
    PLAYBACK_RUNTIME_UNAVAILABLE:'This runtime cannot prepare the playback component.',
    PLAYBACK_ARGUMENT_INVALID:'Playback setup could not start in this runtime.',
    PLAYBACK_STATE_INVALID:'Playback settings could not be used safely.',
    PLAYBACK_STATE_FAILED:'Playback settings could not be saved.',
    LOAD_FAILED:'Spotify TV could not load. Check your connection and try again.',
    HOST_FAILED:'Spotify TV could not start on this device.',
  };
  const code=messages[state.code]?state.code:playback.code;
  if(messages[code])status.textContent=messages[code];
  version.textContent=typeof playback.componentVersion==='string'?`Playback component ${playback.componentVersion}`:'';
}
open.addEventListener('click',async()=>{try{apply(await bridge.openLogin());}catch{apply({code:'HOST_FAILED'});}});
retry.addEventListener('click',async()=>{try{apply(await bridge.retryPlayback());}catch{apply({code:'HOST_FAILED'});}});
fullscreen.addEventListener('click',async()=>{try{apply(await bridge.setFullscreen(!full));}catch{}});
bridge.onState(apply);
document.addEventListener('keydown',event=>{
  const buttons=Array.from(document.querySelectorAll('button:not(:disabled)')),index=buttons.indexOf(document.activeElement);
  if(['ArrowDown','ArrowRight','ArrowUp','ArrowLeft'].includes(event.key)){
    event.preventDefault();const direction=['ArrowDown','ArrowRight'].includes(event.key)?1:-1;
    buttons[(Math.max(0,index)+direction+buttons.length)%buttons.length]?.focus();
  }else if(event.key==='Enter'&&document.activeElement?.tagName==='BUTTON'){event.preventDefault();document.activeElement.click();}
});
