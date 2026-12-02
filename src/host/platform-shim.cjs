'use strict';

// Linux compatibility metadata and bounded service callbacks.
// The serialized installer has no access to credentials, native services or network.
function installLinuxPlatformShim(metadata = {}) {
  const win = globalThis.window || globalThis;
  const own = (value, key) => value && Object.prototype.hasOwnProperty.call(value, key);
  const clean = (value, max = 96) => typeof value === 'string'
    ? Array.from(value.replace(/[\x00-\x1f\x7f]/g, ' ').trim()).slice(0, max).join('') : '';
  const uuid = clean(metadata.deviceId, 64);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) throw new Error('LINUX_INSTALLATION_ID_REQUIRED');
  const display = (value, fallback) => Number.isInteger(value) && value > 0 && value <= 32768 ? value
    : Number.isInteger(fallback) && fallback > 0 && fallback <= 32768 ? fallback : 0;
  const deviceName = clean(metadata.deviceName) || 'Linux PC';
  const width = display(metadata.screenWidth, win.screen && win.screen.width);
  const height = display(metadata.screenHeight, win.screen && win.screen.height);
  const device = Object.freeze({
    modelName: 'Linux PC', version: '0.0.0', sdkVersion: '0.0.0', platformVersion: '0.0.0',
    versionMajor: 0, versionMinor: 0, versionDot: 0,
    platformVersionMajor: 0, platformVersionMinor: 0, platformVersionDot: 0,
    screenWidth: width, screenHeight: height, uhd: false, uhd8K: false, hdr10: false,
    dolbyVision: false, dolbyAtmos: false, tuner: false, boardType: 'Linux',
    brandName: 'Linux', manufacturer: 'Independent Linux host', platformBizType: 'Linux',
    platform: 'Linux', kernelVersion: clean(metadata.kernelVersion),
    runtimeVersion: clean(metadata.runtimeVersion), hostVersion: clean(metadata.hostVersion),
  });
  const names = ['PalmSystem', 'webOSSystem', 'PalmServiceBridge', 'webOS', '__spotifyLinuxPlatformShim'];
  const original = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(win, name)]));
  if (names.some(name => original.get(name) && original.get(name).configurable === false)) throw new Error('LINUX_SHIM_TARGET_LOCKED');
  const bridges = new Set(), tasks = new Set();
  let disposed = false, sdk;
  function later(callback) {
    let timer;
    timer = win.setTimeout(() => { tasks.delete(timer); if (!disposed) callback(); }, 0);
    tasks.add(timer); return timer;
  }
  function failure(code = -32601) {
    return { returnValue: false, errorCode: code,
      errorText: code === -32602 ? 'Invalid Linux compatibility request' : 'Linux service is not connected' };
  }
  function keys(value) {
    return Array.isArray(value) && value.length > 0 && value.length <= 32 &&
      value.every(item => typeof item === 'string' && item.length <= 96);
  }
  function configValues() {
    return {
      'com.webos.app.home.uiStyle': 'linux', 'com.webos.service.utp.supportTunerless': true,
      'profile.list': [], 'tv.config.supportDolbyHDRContents': false, 'tv.hw.displayType': 'unknown',
      'tv.hw.panelResolution': 'unknown', 'tv.model.mainboardMaker': 'Linux',
      'tv.model.modelname': 'Linux PC', 'tv.model.supportHDR': false, 'tv.model.supportTemp8K': false,
      'tv.model.TVBrandName': 'Linux', 'tv.model.TVManufacturer': 'Independent Linux host',
      'tv.nyx.firmwareVersion': '0.0.0', 'tv.nyx.platformVersion': '0.0.0', 'wee.platformBizType': 'Linux',
    };
  }
  function route(uri, params) {
    const match = /^(?:luna|palm):\/\/([^/?#]+)\/(.+)$/.exec(uri);
    if (!match) return failure(-32602);
    const service = match[1], method = match[2];
    if (service === 'com.webos.service.sm' && method === 'deviceid/getIDs') {
      if (!Array.isArray(params.idType) || params.idType.length !== 1 || params.idType[0] !== 'LGUDID') return failure(-32602);
      // The client indexes idList[0].idValue. This is a new local installation
      // identity, explicitly not an LG hardware identifier or certification.
      return { returnValue: true, idList: [{ idType: 'LinuxInstallationUUID', idValue: uuid.toLowerCase() }],
        platform: 'Linux', hardwareBound: false };
    }
    if (service === 'com.webos.service.tv.systemproperty' && method === 'getSystemInfo') {
      if (!keys(params.keys)) return failure(-32602);
      const available = { boardType: 'Linux', modelName: 'Linux PC', sdkVersion: '0.0.0', firmwareVersion: '0.0.0', UHD: 'false', OLED: 'false' };
      if (params.keys.some(key => !own(available, key))) return failure();
      const response = { returnValue: true, platform: 'Linux' };
      for (const key of params.keys) response[key] = available[key];
      return response;
    }
    if (service === 'com.webos.settingsservice' && method === 'getSystemSettings') {
      if (params.category !== 'network' || !keys(params.keys) || params.keys.some(key => key !== 'deviceName')) return failure();
      return { returnValue: true, settings: { deviceName }, platform: 'Linux' };
    }
    if (service === 'com.webos.service.config' && method === 'getConfigs') {
      if (!keys(params.configNames)) return failure(-32602);
      const available = configValues(), configs = {}, missingConfigs = [];
      for (const key of params.configNames) {
        if (own(available, key)) configs[key] = available[key]; else missingConfigs.push(key);
      }
      return { returnValue: true, configs, missingConfigs, platform: 'Linux' };
    }
    if (service === 'com.webos.service.tvpower' &&
        ['power/registerScreenSaverRequest', 'power/responseScreenSaverRequest'].includes(method)) {
      // The original client handles onFailure here. No OS screensaver/inhibit
      // provider is connected, so neither registration nor response is faked.
      return failure();
    }
    return failure();
  }
  class PalmServiceBridge {
    constructor() { this.onservicecallback = null; this._cancelled = false; this._generation = 0; this._timer = null; }
    call(uri, serialized) {
      this.cancel();
      if (disposed) return;
      this._cancelled = false;
      const generation = this._generation;
      let response;
      try {
        if (typeof uri !== 'string' || uri.length > 256 || typeof serialized !== 'string' || serialized.length > 8192) response = failure(-32602);
        else {
          const params = JSON.parse(serialized);
          response = !params || typeof params !== 'object' || Array.isArray(params) ? failure(-32602) : route(uri, params);
        }
      } catch { response = failure(-32602); }
      bridges.add(this);
      this._timer = later(() => {
        this._timer = null; bridges.delete(this);
        if (!this._cancelled && this._generation === generation && typeof this.onservicecallback === 'function') this.onservicecallback(JSON.stringify(response));
      });
    }
    cancel() {
      this._cancelled = true; ++this._generation;
      if (this._timer !== null) { win.clearTimeout(this._timer); tasks.delete(this._timer); this._timer = null; }
      bridges.delete(this);
    }
  }
  function deviceInfo(callback) { if (typeof callback === 'function') later(() => callback({ ...device })); }
  function serviceRequest(service, options = {}) {
    const bridge = new PalmServiceBridge();
    bridge.onservicecallback = serialized => {
      const response = JSON.parse(serialized);
      const callback = response.returnValue === false ? options.onFailure : options.onSuccess;
      if (typeof callback === 'function') callback(response);
      if (typeof options.onComplete === 'function') options.onComplete(response);
    };
    bridge.call(`${service.replace(/\/$/, '')}/${options.method || ''}`, JSON.stringify(options.parameters || {}));
    return { cancel() { bridge.cancel(); } };
  }
  function facade(source) {
    const result = {};
    if (source && typeof source === 'object') {
      const descriptors = Object.getOwnPropertyDescriptors(source);
      delete descriptors.deviceInfo;
      Object.defineProperties(result, descriptors);
    }
    Object.defineProperty(result, 'deviceInfo', { enumerable: true, configurable: true, value: deviceInfo });
    if (!result.service) result.service = { request: serviceRequest };
    return result;
  }
  const palm = {
    launchParams: '{}', identifier: 'com.steamdeckconsoleapps.spotify-tv', deviceInfo: JSON.stringify(device),
    isKeyboardVisible: false, country: '',
    activate() { if (typeof win.focus === 'function') win.focus(); }, stageReady() {},
  };
  for (const name of ['PalmSystem', 'webOSSystem']) Object.defineProperty(win, name, { value: palm, configurable: true, writable: true });
  Object.defineProperty(win, 'PalmServiceBridge', { value: PalmServiceBridge, configurable: true, writable: true });
  sdk = facade(original.get('webOS') && original.get('webOS').value);
  // The actual SDK replaces window.webOS and exports non-configurable getters.
  // A facade keeps its service implementation while retaining truthful deviceInfo.
  Object.defineProperty(win, 'webOS', { configurable: true, enumerable: true, get() { return sdk; }, set(value) { sdk = facade(value); } });
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const bridge of bridges) bridge.cancel();
    for (const task of tasks) win.clearTimeout(task);
    tasks.clear();
    for (const name of names) {
      const descriptor = original.get(name);
      if (descriptor) Object.defineProperty(win, name, descriptor); else delete win[name];
    }
  }
  Object.defineProperty(win, '__spotifyLinuxPlatformShim', { value: { dispose }, configurable: true });
  // Return only serializable facts through Electron's cross-world boundary.
  return { platform: 'Linux', sdkVersion: '0.0.0', screensaverConnected: false, localInstallationIdentity: true };
}

module.exports = { installLinuxPlatformShim };
