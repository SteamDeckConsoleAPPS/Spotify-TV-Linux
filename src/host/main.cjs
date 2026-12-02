'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const policy = require('./policy.cjs');
const storage = require('./storage.cjs');
const { installLinuxPlatformShim } = require('./platform-shim.cjs');
const { installGamepadInput } = require('./gamepad-input.cjs');
const { installPairingEntry } = require('./pairing-entry.cjs');
const REQUIRED = ['setup.html','setup.js','setup.css','setup-preload.cjs','remote-preload.cjs','platform-shim.cjs','gamepad-input.cjs','pairing-entry.cjs'];
function check({ appPath = path.resolve(__dirname, '../..') } = {}) {
  const files = REQUIRED.map(name => ({ name, present: fs.existsSync(path.join(__dirname, name)) }));
  // Presence is stat-only: headless checks never read a bundled credential.
  const bundled = storage.inspectBundledBootstrap(path.join(appPath, 'bundled-bootstrap.html'));
  const ready = files.every(file => file.present) && bundled !== 'invalid';
  return { schemaVersion: 1, status: ready ? 'ready' : 'failed', code: bundled === 'invalid' ? 'BUNDLED_BOOTSTRAP_INVALID' : ready ? 'HOST_FILES_READY' : 'HOST_FILES_MISSING', readyFor: 'setup', credentialBundled: bundled === 'present', logicalViewport: { width: 1280, height: 720 }, files };
}
function captureDelay(args) {
  const found = args.find(arg => arg.startsWith('--capture-after-ms='));
  if (!found) return null;
  const value = Number(found.slice('--capture-after-ms='.length));
  if (!Number.isInteger(value) || value < 1000 || value > 120000) throw new Error('CAPTURE_ARGUMENT_INVALID');
  return value;
}
function fixedStatus(code, imported = false, remote = false) { return { code, imported: imported === true, remote: remote === true }; }
function isSetupSender(event, contents, visible) {
  return visible === true && event.sender === contents && event.senderFrame === contents.mainFrame;
}
async function launch() {
  process.umask(0o077);
  const { app, BrowserWindow, WebContentsView, session, dialog, ipcMain } = require('electron');
  let window, remote, setupVisible = true, entry = null;
  const directory = storage.privateDirectory(storage.configDirectory());
  const userData = storage.privateDirectory(path.join(directory, 'chromium'));
  app.setPath('userData', userData);
  app.setPath('crashDumps', storage.privateDirectory(path.join(directory, 'crash-dumps')));
  app.commandLine.appendSwitch('disable-logging');
  app.commandLine.appendSwitch('log-level', '3');
  app.commandLine.appendSwitch('disable-crash-reporter');
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  app.on('second-instance', () => { if (window && !window.isDestroyed()) { window.show(); window.focus(); } });
  app.on('window-all-closed', () => app.quit());
  // Fixed codes only, retained in memory. Never print page URLs/messages or credentials.
  const events = [];
  const record = code => { events.push(code); if (events.length > 128) events.shift(); };
  const status = code => fixedStatus(code, entry !== null, !setupVisible);
  function updateSetup(code) {
    if (window && !window.isDestroyed()) window.webContents.send('setup:state', status(code));
  }
  function layout() {
    if (!remote || !window || window.isDestroyed()) return;
    const [width, height] = window.getContentSize();
    const viewport = policy.logicalViewport(width, height);
    remote.setBounds(viewport.bounds);
    remote.webContents.setZoomFactor(viewport.zoomFactor);
  }
  function showSetup(code = 'READY') {
    if (remote) {
      window.contentView.removeChildView(remote);
      if (!remote.webContents.isDestroyed()) remote.webContents.close();
      remote = null;
    }
    setupVisible = true;
    updateSetup(code);
    window.webContents.focus();
  }
  function shortcut(event, input) {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { event.preventDefault(); window.setFullScreen(!window.isFullScreen()); }
    if (input.control && input.key === ',') { event.preventDefault(); showSetup(); }
  }
  try {
    const captureAfter = captureDelay(process.argv);
    const importedArgument = process.argv.find(value => value.startsWith('--import-bootstrap='));
    if (importedArgument) {
      const file = importedArgument.slice('--import-bootstrap='.length);
      if (!path.isAbsolute(file)) throw new Error('IMPORT_PATH_INVALID');
      storage.importBootstrap(directory, storage.readFile(file, policy.MAX_BOOTSTRAP));
    }
    entry = storage.loadBootstrapOrBundle(directory, path.join(app.getAppPath(), 'bundled-bootstrap.html'));
    await app.whenReady();
    const identity = storage.loadIdentity(directory);
    const metadata = {
      deviceId: identity, deviceName: 'Linux PC', kernelVersion: os.release(),
      runtimeVersion: `Electron ${process.versions.electron}; Chromium ${process.versions.chrome}`,
      appVersion: '2.0.37', hostVersion: app.getVersion(), screenWidth: 1280, screenHeight: 720,
      viewportIsLogical: true,
    };
    const setupPreload = path.join(directory, 'setup-preload.cjs');
    storage.writePrivate(setupPreload, policy.buildPreload(fs.readFileSync(path.join(__dirname, 'setup-preload.cjs'),'utf8'), { GAMEPAD: installGamepadInput }, metadata));
    const remotePreload = path.join(directory, 'remote-preload.cjs');
    const remoteSession = session.fromPartition('persist:spotify-tv');
    remoteSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      const allowed = policy.trustedResource(details.url) || details.url.startsWith('blob:https://api-partner.spotify.com/') || details.url.startsWith('data:');
      if (!allowed) record('RESOURCE_BLOCKED');
      callback({ cancel: !allowed });
    });
    remoteSession.webRequest.onBeforeSendHeaders((details, callback) => {
      const headers = { ...details.requestHeaders };
      for (const key of Object.keys(headers)) if (key.toLowerCase() === 'referer') {
        try { if (policy.trustedResource(headers[key])) headers[key] = `${new URL(headers[key]).origin}/`; else delete headers[key]; }
        catch { delete headers[key]; }
      }
      callback({ requestHeaders: headers });
    });
    const permissionAllowed = (name, origin) => ['fullscreen','mediaKeySystem'].includes(name) && policy.trustedResource(origin);
    remoteSession.setPermissionCheckHandler((_contents, name, origin) => permissionAllowed(name, origin));
    remoteSession.setPermissionRequestHandler((contents, name, callback) => callback(permissionAllowed(name, contents.getURL())));
    window = new BrowserWindow({
      width: 1280, height: 720, useContentSize: true, minWidth: 640, minHeight: 360,
      fullscreen: process.argv.includes('--fullscreen'), backgroundColor: '#000000',
      title: 'Spotify TV for Linux', autoHideMenuBar: true,
      webPreferences: { preload: setupPreload, contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, devTools: false },
    });
    window.setMenu(null);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    window.webContents.on('before-input-event', shortcut);
    window.on('resize', layout);
    window.on('closed', () => { if (remote && !remote.webContents.isDestroyed()) remote.webContents.close(); remote = null; });
    async function openTV(startAtPairing = false) {
      if (!entry || window.isDestroyed()) return status('IMPORT_FAILED');
      if (remote) showSetup();
      storage.writePrivate(remotePreload, policy.buildPreload(fs.readFileSync(path.join(__dirname,'remote-preload.cjs'),'utf8'), { PLATFORM: installLinuxPlatformShim, GAMEPAD: installGamepadInput, PAIRING: installPairingEntry }, { ...metadata, startAtPairing }));
      const view = new WebContentsView({ webPreferences: {
        preload: remotePreload, session: remoteSession, contextIsolation: true, sandbox: true,
        nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false,
        devTools: false, autoplayPolicy: 'user-gesture-required', navigateOnDragDrop: false, safeDialogs: true,
      } });
      remote = view;
      setupVisible = false;
      updateSetup('READY');
      window.contentView.addChildView(view);
      layout();
      view.webContents.setWindowOpenHandler(() => { record('WINDOW_BLOCKED'); return { action:'deny' }; });
      view.webContents.on('will-attach-webview', event => event.preventDefault());
      for (const name of ['will-navigate','will-redirect']) view.webContents.on(name, (event, url) => { if (!policy.trustedNavigation(url)) { event.preventDefault(); record('NAVIGATION_BLOCKED'); } });
      view.webContents.on('console-message', event => { event.preventDefault(); record(policy.classifyConsole(event.level, event.message)); });
      view.webContents.on('render-process-gone', () => { record('RENDERER_GONE'); if (remote === view) showSetup('HOST_FAILED'); });
      view.webContents.on('before-input-event', shortcut);
      view.webContents.on('did-finish-load', () => { if (remote === view) layout(); });
      try { await view.webContents.loadURL(entry); if (remote === view) { layout(); view.webContents.focus(); } }
      catch { record('LOAD_FAILED'); if (remote === view) showSetup('LOAD_FAILED'); }
      return status(setupVisible ? 'LOAD_FAILED' : 'READY');
    }
    const allowed = event => isSetupSender(event, window.webContents, setupVisible);
    ipcMain.handle('setup:import', async event => {
      if (!allowed(event)) return fixedStatus('DENIED');
      const result = await dialog.showOpenDialog(window, { title:'Import your Spotify TV bootstrap', properties:['openFile'], filters:[{name:'TV bootstrap HTML',extensions:['html','htm']}] });
      if (result.canceled || result.filePaths.length !== 1) return status('IMPORT_CANCELLED');
      try { storage.importBootstrap(directory, storage.readFile(result.filePaths[0],policy.MAX_BOOTSTRAP)); entry=storage.loadBootstrap(directory); return status('READY'); }
      catch { return status('IMPORT_FAILED'); }
    });
    ipcMain.handle('setup:open-login', event => allowed(event) ? openTV(true) : fixedStatus('DENIED'));
    ipcMain.handle('setup:fullscreen', (event, enabled) => {
      if (!allowed(event) || typeof enabled !== 'boolean') return fixedStatus('DENIED');
      window.setFullScreen(enabled); return status('READY');
    });
    ipcMain.on('host:status', (event, code) => {
      if (remote && event.sender === remote.webContents && event.senderFrame === remote.webContents.mainFrame && ['SHIM_READY','SHIM_FAILED'].includes(code)) record(code);
    });
    await window.loadFile(path.join(__dirname,'setup.html'));
    updateSetup(entry ? 'READY' : 'SETUP_REQUIRED');
    if (entry && !process.argv.includes('--setup')) await openTV(process.argv.includes('--open-login'));
    if (captureAfter !== null) setTimeout(async () => {
      if (window.isDestroyed()) return;
      try {
        const image = await (remote && !remote.webContents.isDestroyed() ? remote.webContents : window.webContents).capturePage();
        storage.writePrivate(path.join(directory, 'visual-proof.png'), image.toPNG());
        record('CAPTURE_SAVED');
      } catch { record('CAPTURE_FAILED'); }
    }, captureAfter).unref();
  } catch {
    // Exceptions may contain an import path or private URL; do not print them.
    if (window && !window.isDestroyed()) showSetup('HOST_FAILED');
    else { process.stderr.write('HOST_START_FAILED\n'); app.exit(1); }
  }
}
module.exports = { check, fixedStatus, isSetupSender, captureDelay };
const electronEntry = process.type === 'browser' && typeof process.versions.electron === 'string';
if (require.main === module || electronEntry) {
  if (process.argv.includes('--check')) {
    const result = check(); process.stdout.write(`${JSON.stringify(result)}\n`);
    if (electronEntry) require('electron').app.exit(result.status === 'ready' ? 0 : 1);
    else process.exitCode = result.status === 'ready' ? 0 : 1;
  } else if (electronEntry) launch().catch(() => { process.stderr.write('HOST_START_FAILED\n'); require('electron').app.exit(1); });
}
