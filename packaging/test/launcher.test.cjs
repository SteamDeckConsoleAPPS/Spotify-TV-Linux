'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { APP_FILES, SOURCE_FILES, stageApp } = require('../stage-app.cjs');
const ROOT = path.resolve(__dirname, '../..');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spotify-package-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appdir = path.join(root, 'App With Spaces'), electron = path.join(appdir, 'opt/electron/electron');
  fs.mkdirSync(path.dirname(electron), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'packaging/AppRun'), path.join(appdir, 'AppRun'));
  fs.chmodSync(path.join(appdir, 'AppRun'), 0o755);
  fs.writeFileSync(electron, '#!/bin/sh\nprintf "node=%s\\n" "${ELECTRON_RUN_AS_NODE:-0}"\nprintf "arg=%s\\n" "$@"\nif [ "${FAKE_ERROR:-0}" = 1 ]; then echo "No usable sandbox!" >&2; exit 42; fi\n', { mode: 0o755 });
  fs.appendFileSync(electron, 'if [ -n "${FAKE_RESTART:-}" ]; then\n count=0\n if [ -f "$HOME/restart-count" ]; then read -r count < "$HOME/restart-count"; fi\n count=$((count + 1))\n printf "%s\\n" "$count" > "$HOME/restart-count"\n if [ "$FAKE_RESTART" = always ] || [ "$count" -eq 1 ]; then exit 75; fi\nfi\n');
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
  assert.equal(result.code, 'HOST_FILES_READY'); assert.equal(result.credentialRequired, false); assert.equal(result.frontend,'vidaa');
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
test('VIDAA staging rejects legacy bootstrap options instead of bundling credentials', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spotify-no-bootstrap-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const destination = path.join(root, 'not-created');
  assert.throws(() => stageApp({ destination, bootstrapFile: '/private/not-read.html' }), /PACKAGE_BOOTSTRAP_UNSUPPORTED/);
  assert.equal(fs.existsSync(destination), false);
  assert.ok(SOURCE_FILES.every(file => !file.includes('bundled-bootstrap')));
});
test('AppRun keeps the parent alive for exactly one component-triggered process restart', t => {
  const f=fixture(t),out=f.run(['--fullscreen'],{DISPLAY:':1',FAKE_RESTART:'once'});
  assert.equal(out.status,0);assert.equal((out.stdout.match(/^node=/gm)||[]).length,2);
  assert.equal(fs.readFileSync(path.join(f.root,'restart-count'),'utf8').trim(),'2');
  assert.equal((out.stdout.match(/^arg=--fullscreen$/gm)||[]).length,2);
  assert.doesNotMatch(out.stdout,/--no-sandbox/);
});
test('AppRun never loops indefinitely when two consecutive children request restart', t => {
  const f=fixture(t),out=f.run([],{DISPLAY:':1',FAKE_RESTART:'always'});
  assert.equal(out.status,75);assert.equal((out.stdout.match(/^node=/gm)||[]).length,2);
  assert.match(out.stderr,/SPOTIFY_TV_COMPONENT_RESTART_LIMIT/);
});
test('Steam-style SIGTERM is forwarded to the owned runtime and AppRun waits for it', async t => {
  const f=fixture(t),runtime=path.join(f.appdir,'opt/electron/electron');
  fs.writeFileSync(runtime,'#!/usr/bin/env node\nconst fs=require("node:fs"),path=require("node:path");\nfs.writeFileSync(path.join(process.env.HOME,"child-pid"),String(process.pid));\nprocess.on("SIGTERM",()=>{fs.writeFileSync(path.join(process.env.HOME,"child-stopped"),"yes");process.exit(0);});\nsetInterval(()=>{},1000);\n',{mode:0o755});
  const child=cp.spawn(path.join(f.appdir,'AppRun'),[],{env:{PATH:process.env.PATH,HOME:f.root,XDG_STATE_HOME:f.state,DISPLAY:':1'},stdio:'ignore'});
  let runtimePid;
  t.after(()=>{try{child.kill('SIGKILL');}catch{}if(runtimePid){try{process.kill(runtimePid,'SIGKILL');}catch{}}});
  const closed=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
  const started=Date.now();while(!fs.existsSync(path.join(f.root,'child-pid'))){assert.ok(Date.now()-started<3000,'owned runtime must start');await new Promise(r=>setTimeout(r,10));}
  runtimePid=Number(fs.readFileSync(path.join(f.root,'child-pid'),'utf8'));
  child.kill('SIGTERM');let timer;const result=await Promise.race([closed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('owned shutdown timed out')),3000);})]);clearTimeout(timer);
  assert.equal(result.code,143);assert.equal(fs.readFileSync(path.join(f.root,'child-stopped'),'utf8'),'yes');
  assert.throws(()=>process.kill(runtimePid,0),error=>error.code==='ESRCH');runtimePid=null;
});
