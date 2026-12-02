'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { parseBootstrap, validateEntry, MAX_BOOTSTRAP } = require('./policy.cjs');
function failure(code) { const error = new Error(code); error.code = code; return error; }
function configDirectory(env = process.env, home = os.homedir()) {
  const base = env.XDG_CONFIG_HOME || path.join(home, '.config');
  if (!path.isAbsolute(base)) throw failure('CONFIG_PATH_INVALID');
  return path.join(base, 'spotify-tv-linux');
}
function privateDirectory(directory) {
  if (!path.isAbsolute(directory)) throw failure('CONFIG_PATH_INVALID');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(directory);
  if (!st.isDirectory() || st.isSymbolicLink() || st.uid !== process.getuid()) throw failure('CONFIG_PATH_INVALID');
  fs.chmodSync(directory, 0o700);
  return directory;
}
function readFile(file, maxBytes, privateOnly = false) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || st.nlink !== 1 || st.size < 1 || st.size > maxBytes ||
        (privateOnly && (st.mode & 0o077))) throw failure('LOCAL_FILE_INVALID');
    return fs.readFileSync(fd, 'utf8');
  } finally { fs.closeSync(fd); }
}
function writePrivate(file, value) {
  const temporary = `${file}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  const fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  try { fs.writeFileSync(fd, value); } finally { fs.closeSync(fd); }
  try { fs.renameSync(temporary, file); fs.chmodSync(file, 0o600); }
  catch (error) { fs.rmSync(temporary, { force: true }); throw error; }
}
function importBootstrap(directory, source) {
  const entry = parseBootstrap(source);
  privateDirectory(directory);
  writePrivate(path.join(directory, 'bootstrap.json'), `${JSON.stringify({ schemaVersion: 1, entry })}\n`);
  return { imported: true };
}
function loadBootstrap(directory) {
  const file = path.join(directory, 'bootstrap.json');
  let content;
  try { content = readFile(file, MAX_BOOTSTRAP, true); }
  catch (error) { if (error.code === 'ENOENT') return null; throw failure('BOOTSTRAP_STORE_INVALID'); }
  let record;
  try { record = JSON.parse(content); } catch { throw failure('BOOTSTRAP_STORE_INVALID'); }
  if (!record || record.schemaVersion !== 1 || Object.keys(record).sort().join(',') !== 'entry,schemaVersion') throw failure('BOOTSTRAP_STORE_INVALID');
  return validateEntry(record.entry);
}
// Optional package application credential. This is separate from owner-private
// user storage: a read-only AppImage file can legitimately be owned by root.
function inspectBundledBootstrap(file) {
  try {
    const st = fs.lstatSync(file);
    return st.isFile() && !st.isSymbolicLink() && st.nlink === 1 && st.size > 0 &&
      st.size <= MAX_BOOTSTRAP && (st.mode & 0o022) === 0 ? 'present' : 'invalid';
  } catch (error) { return error.code === 'ENOENT' ? 'absent' : 'invalid'; }
}
function loadBootstrapOrBundle(directory, bundledFile) {
  const local = loadBootstrap(directory);
  if (local !== null) return local;
  const presence = inspectBundledBootstrap(bundledFile);
  if (presence === 'absent') return null;
  if (presence !== 'present') throw failure('BUNDLED_BOOTSTRAP_INVALID');
  let source;
  try {
    const fd = fs.openSync(bundledFile, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.nlink !== 1 || st.size < 1 || st.size > MAX_BOOTSTRAP || (st.mode & 0o022)) throw failure('BUNDLED_BOOTSTRAP_INVALID');
      source = fs.readFileSync(fd, 'utf8');
    } finally { fs.closeSync(fd); }
    const entry = parseBootstrap(source);
    importBootstrap(directory, source);
    return entry;
  } catch { throw failure('BUNDLED_BOOTSTRAP_INVALID'); }
}
function loadIdentity(directory) {
  const file = path.join(directory, 'linux-device-id');
  let id;
  try { id = readFile(file, 64, true).trim(); }
  catch (error) {
    if (error.code !== 'ENOENT') throw failure('LOCAL_IDENTITY_INVALID');
    id = crypto.randomUUID(); writePrivate(file, `${id}\n`);
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw failure('LOCAL_IDENTITY_INVALID');
  return id;
}
module.exports = { configDirectory, privateDirectory, readFile, writePrivate, importBootstrap, loadBootstrap, inspectBundledBootstrap, loadBootstrapOrBundle, loadIdentity };
