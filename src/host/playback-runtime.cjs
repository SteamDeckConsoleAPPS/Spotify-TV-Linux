'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const MARKER_NAME = 'playback-runtime.json';
const MAX_MARKER_BYTES = 2048;
const inFlight = new Map();
const tokenKey = Symbol.for('spotify-tv-linux.playback-process-token');
if (!Object.prototype.hasOwnProperty.call(globalThis, tokenKey))
  Object.defineProperty(globalThis, tokenKey, { value: crypto.randomUUID() });
const PROCESS_TOKEN = globalThis[tokenKey];
const VERSION = /^\d+(?:\.\d+){1,5}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINAL_CODES = new Set([
  'PLAYBACK_READY','PLAYBACK_RESTART_REQUIRED','PLAYBACK_RUNTIME_UNAVAILABLE',
  'PLAYBACK_ARGUMENT_INVALID','PLAYBACK_COMPONENT_FAILED','PLAYBACK_COMPONENT_TIMEOUT',
  'PLAYBACK_STATE_INVALID','PLAYBACK_STATE_FAILED',
]);
function validVersion(value) { return typeof value === 'string' && value.length <= 64 && VERSION.test(value); }
function result(status, code, version = null) {
  const value = { status, code, restartRequired: status === 'restart-required', componentVersion: version };
  if (status === 'restart-required') value.exitCode = 75;
  return value;
}
function error(code) { const failure = new Error(code); failure.code = code; return failure; }
function privateDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw error('PLAYBACK_STATE_INVALID');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (!stat.isDirectory() || stat.isSymbolicLink() || (uid !== null && stat.uid !== uid) || (stat.mode & 0o077))
    throw error('PLAYBACK_STATE_INVALID');
  // Resolve legitimate ancestor links (for example /home -> /var/home). The
  // selected directory and the fixed marker itself must not be symlinks.
  return fs.realpathSync(directory);
}
function schema(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== 1 ||
      Object.keys(value).sort().join(',') !== 'componentVersion,phase,pid,processToken,runtimeVersion,schemaVersion' ||
      !validVersion(value.componentVersion) || !validVersion(value.runtimeVersion) ||
      !['restart-pending','ready'].includes(value.phase) || !Number.isInteger(value.pid) || value.pid < 1 || value.pid > 2147483647 ||
      typeof value.processToken !== 'string' || !UUID.test(value.processToken)) return false;
  return true;
}
function readMarker(file) {
  let descriptor;
  try { descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); }
  catch (failure) { if (failure.code === 'ENOENT') return { value: null, corrupt: false }; throw error('PLAYBACK_STATE_INVALID'); }
  try {
    const stat = fs.fstatSync(descriptor);
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    if (!stat.isFile() || stat.nlink !== 1 || (uid !== null && stat.uid !== uid) || (stat.mode & 0o077) || stat.size > MAX_MARKER_BYTES)
      throw error('PLAYBACK_STATE_INVALID');
    const bytes = fs.readFileSync(descriptor);
    if (bytes.length !== stat.size || bytes.length > MAX_MARKER_BYTES) throw error('PLAYBACK_STATE_INVALID');
    let value;
    try { value = JSON.parse(bytes.toString('utf8')); } catch { return { value: null, corrupt: true, stat }; }
    return schema(value) ? { value, corrupt: false } : { value: null, corrupt: true, stat };
  } finally { fs.closeSync(descriptor); }
}
function quarantine(file, original) {
  const current = fs.lstatSync(file);
  if (current.isSymbolicLink() || current.ino !== original.ino || current.dev !== original.dev) throw error('PLAYBACK_STATE_INVALID');
  fs.renameSync(file, path.join(path.dirname(file), `playback-runtime.invalid-${crypto.randomBytes(8).toString('hex')}.json`));
}
function writeMarker(file, value) {
  const temporary = path.join(path.dirname(file), `.playback-runtime-${process.pid}-${crypto.randomBytes(8).toString('hex')}.tmp`);
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(value) + '\n');
    fs.fsyncSync(descriptor); fs.closeSync(descriptor); descriptor = undefined;
    fs.renameSync(temporary, file);
  } catch { throw error('PLAYBACK_STATE_FAILED'); }
  finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    try { fs.unlinkSync(temporary); } catch {}
  }
}
async function componentReady(components, timeoutMs, timers) {
  let timer;
  try {
    components.updatesEnabled = true;
    const id = components.WIDEVINE_CDM_ID;
    await Promise.race([
      components.whenReady([id]),
      new Promise((_, reject) => { timer = timers.setTimeout(() => reject(error('PLAYBACK_COMPONENT_TIMEOUT')), timeoutMs); }),
    ]);
    const value = components.status()[id];
    const version = value && value.version;
    if (!validVersion(version)) throw error('PLAYBACK_COMPONENT_FAILED');
    return version;
  } catch (failure) {
    throw error(failure && failure.code === 'PLAYBACK_COMPONENT_TIMEOUT' ? 'PLAYBACK_COMPONENT_TIMEOUT' : 'PLAYBACK_COMPONENT_FAILED');
  } finally { if (timer !== undefined) timers.clearTimeout(timer); }
}
/** Call after app.whenReady(), with the app's already selected private config directory.
 * No account/session files are read, copied or reset. Native component registration
 * remains authoritative; this module never manufactures an EME capability.
 */
async function preparePlaybackRuntime({ components, configDir, runtimeVersion, platform = process.platform,
  timeoutMs = 45000, onProgress, pid = process.pid, processToken = PROCESS_TOKEN,
  timers = { setTimeout, clearTimeout } } = {}) {
  if (!validVersion(runtimeVersion) || !Number.isInteger(timeoutMs) || timeoutMs < 30000 || timeoutMs > 55000 ||
      !Number.isInteger(pid) || pid < 1 || pid > 2147483647 || typeof processToken !== 'string' || !UUID.test(processToken) ||
      !timers || typeof timers.setTimeout !== 'function' || typeof timers.clearTimeout !== 'function' ||
      !['linux','darwin','win32'].includes(platform)) return result('failed','PLAYBACK_ARGUMENT_INVALID');
  if (!components || typeof components.whenReady !== 'function' || typeof components.status !== 'function' ||
      typeof components.WIDEVINE_CDM_ID !== 'string' || !components.WIDEVINE_CDM_ID || components.WIDEVINE_CDM_ID.length > 128)
    return result('failed','PLAYBACK_RUNTIME_UNAVAILABLE');
  let directory;
  try { directory = privateDirectory(configDir); }
  catch { return result('failed','PLAYBACK_STATE_INVALID'); }
  const current = inFlight.get(directory);
  if (current) {
    if (current.runtimeVersion !== runtimeVersion || current.platform !== platform) return result('failed','PLAYBACK_STATE_INVALID');
    return current.promise;
  }
  const progress = code => { try { if (typeof onProgress === 'function') onProgress(code); } catch {} };
  // Defer work until after publishing the lock, including progress callbacks.
  const promise = Promise.resolve().then(async () => {
    let version = null;
    try {
      progress('PLAYBACK_COMPONENT_CHECKING');
      const markerFile = path.join(directory, MARKER_NAME);
      let marker = readMarker(markerFile);
      if (marker.corrupt) { quarantine(markerFile, marker.stat); marker = { value: null }; progress('PLAYBACK_STATE_RECOVERED'); }
      progress('PLAYBACK_COMPONENT_DOWNLOADING');
      version = await componentReady(components, timeoutMs, timers);
      progress('PLAYBACK_COMPONENT_AVAILABLE');
      const previous = marker.value;
      const matches = previous && previous.componentVersion === version && previous.runtimeVersion === runtimeVersion;
      const own = { schemaVersion: 1, componentVersion: version, runtimeVersion, pid, processToken };
      if (platform === 'linux' && (!matches || (previous.phase === 'restart-pending' && previous.pid === pid && previous.processToken === processToken))) {
        if (!matches) writeMarker(markerFile, { ...own, phase: 'restart-pending' });
        return result('restart-required','PLAYBACK_RESTART_REQUIRED',version);
      }
      if (!matches || previous.phase !== 'ready') writeMarker(markerFile, { ...own, phase: 'ready' });
      return result('ready','PLAYBACK_READY',version);
    } catch (failure) {
      const code = failure && FINAL_CODES.has(failure.code) ? failure.code : 'PLAYBACK_STATE_FAILED';
      return result('failed',code,version);
    }
  });
  inFlight.set(directory,{ runtimeVersion, platform, promise });
  try { return await promise; } finally { if (inFlight.get(directory)?.promise === promise) inFlight.delete(directory); }
}
module.exports = { preparePlaybackRuntime };
