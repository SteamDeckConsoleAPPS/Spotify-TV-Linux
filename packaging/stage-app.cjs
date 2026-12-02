'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ROOT = path.resolve(__dirname, '..');
// Exact public allowlist: never recurse into build/, node_modules/, the user's
// home, an IPK extraction, credentials, imported web assets or application state.
const APP_FILES = Object.freeze([
  'src/host/main.cjs', 'src/host/playback-runtime.cjs',
  'src/host/gamepad-input.cjs', 'src/host/remote-preload.cjs',
  'src/host/setup-preload.cjs', 'src/host/setup.html',
  'src/host/policy.cjs', 'src/host/storage.cjs', 'src/host/pairing-entry.cjs',
  'src/host/setup.css', 'src/host/setup.js',
  'assets/spotify-tv-linux.svg', 'assets/spotify-tv-linux.png', 'LICENSE',
  'README.md', 'README.el.md', 'docs/SETUP.md', 'docs/PLAYER-INITIALIZATION.md',
]);
const SOURCE_FILES = Object.freeze([
  ...APP_FILES, 'package.json', 'package-lock.json',
  'packaging/AppRun', 'packaging/build-appimage.sh', 'packaging/stage-app.cjs', 'packaging/run-source.cjs',
  'packaging/tooling.json', 'packaging/spotify-tv-linux.desktop',
  'packaging/NOTICE.md', 'packaging/spotify-tv-linux.appdata.xml',
  'packaging/test/launcher.test.cjs', 'packaging/test/source-runner.test.cjs', '.github/workflows/appimage.yml',
]);
function copyRegular(root, destination, relative) {
  const source = path.join(root, relative), target = path.join(destination, relative);
  const stat = fs.lstatSync(source);
  if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(source) !== source) throw new Error('PACKAGE_SOURCE_NOT_REGULAR: ' + relative);
  if (stat.size > 2 * 1024 * 1024) throw new Error('PACKAGE_SOURCE_TOO_LARGE: ' + relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
  fs.chmodSync(target, 0o644);
  return { path: relative, sha256: crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex') };
}
function stageApp({ root = ROOT, destination, revision = 'local', bootstrapFile }) {
  root = fs.realpathSync(root);
  if (!destination || !path.isAbsolute(destination)) throw new Error('PACKAGE_DESTINATION_REQUIRED');
  if (!/^(?:local|[0-9a-f]{40})$/.test(revision)) throw new Error('PACKAGE_REVISION_INVALID');
  if (fs.existsSync(destination)) throw new Error('PACKAGE_DESTINATION_EXISTS');
  if (bootstrapFile !== undefined) throw new Error('PACKAGE_BOOTSTRAP_UNSUPPORTED');
  fs.mkdirSync(destination, { recursive: true });
  const metadata = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const packaged = { name: metadata.name, version: metadata.version,
    description: metadata.description, main: 'src/host/main.cjs', private: true };
  const files = APP_FILES.map(file => copyRegular(root, destination, file));
  fs.writeFileSync(path.join(destination, 'package.json'), JSON.stringify(packaged, null, 2) + '\n');
  const manifest = { version: metadata.version, sourceRevision: revision, architecture: 'x86_64',
    credentialFree: true, bootstrapIncluded: false, containsAccountSession: false,
    originalWebAssetsIncluded: false, files };
  fs.writeFileSync(path.join(destination, 'package-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
if (require.main === module) {
  const result = stageApp({ destination: process.argv[2], revision: process.argv[3] || 'local', bootstrapFile: process.env.TV_BOOTSTRAP_FILE });
  process.stdout.write(JSON.stringify({ staged: result.files.length, version: result.version }) + '\n');
}
module.exports = { APP_FILES, SOURCE_FILES, copyRegular, stageApp };
