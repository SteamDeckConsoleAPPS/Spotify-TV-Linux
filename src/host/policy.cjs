'use strict';

const DEFAULT_TV_URL = 'https://api-partner.spotify.com/tvapp?platform=vidaa';
const SESSION_PARTITION = 'persist:spotify-tv-vidaa';
const TRUSTED_SUFFIXES = Object.freeze(['spotify.com','scdn.co','spotifycdn.com','spotifycdn.net']);
const VIDAA_SDK_ORIGIN = 'https://tvmodules-vidaa.vidaahub.com';
const PROGRESS_CODES = new Set(['PLAYBACK_COMPONENT_CHECKING','PLAYBACK_COMPONENT_DOWNLOADING','PLAYBACK_COMPONENT_AVAILABLE','PLAYBACK_STATE_RECOVERED']);
const FAILURE_CODES = new Set(['PLAYBACK_RUNTIME_UNAVAILABLE','PLAYBACK_ARGUMENT_INVALID','PLAYBACK_COMPONENT_FAILED','PLAYBACK_COMPONENT_TIMEOUT','PLAYBACK_STATE_INVALID','PLAYBACK_STATE_FAILED']);
function trustedResource(value) {
  try {
    const u = new URL(value);
    if (!['https:','wss:'].includes(u.protocol) || u.username || u.password || u.port) return false;
    if (u.origin === VIDAA_SDK_ORIGIN) return true;
    return TRUSTED_SUFFIXES.some(domain => u.hostname === domain || u.hostname.endsWith(`.${domain}`));
  } catch { return false; }
}
function trustedNavigation(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
    if (u.hostname === 'api-partner.spotify.com') return u.pathname === '/tvapp' && u.search === '?platform=vidaa';
    // The provider's own version-switch flow may navigate to its VIDAA index.
    return u.hostname === 'tv.scdn.co' && /^\/vidaa\/(?:[A-Za-z0-9._-]+\/)*index\.html$/.test(u.pathname);
  } catch { return false; }
}
function classifyConsole(level, message) {
  const text = typeof message === 'string' ? message.slice(0,8192) : '';
  for (const code of ['EME_API_NOT_SUPPORTED','EME_NO_SUPPORTED_KEYSYSTEM','EME_MEDIA_KEYS_NOT_SUPPORTED']) if (text.includes(code)) return code;
  return level === 'error' || level === 3 ? 'CONSOLE_ERROR' : level === 'warning' || level === 2 ? 'CONSOLE_WARNING' : 'CONSOLE_INFO';
}
function logicalViewport(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 9 || width > 32768 || height > 32768) throw new Error('VIEWPORT_INVALID');
  // The actual TV stylesheet has a dedicated1280px breakpoint. Keep CSS layout
  // at1280x720, then fit that whole frame rather than exposing arbitrary widths.
  // Whole16:9 pixel units prevent rounding from producing a1281px CSS viewport
  // and accidentally selecting the provider's larger-font media-query branch.
  const units = Math.floor(Math.min(width/16,height/9));
  const viewWidth = units*16, viewHeight = units*9;
  return { bounds: { x:Math.floor((width-viewWidth)/2), y:Math.floor((height-viewHeight)/2), width:viewWidth, height:viewHeight }, zoomFactor:units/80 };
}
function initialWindowSize(workWidth,workHeight) {
  const frame=logicalViewport(Math.max(320,workWidth-32),Math.max(180,workHeight-48));
  const scale=Math.min(1,frame.zoomFactor);
  return {width:Math.max(320,Math.floor(1280*scale)),height:Math.max(180,Math.floor(720*scale))};
}
function normalizePlayback(result) {
  const version = typeof result?.componentVersion === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(result.componentVersion) ? result.componentVersion : null;
  if (result?.status === 'ready' && result.code === 'PLAYBACK_READY' && result.restartRequired === false) return {status:'ready',code:'PLAYBACK_READY',restartRequired:false,componentVersion:version};
  if (result?.status === 'restart-required' && result.code === 'PLAYBACK_RESTART_REQUIRED' && result.restartRequired === true && result.exitCode === 75) return {status:'restart-required',code:'PLAYBACK_RESTART_REQUIRED',restartRequired:true,componentVersion:version,exitCode:75};
  return {status:'failed',code:FAILURE_CODES.has(result?.code) ? result.code : 'PLAYBACK_RUNTIME_UNAVAILABLE',restartRequired:false,componentVersion:version};
}
function canOpenFrontend(playback) { return playback?.status === 'ready' && playback.code === 'PLAYBACK_READY' && playback.restartRequired === false; }
function progressCode(code) { return PROGRESS_CODES.has(code) ? code : null; }
function buildPreload(template,installers,metadata) {
  let source=template;
  for (const [marker,install]of Object.entries(installers)) {
    if(typeof install!=='function'||!source.includes(`/*__${marker}__*/null`))throw new Error('PRELOAD_INVALID');
    source=source.replace(`/*__${marker}__*/null`,install.toString());
  }
  if(!source.includes('/*__METADATA__*/null'))throw new Error('PRELOAD_INVALID');
  return source.replace('/*__METADATA__*/null',JSON.stringify(metadata).replace(/</g,'\\u003c'));
}
module.exports={DEFAULT_TV_URL,SESSION_PARTITION,trustedResource,trustedNavigation,classifyConsole,logicalViewport,initialWindowSize,normalizePlayback,canOpenFrontend,progressCode,buildPreload};
