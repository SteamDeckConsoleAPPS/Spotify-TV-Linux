'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { installLinuxPlatformShim } = require('../src/host/platform-shim.cjs');
const ID = '00000000-0000-4000-8000-000000000001';

function fixture(metadata = {}, existing = {}) {
  const timers = new Map(); let next = 0, focus = 0;
  const window = { screen: { width: 1280, height: 800 },
    setTimeout(callback) { const id = ++next; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); }, focus() { focus++; }, ...existing };
  // The shim must never inspect or forward the host's private launch fragment.
  Object.defineProperty(window, 'location', { get() { throw new Error('PRIVATE_LOCATION_MUST_NOT_BE_READ'); } });
  const context = vm.createContext({ window, metadata: { deviceId: ID, deviceName: 'Linux PC', kernelVersion: '6.17.0-test', runtimeVersion: 'Electron 44 fixture', appVersion: '2.0.37', hostVersion: '0.1.0', ...metadata } });
  const result = vm.runInContext(`(${installLinuxPlatformShim.toString()})(metadata)`, context);
  function flush() {
    for (let turn = 0; timers.size && turn < 50; turn++) {
      const current = [...timers.values()]; timers.clear(); for (const callback of current) callback();
    }
    assert.equal(timers.size, 0);
  }
  function call(uri, params, before) {
    const bridge = new window.PalmServiceBridge(); let result;
    bridge.onservicecallback = value => { result = JSON.parse(value); };
    bridge.call(uri, typeof params === 'string' ? params : JSON.stringify(params));
    if (before) before(bridge);
    flush(); return { result, bridge };
  }
  return { window, result, flush, call, timers, get focus() { return focus; } };
}

test('serialized installer uses only explicit local identity and conservative webOS capability versions', () => {
  const f = fixture({ screenWidth: 1920, screenHeight: 1080 });
  assert.equal(f.result.platform, 'Linux'); assert.equal(f.result.sdkVersion, '0.0.0');
  assert.equal(f.result.screensaverConnected, false);
  assert.doesNotThrow(() => JSON.stringify(f.result));
  const palm = JSON.parse(f.window.PalmSystem.deviceInfo);
  assert.equal(palm.sdkVersion, '0.0.0'); assert.equal(palm.platformVersion, '0.0.0');
  assert.equal(palm.platformVersionMajor, 0); assert.equal(palm.kernelVersion, '6.17.0-test');
  assert.equal(palm.modelName, 'Linux PC'); assert.equal(palm.boardType, 'Linux');
  for (const name of ['uhd', 'uhd8K', 'hdr10', 'dolbyVision', 'dolbyAtmos', 'tuner']) assert.equal(palm[name], false);
  assert.equal(palm.screenWidth, 1920); assert.equal(palm.screenHeight, 1080);
  assert.equal(f.window.PalmSystem, f.window.webOSSystem);
  assert.deepEqual(JSON.parse(f.window.PalmSystem.launchParams), {});
  f.window.webOSSystem.activate(); assert.equal(f.focus, 1);
});

test('exact core Luna response shapes supply the local UUID, board and network device name asynchronously', () => {
  const f = fixture();
  const bridge = new f.window.PalmServiceBridge(); let response;
  bridge.onservicecallback = value => { response = JSON.parse(value); };
  bridge.call('luna://com.webos.service.sm/deviceid/getIDs', JSON.stringify({ idType: ['LGUDID'] }));
  assert.equal(response, undefined); f.flush();
  assert.equal(response.idList[0].idValue, ID); assert.equal(response.idList[0].idType, 'LinuxInstallationUUID');
  assert.equal(response.hardwareBound, false);
  const board = f.call('luna://com.webos.service.tv.systemproperty/getSystemInfo', { keys: ['boardType'] }).result;
  assert.equal(board.returnValue, true); assert.equal(board.boardType, 'Linux');
  const name = f.call('luna://com.webos.settingsservice/getSystemSettings', { category: 'network', keys: ['deviceName'] }).result;
  assert.equal(name.returnValue, true); assert.deepEqual(name.settings, { deviceName: 'Linux PC' });
});

test('a later SDK assignment preserves its service API and non-configurable exports but cannot overwrite truthful deviceInfo', () => {
  const f = fixture(), service = { request() { return 'original SDK service'; } }, sdk = {};
  Object.defineProperty(sdk, 'deviceInfo', { enumerable: true, get() { return () => { throw new Error('UNMEASURED_TV_INFO'); }; } });
  Object.defineProperty(sdk, 'libVersion', { enumerable: true, get() { return '1.2.12'; } });
  Object.defineProperty(sdk, 'service', { enumerable: true, get() { return service; } });
  f.window.webOS = sdk;
  assert.equal(f.window.webOS.service, service); assert.equal(f.window.webOS.libVersion, '1.2.12');
  let info; f.window.webOS.deviceInfo(value => { info = value; }); assert.equal(info, undefined); f.flush();
  assert.equal(info.modelName, 'Linux PC'); assert.equal(info.sdkVersion, '0.0.0');
  assert.equal(info.manufacturer.includes('LG'), false); assert.equal(info.screenWidth, 1280);
});

test('unknown, malformed and unconnected service requests always complete with fixed safe errors', () => {
  const f = fixture();
  for (const [uri, params] of [
    ['luna://com.webos.unknown/private-secret-path', {}],
    ['https://outside.invalid/private', {}],
    ['luna://com.webos.service.sm/deviceid/getIDs', { idType: ['private-secret'] }],
    ['luna://com.webos.service.sm/deviceid/getIDs', '{private-secret'],
    ['luna://com.webos.service.sm/deviceid/getIDs', 'x'.repeat(8193)],
    ['luna://com.webos.service.tv.systemproperty/getSystemInfo', []],
    ['luna://com.webos.settingsservice/getSystemSettings', { category: 'sound', keys: ['soundOutput'] }],
  ]) {
    const response = f.call(uri, params).result;
    assert.equal(response.returnValue, false); assert.ok([-32601, -32602].includes(response.errorCode));
    assert.equal(JSON.stringify(response).includes('private-secret'), false);
  }
});

test('TV screensaver registration and response remain explicitly unsupported without an OS provider', () => {
  const f = fixture();
  for (const method of ['power/registerScreenSaverRequest', 'power/responseScreenSaverRequest']) {
    const response = f.call(`luna://com.webos.service.tvpower/${method}`, { clientName: 'Spotify', subscribe: true, ack: true, timestamp: 123 }).result;
    assert.equal(response.returnValue, false); assert.equal(response.timestamp, undefined);
  }
});

test('SDK config fallbacks expose Linux model and unknown capabilities without invented RAM or TV manufacturer', () => {
  const f = fixture();
  const response = f.call('luna://com.webos.service.config/getConfigs', { configNames: [
    'tv.model.TVManufacturer', 'tv.model.modelname', 'tv.nyx.platformVersion', 'tv.model.supportHDR', 'tv.hw.ddrSize',
  ] }).result;
  assert.equal(response.returnValue, true);
  assert.equal(response.configs['tv.model.TVManufacturer'], 'Independent Linux host');
  assert.equal(response.configs['tv.model.modelname'], 'Linux PC');
  assert.equal(response.configs['tv.nyx.platformVersion'], '0.0.0');
  assert.equal(response.configs['tv.model.supportHDR'], false);
  assert.deepEqual(response.missingConfigs, ['tv.hw.ddrSize']);
});

test('bridge cancellation and disposal fence pending callbacks and restore previous global descriptors', () => {
  const previous = { original: true }, f = fixture({}, { PalmSystem: previous });
  let calls = 0;
  const bridge = new f.window.PalmServiceBridge(); bridge.onservicecallback = () => { calls++; };
  bridge.call('luna://com.webos.service.sm/deviceid/getIDs', JSON.stringify({ idType: ['LGUDID'] }));
  bridge.cancel(); f.flush(); assert.equal(calls, 0);
  bridge.call('luna://com.webos.service.sm/deviceid/getIDs', JSON.stringify({ idType: ['LGUDID'] }));
  const lifecycle = f.window.__spotifyLinuxPlatformShim;
  f.window.webOS.deviceInfo(() => { calls++; }); lifecycle.dispose(); lifecycle.dispose(); f.flush();
  assert.equal(calls, 0); assert.equal(f.window.PalmSystem, previous);
  assert.equal(f.window.webOSSystem, undefined); assert.equal(f.window.PalmServiceBridge, undefined);
  bridge.call('luna://com.webos.service.sm/deviceid/getIDs', '{}'); f.flush(); assert.equal(calls, 0);
});

test('the initial fallback service.request preserves onFailure/onComplete and cancellable handle contracts', () => {
  const f = fixture(), callbacks = [];
  f.window.webOS.service.request('luna://com.webos.service.arccontroller', {
    method: 'getARCState', parameters: {}, onSuccess: () => callbacks.push('success'),
    onFailure: value => callbacks.push(value.returnValue), onComplete: () => callbacks.push('complete'),
  });
  assert.deepEqual(callbacks, []); f.flush(); assert.deepEqual(callbacks, [false, 'complete']);
  const handle = f.window.webOS.service.request('luna://com.webos.service.sm', {
    method: 'deviceid/getIDs', parameters: { idType: ['LGUDID'] }, onSuccess: () => callbacks.push('late'),
  });
  handle.cancel(); f.flush(); assert.deepEqual(callbacks, [false, 'complete']);
});

test('missing UUID or locked globals fail before installing a partial platform', () => {
  const window = { setTimeout, clearTimeout }, context = vm.createContext({ window, metadata: {} });
  assert.throws(() => vm.runInContext(`(${installLinuxPlatformShim.toString()})(metadata)`, context), /LINUX_INSTALLATION_ID_REQUIRED/);
  assert.equal(window.PalmSystem, undefined);
  Object.defineProperty(window, 'PalmServiceBridge', { value: 'locked', configurable: false });
  context.metadata = { deviceId: ID };
  assert.throws(() => vm.runInContext(`(${installLinuxPlatformShim.toString()})(metadata)`, context), /LINUX_SHIM_TARGET_LOCKED/);
  assert.equal(window.PalmSystem, undefined);
});

