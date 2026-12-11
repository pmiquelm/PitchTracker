// Settings, and connecting this phone to a sheet with a setup link.

import * as db from '../db.js';
import { syncNow, syncSoon, refreshPending, getSyncStatus, testConnection } from '../sync.js';
import { importBackup } from '../backup.js';
import { buildSetupLink, decodeConnect, isValidScriptUrl, sheetCode } from '../connect.js';
import { esc } from '../dom.js';
import { S } from './state.js';
import { app, isStandalone, launchAddress, openDialog, toast } from './common.js';
import { showHome } from './home.js';
import { cameraCodeAction, dashboardLinkAction, showQrDialog } from './links.js';

// ---------- settings ----------
export async function showSettings() {
  app.classList.remove('tracker-mode');
  const settings = await db.getSettings();
  const s = getSyncStatus();
  app.innerHTML = `
    <header class="bar">
      <button class="icon" data-act="back" aria-label="Back">‹</button>
      <h1>Settings</h1>
      <span></span>
    </header>
    <main class="page">
      <form id="settings">
        <h2>Google Sheet connection</h2>
        <label>Apps Script web app URL<input name="url" type="url" value="${esc(settings.url)}" placeholder="https://script.google.com/macros/s/…/exec"></label>
        <label>Token <span class="muted">(hidden)</span><input name="token" class="secret" value="${esc(settings.token)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        ${settings.url ? '<p class="small">Sheet code: <strong class="sheet-code inline" id="my-sheet-code">…</strong></p>' : ''}
        <label>Your name <span class="muted">(saved on each pitch as recorded_by)</span><input name="recorder" value="${esc(settings.recorder)}" autocapitalize="words" placeholder="optional"></label>
        <div class="row-buttons">
          <button type="button" data-act="test">Test connection</button>
          <button type="submit" class="primary">Save</button>
        </div>
      </form>
      <h2>Share with other recorders</h2>
      ${settings.url && settings.token ? `
        <p class="muted small">Anyone with this link or QR code can add pitches to this sheet. Share it only with people who
        record for you. To let people <em>view</em> the data, share the team dashboard link below instead.</p>
        <p class="link-preview">${esc(appBaseUrl())}#c=•••••••• <span class="muted">(${buildSetupLink(appBaseUrl(), settings).length} characters)</span></p>
        <div class="row-buttons">
          <button data-act="share-link" class="primary">Share setup link</button>
          <button data-act="show-qr">Show QR code</button>
        </div>`
        : '<p class="muted small">Connect a sheet first, then you can share a setup link from here.</p>'}
      <h2>Team dashboard</h2>
      ${settings.url && settings.token ? `
        <p class="muted small">A read-only page with every game, hitter and pitcher, and the game videos. Anyone with
        this link can <em>see</em> all the data in the sheet but can't change anything. Replacing the link stops every old
        one; recorders' setup links keep working.</p>
        <div class="row-buttons">
          <button data-act="share-dash" class="primary">Share link</button>
          <button data-act="qr-dash">QR code</button>
          <button data-act="open-dash">Open</button>
        </div>
        <div class="row-buttons"><button data-act="renew-dash">Replace the link…</button></div>`
        : '<p class="muted small">Connect a sheet first, then you can share a dashboard link from here.</p>'}
      <h2>Camera (BaseballCam)</h2>
      ${settings.url && settings.token ? `
        <p class="muted small">Paste this code into BaseballCam (Settings › Live score) on the camera phone. With it the
        camera reads the live score and writes each pitch's radar speed and its stream's video link to the sheet, and
        nothing else: it can't add or change pitches. Check the camera shows the same sheet code as this phone. Replacing the code
        stops the old one.</p>
        <div class="row-buttons">
          <button data-act="share-cam" class="primary">Share camera code</button>
          <button data-act="renew-cam">Replace…</button>
        </div>`
        : '<p class="muted small">Connect a sheet first, then you can share a camera code from here.</p>'}
      <h2>Use a setup link</h2>
      <input id="connect-input" placeholder="Paste a setup link" autocomplete="off" autocapitalize="off" spellcheck="false">
      <div class="row-buttons"><button data-act="paste-link">Paste</button><button data-act="connect">Connect</button></div>
      <h2>Backups</h2>
      <p class="muted small">Load a game from a backup file (made with <em>Back up game (file)</em> in a game's menu).
        Pitches already on this phone are kept; only new ones are added.</p>
      <div class="row-buttons">
        <label class="button">Import backup<input type="file" accept=".json,application/json" hidden id="import-file"></label>
      </div>
      <h2>Status</h2>
      <ul class="facts">
        <li>Pitches waiting to upload: <strong>${s.pending}</strong></li>
        <li>Last sync: ${s.lastSync ? new Date(s.lastSync).toLocaleString() : 'not this session'}</li>
        <li>Installed as app: ${isStandalone() ? 'yes' : '<strong>no</strong> — add to Home Screen'}</li>
        <li>Persistent storage: ${esc(S.persistence)}</li>
        <li>App version: <span id="app-version">…</span></li>
        <li>Opened at: <code class="small">${esc(launchAddress)}</code></li>
      </ul>
    </main>`;
  appVersion().then((v) => { const el = document.getElementById('app-version'); if (el) el.textContent = v; });
  if (settings.url) sheetCode(settings.url).then((c) => { const el = document.getElementById('my-sheet-code'); if (el) el.textContent = c; });
  const form = document.getElementById('settings');
  document.getElementById('import-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const r = await importBackup(file);
      toast(`Imported ${esc(r.game.gameId)}: ${r.added} new events`);
      await refreshPending();
      syncSoon(0);
      showHome();
    } catch (err) {
      toast(`Import failed: ${esc(err.message)}`, 'error');
    }
  };
  app.onclick = async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'back') showHome();
    if (btn.dataset.act === 'test') {
      const url = form.url.value.trim();
      const token = form.token.value.trim();
      if (!isValidScriptUrl(url)) { toast('Enter the Apps Script web app address first', 'error'); return; }
      if (!token) { toast('Enter the token first', 'error'); return; }
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = 'Testing…';
      try { await testConnection(url, token); toast('Connection works ✓'); }
      catch (err) { toast(`Connection failed: ${esc(err.message)}`, 'error'); }
      finally { btn.disabled = false; btn.textContent = 'Test connection'; }
    }
    if (btn.dataset.act === 'share-link') shareSetupLink(buildSetupLink(appBaseUrl(), S.settingsCache));
    if (btn.dataset.act === 'show-qr') showQrDialog();
    if (['share-dash', 'qr-dash', 'open-dash', 'renew-dash'].includes(btn.dataset.act)) dashboardLinkAction(btn);
    if (['share-cam', 'renew-cam'].includes(btn.dataset.act)) cameraCodeAction(btn);
    if (btn.dataset.act === 'paste-link') pasteInto(document.getElementById('connect-input'));
    if (btn.dataset.act === 'connect') {
      if (await connectFromLink(document.getElementById('connect-input').value)) {
        if (await keepLinkInAddress()) location.reload(); else showSettings();
      }
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const url = form.url.value.trim();
    const token = form.token.value.trim();
    if (url && !isValidScriptUrl(url)) {
      toast('That isn\'t an Apps Script web app address (https://script.google.com/macros/s/…/exec)', 'error');
      return;
    }
    if (token && !/^[A-Za-z0-9_-]{8,200}$/.test(token)) {
      toast('The token should be the code from the script\'s execution log', 'error');
      return;
    }
    await updateSettings({ url, token, recorder: form.recorder.value.trim() });
    if (await keepLinkInAddress()) { location.reload(); return; }
    toast('Saved');
    syncNow();
  };
}

// ---------- setup links ----------
export function appBaseUrl() {
  return location.origin + location.pathname;
}

export async function updateSettings(patch) {
  S.settingsCache = { ...S.settingsCache, ...patch };
  await db.saveSettings(S.settingsCache);
}

export function recorderLabel() {
  return S.settingsCache.recorder || `device-${(S.settingsCache.deviceId || '').slice(0, 6)}`;
}

export async function pasteInto(input) {
  try {
    input.value = await navigator.clipboard.readText();
  } catch {
    input.focus();
    toast('Long-press the box and choose Paste');
  }
}

// Asks before connecting to a sheet from a link or QR code. Resolves true to connect.
async function confirmConnect(c) {
  const code = await sheetCode(c.url);
  const replacing = S.settingsCache.url ? await sheetCode(S.settingsCache.url) : null;
  return new Promise((resolve) => {
    let answer = false;
    const dlg = openDialog(`
      <h2>Connect to this sheet?</h2>
      <p>Sheet code</p>
      <p class="sheet-code">${code}</p>
      <p class="small">Pitches recorded on this phone will be sent to this sheet. Only connect if you got the link or
        QR code from the sheet's owner, and check this code matches the one in their <em>Settings</em>.</p>
      ${replacing ? `<p class="small"><strong>This replaces the current connection</strong> (sheet ${replacing}).</p>` : ''}
      <div class="row-buttons">
        <button data-act="close">Cancel</button>
        <button data-act="yes" class="primary">Connect</button>
      </div>`, (act, btn, d) => {
      if (act === 'yes') { answer = true; d.close(); }
    });
    dlg.addEventListener('close', () => resolve(answer));
  });
}

// Saves the connection from a setup link. Returns true if connected.
export async function connectFromLink(text, { fromUrl = false } = {}) {
  const c = decodeConnect(text);
  if (!c) {
    if (!fromUrl) toast('That is not a valid setup link', 'error');
    return false;
  }
  if (fromUrl && S.settingsCache.appliedLink === c.code) return false; // already applied
  const same = S.settingsCache.url === c.url && S.settingsCache.token === c.token;
  // Never connect silently: a link or QR code from someone else could point this
  // phone at their sheet. Show the sheet code so it can be compared with the owner's.
  if (!same && !(await confirmConnect(c))) {
    if (fromUrl) await updateSettings({ appliedLink: c.code }); // don't ask again at every launch
    toast('Not connected');
    return false;
  }
  await updateSettings({ url: c.url, token: c.token, appliedLink: c.code });
  const msg = same ? 'Already connected to this sheet' : 'Connected to the sheet ✓';
  toast(msg);
  try { sessionStorage.setItem('pt-toast', msg); } catch { /* shown again after a reload, if storage works */ }
  syncNow();
  return true;
}

// iOS gives an app added to the Home Screen its own, empty storage, so a
// connection saved in Safari doesn't carry over. Instead, while the page is open
// in a browser tab and connected, the setup link is kept in the address bar:
// "Add to Home Screen" saves that address, and the installed app connects itself
// on first launch. Returns true if the address changed (the caller reloads so the
// page is loaded fresh from the new address).
export async function keepLinkInAddress() {
  if (isStandalone() || !S.settingsCache.url || !S.settingsCache.token) return false;
  const link = buildSetupLink(appBaseUrl(), S.settingsCache);
  const decoded = decodeConnect(link);
  if (!decoded || location.href === link) return false; // nothing valid to carry over
  await updateSettings({ appliedLink: decoded.code });
  history.replaceState(null, '', link);
  return true;
}

async function appVersion() {
  try {
    const keys = (await caches.keys()).filter((k) => k.startsWith('pitchtracker-'));
    return keys.map((k) => k.slice('pitchtracker-'.length)).join(', ') || 'not cached yet';
  } catch {
    return 'unknown';
  }
}

// Safari side of the hand-over: put this phone's setup link on the clipboard.
export async function copySetupLink() {
  const link = buildSetupLink(appBaseUrl(), S.settingsCache);
  try {
    await navigator.clipboard.writeText(link);
    toast('Setup link copied. Now Share → Add to Home Screen');
  } catch {
    toast('Could not copy. Use Settings → Share setup link', 'error');
  }
}

// Installed-app side: read the link from the clipboard and connect, in one tap.
// iOS shows a small "Paste" bubble to confirm reading the clipboard.
export async function pasteAndConnect() {
  const input = document.getElementById('connect-input');
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    input?.focus();
    toast('Long-press the box below and choose Paste, then Connect');
    return;
  }
  if (input) input.value = text;
  if (!(await connectFromLink(text))) return;
  if (await keepLinkInAddress()) location.reload(); else showHome();
}

async function shareSetupLink(link) {
  try {
    if (navigator.share) {
      await navigator.share({ title: 'PitchTracker setup link', text: 'Open this to set up PitchTracker, then Add to Home Screen:', url: link });
      return;
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
  }
  try {
    await navigator.clipboard.writeText(link);
    toast('Setup link copied');
  } catch {
    toast('Could not share or copy the link on this device', 'error');
  }
}
