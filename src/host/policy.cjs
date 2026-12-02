'use strict';

const MAX_BOOTSTRAP = 4096;
const TRUSTED_SUFFIXES = Object.freeze(['spotify.com','scdn.co','spotifycdn.com','spotifycdn.net']);

function fixedFailure(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}
function parseBootstrap(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > MAX_BOOTSTRAP) throw fixedFailure('BOOTSTRAP_INVALID');
  const matches = [...source.matchAll(/<script>\s*location\.href\s*=\s*(['"])([^'"<>\r\n]+)\1\s*;?\s*<\/script>/g)];
  if (matches.length !== 1) throw fixedFailure('BOOTSTRAP_INVALID');
  let url;
  try { url = new URL(matches[0][2]); } catch { throw fixedFailure('BOOTSTRAP_INVALID'); }
  if (url.protocol !== 'https:' || url.hostname !== 'api-partner.spotify.com' || url.port || url.username || url.password ||
      url.pathname !== '/tvapp' || url.search !== '?platform=webos4plus' || url.hash.length < 2 || url.hash.length > 2048) {
    throw fixedFailure('BOOTSTRAP_INVALID');
  }
  // Original frontend-selection query is retained; the native bridge reports Linux.
  return url.href;
}
function classifyConsole(level, message) {
  // Match a small fixed error vocabulary; never return or store message content.
  const text = typeof message === 'string' ? message.slice(0, 8192) : '';
  if (text.includes('Client Secret was not defined')) return 'CLIENT_AUTH_MISSING';
  if (text.includes('Cannot find WebOS System on this Device')) return 'NATIVE_PLATFORM_MISSING';
  for (const code of ['EME_API_NOT_SUPPORTED', 'EME_NO_SUPPORTED_KEYSYSTEM', 'EME_MEDIA_KEYS_NOT_SUPPORTED']) {
    if (text.includes(code)) return code;
  }
  return level === 'error' || level === 3 ? 'CONSOLE_ERROR' :
    level === 'warning' || level === 2 ? 'CONSOLE_WARNING' : 'CONSOLE_INFO';
}
function classifyHttpResponse(value, status) {
  if (!Number.isInteger(status) || status < 100 || status > 599) return null;
  let u;
  try { u = new URL(value); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  let category;
  if (u.hostname === 'clienttoken.spotify.com' && u.pathname === '/v1/clienttoken') category = 'HTTP_CLIENT_TOKEN';
  if (u.hostname === 'accounts.spotify.com' && u.pathname === '/api/token') category = 'HTTP_ACCOUNT_TOKEN';
  if (u.hostname === 'accounts.spotify.com' && u.pathname === '/oauth2/device/authorize') category = 'HTTP_DEVICE_AUTHORIZE';
  if (u.hostname === 'api-partner.spotify.com' && u.pathname === '/cast-backend/v1/device-auth/') category = 'HTTP_DEVICE_AUTH';
  if (u.hostname === 'api-partner.spotify.com' && u.pathname === '/device-auth/v1/token') category = 'HTTP_DEVICE_AUTH_REFRESH';
  return category ? { category, status } : null;
}
function trustedResource(value) {
  try {
    const u = new URL(value);
    if (!['https:', 'wss:'].includes(u.protocol) || u.username || u.password || u.port) return false;
    return TRUSTED_SUFFIXES.some(domain => u.hostname === domain || u.hostname.endsWith(`.${domain}`));
  } catch { return false; }
}
function trustedNavigation(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname === 'api-partner.spotify.com' && !u.port && !u.username && !u.password &&
      u.pathname === '/tvapp' && u.search === '?platform=webos4plus';
  } catch { return false; }
}
function validateEntry(value) {
  // Reuse the same non-executing HTML parser for persisted entries.
  if (typeof value !== 'string' || value.includes("'") || value.includes('"') || value.includes('<') || value.includes('>')) throw fixedFailure('BOOTSTRAP_INVALID');
  return parseBootstrap(`<script>location.href='${value}';</script>`);
}
function logicalViewport(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width > 32768 || height > 32768) throw fixedFailure('VIEWPORT_INVALID');
  const scale = Math.min(width / 1280, height / 720);
  const viewWidth = Math.max(1, Math.floor(1280 * scale));
  const viewHeight = Math.max(1, Math.floor(720 * scale));
  return { bounds: { x: Math.floor((width-viewWidth)/2), y: Math.floor((height-viewHeight)/2), width: viewWidth, height: viewHeight }, zoomFactor: Math.min(viewWidth/1280, viewHeight/720) };
}
function buildPreload(template, installers, metadata) {
  let source = template;
  for (const [marker, install] of Object.entries(installers)) {
    if (typeof install !== 'function' || !source.includes(`/*__${marker}__*/null`)) throw fixedFailure('PRELOAD_INVALID');
    source = source.replace(`/*__${marker}__*/null`, install.toString());
  }
  if (!source.includes('/*__METADATA__*/null')) throw fixedFailure('PRELOAD_INVALID');
  return source.replace('/*__METADATA__*/null', JSON.stringify(metadata).replace(/</g,'\\u003c'));
}
module.exports = { MAX_BOOTSTRAP, parseBootstrap, validateEntry, classifyConsole, classifyHttpResponse, trustedResource, trustedNavigation, logicalViewport, buildPreload };
