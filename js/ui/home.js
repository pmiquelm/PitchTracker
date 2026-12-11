// The home screen: the games on this phone, connecting a sheet and installing the app.

import * as db from '../db.js';
import { isBp } from '../game.js';
import { stopLive } from '../live.js';
import { esc } from '../dom.js';
import { S } from './state.js';
import { app, badgeHTML, isIOS, isStandalone, showSyncDialog, toast } from './common.js';
import { showBpSetup, showSetup } from './setup.js';
import { showTracker } from './tracker.js';
import {
  connectFromLink, copySetupLink, keepLinkInAddress, pasteAndConnect, pasteInto, showSettings,
} from './settings.js';
import { dashboardLinkAction, prefetchDashLink } from './links.js';

// ---------- home ----------
export async function showHome() {
  app.classList.remove('tracker-mode');
  S.current = null;
  stopLive(); // the camera keeps showing the last state; it hides it once it's old
  if (S.updateReady) { location.reload(); return; }
  const games = await db.listGames();
  app.innerHTML = `
    <header class="bar">
      <h1>PitchTracker</h1>
      ${badgeHTML()}
      <button class="icon gear" data-act="settings" aria-label="Settings">⚙︎</button>
    </header>
    <main class="page">
      ${isStandalone() ? '' : installNoticeHTML()}
      ${S.persistence === 'not-persisted' && isStandalone() ? '<div class="notice">Storage is not marked persistent yet. Close the app fully and reopen it; iOS usually grants it after that.</div>' : ''}
      ${S.settingsCache.url ? '' : `<div class="connect-box">
        <strong>Connect to the team sheet</strong>
        <p class="muted small">Copy the setup link first: from the message you were sent, or in Safari with
          <em>Copy setup link</em> on the app's home screen.</p>
        <button class="big primary" data-act="paste-connect">Paste &amp; connect</button>
        <p class="muted small">Or paste it here yourself:</p>
        <input id="connect-input" placeholder="https://…#c=…" autocomplete="off" autocapitalize="off" spellcheck="false">
        <div class="row-buttons"><button data-act="connect">Connect</button></div>
      </div>`}
      <div class="new-buttons">
        <button class="big primary" data-act="new">＋ New game</button>
        <button class="big" data-act="new-bp">＋ Live BP</button>
      </div>
      <h2>Games</h2>
      <ul class="list" id="game-list">
        ${games.map((g, i) => `<li${i >= RECENT_GAMES ? ' class="more" hidden' : ''}><button class="row" data-act="open" data-key="${esc(g.key)}">
            <strong>${esc(g.gameId)}${isBp(g) ? ' <span class="tag">Live BP</span>' : ''}</strong>
            <span>${new Date(g.createdAt).toLocaleString()}</span></button></li>`).join('')
          || '<li class="muted">No games yet.</li>'}
      </ul>
      ${games.length > RECENT_GAMES ? `<button class="show-more" data-act="more-games" aria-expanded="false">
        <span>Show ${games.length - RECENT_GAMES} more</span> <span class="chev" aria-hidden="true">▾</span></button>` : ''}
      ${S.settingsCache.url && S.settingsCache.token
        ? '<button class="big dash-button" data-act="open-dash">Open team dashboard ↗</button>' : ''}
    </main>`;
  if (S.settingsCache.url && S.settingsCache.token) prefetchDashLink();

  app.onclick = (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'new') showSetup();
    else if (act === 'new-bp') showBpSetup();
    else if (act === 'open') showTracker(btn.dataset.key);
    else if (act === 'settings') showSettings();
    else if (act === 'more-games') toggleMoreGames(btn);
    else if (act === 'open-dash') dashboardLinkAction(btn);
    else if (act === 'sync') showSyncDialog();
    else if (act === 'paste-link') pasteInto(document.getElementById('connect-input'));
    else if (act === 'paste-connect') pasteAndConnect();
    else if (act === 'copy-link') copySetupLink();
    else if (act === 'install') installApp();
    else if (act === 'connect') {
      connectFromLink(document.getElementById('connect-input').value).then(async (ok) => {
        if (!ok) return;
        if (await keepLinkInAddress()) location.reload(); else showHome();
      });
    }
  };
}

// The home screen shows the newest games only; the rest fold out under this button.
const RECENT_GAMES = 2;
function toggleMoreGames(btn) {
  const open = btn.getAttribute('aria-expanded') !== 'true';
  document.querySelectorAll('#game-list li.more').forEach((li) => { li.hidden = !open; });
  btn.setAttribute('aria-expanded', String(open));
  btn.firstElementChild.textContent = open ? 'Show fewer' : `Show ${document.querySelectorAll('#game-list li.more').length} more`;
}

// The "install the app" box on the home screen, different per platform.
function installNoticeHTML() {
  if (!S.settingsCache.url) {
    return `<div class="notice"><strong>Install the app:</strong> connect the sheet first (below, or in <em>Settings</em>),
      then install it from this screen.</div>`;
  }
  if (isIOS()) {
    // iOS: the Home Screen app gets its own empty storage, so carry the link over by clipboard.
    return `<div class="notice">
      <strong>Install on this phone</strong>
      <ol class="steps">
        <li><button class="primary" data-act="copy-link">Copy setup link</button></li>
        <li>Tap <em>Share</em> → <em>Add to Home Screen</em>.</li>
        <li>Open the new icon. If it isn't connected, tap <em>Paste &amp; connect</em>.</li>
      </ol>
      Data is only kept safely in the installed app.</div>`;
  }
  // Android and desktop Chrome/Edge: the installed app shares the browser's storage, so it
  // is connected already. Use the browser's own install prompt when it offers one.
  return `<div class="notice">
    <strong>Install on this phone</strong>
    ${S.installPrompt
      ? '<p><button class="primary" data-act="install">Install app</button></p>'
      : '<p>Open the browser menu (<b>⋮</b>) → <em>Install app</em> or <em>Add to Home screen</em>.</p>'}
    The installed app is already connected to the sheet. Open it from its icon from now on.</div>`;
}

async function installApp() {
  if (!S.installPrompt) return;
  S.installPrompt.prompt();
  const { outcome } = await S.installPrompt.userChoice;
  S.installPrompt = null;
  if (outcome === 'accepted') toast('Installing… open PitchTracker from its icon');
  if (!S.current) showHome();
}
