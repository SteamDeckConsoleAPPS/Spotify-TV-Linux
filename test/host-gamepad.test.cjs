'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { installGamepadInput } = require('../src/host/gamepad-input.cjs');

function pad(index = 0, mapping = 'standard') {
  return { index, mapping, connected: true,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] };
}
function fixture(initial = [pad()], options = {}) {
  const listeners = new Map(), frames = new Map(), events = [];
  let pads = initial, now = 0, serial = 0, focused = options.focused !== false, calls = 0;
  function target(name) {
    return {
      addEventListener(type, callback) { const key = name + ':' + type; if (!listeners.has(key)) listeners.set(key, new Set()); listeners.get(key).add(callback); },
      removeEventListener(type, callback) { listeners.get(name + ':' + type)?.delete(callback); },
      dispatchEvent(event) {
        if (event.type === 'keydown' || event.type === 'keyup') {
          events.push({ type: event.type, keyCode: event.keyCode, which: event.which,
            key: event.key, code: event.code, repeat: event.repeat, bubbles: event.bubbles });
        }
        for (const callback of Array.from(listeners.get(name + ':' + event.type) || [])) callback(event);
        return true;
      }
    };
  }
  const document = Object.assign(target('document'), { visibilityState: 'visible', hidden: false,
    hasFocus: () => focused, activeElement: null });
  document.activeElement = { isConnected: true, dispatchEvent: event => document.dispatchEvent(event) };
  const window = Object.assign(target('window'), { document,
    navigator: { getGamepads() { calls++; if (options.throwGamepads) throw Error('unavailable'); return pads; } },
    KeyboardEvent: class KeyboardEvent {
      constructor(type, data) { this.type = type; Object.assign(this, data); this.keyCode = 0; this.which = 0; }
    },
    requestAnimationFrame(callback) { const id = ++serial; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); }
  });
  const context = vm.createContext({ window });
  function install() { return vm.runInContext('(' + installGamepadInput.toString() + ')()', context); }
  const installed = install();
  return { window, document, events, frames, options, installed, install,
    get calls() { return calls; }, setPads(value) { pads = value; },
    tick(milliseconds = 16) { now += milliseconds; const current = Array.from(frames.values()); frames.clear(); for (const callback of current) callback(now); },
    focus(value) { focused = value; window.dispatchEvent({ type: value ? 'focus' : 'blur' }); },
    visible(value) { document.hidden = !value; document.visibilityState = value ? 'visible' : 'hidden'; document.dispatchEvent({ type: 'visibilitychange' }); },
    dispose() { window.__spotifyTvGamepadInput?.dispose(); }
  };
}
function button(gamepad, index, value) { gamepad.buttons[index] = { pressed: value, value: value ? 1 : 0 }; }
function codes(f) { return f.events.map(event => [event.type, event.keyCode, event.repeat]); }

test('installer is self-contained when serialized and returns no privileged API', () => {
  const f = fixture();
  assert.equal(f.installed.installed, true); assert.equal(f.installed.standardMappingOnly, true);
  assert.deepEqual(Object.keys(f.installed).sort(), ['installed', 'standardMappingOnly']);
  f.dispose();
  const unsupported = vm.runInNewContext('(' + installGamepadInput.toString() + ')()', { window: { document: {} } });
  assert.equal(unsupported.installed, false);
});

test('all initially held buttons and mapped stick must be neutral before any events', () => {
  const p = pad(); button(p, 0, true); p.axes[0] = 0.8;
  const f = fixture([p]); f.tick(); f.tick(1000); assert.equal(f.events.length, 0);
  button(p, 0, false); f.tick(); assert.equal(f.events.length, 0);
  p.axes[0] = 0; f.tick(); button(p, 0, true); f.tick();
  assert.deepEqual(codes(f), [['keydown', 13, false]]);
  f.dispose();
});

test('A, B, X and shoulders use the verified legacy bindings and do not repeat', () => {
  const p = pad(), f = fixture([p]); f.tick();
  for (const [index, code] of [[0, 13], [1, 461], [2, 1019], [4, 34], [5, 33]]) {
    button(p, index, true); f.tick(); f.tick(1000); button(p, index, false); f.tick();
    assert.deepEqual(f.events.slice(-2).map(event => [event.type, event.keyCode]), [['keydown', code], ['keyup', code]]);
  }
  assert.equal(f.events.length, 10); assert.ok(f.events.every(event => event.which === event.keyCode && event.bubbles && !event.repeat));
  // The fake constructor deliberately ignores legacy codes; the installer must
  // supply actual readable keyCode/which properties after construction.
  assert.equal(f.events[0].keyCode, 13);
  f.dispose();
});

test('unmapped Y, triggers, Start and guide buttons have no invented actions', () => {
  const p = pad(), f = fixture([p]); f.tick();
  for (const index of [3, 6, 7, 8, 9, 10, 11, 16]) { button(p, index, true); f.tick(); button(p, index, false); f.tick(); }
  assert.equal(f.events.length, 0); f.dispose();
});

test('D-pad directions repeat after 350ms at 100ms intervals and release once', () => {
  const p = pad(), f = fixture([p]); f.tick(); button(p, 12, true); f.tick(0);
  f.tick(349); assert.equal(f.events.length, 1);
  f.tick(1); f.tick(99); assert.equal(f.events.length, 2);
  f.tick(1); button(p, 12, false); f.tick();
  assert.deepEqual(codes(f), [['keydown', 38, false], ['keydown', 38, true], ['keydown', 38, true], ['keyup', 38, false]]);
  f.dispose();
});

test('a late animation frame emits at most one direction repeat rather than a catch-up burst', () => {
  const p = pad(), f = fixture([p]); f.tick(); button(p, 15, true); f.tick(); f.tick(5000);
  assert.deepEqual(codes(f), [['keydown', 39, false], ['keydown', 39, true]]); f.dispose();
});

test('left stick uses a neutral dead zone, hysteresis and dominant axis; right stick is ignored', () => {
  const p = pad(), f = fixture([p]); f.tick();
  p.axes = [0.4, 0, 1, -1]; f.tick(); assert.equal(f.events.length, 0);
  p.axes[0] = 0.8; p.axes[1] = -0.6; f.tick();
  p.axes[0] = 0.4; p.axes[1] = 0; f.tick(); assert.equal(f.events.length, 1);
  p.axes[0] = 0.29; f.tick();
  assert.deepEqual(codes(f), [['keydown', 39, false], ['keyup', 39, false]]);
  p.axes = [0, -0.9, 0, 0]; f.tick(); assert.equal(f.events.at(-1).keyCode, 38); f.dispose();
});

test('digital and analog ownership cannot prematurely release the same direction', () => {
  const p = pad(), f = fixture([p]); f.tick(); button(p, 15, true); p.axes[0] = 0.9; f.tick();
  button(p, 15, false); f.tick(); assert.equal(f.events.length, 1);
  p.axes[0] = 0; f.tick(); assert.deepEqual(codes(f), [['keydown', 39, false], ['keyup', 39, false]]); f.dispose();
});

test('opposing directions cancel instead of fighting through focus regions', () => {
  const p = pad(), f = fixture([p]); f.tick(); button(p, 14, true); button(p, 15, true); f.tick();
  assert.equal(f.events.length, 0); button(p, 14, false); f.tick(); assert.equal(f.events.at(-1).keyCode, 39); f.dispose();
});

test('blur and hidden pages release keys, stop polling and require neutral on return', () => {
  for (const mode of ['focus', 'visible']) {
    const p = pad(), f = fixture([p]); f.tick(); button(p, 14, true); f.tick();
    f[mode](false); assert.deepEqual(codes(f), [['keydown', 37, false], ['keyup', 37, false]]);
    const before = f.calls; f.tick(1000); assert.equal(f.calls, before); assert.equal(f.frames.size, 0);
    f[mode](true); f.tick(); assert.equal(f.events.length, 2);
    button(p, 14, false); f.tick(); button(p, 14, true); f.tick(); assert.equal(f.events.length, 3); f.dispose();
  }
});

test('an initially unfocused window does not poll the controller or generate keys', () => {
  const p = pad(); button(p, 0, true); const f = fixture([p], { focused: false });
  f.tick(1000); assert.equal(f.calls, 0); assert.equal(f.events.length, 0);
  f.focus(true); f.tick(); assert.equal(f.events.length, 0); f.dispose();
});

test('only standard controllers are accepted; a replacement controller starts unarmed', () => {
  const ignored = pad(0, ''), p = pad(1), replacement = pad(2);
  const f = fixture([ignored, p]); f.tick(); button(ignored, 0, true); f.tick(); assert.equal(f.events.length, 0);
  button(p, 0, true); f.tick(); button(replacement, 0, true); f.setPads([replacement]); f.tick();
  assert.deepEqual(codes(f), [['keydown', 13, false], ['keyup', 13, false]]);
  button(replacement, 0, false); f.tick(); button(replacement, 0, true); f.tick(); assert.equal(f.events.length, 3); f.dispose();
});

test('disconnect and same-index reconnect release held keys and cannot auto-select', () => {
  const p = pad(), f = fixture([p]); f.tick(); button(p, 0, true); f.tick();
  p.connected = false; f.window.dispatchEvent({ type: 'gamepaddisconnected', gamepad: p });
  assert.deepEqual(codes(f), [['keydown', 13, false], ['keyup', 13, false]]);
  p.connected = true; f.window.dispatchEvent({ type: 'gamepadconnected', gamepad: p }); f.tick(); assert.equal(f.events.length, 2);
  button(p, 0, false); f.tick(); button(p, 0, true); f.tick(); assert.equal(f.events.length, 3); f.dispose();
});

test('a getGamepads failure releases stale keys and safely rearms after neutral', () => {
  const p = pad(), f = fixture([p]); f.tick(); button(p, 13, true); f.tick();
  f.options.throwGamepads = true; f.tick(); assert.equal(f.events.at(-1).type, 'keyup');
  f.options.throwGamepads = false; f.tick(); assert.equal(f.events.length, 2);
  button(p, 13, false); f.tick(); button(p, 13, true); f.tick(); assert.equal(f.events.length, 3); f.dispose();
});

test('reinstall and pagehide remove old listeners/frames and release pressed keys once', () => {
  const p = pad(), f = fixture([p]); f.tick(); button(p, 0, true); f.tick(); f.install();
  assert.deepEqual(codes(f), [['keydown', 13, false], ['keyup', 13, false]]); assert.equal(f.frames.size, 1);
  f.tick(); assert.equal(f.events.length, 2); button(p, 0, false); f.tick(); button(p, 0, true); f.tick();
  f.window.dispatchEvent({ type: 'pagehide' }); assert.equal(f.events.length, 4); assert.equal(f.frames.size, 0);
  f.window.dispatchEvent({ type: 'focus' }); f.tick(); assert.equal(f.events.length, 4);
});

test('cleanup is safe when pagehide occurs synchronously inside a keyboard listener', () => {
  const p = pad(), f = fixture([p]); f.tick();
  f.document.addEventListener('keydown', () => f.window.dispatchEvent({ type: 'pagehide' }));
  button(p, 0, true); f.tick();
  assert.deepEqual(codes(f), [['keydown', 13, false], ['keyup', 13, false]]); assert.equal(f.frames.size, 0);
});
