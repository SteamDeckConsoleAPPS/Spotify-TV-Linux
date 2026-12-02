'use strict';
const bridge = window.spotifySetup;
const status = document.getElementById('status');
const open = document.getElementById('open');
const fullscreen = document.getElementById('fullscreen');
let full = false;
function apply(state) {
  if (!state || typeof state !== 'object') return;
  document.body.classList.toggle('remote', state.remote === true);
  open.disabled = state.imported !== true;
  const messages = {
    READY: 'TV bootstrap imported. You can open the original TV login screen.',
    IMPORT_CANCELLED: 'Import cancelled. Your existing settings were kept.',
    IMPORT_FAILED: 'The file could not be imported. Choose an authorized Spotify TV bootstrap HTML file.',
    LOAD_FAILED: 'The TV interface could not load. Check your connection and try again.',
    HOST_FAILED: 'The TV interface could not start on this device.',
  };
  if (messages[state.code]) status.textContent = messages[state.code];
}
document.getElementById('import').addEventListener('click', async () => { try { apply(await bridge.importBootstrap()); } catch { apply({ code: 'IMPORT_FAILED' }); } });
open.addEventListener('click', async () => { try { apply(await bridge.openLogin()); } catch { apply({ code: 'HOST_FAILED' }); } });
fullscreen.addEventListener('click', async () => { full = !full; try { await bridge.setFullscreen(full); fullscreen.textContent = full ? 'Leave fullscreen' : 'Enter fullscreen'; } catch {} });
bridge.onState(apply);
document.addEventListener('keydown', event => {
  const buttons = Array.from(document.querySelectorAll('button:not(:disabled)'));
  const index = buttons.indexOf(document.activeElement);
  if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(event.key)) {
    event.preventDefault(); const direction = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1;
    buttons[(Math.max(0, index) + direction + buttons.length) % buttons.length]?.focus();
  } else if (event.key === 'Enter' && document.activeElement?.tagName === 'BUTTON') { event.preventDefault(); document.activeElement.click(); }
});
