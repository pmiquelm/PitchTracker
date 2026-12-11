// Pieces every screen of the app uses: the toast, dialogs, the sync badge and small helpers.

import { syncNow, onSyncStatus, getSyncStatus } from '../sync.js';
import { backupJSON } from '../backup.js';
import { isSetupLinkHash } from '../connect.js';
import { esc } from '../dom.js';
import { S } from './state.js';
import { showSettings } from './settings.js';

export const app = document.getElementById('app');
export const LINEUP_SIZE = 9;
// How this launch was opened, with any token hidden. Shown in Settings to diagnose installs.
export const launchAddress = location.origin + location.pathname
  + (location.search ? '?…' : '') + (isSetupLinkHash(location.hash) ? '#c=… (setup link)' : location.hash);

// ---------- helpers ----------
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));
export const playerLabel = (p) => (p ? `${p.number ? `#${esc(p.number)} ` : ''}${esc(p.name)}` : '');
// iPhone/iPad (iPadOS reports itself as a Mac, so also check for a touch screen).
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

let toastTimer = null;
export function toast(html, kind = '') {
  const el = document.getElementById('toast');
  el.className = `show ${kind}`;
  el.innerHTML = html;
  clearTimeout(toastTimer);
  // Errors stay up longer: they're often a sentence worth reading.
  toastTimer = setTimeout(() => { el.className = ''; }, kind === 'error' ? 6000 : 2600);
}

// One-line summary of the sync state, used by the badge and the status dialog.
function syncSummary(s = getSyncStatus()) {
  if (!s.configured) {
    return s.pending
      ? { cls: 'warn', short: `⚠ ${s.pending}`, text: `${s.pending} not uploaded: no sheet connected` }
      : { cls: 'muted', short: 'No sheet', text: 'No sheet connected' };
  }
  if (s.syncing) return { cls: 'busy', short: `↻ ${s.pending}`, text: `Uploading ${s.pending}…` };
  // Waiting a moment before the upload starts is normal, not a warning: only an
  // upload that failed turns the badge yellow.
  if (s.pending && !s.error) return { cls: 'busy', short: `↻ ${s.pending}`, text: `${s.pending} waiting to upload` };
  if (s.pending) return { cls: 'warn', short: `⚠ ${s.pending}`, text: `${s.pending} not uploaded: ${esc(s.error)}` };
  return { cls: 'ok', short: '✓', text: 'All synced' };
}

// The tracker uses the compact form so it never gets cut off; tap it for details.
export function badgeHTML(s = getSyncStatus(), compact = false) {
  const m = syncSummary(s);
  return `<button class="sync-badge ${m.cls}${compact ? ' compact' : ''}" data-act="sync" data-compact="${compact ? 1 : ''}"
    aria-label="Sync status: ${m.text}">${compact ? m.short : m.text}</button>`;
}

onSyncStatus((s) => {
  document.querySelectorAll('.sync-badge').forEach((el) => { el.outerHTML = badgeHTML(s, !!el.dataset.compact); });
  const live = document.getElementById('sync-status-text');
  if (live) live.innerHTML = syncSummary(s).text;
});

export function showSyncDialog() {
  const s = getSyncStatus();
  openDialog(`
    <h2>Upload status</h2>
    <p class="sync-line"><strong id="sync-status-text">${syncSummary(s).text}</strong></p>
    <p class="muted small">Last upload: ${s.lastSync ? new Date(s.lastSync).toLocaleTimeString() : 'none this session'}.
      Pitches are saved on this phone first and upload automatically when there's signal.</p>
    <div class="menu">
      ${s.configured ? '<button data-act="sync-now" class="primary">Upload now</button>' : '<button data-act="settings">Connect a sheet</button>'}
      ${S.current ? '<button data-act="backup">Back up game (file)</button>' : ''}
      <button data-act="close">Close</button>
    </div>`, async (act, btn, dlg) => {
    if (act === 'sync-now') {
      await syncNow();
      if (!getSyncStatus().pending) dlg.close();
    } else if (act === 'backup') {
      const r = await backupJSON(S.current.game, S.current.events);
      if (r !== 'cancelled') toast('Backup created');
    } else if (act === 'settings') {
      dlg.close();
      showSettings();
    }
  });
}

export function openDialog(html, onClick) {
  const dlg = document.createElement('dialog');
  dlg.innerHTML = html;
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) { dlg.close(); return; } // tap on backdrop
    const btn = e.target.closest('[data-act]');
    if (btn?.dataset.act === 'close') { dlg.close(); return; }
    if (btn) onClick?.(btn.dataset.act, btn, dlg, e);
  });
  dlg.showModal();
  return dlg;
}

export function confirmAction(title, text, yes) {
  return new Promise((resolve) => {
    let answer = false;
    const dlg = openDialog(`
      <h2>${esc(title)}</h2>
      <p class="small">${esc(text)}</p>
      <div class="row-buttons">
        <button data-act="close">Cancel</button>
        <button data-act="yes" class="primary">${esc(yes)}</button>
      </div>`, (act, b, d) => {
      if (act === 'yes') { answer = true; d.close(); }
    });
    dlg.addEventListener('close', () => resolve(answer));
  });
}
