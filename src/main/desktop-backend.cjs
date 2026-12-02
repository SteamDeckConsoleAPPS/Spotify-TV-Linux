'use strict';

const { EventEmitter } = require('node:events');
const MPRIS = 'org.mpris.MediaPlayer2';
const PLAYER = `${MPRIS}.Player`;
const DBUS = 'org.freedesktop.DBus';
const PROPERTIES = `${DBUS}.Properties`;
const OBJECT_PATH = '/org/mpris/MediaPlayer2';
const MAX_TIME_MS = 7 * 24 * 60 * 60 * 1000;
const ACTIONS = new Set(['play-pause', 'previous', 'next', 'seek', 'volume', 'shuffle', 'repeat', 'play-uri', 'open']);
const NOOP = () => {};

function value(input) {
  for (let depth = 0; depth < 4 && input && typeof input === 'object' &&
       Object.hasOwn(input, 'signature') && Object.hasOwn(input, 'value'); depth++) input = input.value;
  return input;
}
function field(object, key) { return object && Object.hasOwn(object, key) ? value(object[key]) : undefined; }
function text(input, limit = 256) {
  return typeof input === 'string' ? Array.from(input.slice(0, 4096).replace(/[\x00-\x1f\x7f]/g, ' ').trim()).slice(0, limit).join('') : '';
}
function microseconds(input) {
  input = value(input);
  if (typeof input === 'bigint') return input < 0n ? 0 : Number(input > BigInt(MAX_TIME_MS) * 1000n ? BigInt(MAX_TIME_MS) : input / 1000n);
  return Number.isSafeInteger(input) && input >= 0 ? Math.min(MAX_TIME_MS, Math.floor(input / 1000)) : 0;
}
function artwork(input) {
  if (typeof input !== 'string' || input.length > 2048) return '';
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && url.hostname === 'i.scdn.co' && !url.username && !url.password &&
      !url.port && !url.search && !url.hash && /^\/image\/[a-zA-Z0-9]{16,128}$/.test(url.pathname) ? url.href : '';
  } catch { return ''; }
}
function isSpotify(root) {
  return text(field(root, 'Identity'), 80).toLowerCase() === 'spotify' ||
    /^(?:spotify|spotify-client|com\.spotify\.client)$/i.test(text(field(root, 'DesktopEntry'), 80));
}
function empty(status = 'not-running') {
  return { backend: 'desktop', status, title: '', artists: [], album: '', artUrl: '', durationMs: 0,
    positionMs: 0, playing: false, volume: 0, shuffle: false, repeat: 'off',
    capabilities: { playPause: false, previous: false, next: false, seek: false, volume: false,
      shuffle: false, repeat: false, playUri: false, queue: false }, queue: [], deviceName: 'Spotify desktop' };
}
function copy(state) { return { ...state, artists: [...state.artists], capabilities: { ...state.capabilities }, queue: [] }; }
function trackId(props) {
  const id = field(field(props, 'Metadata'), 'mpris:trackid');
  return typeof id === 'string' && id.length <= 512 && /^\/(?:[A-Za-z0-9_]+\/)*[A-Za-z0-9_]+$/.test(id) &&
    id !== '/org/mpris/MediaPlayer2/TrackList/NoTrack' ? id : null;
}
function stateFor(root, props) {
  const state = empty('ready'), metadata = field(props, 'Metadata');
  state.title = text(field(metadata, 'xesam:title'));
  const artists = field(metadata, 'xesam:artist');
  state.artists = Array.isArray(artists) ? artists.slice(0, 16).map(item => text(item, 128)).filter(Boolean) : [];
  state.album = text(field(metadata, 'xesam:album'));
  state.artUrl = artwork(field(metadata, 'mpris:artUrl'));
  state.durationMs = microseconds(field(metadata, 'mpris:length'));
  state.positionMs = microseconds(field(props, 'Position'));
  if (state.durationMs) state.positionMs = Math.min(state.positionMs, state.durationMs);
  state.playing = field(props, 'PlaybackStatus') === 'Playing';
  const volume = field(props, 'Volume'), shuffle = field(props, 'Shuffle'), repeat = field(props, 'LoopStatus');
  const hasVolume = typeof volume === 'number' && Number.isFinite(volume);
  state.volume = hasVolume ? Math.max(0, Math.min(1, volume)) : 0;
  state.shuffle = shuffle === true;
  state.repeat = repeat === 'Playlist' ? 'context' : repeat === 'Track' ? 'track' : 'off';
  const control = field(props, 'CanControl') === true;
  state.capabilities = {
    playPause: control && field(props, state.playing ? 'CanPause' : 'CanPlay') === true,
    previous: control && field(props, 'CanGoPrevious') === true,
    next: control && field(props, 'CanGoNext') === true,
    seek: control && field(props, 'CanSeek') === true && !!trackId(props),
    volume: control && hasVolume,
    shuffle: control && typeof shuffle === 'boolean',
    repeat: control && ['None', 'Playlist', 'Track'].includes(repeat),
    playUri: control && field(props, 'CanPlay') === true && Array.isArray(field(root, 'SupportedUriSchemes')) &&
      field(root, 'SupportedUriSchemes').includes('spotify'),
    queue: false,
  };
  return state;
}
function deadline(operation, milliseconds = 1200) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DESKTOP_TIMEOUT')), milliseconds);
    Promise.resolve(operation).then(result => { clearTimeout(timer); resolve(result); }, error => { clearTimeout(timer); reject(error); });
  });
}
function validRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) return false;
  const allowed = new Set(['action', 'positionMs', 'volume', 'uri']);
  for (const key of Object.keys(request)) {
    const descriptor = Object.getOwnPropertyDescriptor(request, key);
    if (!allowed.has(key) || !descriptor || !Object.hasOwn(descriptor, 'value')) return false;
  }
  const action = Object.getOwnPropertyDescriptor(request, 'action');
  return !!action && typeof action.value === 'string' && ACTIONS.has(action.value);
}

class DesktopBackend extends EventEmitter {
  constructor({ busFactory = () => require('dbus-next').sessionBus(), launchDesktop } = {}) {
    super();
    this._busFactory = busFactory; this._launchDesktop = launchDesktop;
    this._state = empty(); this._epoch = 0; this._closed = false;
    this._bus = null; this._daemon = null; this._selection = null;
    this._started = false; this._refreshPromise = null; this._polling = false;
    this._busFailed = false; this._timer = null; this._discoveryRevision = 0;
  }
  get state() { return copy(this._state); }
  _publish(state) { if (!this._closed) { this._state = state; this.emit('state', copy(state)); } }
  _current(epoch) { return !this._closed && this._epoch === epoch; }
  _detachPlayer() {
    if (this._selection) this._selection.properties.removeListener('PropertiesChanged', this._selection.changed);
    this._selection = null;
  }
  _releaseBus() {
    this._detachPlayer();
    if (this._daemon && this._ownerChanged) this._daemon.removeListener('NameOwnerChanged', this._ownerChanged);
    if (this._bus) {
      this._bus.removeListener('error', this._busError);
      // Some transports report a final error after disconnect. Retain no
      // backend closure while ensuring a late transport error is harmless.
      this._bus.on('error', NOOP);
      try { this._bus.disconnect(); } catch {}
    }
    this._daemon = null; this._bus = null;
  }
  async _connect() {
    this._releaseBus();
    const epoch = ++this._epoch;
    const created = this._busFactory();
    // sessionBus() returns synchronously and may emit a transport error on the
    // next tick. Install its handler before yielding to a promise/microtask.
    const bus = created && typeof created.then === 'function' ? await deadline(created) : created;
    if (!bus || !['on', 'removeListener', 'getProxyObject', 'disconnect'].every(name => typeof bus[name] === 'function')) throw new Error('DESKTOP_BUS_INVALID');
    if (!this._current(epoch)) { bus.on('error', NOOP); try { bus.disconnect(); } catch {} return false; }
    this._bus = bus; this._busFailed = false;
    this._busError = () => {
      if (!this._current(epoch) || this._busFailed) return;
      this._busFailed = true; ++this._epoch; this._detachPlayer(); this._publish(empty('error'));
    };
    bus.on('error', this._busError);
    const object = await deadline(bus.getProxyObject(DBUS, '/org/freedesktop/DBus'));
    if (!this._current(epoch)) return false;
    this._daemon = object.getInterface(DBUS);
    this._ownerChanged = name => {
      if (typeof name !== 'string' || !name.startsWith(`${MPRIS}.`) || !this._current(epoch)) return;
      ++this._discoveryRevision;
      this._detachPlayer();
      // A new or vanished instance requires identity/ambiguity discovery again.
      this.refresh();
    };
    this._daemon.on('NameOwnerChanged', this._ownerChanged);
    return true;
  }
  async _candidate(name, epoch) {
    try {
      const object = await deadline(this._bus.getProxyObject(name, OBJECT_PATH));
      const properties = object.getInterface(PROPERTIES), player = object.getInterface(PLAYER);
      const [root, props] = await Promise.all([deadline(properties.GetAll(MPRIS)), deadline(properties.GetAll(PLAYER))]);
      if (!this._current(epoch) || !isSpotify(root)) return null;
      return { name, root, props, properties, player, object };
    } catch { return null; }
  }
  async start() {
    if (this._closed) return this.state;
    if (!this._started) {
      this._started = true;
      this._timer = setInterval(() => this._poll(), 1000); this._timer.unref?.();
    }
    return this.refresh();
  }
  async refresh() {
    if (this._closed) return this.state;
    if (this._refreshPromise) return this._refreshPromise;
    this._refreshPromise = this._refresh().catch(() => {
      if (!this._closed) { this._detachPlayer(); this._publish(empty('error')); }
      return this.state;
    }).finally(() => { this._refreshPromise = null; });
    return this._refreshPromise;
  }
  async _refresh() {
    if ((!this._bus || !this._daemon || this._busFailed) && !await this._connect()) return this.state;
    const epoch = this._epoch;
    for (let attempt = 0; attempt < 3; attempt++) {
      const revision = this._discoveryRevision;
      const listed = await deadline(this._daemon.ListNames());
      if (!this._current(epoch)) return this.state;
      const names = Array.isArray(listed) ? [...new Set(listed.filter(name => typeof name === 'string' &&
        /^org\.mpris\.MediaPlayer2\.[A-Za-z0-9_.-]{1,160}$/.test(name)))].sort() : [];
      if (names.length > 64) { this._detachPlayer(); this._publish(empty('error')); return this.state; }
      const candidates = (await Promise.all(names.map(name => this._candidate(name, epoch)))).filter(Boolean);
      if (!this._current(epoch)) return this.state;
      if (revision !== this._discoveryRevision) continue;
      this._detachPlayer();
      if (candidates.length !== 1) { this._publish(empty(candidates.length ? 'error' : 'not-running')); return this.state; }
      const selected = candidates[0];
      selected.version = 0;
      selected.changed = (interfaceName, changed, invalidated) => {
        if (!this._current(epoch) || this._selection !== selected) return;
        if (interfaceName === MPRIS) { ++this._discoveryRevision; this._detachPlayer(); this.refresh(); return; }
        if (interfaceName !== PLAYER) return;
        ++selected.version;
        if (changed && typeof changed === 'object' && !Array.isArray(changed)) selected.props = { ...selected.props, ...changed };
        this._publish(stateFor(selected.root, selected.props));
        if (Array.isArray(invalidated) && invalidated.length) this._readPlayer(selected, epoch);
      };
      this._selection = selected; selected.properties.on('PropertiesChanged', selected.changed);
      this._publish(stateFor(selected.root, selected.props));
      return this.state;
    }
    this._detachPlayer(); this._publish(empty('error')); return this.state;
  }
  async _readPlayer(selected, epoch) {
    const version = selected.version;
    try {
      const props = await deadline(selected.properties.GetAll(PLAYER));
      if (this._current(epoch) && this._selection === selected && selected.version === version) { selected.props = props; this._publish(stateFor(selected.root, props)); }
    } catch { if (this._current(epoch) && this._selection === selected) { this._detachPlayer(); this._publish(empty('error')); } }
  }
  async _poll() {
    if (this._closed || this._polling || this._refreshPromise) return;
    if (!this._selection) { this.refresh(); return; }
    this._polling = true;
    const selected = this._selection, epoch = this._epoch, version = selected.version;
    try {
      const position = await deadline(selected.properties.Get(PLAYER, 'Position'));
      if (this._current(epoch) && this._selection === selected && selected.version === version) {
        selected.props = { ...selected.props, Position: position };
        this._publish(stateFor(selected.root, selected.props));
      }
    } catch { if (this._current(epoch) && this._selection === selected) { this._detachPlayer(); this._publish(empty('error')); } }
    finally { this._polling = false; }
  }
  async command(request) {
    if (this._closed) return { ok: false, code: 'DESKTOP_CLOSED' };
    if (!validRequest(request)) return { ok: false, code: 'COMMAND_INVALID' };
    const selected = this._selection, epoch = this._epoch, action = request.action;
    if (action === 'open') {
      try {
        if (typeof this._launchDesktop === 'function') await deadline(this._launchDesktop());
        else if (selected && field(selected.root, 'CanRaise') === true) await deadline(selected.object.getInterface(MPRIS).Raise());
        else return { ok: false, code: 'DESKTOP_OPEN_UNAVAILABLE' };
        return { ok: true };
      } catch { return { ok: false, code: 'DESKTOP_OPEN_FAILED' }; }
    }
    if (!selected || this._state.status !== 'ready') return { ok: false, code: 'DESKTOP_NOT_RUNNING' };
    const capability = { 'play-pause': 'playPause', previous: 'previous', next: 'next', seek: 'seek',
      volume: 'volume', shuffle: 'shuffle', repeat: 'repeat', 'play-uri': 'playUri' }[action];
    if (!this._state.capabilities[capability]) return { ok: false, code: 'COMMAND_UNAVAILABLE' };
    try {
      let operation;
      if (action === 'play-pause') operation = selected.player[this._state.playing ? 'Pause' : 'Play']();
      else if (action === 'previous') operation = selected.player.Previous();
      else if (action === 'next') operation = selected.player.Next();
      else if (action === 'seek') {
        if (!Number.isSafeInteger(request.positionMs) || request.positionMs < 0 || request.positionMs > MAX_TIME_MS) return { ok: false, code: 'COMMAND_INVALID' };
        const position = this._state.durationMs ? Math.min(request.positionMs, this._state.durationMs) : request.positionMs;
        operation = selected.player.SetPosition(trackId(selected.props), BigInt(position) * 1000n);
      } else if (action === 'play-uri') {
        if (typeof request.uri !== 'string' || !/^spotify:(?:track|album|playlist|artist|episode|show):[A-Za-z0-9]{22}$/.test(request.uri)) return { ok: false, code: 'COMMAND_INVALID' };
        operation = selected.player.OpenUri(request.uri);
      } else {
        if (action === 'volume') {
          if (typeof request.volume !== 'number' || !Number.isFinite(request.volume) || request.volume < 0 || request.volume > 1) return { ok: false, code: 'COMMAND_INVALID' };
          const { Variant } = require('dbus-next');
          operation = selected.properties.Set(PLAYER, 'Volume', new Variant('d', request.volume));
        } else if (action === 'shuffle') {
          const { Variant } = require('dbus-next');
          operation = selected.properties.Set(PLAYER, 'Shuffle', new Variant('b', !this._state.shuffle));
        }
        else {
          const { Variant } = require('dbus-next');
          const next = { off: 'Playlist', context: 'Track', track: 'None' }[this._state.repeat];
          operation = selected.properties.Set(PLAYER, 'LoopStatus', new Variant('s', next));
        }
      }
      await deadline(operation);
      if (!this._current(epoch) || this._selection !== selected) return { ok: false, code: 'DESKTOP_CHANGED' };
      await this._readPlayer(selected, epoch);
      return { ok: true };
    } catch { return { ok: false, code: 'COMMAND_FAILED' }; }
  }
  async close() {
    if (this._closed) return;
    this._closed = true; ++this._epoch;
    clearInterval(this._timer); this._timer = null;
    this._releaseBus(); this._state = empty();
  }
}

module.exports = { DesktopBackend };
