'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const { DesktopBackend } = require('../src/main/desktop-backend.cjs');
const ROOT = 'org.mpris.MediaPlayer2';
const PLAYER = `${ROOT}.Player`;
const DBUS = 'org.freedesktop.DBus';
const NAME = `${ROOT}.spotify`;
const URI = 'spotify:track:4iV5W9uYEdYUVa79Axb7Rh';
const variant = (signature, value) => ({ signature, value });
const turn = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function playerFixture({ root = {}, props = {} } = {}) {
  const calls = [];
  const base = {
    Identity: variant('s', 'Spotify'), DesktopEntry: variant('s', 'spotify'),
    SupportedUriSchemes: variant('as', ['spotify']), CanRaise: variant('b', true), ...root,
  };
  let state = {
    PlaybackStatus: variant('s', 'Playing'), Position: variant('x', 5_000_123_456n),
    Metadata: variant('a{sv}', {
      'mpris:trackid': variant('o', '/com/spotify/track/4iV5W9uYEdYUVa79Axb7Rh'),
      'mpris:length': variant('x', 10_000_000_000n),
      'mpris:artUrl': variant('s', 'https://i.scdn.co/image/ab67616d0000b2730123456789abcdef'),
      'xesam:title': variant('s', 'Στη Θάλασσα 🌊'), 'xesam:artist': variant('as', ['Δοκιμή']),
      'xesam:album': variant('s', 'Άλμπουμ'),
    }),
    Volume: variant('d', 0.6), Shuffle: variant('b', false), LoopStatus: variant('s', 'None'),
    CanControl: variant('b', true), CanPlay: variant('b', true), CanPause: variant('b', true),
    CanGoNext: variant('b', true), CanGoPrevious: variant('b', true), CanSeek: variant('b', true), ...props,
  };
  const properties = new EventEmitter();
  properties.GetAll = async name => {
    calls.push(['GetAll', name]);
    if (name === ROOT) return { ...base };
    if (f.readAll) return f.readAll();
    return { ...state };
  };
  properties.Get = async (name, key) => { calls.push(['Get', name, key]); return f.readPosition ? f.readPosition() : state[key]; };
  properties.Set = async (name, key, value) => {
    calls.push(['Set', name, key, value]); state = { ...state, [key]: value };
    properties.emit('PropertiesChanged', PLAYER, { [key]: value }, []);
  };
  const player = {};
  for (const method of ['Play', 'Pause', 'Previous', 'Next', 'SetPosition', 'OpenUri']) {
    player[method] = async (...args) => {
      calls.push([method, ...args]);
      if (f.command) return f.command(method, args);
      if (method === 'Play' || method === 'Pause') f.change({ PlaybackStatus: variant('s', method === 'Play' ? 'Playing' : 'Paused') });
      if (method === 'SetPosition') f.change({ Position: variant('x', args[1]) });
    };
  }
  const rootInterface = { Raise: async () => { calls.push(['Raise']); } };
  const f = { calls, properties, player, base,
    change(changed, invalidated = []) { state = { ...state, ...changed }; properties.emit('PropertiesChanged', PLAYER, changed, invalidated); },
    set(changed) { state = { ...state, ...changed }; },
    get props() { return state; },
    object: { getInterface(name) {
      if (name === `${DBUS}.Properties`) return properties;
      if (name === PLAYER) return player;
      if (name === ROOT) return rootInterface;
      throw new Error('Unexpected fixture interface');
    } },
  };
  return f;
}
function fakeBus(entries = new Map()) {
  const bus = new EventEmitter();
  bus.entries = entries; bus.disconnected = 0;
  bus.daemon = new EventEmitter();
  bus.daemon.ListNames = async () => [...bus.entries.keys()];
  bus.getProxyObject = async name => {
    if (name === DBUS) return { getInterface: () => bus.daemon };
    if (!bus.entries.has(name)) throw new Error('private-service-error');
    return bus.entries.get(name).object;
  };
  bus.disconnect = () => { bus.disconnected++; };
  return bus;
}
function fixture(t, options = {}) {
  const player = playerFixture(options), bus = fakeBus(new Map([[NAME, player]]));
  const backend = new DesktopBackend({ busFactory: () => bus, ...options.backend });
  t.after(() => backend.close());
  return { player, bus, backend };
}
const controls = player => player.calls.filter(call => !['GetAll', 'Get'].includes(call[0]));

test('real property shapes normalize Greek metadata and 64-bit time without account or catalog assumptions', async t => {
  const f = fixture(t), events = [];
  f.backend.on('state', state => events.push(state));
  const state = await f.backend.start();
  assert.equal(state.status, 'ready'); assert.equal(state.backend, 'desktop');
  assert.equal(state.title, 'Στη Θάλασσα 🌊'); assert.deepEqual(state.artists, ['Δοκιμή']);
  assert.equal(state.durationMs, 10_000_000); assert.equal(state.positionMs, 5_000_123);
  assert.equal(state.playing, true); assert.equal(state.volume, 0.6);
  assert.equal(state.capabilities.seek, true); assert.equal(state.capabilities.queue, false);
  assert.deepEqual(state.queue, []); assert.equal(state.deviceName, 'Spotify desktop');
  state.artists.push('mutated'); state.capabilities.next = false; events[0].title = 'mutated';
  assert.deepEqual(f.backend.state.artists, ['Δοκιμή']); assert.equal(f.backend.state.capabilities.next, true);
  assert.equal(f.backend.state.title, 'Στη Θάλασσα 🌊'); assert.deepEqual(controls(f.player), []);
});

test('no Spotify means not-running, and similarly named foreign players are never controlled', async t => {
  const foreign = playerFixture({ root: { Identity: variant('s', 'VLC'), DesktopEntry: variant('s', 'vlc') } });
  const bus = fakeBus(new Map([[NAME, foreign]]));
  const backend = new DesktopBackend({ busFactory: () => bus }); t.after(() => backend.close());
  assert.equal((await backend.start()).status, 'not-running');
  assert.deepEqual(await backend.command({ action: 'next' }), { ok: false, code: 'DESKTOP_NOT_RUNNING' });
  assert.deepEqual(controls(foreign), []);
});

test('verified Flatpak desktop identity is accepted, but multiple matching instances fail closed', async t => {
  const f = fixture(t, { root: { Identity: variant('s', 'Other'), DesktopEntry: variant('s', 'com.spotify.Client') } });
  assert.equal((await f.backend.start()).status, 'ready');
  const other = playerFixture(); f.bus.entries.set(`${ROOT}.spotify.instance2`, other);
  assert.equal((await f.backend.refresh()).status, 'error');
  assert.equal(f.backend.state.title, '');
  assert.equal((await f.backend.command({ action: 'next' })).ok, false);
  assert.deepEqual(controls(f.player), []); assert.deepEqual(controls(other), []);
});

test('capability flags and absent optional controls gate all player commands', async t => {
  const f = fixture(t, { props: { CanControl: variant('b', false) } }); await f.backend.start();
  for (const action of ['play-pause', 'previous', 'next', 'seek', 'volume', 'shuffle', 'repeat', 'play-uri']) {
    assert.deepEqual(await f.backend.command({ action }), { ok: false, code: 'COMMAND_UNAVAILABLE' });
  }
  assert.deepEqual(controls(f.player), []);
  f.player.set({ CanControl: variant('b', true), CanSeek: variant('b', false), Volume: undefined, Shuffle: undefined, LoopStatus: undefined });
  const state = await f.backend.refresh();
  for (const name of ['seek', 'volume', 'shuffle', 'repeat']) assert.equal(state.capabilities[name], false);
  assert.equal(state.capabilities.next, true);
});

test('allowlisted commands call actual methods; seek uses BigInt microseconds and the current track ID', async t => {
  const f = fixture(t); await f.backend.start();
  for (const action of ['play-pause', 'play-pause', 'previous', 'next']) assert.equal((await f.backend.command({ action })).ok, true);
  assert.equal((await f.backend.command({ action: 'seek', positionMs: 6_000_123 })).ok, true);
  const seek = controls(f.player).find(call => call[0] === 'SetPosition');
  assert.equal(seek[1], '/com/spotify/track/4iV5W9uYEdYUVa79Axb7Rh');
  assert.equal(seek[2], 6_000_123_000n); assert.equal(f.backend.state.positionMs, 6_000_123);
  assert.equal((await f.backend.command({ action: 'play-uri', uri: URI })).ok, true);
  assert.deepEqual(controls(f.player).map(call => call[0]), ['Pause', 'Play', 'Previous', 'Next', 'SetPosition', 'OpenUri']);
});

test('volume, shuffle and repeat use typed D-Bus variants and observed state', async t => {
  const f = fixture(t); await f.backend.start();
  for (const request of [{ action: 'volume', volume: 0.25 }, { action: 'shuffle' }, { action: 'repeat' }, { action: 'repeat' }, { action: 'repeat' }]) {
    assert.equal((await f.backend.command(request)).ok, true);
  }
  const setters = controls(f.player);
  assert.deepEqual(setters.map(call => [call[2], call[3].signature, call[3].value]), [
    ['Volume', 'd', 0.25], ['Shuffle', 'b', true], ['LoopStatus', 's', 'Playlist'], ['LoopStatus', 's', 'Track'], ['LoopStatus', 's', 'None'],
  ]);
  assert.equal(f.backend.state.volume, 0.25); assert.equal(f.backend.state.shuffle, true); assert.equal(f.backend.state.repeat, 'off');
});

test('invalid actions, getters, inherited actions and unapproved URIs cannot reach D-Bus', async t => {
  const f = fixture(t); await f.backend.start(); let getters = 0;
  const getter = {}; Object.defineProperty(getter, 'action', { enumerable: true, get() { getters++; return 'next'; } });
  for (const request of [null, [], { action: 'execute' }, { action: 'next', arbitrary: true }, getter, Object.create({ action: 'next' })]) {
    assert.deepEqual(await f.backend.command(request), { ok: false, code: 'COMMAND_INVALID' });
  }
  for (const uri of ['https://open.spotify.com/track/id', 'file:///etc/passwd', 'spotify:track:short', URI + ';touch x', 'spotify:user:abcdefghijklmnopqrstuv', 'spotify:track:' + 'x'.repeat(10000)]) {
    assert.deepEqual(await f.backend.command({ action: 'play-uri', uri }), { ok: false, code: 'COMMAND_INVALID' });
  }
  assert.equal(getters, 0); assert.deepEqual(controls(f.player), []);
});

test('seek and volume validation reject nonfinite, fractional, negative and string values', async t => {
  const f = fixture(t); await f.backend.start();
  for (const positionMs of [-1, 0.5, '1000', NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.equal((await f.backend.command({ action: 'seek', positionMs })).code, 'COMMAND_INVALID');
  }
  for (const volume of [-0.1, 1.1, '0.5', NaN, Infinity, undefined]) {
    assert.equal((await f.backend.command({ action: 'volume', volume })).code, 'COMMAND_INVALID');
  }
  assert.deepEqual(controls(f.player), []);
  await f.backend.command({ action: 'seek', positionMs: 20_000_000 });
  assert.equal(controls(f.player)[0][2], 10_000_000_000n, 'seek is clamped to the observed track duration');
});

test('property events update immediately, invalidated fields refresh, and position polling reads actual state', async t => {
  const f = fixture(t); await f.backend.start();
  f.player.change({ PlaybackStatus: variant('s', 'Paused') }); assert.equal(f.backend.state.playing, false);
  f.player.set({ Volume: variant('d', 0.3) });
  f.player.properties.emit('PropertiesChanged', PLAYER, {}, ['Volume']); await turn();
  assert.equal(f.backend.state.volume, 0.3);
  f.player.set({ Position: variant('x', 7_000_000_000n) }); await f.backend._poll();
  assert.equal(f.backend.state.positionMs, 7_000_000);
  assert.ok(f.player.calls.some(call => call[0] === 'Get' && call[2] === 'Position'));
});

test('metadata is bounded and artwork accepts only the official HTTPS image host', async t => {
  const f = fixture(t); await f.backend.start();
  for (const artUrl of ['file:///private/image', 'https://evil.example/image/abcdefghijklmnop', 'https://i.scdn.co.evil.example/image/abcdefghijklmnop', 'http://i.scdn.co/image/abcdefghijklmnop', 'https://user:secret@i.scdn.co/image/abcdefghijklmnop', 'https://i.scdn.co/image/abcdefghijklmnop?secret=private']) {
    f.player.change({ Metadata: variant('a{sv}', { 'mpris:artUrl': variant('s', artUrl), 'xesam:title': variant('s', '\0' + '🌊'.repeat(300)), 'xesam:artist': variant('as', Array(30).fill('a'.repeat(200))) }) });
    assert.equal(f.backend.state.artUrl, ''); assert.equal(Array.from(f.backend.state.title).length, 256);
    assert.equal(f.backend.state.artists.length, 16); assert.equal(f.backend.state.artists[0].length, 128);
  }
  assert.equal(f.backend.state.capabilities.seek, false, 'a missing valid track ID cannot be used for SetPosition');
});

test('open is explicit and uses only the supplied desktop callback or verified Raise', async t => {
  let launches = 0;
  const f = fixture(t, { backend: { launchDesktop: async () => { launches++; } } });
  await f.backend.start(); assert.equal(launches, 0);
  assert.equal((await f.backend.command({ action: 'open' })).ok, true); assert.equal(launches, 1);
  const other = fixture(t); await other.backend.start();
  assert.equal((await other.backend.command({ action: 'open' })).ok, true);
  assert.deepEqual(controls(other.player).map(call => call[0]), ['Raise']);
});

test('transport errors emit fixed normalized state and a later refresh reconnects safely', async t => {
  const first = fakeBus(new Map([[NAME, playerFixture()]])), second = fakeBus(new Map([[NAME, playerFixture()]]));
  const buses = [first, second]; const backend = new DesktopBackend({ busFactory: () => buses.shift() }); t.after(() => backend.close());
  await backend.start(); first.emit('error', new Error('private-account-and-token-error'));
  assert.equal(backend.state.status, 'error'); assert.equal(JSON.stringify(backend.state).includes('private'), false);
  assert.equal((await backend.refresh()).status, 'ready'); assert.equal(first.disconnected, 1);
  assert.equal(first.daemon.listenerCount('NameOwnerChanged'), 0);
});

test('closing fences in-flight polls, commands and subsequent property events', async t => {
  const f = fixture(t), events = []; f.backend.on('state', state => events.push(state)); await f.backend.start();
  const position = deferred(), command = deferred();
  f.player.readPosition = () => position.promise; f.player.command = () => command.promise;
  const polling = f.backend._poll(), changing = f.backend.command({ action: 'next' });
  await f.backend.close(); const count = events.length;
  position.resolve(variant('x', 1n)); command.resolve(); await polling;
  assert.deepEqual(await changing, { ok: false, code: 'DESKTOP_CHANGED' });
  f.player.change({ Volume: variant('d', 0.1) }); f.bus.emit('error', new Error('late transport error'));
  assert.equal(events.length, count); assert.equal(f.bus.disconnected, 1);
  assert.equal(f.player.properties.listenerCount('PropertiesChanged'), 0);
  assert.equal(f.bus.daemon.listenerCount('NameOwnerChanged'), 0); assert.equal(f.backend._timer, null);
  assert.deepEqual(await f.backend.command({ action: 'next' }), { ok: false, code: 'DESKTOP_CLOSED' });
});

test('late GetAll snapshots cannot overwrite a newer track event', async t => {
  const f = fixture(t); await f.backend.start(); const read = deferred(), old = { ...f.player.props };
  f.player.readAll = () => read.promise;
  const pending = f.backend._readPlayer(f.backend._selection, f.backend._epoch);
  f.player.change({ Metadata: variant('a{sv}', { 'xesam:title': variant('s', 'New actual track') }) });
  read.resolve(old); await pending; assert.equal(f.backend.state.title, 'New actual track');
});

test('a name-owner change during discovery is revalidated rather than selecting a stale single instance', async t => {
  const f = fixture(t), read = deferred(); let waiting = false;
  f.player.readAll = () => { waiting = true; return read.promise; };
  const pending = f.backend.start();
  for (let i = 0; i < 10 && !waiting; i++) await turn();
  assert.equal(waiting, true);
  f.bus.entries.set(`${ROOT}.spotify.instance2`, playerFixture());
  f.bus.daemon.emit('NameOwnerChanged', `${ROOT}.spotify.instance2`, '', ':1.222');
  f.player.readAll = null; read.resolve(f.player.props);
  assert.equal((await pending).status, 'error'); assert.deepEqual(controls(f.player), []);
});

test('bus setup and rejected player commands never leak raw error messages', async t => {
  const broken = new DesktopBackend({ busFactory() { throw new Error('secret-account-path'); } }); t.after(() => broken.close());
  assert.equal((await broken.start()).status, 'error');
  assert.equal(JSON.stringify(broken.state).includes('secret'), false);
  const f = fixture(t); await f.backend.start(); f.player.command = () => { throw new Error('private Spotify account error'); };
  assert.deepEqual(await f.backend.command({ action: 'next' }), { ok: false, code: 'COMMAND_FAILED' });
  assert.equal(JSON.stringify(f.backend.state).includes('private'), false);
});

test('a session-bus startup error on the next tick is handled before yielding', () => {
  const child = spawnSync(process.execPath, ['-e', `
    const {EventEmitter}=require('node:events');
    const {DesktopBackend}=require(${JSON.stringify(require.resolve('../src/main/desktop-backend.cjs'))});
    const bus=new EventEmitter(); bus.disconnect=()=>{};
    bus.getProxyObject=async()=>({getInterface:()=>({on(){},removeListener(){},ListNames:async()=>[]})});
    const backend=new DesktopBackend({busFactory(){process.nextTick(()=>bus.emit('error',new Error('private-error')));return bus;}});
    backend.start().then(async state=>{await backend.close();process.stdout.write(state.status);});
  `], { encoding: 'utf8', timeout: 3000 });
  assert.equal(child.status, 0); assert.equal(child.stdout, 'error'); assert.equal(child.stderr, '');
});
