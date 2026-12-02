'use strict';

const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn: defaultSpawn } = require('node:child_process');

// Protocol: https://developer.spotify.com/documentation/soloist/reference/websocket-api
// CLI: https://developer.spotify.com/documentation/soloist/reference/command-line
const MAX_TIME = 7 * 24 * 60 * 60 * 1000;
const MAX_FRAME = 512 * 1024, MAX_BUFFERED = 64 * 1024, STATE_TTL = 30000;
const ACTIONS = new Set(['play-pause', 'previous', 'next', 'seek', 'volume', 'shuffle', 'repeat', 'play-uri', 'queue']);
const PLAYER_ACTIONS = ['play', 'pause', 'seek', 'skip_next', 'skip_prev', 'add_to_queue', 'shuffle', 'set_repeat'];
const CAP_NAMES = ['playPause', 'previous', 'next', 'seek', 'volume', 'shuffle', 'repeat', 'playUri', 'queue'];
const own = (value, key) => value && typeof value === 'object' && Object.hasOwn(value, key);
const number = value => typeof value === 'number' && Number.isFinite(value);
const time = value => number(value) && value >= 0 ? Math.min(MAX_TIME, Math.floor(value)) : 0;
const text = (value, limit = 256) => typeof value === 'string'
  ? Array.from(value.slice(0, 4096).replace(/[\x00-\x1f\x7f]/g, ' ')).slice(0, limit).join('').trim() : '';
const uri = value => typeof value === 'string' && /^spotify:(?:track|album|playlist|artist|episode|show):[A-Za-z0-9]{22}$/.test(value);
const failure = code => Object.assign(new Error(code), { code });

function empty(deviceName, status = 'not-running', errorCode = null) {
  return { backend: 'soloist', status, title: '', artists: [], album: '', artUrl: '', durationMs: 0,
    positionMs: 0, playing: false, volume: 0, shuffle: false, repeat: 'off',
    capabilities: Object.fromEntries(CAP_NAMES.map(name => [name, false])), queue: [], deviceName, errorCode };
}
function artwork(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'i.scdn.co' && !url.username && !url.password &&
      !url.port && !url.search && !url.hash && /^\/image\/[a-zA-Z0-9]{16,128}$/.test(url.pathname) ? url.href : '';
  } catch { return ''; }
}
function entity(value) {
  const d = value?.decorations, parent = d?.parent?.entity?.decorations;
  const covers = Array.isArray(d?.visual_identity?.cover) ? d.visual_identity.cover.slice(0, 8) : [];
  let artUrl = '';
  for (const size of ['xlarge', 'large', 'default', 'small']) {
    for (const cover of covers) if (cover?.size === size && artwork(cover.url)) { artUrl = artwork(cover.url); break; }
    if (artUrl) break;
  }
  return { uri: uri(value?.uri) ? value.uri : '', title: text(d?.identity?.name),
    artists: Array.isArray(d?.creators) ? d.creators.slice(0, 16).map(item => text(item?.entity?.decorations?.identity?.name, 128)).filter(Boolean) : [],
    album: text(parent?.identity?.name), artUrl, durationMs: time(d?.playback?.duration_ms) };
}
function privateDirectory(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) throw failure('SOLOIST_STORAGE_INVALID');
  fs.mkdirSync(value, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(value);
  if (!st.isDirectory() || st.isSymbolicLink() || st.uid !== process.getuid() || (st.mode & 0o077) ||
      fs.realpathSync(value) !== path.resolve(value)) throw failure('SOLOIST_STORAGE_INVALID');
  return path.resolve(value);
}
function discoveryFile(directory, name, maximum) {
  let fd;
  try {
    fd = fs.openSync(path.join(directory, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || st.nlink !== 1 || (st.mode & 0o022) || st.size < 1 || st.size > maximum)
      throw failure('SOLOIST_DISCOVERY_INVALID');
    const bytes = Buffer.alloc(maximum + 1), count = fs.readSync(fd, bytes, 0, bytes.length, 0);
    if (count > maximum) throw failure('SOLOIST_DISCOVERY_INVALID');
    return bytes.subarray(0, count).toString('utf8').trim();
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function validRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) return false;
  for (const key of Object.keys(request)) {
    const d = Object.getOwnPropertyDescriptor(request, key);
    if (!['action', 'positionMs', 'volume', 'uri'].includes(key) || !d || !Object.hasOwn(d, 'value')) return false;
  }
  const action = Object.getOwnPropertyDescriptor(request, 'action');
  return action && ACTIONS.has(action.value);
}
function listen(socket, type, callback) {
  if (typeof socket.addEventListener === 'function') socket.addEventListener(type, callback);
  else socket.on(type, callback);
}

class SoloistBackend extends EventEmitter {
  #config; #spawn; #WebSocket; #child = null; #socket = null; #epoch = 0;
  #closed = false; #starting = null; #timer = null; #wake = null;
  #state; #loggedIn = false; #actions = new Set(); #lastState = 0;
  #playbackStatus = 'idle';
  #lastRefresh = 0; #lastPublished = ''; #anchor = null; #hasVolume = false;

  constructor({ binary, apiKey, dataDir, cacheDir, deviceName = 'Steam Deck', spawn = defaultSpawn,
    WebSocket = globalThis.WebSocket } = {}) {
    super();
    this.#config = { binary, apiKey, dataDir, cacheDir, deviceName: text(deviceName, 80) || 'Steam Deck' };
    this.#spawn = spawn; this.#WebSocket = WebSocket;
    this.#state = empty(this.#config.deviceName, 'needs-setup');
  }
  get state() {
    const state = { ...this.#state, artists: [...this.#state.artists], capabilities: { ...this.#state.capabilities },
      queue: this.#state.queue.map(item => ({ ...item, artists: [...item.artists] })) };
    if (state.status === 'ready' && Date.now() - this.#lastState > STATE_TTL) {
      state.status = 'error'; state.errorCode = 'SOLOIST_STATE_STALE'; state.playing = false;
      state.capabilities = Object.fromEntries(CAP_NAMES.map(name => [name, false]));
    } else if (state.playing && this.#anchor) {
      const advance = Math.max(0, Math.min(STATE_TTL, Date.now() - this.#anchor.timestamp)) * this.#anchor.speed;
      state.positionMs = Math.floor(this.#anchor.position + advance);
      if (state.durationMs) state.positionMs = Math.min(state.positionMs, state.durationMs);
    }
    return state;
  }
  #publish() {
    const state = this.state, signature = JSON.stringify(state);
    if (signature !== this.#lastPublished) { this.#lastPublished = signature; this.emit('state', state); }
    return state;
  }
  #stopTransport() {
    ++this.#epoch;
    clearInterval(this.#timer); this.#timer = null;
    if (this.#wake) { this.#wake(); this.#wake = null; }
    const socket = this.#socket; this.#socket = null;
    try { socket?.close(); } catch { }
    const child = this.#child; this.#child = null;
    if (child) {
      try { child.kill('SIGTERM'); } catch { }
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) try { child.kill('SIGKILL'); } catch { }
      }, 1000);
      timer.unref?.();
    }
    this.#loggedIn = false; this.#actions.clear(); this.#anchor = null; this.#hasVolume = false; this.#playbackStatus = 'idle';
  }
  #fail(code, status = 'error') {
    this.#state = empty(this.#config.deviceName, status, code); this.#stopTransport(); return this.#publish();
  }
  async start() {
    if (this.#starting) return this.#starting;
    if (this.#closed || this.#child) return this.state;
    this.#starting = this.#start();
    try { return await this.#starting; } finally { this.#starting = null; }
  }
  async #start() {
    const c = this.#config;
    if (typeof c.apiKey !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(c.apiKey) || typeof c.binary !== 'string')
      return this.#fail('SOLOIST_SETUP_REQUIRED', 'needs-setup');
    if (typeof this.#WebSocket !== 'function') return this.#fail('SOLOIST_WEBSOCKET_UNAVAILABLE', 'needs-setup');
    try {
      if (!path.isAbsolute(c.binary) || c.binary.includes('\0')) throw failure('SOLOIST_BINARY_INVALID');
      const st = fs.lstatSync(c.binary);
      if (!st.isFile() || st.isSymbolicLink() || st.uid !== process.getuid() || !(st.mode & 0o100) ||
          (st.mode & 0o022) || fs.realpathSync(c.binary) !== path.resolve(c.binary)) throw failure('SOLOIST_BINARY_INVALID');
    } catch { return this.#fail('SOLOIST_BINARY_INVALID', 'needs-setup'); }
    let dataDir, cacheDir;
    try {
      dataDir = privateDirectory(c.dataDir); cacheDir = privateDirectory(c.cacheDir);
      for (const name of ['ws.addr', 'ws.port']) {
        try { fs.lstatSync(path.join(dataDir, name)); throw failure('SOLOIST_DISCOVERY_EXISTS'); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    } catch (error) { return this.#fail(error.code === 'SOLOIST_DISCOVERY_EXISTS' ? error.code : 'SOLOIST_STORAGE_INVALID'); }
    const epoch = ++this.#epoch;
    const env = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: os.homedir() };
    for (const key of ['LANG', 'LC_ALL', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'PULSE_SERVER', 'PIPEWIRE_REMOTE', 'PIPEWIRE_RUNTIME_DIR'])
      if (typeof process.env[key] === 'string' && process.env[key].length <= 4096 && !process.env[key].includes('\0')) env[key] = process.env[key];
    let child;
    try {
      child = this.#spawn(c.binary, ['--device-name', c.deviceName, '--api-key', c.apiKey,
        '--data-dir', dataDir, '--cache-dir', cacheDir, '--ws', '127.0.0.1:0'],
      { shell: false, detached: false, stdio: ['ignore', 'ignore', 'ignore'], env });
      this.#child = child;
      child.once('error', () => { if (!this.#closed && epoch === this.#epoch) this.#fail('SOLOIST_START_FAILED'); });
      child.once('exit', (code, signal) => {
        if (this.#closed || epoch !== this.#epoch) return;
        this.#fail(code === 10 ? 'SOLOIST_BUILD_EXPIRED' : code === 0 && !signal ? 'SOLOIST_STOPPED' : 'SOLOIST_PROCESS_FAILED',
          code === 10 ? 'needs-setup' : code === 0 && !signal ? 'not-running' : 'error');
      });
    } catch { return this.#fail('SOLOIST_START_FAILED'); }
    const deadline = Date.now() + 8000;
    while (!this.#closed && epoch === this.#epoch && Date.now() < deadline) {
      try {
        const address = discoveryFile(dataDir, 'ws.addr', 64), port = discoveryFile(dataDir, 'ws.port', 8);
        if (address !== '127.0.0.1' || !/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) throw failure('SOLOIST_DISCOVERY_INVALID');
        return await this.#connect(`ws://127.0.0.1:${Number(port)}`, epoch);
      } catch (error) {
        if (error.code !== 'ENOENT') return epoch === this.#epoch ? this.#fail('SOLOIST_DISCOVERY_INVALID') : this.state;
      }
      await new Promise(resolve => {
        const timer = setTimeout(() => { this.#wake = null; resolve(); }, 100);
        this.#wake = () => { clearTimeout(timer); resolve(); };
      });
    }
    return this.#closed || epoch !== this.#epoch ? this.state : this.#fail('SOLOIST_DISCOVERY_TIMEOUT');
  }
  #connect(address, epoch) {
    return new Promise(resolve => {
      let socket, settled = false;
      const complete = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(this.state); } };
      const timer = setTimeout(() => { if (epoch === this.#epoch) this.#fail('SOLOIST_CONNECT_TIMEOUT'); complete(); }, 3000);
      try { socket = new this.#WebSocket(address); this.#socket = socket; }
      catch { this.#fail('SOLOIST_CONNECT_FAILED'); complete(); return; }
      const current = () => !this.#closed && epoch === this.#epoch && this.#socket === socket;
      listen(socket, 'open', () => {
        if (!current()) { complete(); return; }
        this.#state = empty(this.#config.deviceName, 'pairing'); this.#publish();
        this.#send([{ command: 'get_auth_state' }]);
        this.#timer = setInterval(() => { if (current()) { this.refresh(); this.#publish(); } }, 1000);
        this.#timer.unref?.(); complete();
      });
      listen(socket, 'message', event => { if (current()) this.#message(event?.data === undefined ? event : event.data); });
      listen(socket, 'error', () => { if (current()) this.#fail('SOLOIST_CONNECT_FAILED'); complete(); });
      listen(socket, 'close', () => { if (current()) this.#fail('SOLOIST_DISCONNECTED', 'not-running'); complete(); });
    });
  }
  #send(messages) {
    const socket = this.#socket;
    if (!socket || socket.readyState !== 1) return false;
    const frames = messages.map(message => JSON.stringify({ type: 'command', ...message }));
    const bytes = frames.reduce((sum, frame) => sum + Buffer.byteLength(frame), 0);
    if (!number(socket.bufferedAmount) || socket.bufferedAmount + bytes > MAX_BUFFERED || bytes > 4096) return false;
    try { for (const frame of frames) socket.send(frame); return true; } catch { return false; }
  }
  #capabilities() {
    const ready = this.#loggedIn, a = this.#actions;
    return { playPause: ready && a.has(['playing','buffering'].includes(this.#playbackStatus) ? 'pause' : 'play'),
      previous: ready && a.has('skip_prev'), next: ready && a.has('skip_next'), seek: ready && a.has('seek'),
      volume: ready && this.#hasVolume, shuffle: ready && a.has('shuffle'), repeat: ready && a.has('set_repeat'),
      playUri: ready, queue: ready };
  }
  #position(value) {
    if (!value || !number(value.position_ms) || value.position_ms < 0 || !number(value.timestamp_ms) ||
        !number(value.speed) || value.speed < 0 || value.speed > 4) return;
    this.#state.positionMs = time(value.position_ms);
    this.#anchor = { position: this.#state.positionMs,
      timestamp: Math.max(Date.now() - STATE_TTL, Math.min(Date.now(), value.timestamp_ms)), speed: value.speed };
  }
  #options(value) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.shuffle === 'boolean') this.#state.shuffle = value.shuffle;
    if (['off', 'context', 'track'].includes(value.repeat)) this.#state.repeat = value.repeat;
  }
  #message(data) {
    let input;
    if (typeof data === 'string') { if (Buffer.byteLength(data) > MAX_FRAME) { this.#fail('SOLOIST_PROTOCOL_LIMIT'); return; } input = data; }
    else if (Buffer.isBuffer(data) && data.length <= MAX_FRAME) input = data.toString('utf8');
    else { this.#fail('SOLOIST_PROTOCOL_LIMIT'); return; }
    let event;
    try { event = JSON.parse(input); } catch { this.#fail('SOLOIST_PROTOCOL_INVALID'); return; }
    if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.type !== 'string') return;
    if (event.type === 'auth_state') {
      if (typeof event.logged_in !== 'boolean') return;
      if (event.logged_in && this.#loggedIn) {
        if (text(event.device_name, 80)) this.#state.deviceName = text(event.device_name, 80);
        this.#publish(); return;
      }
      this.#loggedIn = event.logged_in; this.#actions.clear(); this.#anchor = null;
      this.#playbackStatus = 'idle';
      this.#state = empty(text(event.device_name, 80) || this.#config.deviceName, event.logged_in ? 'ready' : 'pairing');
      this.#hasVolume = false; this.#lastState = Date.now();
      if (event.logged_in) this.#send([{command:'get_state'}, {command:'get_queue',limit:80}]);
      this.#publish(); return;
    }
    if (!this.#loggedIn) return;
    if (event.type === 'playback_state') {
      if (!['idle', 'playing', 'paused', 'buffering'].includes(event.status)) return;
      const item = entity(event.item);
      Object.assign(this.#state, { title:item.title, artists:item.artists, album:item.album, artUrl:item.artUrl, durationMs:item.durationMs });
      this.#anchor = null; this.#state.positionMs = 0;
      this.#playbackStatus = event.status;
      this.#state.playing = event.status === 'playing'; this.#position(event.position); this.#options(event.options);
      this.#hasVolume = number(event.volume) && event.volume >= 0 && event.volume <= 100;
      if (this.#hasVolume) this.#state.volume = event.volume / 100;
      this.#actions = new Set(PLAYER_ACTIONS.filter(name => own(event.available_actions, name) &&
        event.available_actions[name] && typeof event.available_actions[name] === 'object' && !Array.isArray(event.available_actions[name])));
      this.#state.status = 'ready'; this.#state.errorCode = null; this.#lastState = Date.now();
    } else if (event.type === 'track_changed') {
      const item = entity(event.item);
      Object.assign(this.#state, {title:item.title,artists:item.artists,album:item.album,artUrl:item.artUrl,durationMs:item.durationMs,positionMs:0});
      this.#anchor = null; this.#actions.clear(); this.#send([{command:'get_state'}]);
    } else if (event.type === 'playback_changed') {
      if (!['idle', 'playing', 'paused', 'buffering'].includes(event.status)) return;
      const position = this.state.positionMs;
      this.#playbackStatus = event.status;
      this.#state.playing = event.status === 'playing';
      if (!this.#state.playing) { this.#state.positionMs = position; this.#anchor = null; }
      this.#actions.clear(); this.#send([{command:'get_state'}]);
    } else if (event.type === 'position_sync') this.#position(event.position);
    else if (event.type === 'volume_changed' && number(event.volume) && event.volume >= 0 && event.volume <= 100) {
      this.#state.volume = event.volume / 100; this.#hasVolume = true;
    } else if (event.type === 'options_changed') this.#options(event.options);
    else if (event.type === 'device_changed') { if (text(event.device_name, 80)) this.#state.deviceName = text(event.device_name, 80); }
    else if (event.type === 'queue_changed' && Array.isArray(event.upcoming)) this.#state.queue = event.upcoming.slice(0,80).map(entry => entity(entry?.item));
    else if (event.type === 'error') this.#state.errorCode = 'SOLOIST_COMMAND_REJECTED';
    else return;
    this.#state.capabilities = this.#capabilities(); this.#publish();
  }
  async refresh() {
    if (this.#closed) return this.state;
    if (!this.#child) return this.start();
    if (Date.now() - this.#lastRefresh >= 5000) {
      this.#lastRefresh = Date.now();
      this.#send(this.#loggedIn ? [{command:'get_auth_state'}, {command:'get_state'}, {command:'get_queue',limit:80}] : [{command:'get_auth_state'}]);
    }
    return this.#publish();
  }
  async command(request) {
    if (this.#closed) return {ok:false,code:'SOLOIST_CLOSED'};
    if (!validRequest(request)) return {ok:false,code:'COMMAND_INVALID'};
    const state = this.state, action = request.action;
    if (state.status !== 'ready' || !this.#loggedIn) return {ok:false,code:'SOLOIST_NOT_READY'};
    const capability = {'play-pause':'playPause',previous:'previous',next:'next',seek:'seek',volume:'volume',shuffle:'shuffle',repeat:'repeat','play-uri':'playUri',queue:'queue'}[action];
    if (!state.capabilities[capability]) return {ok:false,code:'COMMAND_UNAVAILABLE'};
    let messages;
    if (action === 'play-pause') messages = [{command:['playing','buffering'].includes(this.#playbackStatus)?'pause':'play'}];
    else if (action === 'previous' || action === 'next') messages = [{command:action==='previous'?'skip_prev':'skip_next'}];
    else if (action === 'seek') {
      if (!Number.isSafeInteger(request.positionMs) || request.positionMs < 0 || request.positionMs > MAX_TIME) return {ok:false,code:'COMMAND_INVALID'};
      messages = [{command:'seek',position_ms:state.durationMs?Math.min(request.positionMs,state.durationMs):request.positionMs}];
    } else if (action === 'volume') {
      if (!number(request.volume) || request.volume < 0 || request.volume > 1) return {ok:false,code:'COMMAND_INVALID'};
      messages = [{command:'set_volume',volume:Math.round(request.volume*100)}];
    } else if (action === 'shuffle') messages = [{command:'set_shuffle',enabled:!state.shuffle}];
    else if (action === 'repeat') {
      const next = {off:'context',context:'track',track:'off'}[state.repeat];
      messages = next === 'track' ? [{command:'set_repeat_context',enabled:false},{command:'set_repeat_track',enabled:true}]
        : [{command:'set_repeat_track',enabled:false},{command:'set_repeat_context',enabled:next==='context'}];
    } else if (action === 'play-uri') {
      if (!uri(request.uri)) return {ok:false,code:'COMMAND_INVALID'};
      messages = [{command:'play',uri:request.uri}];
    } else if (request.uri === undefined) messages = [{command:'get_queue',limit:80}];
    else {
      if (typeof request.uri !== 'string' || !/^spotify:track:[A-Za-z0-9]{22}$/.test(request.uri)) return {ok:false,code:'COMMAND_INVALID'};
      if (!this.#actions.has('add_to_queue')) return {ok:false,code:'COMMAND_UNAVAILABLE'};
      messages = [{command:'add_to_queue',uri:request.uri}];
    }
    return this.#send(messages) ? {ok:true} : {ok:false,code:'SOLOIST_BUSY'};
  }
  async close() {
    if (this.#closed) return;
    this.#closed = true; this.#state = empty(this.#config.deviceName); this.#stopTransport(); this.#publish();
  }
}

module.exports = { SoloistBackend };
