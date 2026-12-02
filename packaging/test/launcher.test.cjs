'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { APP_FILES, SOURCE_FILES, readBootstrap, stageApp } = require('../stage-app.cjs');
const ROOT = path.resolve(__dirname, '../..');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spotify-package-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appdir = path.join(root, 'App With Spaces'), electron = path.join(appdir, 'opt/electron/electron');
  fs.mkdirSync(path.dirname(electron), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'packaging/AppRun'), path.join(appdir, 'AppRun'));
  fs.chmodSync(path.join(appdir, 'AppRun'), 0o755);
  fs.writeFileSync(electron, '#!/bin/sh\nprintf "node=%s\\n" "${ELECTRON_RUN_AS_NODE:-0}"\nprintf "arg=%s\\n" "$@"\nif [ "${FAKE_ERROR:-0}" = 1 ]; then echo "No usable sandbox!" >&2; exit 42; fi\n', { mode: 0o755 });
  const state = path.join(root, 'state');
  function run(args = [], extra = {}) {
    const env = { PATH: process.env.PATH, HOME: root, XDG_STATE_HOME: state, ...extra };
    return cp.spawnSync(path.join(appdir, 'AppRun'), args, { env, encoding: 'utf8' });
  }
  return { root, appdir, state, run };
}
test('check starts bundled runtime without display, user state or sandbox override', t => {
  const f = fixture(t), out = f.run(['--check']);
  assert.equal(out.status, 0); assert.match(out.stdout, /^node=1/m);
  assert.match(out.stdout, /arg=--check/); assert.doesNotMatch(out.stdout, /--no-sandbox/);
  assert.equal(fs.existsSync(f.state), false);
});
test('desktop preserves argument boundaries, selects X11 and retains sandbox', t => {
  const f = fixture(t), out = f.run(['--example', 'two words'], { DISPLAY: ':1', ELECTRON_RUN_AS_NODE: '1' });
  assert.equal(out.status, 0); assert.match(out.stdout, /^node=0/m);
  assert.match(out.stdout, /arg=--ozone-platform=x11/); assert.match(out.stdout, /arg=two words/);
  assert.doesNotMatch(out.stdout, /arg=--fullscreen|arg=--no-sandbox/);
  assert.equal(fs.statSync(path.join(f.state, 'spotify-tv-linux')).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(f.state, 'spotify-tv-linux/startup.log')).mode & 0o777, 0o600);
});
test('Wayland-only selects Wayland and Gaming Mode alone enables fullscreen', t => {
  const f = fixture(t), out = f.run([], { WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: f.root, SteamGamepadUI: '1' });
  assert.equal(out.status, 0); assert.match(out.stdout, /arg=--ozone-platform=wayland/);
  assert.match(out.stdout, /arg=--fullscreen/);
});
test('missing display reports an actionable private failure and does not launch', t => {
  const f = fixture(t), out = f.run();
  assert.equal(out.status, 78); assert.match(out.stderr, /SPOTIFY_TV_NO_DISPLAY/);
  assert.equal(out.stdout, '');
});
test('sandbox failure is logged and propagated without a fallback launch', t => {
  const f = fixture(t), out = f.run([], { DISPLAY: ':1', FAKE_ERROR: '1' });
  assert.equal(out.status, 42); assert.match(out.stderr, /SPOTIFY_TV_SANDBOX_UNAVAILABLE/);
  assert.doesNotMatch(out.stdout, /--no-sandbox/);
  assert.equal((out.stdout.match(/^node=/gm) || []).length, 1);
});
test('help works without a display and explains FUSE-free extraction', t => {
  const f = fixture(t), out = f.run(['--help']);
  assert.equal(out.status, 0); assert.match(out.stdout, /--appimage-extract-and-run/);
  assert.equal(fs.existsSync(f.state), false);
});
test('staging includes only regular allowlisted public files with no private package metadata', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spotify-stage-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source'), dest = path.join(root, 'dest');
  for (const file of APP_FILES) { const p = path.join(source, file); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'public fixture'); }
  fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'spotify-tv-linux', version: '0.1.0-preview.1', description: 'test', secret: 'must-not-copy' }));
  fs.mkdirSync(path.join(source, 'build/private'), { recursive: true }); fs.writeFileSync(path.join(source, 'build/private/secret.json'), 'private');
  const manifest = stageApp({ root: source, destination: dest });
  assert.equal(manifest.files.length, APP_FILES.length);
  assert.equal(fs.existsSync(path.join(dest, 'build')), false);
  assert.doesNotMatch(fs.readFileSync(path.join(dest, 'package.json'), 'utf8'), /secret|must-not-copy/);
  assert.ok(manifest.files.every(item => /^[0-9a-f]{64}$/.test(item.sha256)));
  assert.throws(() => stageApp({ root: source, destination: dest }), /DESTINATION_EXISTS/);
  fs.unlinkSync(path.join(source, APP_FILES[0])); fs.symlinkSync(path.join(source, APP_FILES[1]), path.join(source, APP_FILES[0]));
  assert.throws(() => stageApp({ root: source, destination: path.join(root, 'symlinked') }), /NOT_REGULAR/);
});
test('actual staged host resolves its require graph and every setup resource without dependencies or credentials', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spotify-real-stage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const destination = path.join(root, 'app');
  stageApp({ destination });
  const out = cp.spawnSync(process.execPath, [path.join(destination, 'src/host/main.cjs'), '--check'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root, XDG_CONFIG_HOME: path.join(root, 'config') },
  });
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.equal(result.code, 'HOST_FILES_READY'); assert.equal(result.credentialBundled, false);
  assert.ok(result.files.every(file => file.present));
  assert.equal(fs.existsSync(path.join(root, 'config')), false);
  const actual = [];
  function collect(dir, prefix = '') { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) collect(path.join(dir, entry.name), relative + '/'); else actual.push(relative);
  } }
  collect(destination);
  assert.deepEqual(actual.sort(), [...APP_FILES, 'package.json', 'package-manifest.json'].sort());
});
test('explicit private bootstrap staging canonicalizes only authorized frontend startup and reports truthful artifact metadata', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spotify-private-package-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const input = path.join(root, 'authorized.html'), dest = path.join(root, 'private-app');
  const url = 'https://api-partner.spotify.com/tvapp?platform=webos4plus#synthetic-test-authorization';
  fs.writeFileSync(input, `<p>not copied</p><script>location.href='${url}';</script><script>throw new Error('never execute')</script>`, { mode: 0o600 });
  const manifest = stageApp({ destination: dest, bootstrapFile: input });
  const staged = fs.readFileSync(path.join(dest, 'bundled-bootstrap.html'), 'utf8');
  assert.equal(staged, `<script>location.href='${url}';</script>\n`);
  assert.equal(manifest.credentialFree, false); assert.equal(manifest.bootstrapIncluded, true);
  assert.equal(manifest.containsAccountSession, false);
  assert.ok(manifest.files.find(file => file.path === 'bundled-bootstrap.html'));
  assert.ok(SOURCE_FILES.every(file => !file.endsWith('bundled-bootstrap.html')));
  assert.doesNotMatch(JSON.stringify(manifest), /synthetic-test-authorization|authorized\.html|not copied/);
});
test('private bootstrap input rejects links, directories, foreign frontends and oversized files without exposing input details', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spotify-private-input-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const input = path.join(root, 'private-name.html'), link = path.join(root, 'link');
  fs.writeFileSync(input, '<script>location.href="https://example.com/#private-test-value";</script>');
  fs.symlinkSync(input, link);
  for (const filename of [input, link, root, 'relative.html']) {
    assert.throws(() => readBootstrap(ROOT, filename), error => error.message === 'PACKAGE_BOOTSTRAP_INVALID');
  }
  fs.writeFileSync(input, 'x'.repeat(4097));
  assert.throws(() => readBootstrap(ROOT, input), /^Error: PACKAGE_BOOTSTRAP_INVALID$/);
});
test('invalid optional bootstrap fails before creating a partial staged application', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spotify-private-invalid-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const destination = path.join(root, 'not-created');
  assert.throws(() => stageApp({ destination, bootstrapFile: path.join(root, 'absent') }), /PACKAGE_BOOTSTRAP_INVALID/);
  assert.equal(fs.existsSync(destination), false);
});
