// Reading the sheet: the dashboard's one request, the copy kept on this device, and building the model.

import { h } from '../../js/dom.js';
import { buildModel, DATA_KEYS } from '../model.js';
import { readSaved, writeSaved, clearSaved } from '../saved.js';
import { S } from './state.js';
import { STALE_MS, STORE, TIMEOUT_MS, ago, backButton, root, ui, writeJson } from './common.js';
import { clearHash, showMessage } from '../dash.js';
import { seekOf, showFirst } from './nav.js';
import { render } from './layout.js';
import { destroyPlayer } from './video.js';

// ---------- reading the sheet ----------

async function fetchData(have) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const t0 = performance.now();
  try {
    // A text/plain "simple" request: Apps Script answers it without a CORS preflight.
    const res = await fetch(S.conn.url, { method: 'POST', body: JSON.stringify({ action: 'dashboard', key: S.conn.key, have: have || undefined }), signal: ctrl.signal });
    const t1 = performance.now();
    if (!res.ok) throw new Error(`The sheet answered HTTP ${res.status}`);
    const text = await res.text();
    const t2 = performance.now();
    let body;
    try { body = JSON.parse(text); } catch { throw new Error('The sheet sent back a page instead of data. The script may need deploying again'); }
    if (!body.ok) {
      const err = new Error(body.error === 'No rows' || body.error === 'Wrong token'
        ? "The sheet's script is older than this dashboard: it needs the new sheet script deployed" : body.error || 'The sheet refused');
      err.code = body.code;
      throw err;
    }
    const timing = { wait: t1 - t0, download: t2 - t1, parse: performance.now() - t2, bytes: text.length, server: body.ms || null };
    return { body, timing };
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('The sheet took too long to answer. Try again');
    if (err instanceof TypeError) throw new Error(navigator.onLine === false ? 'No connection' : "Couldn't reach the sheet. Check your connection and try again");
    throw err;
  } finally {
    clearTimeout(t);
  }
}

const dataOf = (body) => Object.fromEntries(DATA_KEYS.map((k) => [k, body[k]]));

// Opening: the copy kept on this device first (if there is one for this sheet), then the sheet.
export async function start() {
  const t0 = performance.now();
  const saved = await readSaved(S.conn.url);
  if (saved && !S.model) {
    try {
      const t1 = performance.now();
      S.model = buildModel(saved.data);
      const t2 = performance.now();
      // A copy from before the script sent some part (e.g. videoStarts) can't be trusted as
      // "unchanged": show it, but read everything from the sheet.
      S.dataHash = DATA_KEYS.every((k) => k in saved.data) ? saved.hash : null;
      S.loadedAt = saved.loadedAt;
      showFirst();
      S.lastLoad = { at: Date.now(), fromDevice: true, read: t1 - t0, build: t2 - t1, draw: performance.now() - t2 };
      logLoad();
    } catch {
      S.model = null; // a copy this version can't use: read the sheet as if there were none
      S.dataHash = null;
    }
  }
  load();
}

// Reads the sheet. `asked`: the ↻ button, which always shows what it gets; otherwise (opening,
// coming back to the page) new data waits while a video plays, so it isn't cut off.
export async function load(asked = false) {
  if (S.loading) return;
  S.loading = true;
  if (!S.model) root.replaceChildren(h('p', { class: 'state', text: 'Reading the sheet…' }));
  else { refreshBusy(true); setStatus('Checking the sheet…'); }
  try {
    const { body, timing } = await fetchData(S.model ? S.dataHash : null);
    const done = { at: Date.now(), ...timing, unchanged: !!body.unchanged };
    if (body.unchanged && S.model) {
      S.loadedAt = Date.now();
      S.newData = false;
      writeSavedTime();
    } else if (!asked && S.model && watching()) {
      S.newData = true;
    } else {
      const data = dataOf(body);
      const t0 = performance.now();
      const next = buildModel(data);
      const t1 = performance.now();
      const y = window.scrollY;
      const first = !S.model;
      S.model = next;
      S.dataHash = typeof body.hash === 'string' ? body.hash : null;
      S.loadedAt = Date.now();
      S.newData = false;
      if (first) showFirst();
      else {
        // A shared play's video waits at its moment until the user moves on, new data or not.
        if (S.linkPlay && ui.tab === 'games' && ui.game === S.linkPlay.game && !watching()) S.pendingSeek = seekOf(S.linkPlay);
        render();
        if (!asked) window.scrollTo(0, y); // the same place, with the new numbers
      }
      Object.assign(done, { build: t1 - t0, draw: performance.now() - t1 });
      if (S.dataHash) writeSaved({ url: S.conn.url, hash: S.dataHash, loadedAt: S.loadedAt, data });
      else clearSaved(); // an older script: nothing to check a kept copy against
    }
    S.lastLoad = done;
    logLoad();
  } catch (err) {
    if (err.code === 'bad_key') {
      writeJson(STORE, null);
      clearHash();
      clearSaved();
      S.conn = null;
      S.model = null;
      S.dataHash = null;
      destroyPlayer();
      showMessage('This dashboard link no longer works', 'It has been replaced by a new one. Ask whoever runs PitchTracker for the new link.', true);
    } else if (!S.model) {
      root.replaceChildren(h('main', { class: 'state card narrow' },
        h('h1', { text: "Couldn't read the sheet" }), h('p', { text: err.message }),
        h('div', { class: 'buttons' }, backButton(), h('button', { class: 'primary', onclick: () => load(true), text: 'Try again' }))));
    } else {
      setStatus(`Not updated: ${err.message}`, true);
    }
  } finally {
    S.loading = false;
    refreshBusy(false);
    if (S.model && !document.getElementById('status')?.classList.contains('err')) setStatus(statusText());
  }
}

// The ↻ button spins while the sheet is read (and can't be pressed again).
function refreshBusy(on) {
  const b = document.getElementById('refresh');
  if (!b) return;
  b.disabled = on;
  b.classList.toggle('busy', on);
  b.setAttribute('aria-label', on ? 'Reading the sheet' : 'Refresh');
}

function writeSavedTime() {
  readSaved(S.conn.url).then((rec) => { if (rec && rec.hash === S.dataHash) writeSaved({ ...rec, loadedAt: S.loadedAt }); });
}

const watching = () => { try { return S.player?.getPlayerState?.() === 1; } catch { return false; } };

export function statusText() {
  return S.newData ? 'The sheet has new data: ↻ shows it' : `Read from the sheet ${ago(S.loadedAt)}`;
}

const msText = (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);

// One line on how long the last read took, for the console and the help page.
export function loadText(l = S.lastLoad) {
  if (!l) return '';
  if (l.fromDevice) return `Shown from this device's copy in ${msText(l.read + l.build + l.draw)} (building the numbers ${msText(l.build)}, drawing ${msText(l.draw)}).`;
  const sv = l.server;
  const parts = [`waiting for the sheet ${msText(l.wait)}`];
  if (sv && typeof sv.total === 'number') {
    // headers and rows: scripts since version 19; the tab names before that.
    const reads = ['open', 'headers', 'rows', 'pitches', 'pas', 'pbp', 'videoTimes', 'videos', 'scoresheets', 'hash']
      .filter((k) => typeof sv[k] === 'number').map((k) => `${k} ${msText(sv[k])}`).join(', ');
    const via = typeof sv.via === 'string' ? `, read ${sv.via}` : '';
    parts.push(`of which the script took ${msText(sv.total)} (${reads}${via}) and Google ${msText(Math.max(0, l.wait - sv.total))}`);
    if (typeof sv.fallback === 'string') parts.push(`the Sheets API failed: ${sv.fallback}`);
  }
  parts.push(`download ${msText(l.download)} (${Math.round(l.bytes / 1024)} KB)`);
  if (l.unchanged) parts.push('nothing had changed');
  else if (l.build !== undefined) parts.push(`building the numbers ${msText(l.build)}`, `drawing ${msText(l.draw)}`);
  return `Last read of the sheet: ${parts.join('; ')}.`;
}

function logLoad() {
  try { console.info(`[dashboard] ${loadText()}`, S.lastLoad); } catch { /* no console */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.conn && S.model && (Date.now() - S.loadedAt > STALE_MS || S.newData)) load();
});

export function setStatus(text, err = false) {
  const el = document.getElementById('status');
  if (el) { el.textContent = text; el.classList.toggle('err', err); }
}
