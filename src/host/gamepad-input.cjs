'use strict';

// Keep every browser dependency inside this function: Electron serializes it
// into the page's main world rather than copying the CommonJS module closure.
function installGamepadInput() {
  const root = typeof window === 'object' ? window : null;
  const doc = root && root.document;
  const nav = root && root.navigator;
  const singleton = '__spotifyTvGamepadInput';
  if (!root || !doc || !nav || typeof nav.getGamepads !== 'function' ||
      typeof root.requestAnimationFrame !== 'function' || typeof root.KeyboardEvent !== 'function') {
    return { installed: false, reason: 'gamepad-api-unavailable' };
  }
  const previous = root[singleton];
  if (previous && typeof previous.dispose === 'function') previous.dispose();

  const PRESS = 0.55;
  const RELEASE = 0.30;
  const REPEAT_DELAY = 350;
  const REPEAT_INTERVAL = 100;
  const keys = {
    13: { key: 'Enter', code: 'Enter' },
    461: { key: 'BrowserBack', code: 'BrowserBack' },
    1019: { key: 'Unidentified', code: '' },
    34: { key: 'MediaTrackPrevious', code: 'MediaTrackPrevious' },
    33: { key: 'MediaTrackNext', code: 'MediaTrackNext' },
    38: { key: 'ArrowUp', code: 'ArrowUp', direction: true },
    40: { key: 'ArrowDown', code: 'ArrowDown', direction: true },
    37: { key: 'ArrowLeft', code: 'ArrowLeft', direction: true },
    39: { key: 'ArrowRight', code: 'ArrowRight', direction: true }
  };
  const buttons = [[0, 13], [1, 461], [2, 1019], [4, 34], [5, 33],
    [12, 38], [13, 40], [14, 37], [15, 39]];
  const held = new Map();
  let selectedIndex = null;
  let armed = false;
  let axisX = 0;
  let axisY = 0;
  let frame = null;
  let disposed = false;

  function interactive() {
    return !disposed && doc.visibilityState === 'visible' && doc.hidden !== true &&
      typeof doc.hasFocus === 'function' && doc.hasFocus();
  }
  function pressed(pad, index) {
    const button = pad.buttons && pad.buttons[index];
    return typeof button === 'number' ? button >= 0.5 : !!button &&
      (button.pressed === true || typeof button.value === 'number' && button.value >= 0.5);
  }
  function axis(pad, index) {
    const value = pad.axes && pad.axes[index];
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
  }
  function neutral(pad) {
    const length = Math.min(pad.buttons && pad.buttons.length || 0, 32);
    for (let index = 0; index < length; index++) if (pressed(pad, index)) return false;
    return Math.abs(axis(pad, 0)) <= RELEASE && Math.abs(axis(pad, 1)) <= RELEASE;
  }
  function emit(type, code, repeat) {
    const definition = keys[code];
    const event = new root.KeyboardEvent(type, { key: definition.key, code: definition.code,
      keyCode: code, which: code, charCode: 0, repeat: !!repeat,
      bubbles: true, cancelable: true, composed: true });
    // The genuine TV input module reads legacy keyCode. Chromium versions vary
    // in whether KeyboardEventInit populates these deprecated properties.
    for (const property of ['keyCode', 'which']) {
      if (event[property] !== code) {
        try { Object.defineProperty(event, property, { configurable: true, get: () => code }); }
        catch (_) { return; }
      }
    }
    const active = doc.activeElement;
    const target = active && active.isConnected !== false && typeof active.dispatchEvent === 'function' ? active : doc;
    target.dispatchEvent(event);
  }
  function releaseAll() {
    const codes = Array.from(held.keys());
    held.clear();
    for (const code of codes) emit('keyup', code, false);
  }
  function reset() {
    releaseAll();
    selectedIndex = null;
    armed = false;
    axisX = 0;
    axisY = 0;
  }
  function suspend() {
    reset();
    if (frame !== null) root.cancelAnimationFrame(frame);
    frame = null;
  }
  function schedule() {
    if (frame === null && interactive()) frame = root.requestAnimationFrame(poll);
  }
  function direction(value, prior) {
    if (Math.abs(value) >= PRESS) return value < 0 ? -1 : 1;
    if (prior && value * prior > RELEASE) return prior;
    return 0;
  }
  function desired(pad) {
    const result = new Set();
    for (const [button, code] of buttons) if (pressed(pad, button)) result.add(code);
    const x = axis(pad, 0);
    const y = axis(pad, 1);
    axisX = direction(x, axisX);
    axisY = direction(y, axisY);
    // Select the dominant stick axis; small diagonals should not move through
    // two independent focus regions in a single frame.
    if (axisX && (!axisY || Math.abs(x) > Math.abs(y))) result.add(axisX < 0 ? 37 : 39);
    else if (axisY) result.add(axisY < 0 ? 38 : 40);
    if (result.has(37) && result.has(39)) { result.delete(37); result.delete(39); }
    if (result.has(38) && result.has(40)) { result.delete(38); result.delete(40); }
    return result;
  }
  function firstStandardPad() {
    const pads = nav.getGamepads();
    const length = Math.min(pads && pads.length || 0, 16);
    for (let index = 0; index < length; index++) {
      const pad = pads[index];
      if (pad && pad.connected !== false && pad.mapping === 'standard' &&
          Number.isInteger(pad.index) && pad.index >= 0) return pad;
    }
    return null;
  }
  function poll(time) {
    frame = null;
    if (!interactive()) { suspend(); return; }
    let pad;
    try { pad = firstStandardPad(); } catch (_) { reset(); schedule(); return; }
    if (!pad) { reset(); schedule(); return; }
    if (pad.index !== selectedIndex) {
      reset();
      selectedIndex = pad.index;
    }
    if (!armed) {
      // Initial/reconnected/focus-restored held controls never generate input.
      // All buttons and the mapped stick must be released before arming.
      armed = neutral(pad);
      schedule();
      return;
    }
    const wanted = desired(pad);
    for (const code of held.keys()) {
      if (!wanted.has(code)) { held.delete(code); emit('keyup', code, false); }
    }
    for (const code of wanted) {
      const existing = held.get(code);
      if (!existing) {
        held.set(code, { next: time + REPEAT_DELAY });
        emit('keydown', code, false);
        if (disposed) break;
      } else if (keys[code].direction && time >= existing.next) {
        emit('keydown', code, true);
        // Never replay a burst of missed repeats after a delayed browser frame.
        existing.next = time + REPEAT_INTERVAL;
      }
    }
    schedule();
  }
  function visibility() { if (interactive()) schedule(); else suspend(); }
  function connected(event) {
    if (event.gamepad && event.gamepad.index === selectedIndex) reset();
    schedule();
  }
  function disconnected(event) {
    if (!event.gamepad || event.gamepad.index === selectedIndex) reset();
    schedule();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    suspend();
    root.removeEventListener('blur', suspend);
    root.removeEventListener('focus', schedule);
    root.removeEventListener('gamepadconnected', connected);
    root.removeEventListener('gamepaddisconnected', disconnected);
    root.removeEventListener('pagehide', dispose);
    doc.removeEventListener('visibilitychange', visibility);
    if (root[singleton] && root[singleton].dispose === dispose) delete root[singleton];
  }
  root.addEventListener('blur', suspend);
  root.addEventListener('focus', schedule);
  root.addEventListener('gamepadconnected', connected);
  root.addEventListener('gamepaddisconnected', disconnected);
  root.addEventListener('pagehide', dispose);
  doc.addEventListener('visibilitychange', visibility);
  Object.defineProperty(root, singleton, { configurable: true, value: Object.freeze({ dispose }) });
  schedule();
  return { installed: true, standardMappingOnly: true };
}

module.exports = { installGamepadInput };
