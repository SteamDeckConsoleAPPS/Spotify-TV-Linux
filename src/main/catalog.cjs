'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const REDIRECT_URI = 'http://127.0.0.1:43829/callback';
const SCOPES = Object.freeze(['playlist-read-private', 'playlist-read-collaborative', 'user-read-playback-state', 'user-modify-playback-state']);
const API = 'https://api.spotify.com/v1';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const MAX_BODY_BYTES = 1024 * 1024;
const CLIENT_ID = /^[a-fA-F0-9]{32}$/;
const ID = /^[A-Za-z0-9]{22}$/;
const TOKEN = /^[\x21-\x7e]{1,8192}$/;
const MESSAGES = Object.freeze({
  NEEDS_SETUP: 'Set a Spotify Web API Client ID before connecting the catalog.',
  AUTH_REQUIRED: 'Connect your Spotify account to use the catalog.',
  AUTH_LISTENER_UNAVAILABLE: 'The local sign-in callback could not start.',
  AUTH_BROWSER_UNAVAILABLE: 'The Spotify sign-in page could not open.',
  AUTH_CANCELLED: 'Spotify sign-in was cancelled.',
  AUTH_TIMEOUT: 'Spotify sign-in timed out. Connect again to retry.',
  AUTH_FAILED: 'Spotify did not complete sign-in.',
  TOKEN_STORAGE_UNAVAILABLE: 'The private Spotify sign-in store is unavailable.',
  NETWORK_UNAVAILABLE: 'Spotify could not be reached. Try again.',
  RESPONSE_INVALID: 'Spotify returned an unsupported response.',
  ACCESS_DENIED: 'Spotify did not allow this operation. Check the app permissions and account access.',
  RATE_LIMITED: 'Spotify is temporarily limiting requests. Try again shortly.',
  API_UNAVAILABLE: 'Spotify could not complete this operation.',
  DEVICE_UNAVAILABLE: 'No usable Spotify playback device is active.',
  SCOPE_REQUIRED: 'Reconnect Spotify to grant permission for this operation.',
  INVALID_QUERY: 'Enter a search of 1 to 200 characters.',
  INVALID_URI: 'Select a supported Spotify track, episode, album, artist or playlist.',
  INVALID_DEVICE: 'The Spotify playback device is invalid.',
  CLOSED: 'The Spotify catalog is closed.'
});

class CatalogError extends Error {}
function failure(code) {
  const selected = Object.hasOwn(MESSAGES, code) ? code : 'API_UNAVAILABLE';
  return Object.assign(new CatalogError(MESSAGES[selected]), { code: selected });
}
function validToken(value) { return typeof value === 'string' && TOKEN.test(value); }
function text(value, maximum = 300) {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maximum) : '';
}
function image(value) {
  if (!Array.isArray(value)) return '';
  for (const candidate of value.slice(0, 10)) {
    try {
      const url = new URL(candidate?.url);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.port && url.href.length <= 2048 &&
          (url.hostname === 'i.scdn.co' || url.hostname.endsWith('.scdn.co') || url.hostname.endsWith('.spotifycdn.com'))) return url.href;
    } catch {}
  }
  return '';
}
function item(value, expectedType) {
  if (!value || typeof value !== 'object' || value.type !== expectedType || typeof value.id !== 'string' || !ID.test(value.id)) return null;
  const name = text(value.name);
  if (!name) return null;
  return {
    id: value.id, type: expectedType, name,
    artists: Array.isArray(value.artists) ? value.artists.slice(0, 10).map(artist => text(artist?.name, 160)).filter(Boolean) : [],
    image: image(value.images || value.album?.images), uri: `spotify:${expectedType}:${value.id}`
  };
}
function items(values, type, maximum) {
  return Array.isArray(values) ? values.slice(0, maximum).map(value => item(value, type)).filter(Boolean) : [];
}
function validRecord(value, clientId) {
  if (!value || typeof value !== 'object' || value.clientId !== clientId || !validToken(value.accessToken) ||
      value.refreshToken !== undefined && !validToken(value.refreshToken) || !Number.isSafeInteger(value.expiresAt) || value.expiresAt < 0 ||
      value.expiresAt > Date.now() + 2 * 86400000) return null;
  return { clientId, accessToken: value.accessToken, ...(value.refreshToken ? { refreshToken: value.refreshToken } : {}),
    expiresAt: value.expiresAt, scope: text(value.scope, 2048) };
}
function listenDefault(handler, options) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.headersTimeout = 10000; server.requestTimeout = 10000; server.keepAliveTimeout = 1000; server.maxHeadersCount = 20;
    server.once('error', () => { server.close(); reject(failure('AUTH_LISTENER_UNAVAILABLE')); });
    server.listen(options.port, options.host, () => resolve(server));
  });
}
function reply(response, code, message) {
  if (response.writableEnded || response.destroyed) return;
  response.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
  response.end(message);
}
async function readJson(response) {
  const size = Number(response.headers?.get?.('content-length'));
  if (size > MAX_BODY_BYTES) throw failure('RESPONSE_INVALID');
  let bytes;
  if (response.body?.getReader) {
    const reader = response.body.getReader(), chunks = []; let length = 0;
    try {
      while (true) {
        const part = await reader.read(); if (part.done) break;
        length += part.value.byteLength;
        if (length > MAX_BODY_BYTES) { await reader.cancel(); throw failure('RESPONSE_INVALID'); }
        chunks.push(Buffer.from(part.value));
      }
      bytes = Buffer.concat(chunks, length);
    } finally { reader.releaseLock(); }
  } else {
    const value = await response.text();
    if (Buffer.byteLength(value) > MAX_BODY_BYTES) throw failure('RESPONSE_INVALID');
    bytes = Buffer.from(value);
  }
  try { return JSON.parse(bytes.toString('utf8')); } catch { throw failure('RESPONSE_INVALID'); }
}

class Catalog extends EventEmitter {
  constructor({ clientId, store, fetch = globalThis.fetch, openExternal, listen = listenDefault } = {}) {
    super();
    this.clientId = typeof clientId === 'string' && CLIENT_ID.test(clientId) ? clientId : null;
    this.store = store; this.fetch = fetch; this.openExternal = openExternal; this.listen = listen;
    this.tokens = null; this.pending = null; this.closed = false; this.requests = new Set(); this.refreshing = null;
    this.state = this.clientId ? 'signed-out' : 'needs-setup'; this.code = this.clientId ? undefined : 'NEEDS_SETUP';
    this.loaded = this._load();
  }
  status() {
    const scope = new Set(this.tokens?.scope.split(/\s+/).filter(Boolean));
    return { status: this.state, ...(this.code ? { code: this.code } : {}), redirectUri: REDIRECT_URI,
      capabilities: { search: this.state === 'ready', playlists: this.state === 'ready' && scope.has('playlist-read-private'),
        play: this.state === 'ready' && scope.has('user-modify-playback-state') } };
  }
  _state(status, code) { this.state = status; this.code = code; this.emit('status', this.status()); }
  _open() { if (this.closed) throw failure('CLOSED'); }
  async _load() {
    if (!this.clientId) return;
    if (!this.store || typeof this.store.load !== 'function' || typeof this.store.save !== 'function') { this._state('error', 'TOKEN_STORAGE_UNAVAILABLE'); return; }
    try {
      const record = validRecord(await this.store.load(), this.clientId);
      if (this.closed) return;
      this.tokens = record;
      this._state(record && (record.refreshToken || record.expiresAt > Date.now()) ? 'ready' : 'signed-out');
    } catch { if (!this.closed) this._state('error', 'TOKEN_STORAGE_UNAVAILABLE'); }
  }
  async _save(record) {
    this._open();
    try { await this.store.save(record); } catch { throw failure('TOKEN_STORAGE_UNAVAILABLE'); }
    this._open(); this.tokens = record;
  }
  async _invalidate() {
    this.tokens = null;
    try { await this.store.save(null); } catch {}
    if (!this.closed) this._state('signed-out', 'AUTH_REQUIRED');
  }
  async _fetch(url, options = {}, consume = value => value) {
    this._open();
    const controller = new AbortController(); this.requests.add(controller);
    const timer = setTimeout(() => controller.abort(), 10000); timer.unref?.();
    try { return await consume(await this.fetch(url, { ...options, signal: controller.signal, redirect: 'error' })); }
    catch (error) { if (error instanceof CatalogError) throw error; throw failure(this.closed ? 'CLOSED' : 'NETWORK_UNAVAILABLE'); }
    finally { clearTimeout(timer); this.requests.delete(controller); }
  }
  _finishLogin(pending) {
    if (this.pending !== pending) return;
    this.pending = null; clearTimeout(pending.timer);
    try { pending.server?.close(); } catch {}
  }
  async beginLogin() {
    await this.loaded; this._open();
    if (!this.clientId) return this.status();
    if (this.state === 'error' && this.code === 'TOKEN_STORAGE_UNAVAILABLE') throw failure(this.code);
    if (this.pending) return this.status();
    const pending = { state: crypto.randomBytes(32).toString('base64url'), verifier: crypto.randomBytes(64).toString('base64url'),
      server: null, timer: null, consumed: false };
    this.pending = pending; this._state('authorizing');
    try {
      pending.server = await this.listen((request, response) => { void this._callback(pending, request, response); }, { host: '127.0.0.1', port: 43829 });
      if (this.closed || this.pending !== pending) { try { pending.server?.close(); } catch {} throw failure('CLOSED'); }
      pending.timer = setTimeout(() => { this._finishLogin(pending); if (!this.closed) this._state('signed-out', 'AUTH_TIMEOUT'); }, 180000);
      pending.timer.unref?.();
      const url = new URL('https://accounts.spotify.com/authorize');
      url.search = new URLSearchParams({ client_id: this.clientId, response_type: 'code', redirect_uri: REDIRECT_URI,
        code_challenge_method: 'S256', code_challenge: crypto.createHash('sha256').update(pending.verifier).digest('base64url'),
        state: pending.state, scope: SCOPES.join(' ') }).toString();
      try { if (typeof this.openExternal !== 'function') throw new Error(); await this.openExternal(url.href); }
      catch { throw failure('AUTH_BROWSER_UNAVAILABLE'); }
      return this.status();
    } catch (error) {
      this._finishLogin(pending);
      const code = error?.code === 'AUTH_BROWSER_UNAVAILABLE' ? error.code : this.closed ? 'CLOSED' : 'AUTH_LISTENER_UNAVAILABLE';
      if (!this.closed) this._state('error', code);
      throw failure(code);
    }
  }
  async _callback(pending, request, response) {
    let url;
    try {
      if (request.method !== 'GET' || typeof request.url !== 'string' || request.url.length > 8192 || request.headers?.host !== '127.0.0.1:43829') throw new Error();
      url = new URL(request.url, REDIRECT_URI);
      if (url.origin !== new URL(REDIRECT_URI).origin || url.pathname !== '/callback') throw new Error();
    } catch { reply(response, 404, 'Not found.'); return; }
    if (this.closed || this.pending !== pending || pending.consumed) { reply(response, 409, 'This sign-in attempt is no longer active.'); return; }
    const received = url.searchParams.get('state');
    if (url.searchParams.getAll('state').length !== 1 || typeof received !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(received) ||
        !crypto.timingSafeEqual(Buffer.from(received), Buffer.from(pending.state))) { reply(response, 400, 'The sign-in state did not match. Return to the application.'); return; }
    pending.consumed = true;
    if (url.searchParams.has('error')) {
      reply(response, 400, 'Spotify sign-in was not completed. Return to the application.');
      this._finishLogin(pending); this._state('signed-out', 'AUTH_CANCELLED'); return;
    }
    const code = url.searchParams.get('code');
    if (url.searchParams.getAll('code').length !== 1 || !code || code.length > 2048 || /[\x00-\x20\x7f]/.test(code)) {
      reply(response, 400, 'Spotify sign-in was not completed. Return to the application.');
      this._finishLogin(pending); this._state('signed-out', 'AUTH_FAILED'); return;
    }
    try {
      const token = await this._token(new URLSearchParams({ client_id: this.clientId, grant_type: 'authorization_code',
        redirect_uri: REDIRECT_URI, code_verifier: pending.verifier, code }));
      if (this.pending !== pending || this.closed) throw failure('CLOSED');
      await this._save(token);
      reply(response, 200, 'Spotify TV sign-in is complete. You can return to the application.');
      this._finishLogin(pending); this._state('ready');
    } catch (error) {
      reply(response, 400, 'Spotify sign-in could not finish. Return to the application and retry.');
      this._finishLogin(pending);
      if (!this.closed) this._state('error', error?.code === 'TOKEN_STORAGE_UNAVAILABLE' ? error.code : 'AUTH_FAILED');
    }
  }
  async _token(parameters) {
    const value = await this._fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: parameters.toString() }, async response => {
      if (response.status !== 200) { try { await response.body?.cancel?.(); } catch {} throw failure('AUTH_REQUIRED'); }
      return readJson(response);
    });
    if (!value || typeof value !== 'object' || !validToken(value.access_token) || String(value.token_type).toLowerCase() !== 'bearer' ||
        !Number.isInteger(value.expires_in) || value.expires_in < 1 || value.expires_in > 86400 ||
        value.refresh_token !== undefined && !validToken(value.refresh_token)) throw failure('RESPONSE_INVALID');
    const refreshing = parameters.get('grant_type') === 'refresh_token';
    return { clientId: this.clientId, accessToken: value.access_token, expiresAt: Date.now() + value.expires_in * 1000,
      ...(value.refresh_token || refreshing && this.tokens?.refreshToken ? { refreshToken: value.refresh_token || this.tokens.refreshToken } : {}),
      scope: typeof value.scope === 'string' ? text(value.scope, 2048) : refreshing ? this.tokens?.scope || '' : SCOPES.join(' ') };
  }
  async _refresh() {
    if (this.refreshing) return this.refreshing;
    if (!this.tokens?.refreshToken) { await this._invalidate(); throw failure('AUTH_REQUIRED'); }
    this.refreshing = (async () => {
      try {
        const token = await this._token(new URLSearchParams({ client_id: this.clientId, grant_type: 'refresh_token', refresh_token: this.tokens.refreshToken }));
        await this._save(token); this._state('ready'); return token.accessToken;
      } catch (error) {
        if (error?.code === 'AUTH_REQUIRED') await this._invalidate();
        throw error;
      } finally { this.refreshing = null; }
    })();
    return this.refreshing;
  }
  async _access() {
    await this.loaded; this._open();
    if (!this.clientId) throw failure('NEEDS_SETUP');
    if (!this.tokens) throw failure(this.code === 'TOKEN_STORAGE_UNAVAILABLE' ? this.code : 'AUTH_REQUIRED');
    if (this.tokens.expiresAt <= Date.now() + 30000) return this._refresh();
    return this.tokens.accessToken;
  }
  async _request(route, { method = 'GET', body, scope } = {}, retried = false) {
    const token = await this._access();
    if (scope && !this.tokens.scope.split(/\s+/).includes(scope)) throw failure('SCOPE_REQUIRED');
    const response = await this._fetch(API + route, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }, async value => {
      const data = value.status === 200 ? await readJson(value) : null;
      if (value.status !== 200) try { await value.body?.cancel?.(); } catch {}
      return { status: value.status, headers: value.headers, data };
    });
    if (response.status === 401) {
      if (retried) { await this._invalidate(); throw failure('AUTH_REQUIRED'); }
      await this._refresh(); return this._request(route, { method, body, scope }, true);
    }
    if (response.status === 403) throw failure('ACCESS_DENIED');
    if (response.status === 404) throw failure(route.startsWith('/me/player/') ? 'DEVICE_UNAVAILABLE' : 'API_UNAVAILABLE');
    if (response.status === 429) {
      const error = failure('RATE_LIMITED'), seconds = Number(response.headers?.get?.('retry-after'));
      if (Number.isFinite(seconds) && seconds >= 0) error.retryAfterMs = Math.min(60000, Math.round(seconds * 1000));
      throw error;
    }
    if (response.status === 204) return null;
    if (response.status !== 200) throw failure('API_UNAVAILABLE');
    return response.data;
  }
  async search(query) {
    if (typeof query !== 'string' || query.trim().length < 1 || query.trim().length > 200 || /[\x00-\x1f\x7f]/.test(query)) throw failure('INVALID_QUERY');
    const response = await this._request('/search?' + new URLSearchParams({ q: query.trim(), type: 'track,album,playlist,artist', limit: '5' }));
    return { tracks: items(response?.tracks?.items, 'track', 5), albums: items(response?.albums?.items, 'album', 5),
      playlists: items(response?.playlists?.items, 'playlist', 5), artists: items(response?.artists?.items, 'artist', 5) };
  }
  async playlists() {
    const response = await this._request('/me/playlists?limit=20', { scope: 'playlist-read-private' });
    return items(response?.items, 'playlist', 20);
  }
  async play(uri, deviceId) {
    const match = typeof uri === 'string' && /^spotify:(track|episode|album|artist|playlist):([A-Za-z0-9]{22})$/.exec(uri);
    if (!match) throw failure('INVALID_URI');
    if (deviceId !== undefined && deviceId !== null && (typeof deviceId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(deviceId))) throw failure('INVALID_DEVICE');
    await this._request('/me/player/play' + (deviceId ? '?' + new URLSearchParams({ device_id: deviceId }) : ''), {
      method: 'PUT', scope: 'user-modify-playback-state', body: ['track', 'episode'].includes(match[1]) ? { uris: [uri] } : { context_uri: uri }
    });
    return { ok: true };
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.pending) this._finishLogin(this.pending);
    for (const controller of this.requests) controller.abort();
    this.requests.clear(); this.tokens = null; this._state('error', 'CLOSED'); this.removeAllListeners();
  }
}

module.exports = { Catalog, REDIRECT_URI, SCOPES };
