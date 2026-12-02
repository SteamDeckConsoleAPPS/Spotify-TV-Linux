'use strict';

// A user-selected entry to the provider's existing code-login screen. No
// credential, consent, account selection, sign-up or playback is automated.
function installPairingEntry() {
  if (globalThis.location.origin !== 'https://api-partner.spotify.com') return { installed: false };
  let finished = false, stage = 0, observer, timer;
  function stop() { finished = true; if (observer) observer.disconnect(); if (timer) clearTimeout(timer); }
  function visible(label) {
    return Array.from(document.querySelectorAll('button,[role="button"]')).filter(button => {
      const labels = [button.getAttribute('aria-label'), button.textContent].map(value => (value || '').replace(/\s+/g,' ').trim());
      return labels.includes(label) && !button.disabled && button.getAttribute('aria-disabled') !== 'true' && button.getClientRects().length > 0;
    });
  }
  function enter() {
    if (finished) return;
    if (stage === 0) {
      const login = visible('Log in');
      if (login.length === 1) { stage = 1; login[0].click(); return; }
      if (login.length > 1) return;
      if (visible('Log in with code').length === 1) stage = 1;
    }
    if (stage === 1) {
      const code = visible('Log in with code');
      if (code.length !== 1) return;
      stop(); code[0].click();
    }
  }
  observer = new MutationObserver(enter);
  observer.observe(document, { childList:true, subtree:true, attributes:true });
  timer = setTimeout(stop, 30000);
  enter();
  return { installed: true };
}
module.exports = { installPairingEntry };
