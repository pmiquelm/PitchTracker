// Team dashboard: a read-only view of the sheet, for the whole team.
//
// It opens from a dashboard link (made in the app: Settings → Team dashboard), which carries the
// sheet script's address and its read-only viewer key in the #fragment. Browsers never send the
// fragment to GitHub Pages; the page keeps the two on this device and takes them out of the
// address bar (except in Safari on iPhone and iPad, for Add to Home Screen: see linkInAddress). The last copy of the sheet's data is kept on the device too (saved.js): the next
// visit shows it at once and reads the sheet again in the background, and the sheet answers just
// "unchanged" when nothing has changed since.
//
// The address shows where the dashboard is (place.js), so any page, or one play, can be shared
// with teammates. Such a link carries no key: it opens on a device that already has the dashboard.
// (Only in Safari on iPhone and iPad does the address carry the key as well, for Add to Home
// Screen; the share buttons still leave it out.)

import { buildViewerLink, decodeViewerLink, isSetupLinkHash, isValidScriptUrl, isViewerLinkHash, sheetCode } from '../js/connect.js';
import { PITCH_TYPES } from '../js/game.js';
import {
  buildModel, outcomeCounts, arsenal, players, filterSession, line, byGame, countGrid, versus, better, OUTCOME_LABELS, NO_TEAM,
  battedBalls, DATA_KEYS, cumulativeValues,
  speeds, speedByGame, speedLine, SPEED_BAND,
} from './model.js';
import { gamePlayers, gameTeams, seasonValues, sumValues, OUTCOMES, RUNNING, INNINGS } from './winprob.js';
import { BOARDS, leaderboards } from './leaders.js';
import { ADJUSTED, adjustAll, PRIOR_CHANCES } from './adjust.js';
import { helpSections } from './help.js';
import { readSaved, writeSaved, clearSaved } from './saved.js';
import { placeFromHash, placeToHash, ALL_TEAMS } from './place.js';

const STORE = 'pt-dashboard';
const PREFS = 'pt-dashboard-prefs';
const TIMEOUT_MS = 60000;
const STALE_MS = 5 * 60 * 1000; // read again when the page comes back after this long

const root = document.getElementById('root');

// Opened from the installed app, the dashboard replaces it in the same full-screen window, which
// has no back button: the app leaves its own address here so the header can lead back to it.
const appUrl = (() => {
  try {
    const u = new URL(sessionStorage.getItem('pt-dash-from-app') || '');
    return u.origin === location.origin ? u.href : null;
  } catch { return null; }
})();
// iPhone and iPad give a page added to the Home Screen its own storage, which starts empty, and
// open it at the address it was added from. So in Safari there (the only browser with
// navigator.standalone, false in a tab) the address carries the dashboard link as well as the
// place: Add to Home Screen keeps it, and the new icon opens the dashboard by itself, after the
// usual sheet-code check. Elsewhere a Home Screen shortcut shares the browser's storage, and the
// address never carries the key. The share buttons never send it anywhere (linkUrl).
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const linkInAddress = navigator.standalone === false;
// The page's address for a place's fragment (place.js): with the dashboard link where it's kept.
function address(placeHash) {
  const key = linkInAddress && conn ? buildViewerLink('', conn).split('#')[1] : '';
  const hash = [placeHash, key].filter(Boolean).join('&');
  return hash ? `#${hash}` : location.pathname + location.search;
}
const backButton = () => (appUrl ? h('button', { onclick: () => location.assign(appUrl), text: 'Back to the app' }) : null);

let conn = null; // { url, key }
let model = null;
let loadedAt = 0;
let loading = false;
let dataHash = null; // the sheet's fingerprint of the data on screen
let newData = false; // the sheet has newer data, held back while a video plays
let lastLoad = null; // how long the last read took, part by part (shown on the help page)
const ui = {
  tab: 'games', session: 'game', game: null, hitter: null, pitcher: null, hitTeam: null, pitTeam: null, lbTeam: null, follow: true,
  hitCmp: 'qab', pitCmp: 'strike', hitSort: null, pitSort: null, hitVsSort: null, pitVsSort: null, hitAdjSort: null, pitAdjSort: null,
  adjust: false, helpSec: null,
  ...readPrefs(),
};
// Charts are drawn once the page is on screen (they need its width), and again when the width changes.
let drawQueue = [];
const later = (fn) => { drawQueue.push(fn); };
let pendingSeek = null; // { game, sec } from a "Watch" button on another tab
let player = null; // YouTube player of the open game
let playerVideo = null; // its video id
let followTimer = null;
let pendingPlace = null; // a place from a shared link, shown once the data is on screen
let linkPlay = null; // { game, seq }: the play a shared link points to, until the user moves on

// ---------- small helpers ----------

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

function readJson(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}
function writeJson(key, value) {
  try {
    if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* private mode: works for this visit only */ }
}
function readPrefs() {
  const p = readJson(PREFS) || {};
  const out = {};
  if (['games', 'hitters', 'pitchers', 'leaders'].includes(p.tab)) out.tab = p.tab;
  if (['game', 'bp', 'all'].includes(p.session)) out.session = p.session;
  if (typeof p.follow === 'boolean') out.follow = p.follow;
  if (typeof p.adjust === 'boolean') out.adjust = p.adjust;
  for (const k of ['hitTeam', 'pitTeam', 'lbTeam', 'hitCmp', 'pitCmp']) if (typeof p[k] === 'string') out[k] = p[k];
  return out;
}
function savePrefs() {
  writeJson(PREFS, { tab: ui.tab, session: ui.session, follow: ui.follow, hitTeam: ui.hitTeam, pitTeam: ui.pitTeam, lbTeam: ui.lbTeam,
    hitCmp: ui.hitCmp, pitCmp: ui.pitCmp, adjust: ui.adjust });
}

const pct = (v) => (v === null || v === undefined ? '–' : `${Math.round(v * 100)}%`);
const avg = (v) => (v === null || v === undefined ? '–' : v.toFixed(3).replace(/^0/, ''));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const int = (v) => (v === null || v === undefined ? '–' : String(v));
// Signed, with a real minus sign: +12.3, −4.0.
const sgn = (v, n = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '–'
  : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(n)}`);
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th');
const SVG = 'http://www.w3.org/2000/svg';
function s(tag, attrs) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  return el;
}

// ---------- chart tooltips ----------
// One tooltip for every chart, shown the moment the pointer is over something (the browser's own
// SVG <title> waits a second or more and can't be styled). It follows the pointer and keeps
// inside the window. On a touch screen a tap shows it, and the next tap elsewhere or a scroll
// hides it.

let tipEl = null;
let tipOwner = null;

function showTip(owner, ev, children) {
  if (!tipEl) {
    tipEl = h('div', { class: 'tip float', role: 'tooltip' });
    document.body.append(tipEl);
  }
  if (owner !== tipOwner || children) { tipEl.replaceChildren(...children.flat().filter(Boolean)); tipOwner = owner; }
  tipEl.classList.add('on');
  const pad = 8;
  const w = tipEl.offsetWidth;
  const hgt = tipEl.offsetHeight;
  const gap = ev.pointerType === 'touch' ? 28 : 14; // clear of the finger
  let left = ev.clientX + 14;
  if (left + w > window.innerWidth - pad) left = ev.clientX - 14 - w;
  let top = ev.clientY - hgt - gap;
  if (top < pad) top = ev.clientY + gap;
  tipEl.style.left = `${Math.max(pad, Math.min(left, window.innerWidth - w - pad))}px`;
  tipEl.style.top = `${Math.max(pad, Math.min(top, window.innerHeight - hgt - pad))}px`;
}

function hideTip(owner) {
  if (!tipEl || (owner && owner !== tipOwner)) return;
  tipEl.classList.remove('on');
  tipOwner = null;
}

// Hover (or tap) on `el` shows what build(ev) returns: { key, lines } (null for nothing). A new
// key redraws the tip; the same one only moves it. `leave` runs when the tip goes.
function hoverTip(el, build, leave) {
  let key = null;
  const move = (ev) => {
    const b = build(ev);
    if (!b) { hideTip(el); key = null; leave?.(); return; }
    showTip(el, ev, b.key !== key || tipOwner !== el ? b.lines : null);
    key = b.key;
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerdown', move);
  el.addEventListener('pointerleave', (ev) => { if (ev.pointerType !== 'touch') { hideTip(el); key = null; leave?.(); } });
  el.addEventListener('tip-hide', () => { key = null; leave?.(); });
}

const dropTip = (ev) => {
  if (!tipOwner || (ev.target instanceof Node && tipOwner.contains(ev.target))) return;
  const owner = tipOwner;
  hideTip();
  owner.dispatchEvent(new Event('tip-hide'));
};
document.addEventListener('pointerdown', dropTip, true);
window.addEventListener('scroll', dropTip, { passive: true, capture: true });

// Tooltip lines: a heading, a big value with what it rests on, and quieter lines under it.
const tipHead = (text) => h('div', { class: 'tip-h', text });
const tipVal = (value, rest) => h('div', { class: 'tip-big' }, h('strong', { text: value }), rest ? h('span', { class: 'muted', text: ` ${rest}` }) : null);
const tipLine = (text, cls = 'muted') => h('div', { class: cls, text });

// The team in the most games is most likely "us" (opponents change from game to game).
function ourTeam(teams) {
  const inGames = (t) => model.games.filter((g) => g.teams.includes(t)).length;
  return teams.slice().sort((a, b) => inGames(b) - inGames(a))[0];
}

function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
}

function gameLabel(g) {
  const score = g.score ? ` · ${g.score.away}–${g.score.home}` : '';
  const bp = g.session === 'bp' ? ' · live BP' : '';
  return `${fmtDate(g.date) || 'No date'} · ${g.title}${bp}${score}${g.video ? ' · video' : ''}`;
}

const halfName = (p) => (p.half === 'top' ? `Top ${p.inning}` : p.half === 'bottom' ? `Bottom ${p.inning}` : p.inning ? `Inning ${p.inning}` : '');

const ago = (ms) => {
  const min = Math.round((Date.now() - ms) / 60000);
  return min < 1 ? 'just now' : min === 1 ? '1 min ago' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
};

// ---------- connecting ----------

const validConn = (c) => !!c && isValidScriptUrl(c.url) && typeof c.key === 'string' && /^[A-Za-z0-9_-]{8,200}$/.test(c.key);

async function boot() {
  const stored = readJson(STORE);
  const saved = validConn(stored) ? { url: stored.url, key: stored.key } : null;
  if (isViewerLinkHash(location.hash)) {
    const fromLink = decodeViewerLink(location.hash);
    // A page can come along (the address Safari on an iPhone keeps, added to the Home Screen).
    const linkPlace = placeFromHash(location.hash);
    clearHash();
    if (!fromLink) {
      showMessage('This dashboard link is not valid', 'Ask whoever runs PitchTracker for the link again (in the app: Settings → Team dashboard).', true);
      return;
    }
    const same = saved && saved.url === fromLink.url && saved.key === fromLink.key;
    if (!same && !(await confirmSheet(fromLink, saved))) {
      if (saved) { conn = saved; start(); } else showMessage('Not opened', 'Open the dashboard link again when you want to see it.');
      return;
    }
    conn = fromLink;
    writeJson(STORE, conn);
    pendingPlace = linkPlace;
    if (linkInAddress) history.replaceState(null, '', address(linkPlace ? placeToHash(linkPlace) : ''));
  } else if (isSetupLinkHash(location.hash)) {
    // The app's setup link (it can add pitches) opened here by mistake: take it out of the
    // address bar and never use it.
    clearHash();
    showMessage("That's the app's setup link", 'It connects a phone that records pitches; it is not a dashboard link. Use the team dashboard link instead.', true);
    return;
  } else {
    // A link to a page of the dashboard (or a reload): it opens there once the data is in.
    pendingPlace = placeFromHash(location.hash);
    conn = saved;
  }
  if (!conn) { showNoLink(); return; }
  start();
}

function clearHash() {
  history.replaceState(null, '', location.pathname + location.search);
}

// Like the app, never connect to a sheet from a link without showing which one: a link from
// someone else could show made-up data. The owner's app shows the same code in Settings.
async function confirmSheet(c, saved) {
  const code = await sheetCode(c.url);
  const old = saved ? await sheetCode(saved.url) : null;
  return new Promise((resolve) => {
    root.replaceChildren(h('main', { class: 'state card narrow' },
      h('h1', { text: 'Open the team dashboard?' }),
      h('p', { text: 'Sheet code' }),
      h('p', { class: 'sheet-code', text: code }),
      h('p', { class: 'muted small', text: 'A read-only view of the PitchTracker sheet. Open it if you got this link from your team; the code matches the one in the app (Settings → Sheet code).' }),
      old && old !== code ? h('p', { class: 'small', text: `This replaces the dashboard this device had open before (sheet ${old}).` }) : null,
      h('div', { class: 'buttons' },
        h('button', { onclick: () => (appUrl ? location.assign(appUrl) : resolve(false)), text: 'Cancel' }),
        h('button', { class: 'primary', onclick: () => resolve(true), text: 'Open' }))));
  });
}

function showNoLink() {
  const input = h('input', { placeholder: 'Paste the dashboard link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const go = async () => {
    const c = decodeViewerLink(input.value);
    if (!c) { input.setCustomValidity('Not a dashboard link'); input.reportValidity(); return; }
    if (!(await confirmSheet(c, null))) { showNoLink(); return; }
    conn = c;
    writeJson(STORE, conn);
    start();
  };
  // Home Screen apps on iPhone start with empty storage; iOS asks with a small Paste bubble.
  const paste = async () => {
    try { input.value = await navigator.clipboard.readText(); } catch {
      input.focus();
      input.setCustomValidity('Long-press here and choose Paste, then Open'); input.reportValidity();
      return;
    }
    go();
  };
  const installed = standalone() && !!navigator.clipboard?.readText;
  input.addEventListener('input', () => input.setCustomValidity(''));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  root.replaceChildren(h('main', { class: 'state card narrow' },
    h('h1', { text: 'PitchTracker team dashboard' }),
    pendingPlace
      ? h('p', { text: "This link points to a page of your team's dashboard, which isn't open on this device yet. Open the team dashboard link first, or paste it here, and the page opens." })
      : installed
        ? h('p', { text: 'On the Home Screen the dashboard keeps its own storage, so it needs the dashboard link once more: copy it from the message you got it in, then tap Paste & open.' })
        : h('p', { text: 'Open the dashboard link you were sent, or paste it here.' }),
    installed ? h('div', { class: 'buttons' }, h('button', { class: 'primary', onclick: paste, text: 'Paste & open' })) : null,
    h('p', { class: 'muted small', text: 'The link comes from whoever runs PitchTracker for your team (in the app: Settings → Team dashboard).' }),
    input,
    h('div', { class: 'buttons' }, backButton(), h('button', { class: installed ? null : 'primary', onclick: go, text: 'Open' }))));
}

function showMessage(title, text, withPaste = false) {
  root.replaceChildren(h('main', { class: 'state card narrow' },
    h('h1', { text: title }), h('p', { text }),
    withPaste || appUrl ? h('div', { class: 'buttons' }, backButton(), withPaste ? h('button', { onclick: showNoLink, text: 'Paste a link' }) : null) : null));
}

// ---------- reading the sheet ----------

async function fetchData(have) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const t0 = performance.now();
  try {
    // A text/plain "simple" request: Apps Script answers it without a CORS preflight.
    const res = await fetch(conn.url, { method: 'POST', body: JSON.stringify({ action: 'dashboard', key: conn.key, have: have || undefined }), signal: ctrl.signal });
    const t1 = performance.now();
    if (!res.ok) throw new Error(`The sheet answered HTTP ${res.status}`);
    const text = await res.text();
    const t2 = performance.now();
    let body;
    try { body = JSON.parse(text); } catch { throw new Error('The sheet sent back a page instead of data. The script may need deploying again'); }
    if (!body.ok) {
      const err = new Error(body.error === 'No rows' || body.error === 'Wrong token'
        ? "The sheet's script is older than this dashboard: it needs the new Code.gs deployed" : body.error || 'The sheet refused');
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
async function start() {
  const t0 = performance.now();
  const saved = await readSaved(conn.url);
  if (saved && !model) {
    try {
      const t1 = performance.now();
      model = buildModel(saved.data);
      const t2 = performance.now();
      // A copy from before the script sent some part (e.g. videoStarts) can't be trusted as
      // "unchanged": show it, but read everything from the sheet.
      dataHash = DATA_KEYS.every((k) => k in saved.data) ? saved.hash : null;
      loadedAt = saved.loadedAt;
      showFirst();
      lastLoad = { at: Date.now(), fromDevice: true, read: t1 - t0, build: t2 - t1, draw: performance.now() - t2 };
      logLoad();
    } catch {
      model = null; // a copy this version can't use: read the sheet as if there were none
      dataHash = null;
    }
  }
  load();
}

// Reads the sheet. `asked`: the ↻ button, which always shows what it gets; otherwise (opening,
// coming back to the page) new data waits while a video plays, so it isn't cut off.
async function load(asked = false) {
  if (loading) return;
  loading = true;
  if (!model) root.replaceChildren(h('p', { class: 'state', text: 'Reading the sheet…' }));
  else { refreshBusy(true); setStatus('Checking the sheet…'); }
  try {
    const { body, timing } = await fetchData(model ? dataHash : null);
    const done = { at: Date.now(), ...timing, unchanged: !!body.unchanged };
    if (body.unchanged && model) {
      loadedAt = Date.now();
      newData = false;
      writeSavedTime();
    } else if (!asked && model && watching()) {
      newData = true;
    } else {
      const data = dataOf(body);
      const t0 = performance.now();
      const next = buildModel(data);
      const t1 = performance.now();
      const y = window.scrollY;
      const first = !model;
      model = next;
      dataHash = typeof body.hash === 'string' ? body.hash : null;
      loadedAt = Date.now();
      newData = false;
      if (first) showFirst();
      else {
        // A shared play's video waits at its moment until the user moves on, new data or not.
        if (linkPlay && ui.tab === 'games' && ui.game === linkPlay.game && !watching()) pendingSeek = seekOf(linkPlay);
        render();
        if (!asked) window.scrollTo(0, y); // the same place, with the new numbers
      }
      Object.assign(done, { build: t1 - t0, draw: performance.now() - t1 });
      if (dataHash) writeSaved({ url: conn.url, hash: dataHash, loadedAt, data });
      else clearSaved(); // an older script: nothing to check a kept copy against
    }
    lastLoad = done;
    logLoad();
  } catch (err) {
    if (err.code === 'bad_key') {
      writeJson(STORE, null);
      clearHash();
      clearSaved();
      conn = null;
      model = null;
      dataHash = null;
      destroyPlayer();
      showMessage('This dashboard link no longer works', 'It has been replaced by a new one. Ask whoever runs PitchTracker for the new link.', true);
    } else if (!model) {
      root.replaceChildren(h('main', { class: 'state card narrow' },
        h('h1', { text: "Couldn't read the sheet" }), h('p', { text: err.message }),
        h('div', { class: 'buttons' }, backButton(), h('button', { class: 'primary', onclick: () => load(true), text: 'Try again' }))));
    } else {
      setStatus(`Not updated: ${err.message}`, true);
    }
  } finally {
    loading = false;
    refreshBusy(false);
    if (model && !document.getElementById('status')?.classList.contains('err')) setStatus(statusText());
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
  readSaved(conn.url).then((rec) => { if (rec && rec.hash === dataHash) writeSaved({ ...rec, loadedAt }); });
}

const watching = () => { try { return player?.getPlayerState?.() === 1; } catch { return false; } };

function statusText() {
  return newData ? 'The sheet has new data: ↻ shows it' : `Read from the sheet ${ago(loadedAt)}`;
}

const msText = (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);

// One line on how long the last read took, for the console and the help page.
function loadText(l = lastLoad) {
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
  try { console.info(`[dashboard] ${loadText()}`, lastLoad); } catch { /* no console */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && conn && model && (Date.now() - loadedAt > STALE_MS || newData)) load();
});

function setStatus(text, err = false) {
  const el = document.getElementById('status');
  if (el) { el.textContent = text; el.classList.toggle('err', err); }
}

// ---------- going back, and the address ----------
// Each move to another place (a tab, game, team or player) is a step in the browser's history, so
// the back gesture or button returns to the place before (and where it was scrolled to) instead of
// leaving the dashboard. The address follows along (place.js): copied, or sent with the share
// button, it opens the same page on a teammate's device, and a reload stays where it was.

const PLACE = ['tab', 'game', 'hitter', 'pitcher', 'hitTeam', 'pitTeam', 'lbTeam'];
// The help section rides along (Back returns to it) but isn't a place of its own.
const place = () => ({ ...Object.fromEntries(PLACE.map((k) => [k, ui[k] ?? null])), helpSec: ui.helpSec ?? null });
const samePlace = (a, b) => !!a && !!b && PLACE.every((k) => (a[k] ?? null) === (b[k] ?? null));

// The page on screen as a link (place.js), optionally at one play of the game.
function linkPlace(extra = {}) {
  const pl = { tab: ui.tab, session: ui.session };
  if (ui.tab === 'games') pl.game = ui.game;
  else if (ui.tab === 'hitters' || ui.tab === 'pitchers') {
    const batter = ui.tab === 'hitters';
    pl.team = ui[batter ? 'hitTeam' : 'pitTeam'];
    const key = ui[batter ? 'hitter' : 'pitcher'];
    if (key && key !== TEAM && key.startsWith(`${pl.team}\u0000`)) pl.person = key.slice(pl.team.length + 1);
  } else if (ui.tab === 'leaders') pl.team = ui.lbTeam === ALL ? ALL_TEAMS : ui.lbTeam;
  else if (ui.tab === 'help') pl.section = ui.helpSec;
  return { ...pl, ...extra };
}

const linkUrl = (pl) => `${location.origin}${location.pathname}#${placeToHash(pl)}`;

function remember(entry, push) {
  const url = address(model ? placeToHash(linkPlace()) : '');
  try { history[push ? 'pushState' : 'replaceState'](entry, '', url); } catch { /* some embeds refuse: no history then */ }
}

function go(change, toTop = true) {
  const before = place();
  remember({ pt: before, y: window.scrollY }, false);
  linkPlay = null;
  if (change.tab && change.tab !== 'help' && !('helpSec' in change)) change = { ...change, helpSec: null };
  Object.assign(ui, change);
  savePrefs();
  render(); // may settle the choice (a team with no such player shows the whole team)
  const now = place();
  if (!samePlace(before, now)) remember({ pt: now, y: 0 }, true);
  else remember({ pt: now, y: toTop ? 0 : window.scrollY }, false); // the address may still change (a help section)
  if (toTop) window.scrollTo(0, 0);
}

// The page restores its own scroll (each step keeps it), so the browser mustn't as well.
try { history.scrollRestoration = 'manual'; } catch { /* old browsers */ }

window.addEventListener('popstate', (e) => {
  const st = e.state && e.state.pt;
  // Back with a play's video open closes it and stays on the page under it.
  if (clip) { closeClip(true); if (samePlace(st, place())) return; }
  if (!st || !model) return;
  linkPlay = null;
  Object.assign(ui, { helpSec: null, ...st });
  savePrefs();
  render();
  const y = e.state.y || 0;
  requestAnimationFrame(() => window.scrollTo(0, y));
});

// A shared link opened while the dashboard is already open in this tab only changes the address.
window.addEventListener('hashchange', () => {
  if (!model || (history.state && history.state.pt)) return;
  // Another sheet's dashboard link: open it as a fresh visit would (with the sheet-code check).
  if (isViewerLinkHash(location.hash)) {
    const c = decodeViewerLink(location.hash);
    if (!c || c.url !== conn.url || c.key !== conn.key) { location.reload(); return; }
  }
  const pl = placeFromHash(location.hash);
  if (!pl) return;
  closeClip(true);
  showPlace(pl);
});

// The first time the data is on screen: at the place a link (or the reload) asked for, if any.
function showFirst() {
  const pl = pendingPlace;
  pendingPlace = null;
  if (pl) showPlace(pl);
  else {
    render();
    remember({ pt: place(), y: 0 }, false);
  }
}

// Shows a place from a link. What no longer exists (a player renamed, a game taken out) falls back
// the way the menus do: the whole team, our team, the latest game.
function showPlace(pl) {
  const change = { tab: pl.tab, helpSec: null };
  if (pl.session) change.session = pl.session;
  if (pl.tab === 'games') {
    const game = model.games.find((g) => g.id === pl.game);
    if (game) {
      change.game = game.id;
      if (change.session !== 'all' && game.session !== change.session) change.session = 'all';
      const p = pl.play !== undefined ? game.plays.find((x) => x.seq === pl.play) : null;
      linkPlay = p ? { game: game.id, seq: p.seq } : null;
      pendingSeek = p ? seekOf(linkPlay) : null;
    }
  } else if (pl.tab === 'hitters' || pl.tab === 'pitchers') {
    const batter = pl.tab === 'hitters';
    if (pl.team) {
      change[batter ? 'hitTeam' : 'pitTeam'] = pl.team;
      change[batter ? 'hitter' : 'pitcher'] = pl.person ? `${pl.team}\u0000${pl.person}` : TEAM;
    }
  } else if (pl.tab === 'leaders') {
    if (pl.team) change.lbTeam = pl.team === ALL_TEAMS ? ALL : pl.team;
  } else if (pl.tab === 'help') change.helpSec = pl.section || null;
  Object.assign(ui, change);
  savePrefs();
  render();
  remember({ pt: place(), y: 0 }, false);
  window.scrollTo(0, 0);
  requestAnimationFrame(() => {
    if (ui.tab === 'help' && ui.helpSec) document.getElementById(ui.helpSec)?.scrollIntoView({ block: 'start' });
    if (linkPlay) markPlay(linkPlay, true);
  });
}

// The video moment of a play from a link (null: no video time; the row is still marked).
function seekOf(lp) {
  const p = model.games.find((g) => g.id === lp.game)?.plays.find((x) => x.seq === lp.seq);
  return p && p.video !== null ? { game: lp.game, sec: p.video } : null;
}

// Marks a shared play in the game's list (on every drawing, until the user moves on); `reveal`
// brings it into view, once, when the link opens.
function markPlay(lp, reveal = false) {
  const game = model.games.find((g) => g.id === lp.game);
  const i = game ? game.plays.findIndex((x) => x.seq === lp.seq) : -1;
  const row = i >= 0 ? document.querySelector(`#plays .play[data-i="${i}"]`) : null;
  if (!row) return;
  for (const r of document.querySelectorAll('#plays .play.cur')) r.classList.remove('cur');
  row.classList.add('cur');
  if (!reveal) return;
  row.classList.add('flash');
  const list = document.getElementById('plays');
  if (list.scrollHeight > list.clientHeight + 4) list.scrollTo({ top: row.offsetTop - list.offsetTop - list.clientHeight / 3 });
  else row.scrollIntoView({ block: 'center' });
}

// ---------- sharing ----------
// Phones and tablets get the system's share sheet; computers copy the link.

async function share(pl, title) {
  const url = linkUrl(pl);
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title, url }); } catch { /* cancelled */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copied. It opens for teammates who have the team dashboard.');
  } catch {
    window.prompt('Copy this link:', url);
  }
}

let toastTimer = null;
function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: 'toast', role: 'status', text });
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 3500);
}

// A chain link, for the share buttons.
function linkIcon() {
  const svg = s('svg', { viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  svg.append(s('path', { d: 'M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5' }),
    s('path', { d: 'M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5' }));
  return svg;
}

function pageTitle() {
  const pl = linkPlace();
  if (pl.tab === 'games') return model.games.find((g) => g.id === pl.game)?.title || 'Game';
  if (pl.tab === 'hitters' || pl.tab === 'pitchers') return pl.person || `${pl.team} ${pl.tab}`;
  if (pl.tab === 'leaders') return 'Leaders';
  return 'How the numbers work';
}

// A link to one play: the Games tab, at that play (and its moment in the video).
const sharePlay = (p, e) => {
  e?.stopPropagation();
  const game = model.games.find((g) => g.id === p.game);
  share({ tab: 'games', session: ui.session === 'all' || p.session === ui.session ? ui.session : 'all', game: p.game, play: p.seq },
    `${p.batter || 'Play'}${game ? ` · ${game.title}` : ''}`);
};
const playLinkButton = (p) => (p.seq === null || p.seq === undefined ? null
  : h('button', { class: 'plink', title: 'Share a link to this play', 'aria-label': 'Share a link to this play', onclick: (e) => sharePlay(p, e) }, linkIcon()));

// ---------- layout ----------

function render() {
  destroyPlayer();
  drawQueue = [];
  const tabs = [['games', 'Games'], ['hitters', 'Hitters'], ['pitchers', 'Pitchers'], ['leaders', 'Leaders']];
  const session = h('select', { 'aria-label': 'Sessions: games, live BP or both', onchange: (e) => { ui.session = e.target.value; ui.game = null; savePrefs(); render(); remember({ pt: place(), y: window.scrollY }, false); } },
    ...[['game', 'Games'], ['bp', 'Live BP'], ['all', 'Both']].map(([v, t]) => h('option', { value: v, selected: ui.session === v, text: t })));
  const header = h('header', { class: 'bar' },
    appUrl
      ? h('a', { class: 'brand back', href: appUrl, 'aria-label': 'Back to PitchTracker' }, h('span', { class: 'chev', 'aria-hidden': 'true', text: '‹' }),
        h('img', { src: '../icons/icon.svg', alt: '', width: 28, height: 28 }), h('span', { text: 'PitchTracker' }))
      : h('div', { class: 'brand' }, h('img', { src: '../icons/icon.svg', alt: '', width: 28, height: 28 }), h('span', { text: 'PitchTracker' })),
    h('nav', { class: 'tabs', role: 'tablist' }, ...tabs.map(([id, label]) => h('button', {
      role: 'tab', 'aria-selected': String(ui.tab === id), class: ui.tab === id ? 'on' : '',
      onclick: () => go({ tab: id }), text: label,
    }))),
    h('div', { class: 'tools' }, session,
      h('button', { id: 'share', class: 'icon', title: 'Share a link to this page', 'aria-label': 'Share a link to this page',
        onclick: () => share(linkPlace(), pageTitle()) }, linkIcon()),
      h('button', { id: 'refresh', class: `icon${loading ? ' busy' : ''}`, disabled: loading, title: 'Read the sheet again',
        'aria-label': loading ? 'Reading the sheet' : 'Refresh', onclick: () => load(true) }, h('span', { text: '↻' })),
      h('button', { id: 'help', class: `icon help${ui.tab === 'help' ? ' on' : ''}`, title: 'How the numbers work', 'aria-label': 'How the numbers work',
        'aria-pressed': String(ui.tab === 'help'), onclick: () => (ui.tab === 'help' ? history.back() : openHelp()), text: '?' })));
  const main = h('main', { class: 'page' });
  const plays = filterSession(model.plays, ui.session);
  if (ui.tab === 'games') renderGames(main);
  else if (ui.tab === 'hitters') renderPeople(main, plays, 'batter');
  else if (ui.tab === 'pitchers') renderPeople(main, plays, 'pitcher');
  else if (ui.tab === 'help') renderHelp(main);
  else renderLeaders(main, plays);
  const footer = h('footer', { class: 'foot' },
    h('span', { id: 'status', text: loading ? 'Checking the sheet…' : statusText() }),
    h('span', { id: 'sheet', class: 'muted' }));
  root.replaceChildren(header, main, footer);
  sheetCode(conn.url).then((c) => { const el = document.getElementById('sheet'); if (el) el.textContent = `Sheet ${c}`; });
  watchHeader();
  if (ui.tab === 'games') {
    later(drawWpChart);
    if (linkPlay && linkPlay.game === ui.game) later(() => markPlay(linkPlay));
    startPlayer();
  }
  redraw();
}

function redraw() {
  for (const fn of drawQueue) fn();
  document.querySelectorAll('main table.stats, main table.lb-t').forEach(sortable);
  document.querySelectorAll('.scroll > table.stats:not(.help-t)').forEach(freezeNames);
  if (keepScroll) {
    const el = document.querySelector(`.scroll[data-sort-key="${keepScroll.key}"]`);
    if (el) el.scrollLeft = keepScroll.x;
    keepScroll = null;
  }
}

// ---------- any table: sort on a click on its heading ----------
// Tables built by sortTable() sort themselves (and keep their order in ui); every other table
// sorts in place here. The order a table was in is remembered by its headings for this visit, so
// it survives moving between games and players. Numbers sort high first, text A to Z; a second
// click turns it round, a third goes back to the table's own order. A cell's data-sort, where set,
// is what it sorts by. Blanks go last either way.

const tableSorts = new Map(); // heading texts → { col, dir }
// The i-th cell of a row, not counting the spacer freezeNames() puts after the names.
const cellAt = (tr, i) => [...tr.cells].filter((c) => !c.classList.contains('gap'))[i];

function sortValue(cell) {
  if (!cell) return null;
  if (cell.dataset.sort !== undefined) { const n = Number(cell.dataset.sort); return Number.isFinite(n) ? n : cell.dataset.sort; }
  const full = cell.querySelector('.c-full');
  const link = cell.querySelector('button.link');
  const t = (full || link || cell).textContent.trim();
  if (!t || t === '–') return null;
  const num = t.replace(/^▶\s*/, '').replace('−', '-').replace('±', '').replace(/[%,]/g, '');
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(num) ? Number(num) : t;
}

function sortable(table) {
  if (table.dataset.sortable || table.querySelector('th.sort')) return;
  const body = table.tBodies[0];
  const headRow = table.tHead?.rows[0];
  if (!body || !headRow || body.rows.length < 2 || [...body.rows].some((tr) => [...tr.cells].some((c) => c.colSpan > 1))) return;
  table.dataset.sortable = '1';
  const original = [...body.rows];
  const heads = [...headRow.cells];
  const id = heads.map((th) => th.textContent.trim()).join('|');
  const apply = (state) => {
    heads.forEach((th, i) => {
      const on = state && state.col === i;
      th.classList.toggle('asc', !!on && state.dir > 0);
      th.classList.toggle('desc', !!on && state.dir < 0);
      if (on) th.setAttribute('aria-sort', state.dir > 0 ? 'ascending' : 'descending'); else th.removeAttribute('aria-sort');
    });
    table.classList.toggle('resorted', !!state);
    if (!state) { body.append(...original); return; }
    const keyed = original.map((tr, k) => ({ tr, k, v: sortValue(cellAt(tr, state.col)) }));
    keyed.sort((a, b) => {
      if (a.v === null || b.v === null) return (a.v === null) - (b.v === null) || a.k - b.k;
      const d = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v), undefined, { numeric: true });
      return state.dir * d || a.k - b.k;
    });
    body.append(...keyed.map((x) => x.tr));
  };
  heads.forEach((th, i) => {
    th.classList.add('sort');
    th.tabIndex = 0;
    th.setAttribute('role', 'button');
    th.addEventListener('click', () => {
      const cur = tableSorts.get(id);
      // First click: numbers high first, text A to Z. Then the other way, then the table's own order.
      const first = typeof original.map((tr) => sortValue(cellAt(tr, i))).find((v) => v !== null) === 'number' ? -1 : 1;
      const next = !cur || cur.col !== i ? { col: i, dir: first } : cur.dir === first ? { col: i, dir: -first } : null;
      if (next) tableSorts.set(id, next); else tableSorts.delete(id);
      apply(next);
    });
    th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); th.click(); } });
  });
  const saved = tableSorts.get(id);
  if (saved && saved.col < heads.length) apply(saved);
}

// ---------- wide tables: names that shrink as you scroll ----------
// The first column of a table that scrolls sideways stays put. At rest it shows full names; as
// the table scrolls, the full name is clipped away (and fades) to reveal a short form, freeing the
// room for the numbers: initials ("Liz Rodriguez Fraddy" → "LRF", two letters a word where
// initials clash), or a cell's own data-short (the play's code). Same as the claude.ai dashboard.

function initials(text, n) {
  return String(text).split(/[\s\-]+/).filter(Boolean)
    .map((w) => { const l = w.replace(/[^\p{L}\p{N}]/gu, ''); return l ? l.slice(0, n).charAt(0).toUpperCase() + l.slice(1, n) : ''; }).join('');
}

function shortNames(texts) {
  const out = new Map();
  for (const t of new Set(texts)) out.set(t, t.length <= 6 ? t : initials(t, 1));
  for (let n = 2; n <= 3; n++) {
    const seen = new Map();
    for (const v of out.values()) seen.set(v, (seen.get(v) || 0) + 1);
    for (const [t, v] of out) if (seen.get(v) > 1 && t.length > 6) out.set(t, initials(t, n));
  }
  return out;
}

let measureCtx = null;
function freezeNames(table) {
  if (table.dataset.frozen) return;
  table.dataset.frozen = '1';
  const rows = [...table.querySelectorAll('tbody tr, tfoot tr')].filter((tr) => tr.cells.length > 1);
  const firsts = rows.map((tr) => tr.cells[0]).filter((c) => c.tagName === 'TH' && c.textContent.trim());
  if (!firsts.length) return;
  const label = (cell) => cell.querySelector('button.link') || cell;
  const shorts = shortNames(firsts.filter((c) => !c.dataset.short).map((c) => label(c).textContent.trim()));
  const shortOf = (c) => c.dataset.short || shorts.get(label(c).textContent.trim());
  measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
  const cs = getComputedStyle(firsts[0]);
  measureCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const w = (t) => measureCtx.measureText(String(t)).width;
  const head = table.querySelector('thead th');
  const cap = Math.min(window.innerWidth * 0.52, 26 * parseFloat(cs.fontSize || '14'));
  const full = Math.max(...firsts.map((c) => w(label(c).textContent.trim()) + (c.classList.contains('wrap') ? 0 : 0)));
  const short = Math.max(head ? w(head.textContent.trim()) : 0, ...firsts.map((c) => w(shortOf(c))));
  const gap = Math.max(0, Math.ceil(Math.min(full + 20, cap) - (short + 20)));
  if (gap < 12) return; // names are short already: nothing to gain
  table.classList.add('frozen');
  table.style.setProperty('--gap-px', `${gap}px`);
  table.style.setProperty('--full-w', `${Math.ceil(Math.min(full + 21, cap))}px`);
  // A spacer column after the names holds the room the full names spill into.
  for (const tr of table.querySelectorAll('tr')) {
    const first = tr.cells[0];
    if (!first) continue;
    const gapCell = document.createElement(tr.parentElement.tagName === 'THEAD' ? 'th' : 'td');
    gapCell.className = 'gap';
    gapCell.setAttribute('aria-hidden', 'true');
    first.after(gapCell);
  }
  for (const c of firsts) {
    const box = label(c);
    const text = box.textContent.trim();
    const sh = h('span', { class: 'c-short', 'aria-hidden': 'true', text: shortOf(c) });
    const fl = h('span', { class: 'c-full', text });
    box.replaceChildren(sh, fl);
    c.classList.add('cc');
  }
  const scroller = table.parentElement;
  let frame = 0;
  const set = () => {
    frame = 0;
    const x = scroller.scrollLeft;
    scroller.classList.toggle('scrolled', x > 1);
    table.style.setProperty('--s', `${Math.min(x, gap)}px`);
    table.style.setProperty('--o', String(Math.max(0, Math.min(1, (gap - x) / Math.max(6, gap * 0.1)))));
  };
  scroller.addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(set); }, { passive: true });
  set();
}

// The header's height, for whatever sticks under it (the video, the list of plays).
let headerObserver = null;
function watchHeader() {
  const bar = document.querySelector('header.bar');
  if (!bar) return;
  const set = () => document.documentElement.style.setProperty('--head-h', `${bar.offsetHeight}px`);
  set();
  headerObserver?.disconnect();
  if (window.ResizeObserver) { headerObserver = new ResizeObserver(set); headerObserver.observe(bar); }
}

let resizeFrame = 0;
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return; // phones fire resize when the toolbar hides
  lastWidth = window.innerWidth;
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => { if (model) redraw(); });
});

setInterval(() => { if (model && !loading && !document.getElementById('status')?.classList.contains('err')) setStatus(statusText()); }, 30000);

function empty(text) {
  return h('p', { class: 'empty', text });
}

// ---------- games ----------

function renderGames(main) {
  const games = model.games.filter((g) => ui.session === 'all' || g.session === ui.session);
  if (!games.length) { main.append(empty(ui.session === 'bp' ? 'No live BP sessions in the sheet yet.' : 'No games in the sheet yet.')); return; }
  if (!games.some((g) => g.id === ui.game)) ui.game = (games.find((g) => g.video) || games[0]).id;
  const game = games.find((g) => g.id === ui.game);

  const pick = h('select', { class: 'grow', 'aria-label': 'Game', onchange: (e) => go({ game: e.target.value }, false) },
    // Oldest first, in date order (doubleheaders by game number).
    ...games.slice().reverse().map((g) => h('option', { value: g.id, selected: g.id === ui.game, text: gameLabel(g) })));
  main.append(h('div', { class: 'controls' }, pick));

  const head = h('section', { class: 'game-head' },
    h('h1', { text: game.title }),
    h('p', { class: 'muted' }, [fmtDate(game.date), game.session === 'bp' ? 'Live BP' : null,
      game.source === 'pbp' ? 'from the scoresheet' : 'recorded in the app'].filter(Boolean).join(' · ')),
    game.score && game.away && game.home ? h('p', { class: 'score' },
      h('span', { text: game.away }), h('strong', { text: ` ${game.score.away} – ${game.score.home} ` }), h('span', { text: game.home })) : null);

  const video = game.video ? h('div', { class: 'video-wrap' },
    h('div', { class: 'video' }, h('div', { id: 'player' }), h('div', { id: 'video-msg', class: 'video-msg', text: 'Loading the video…' })),
    h('label', { class: 'follow' },
      h('input', { type: 'checkbox', checked: ui.follow, onchange: (e) => { ui.follow = e.target.checked; savePrefs(); } }),
      ` Follow the video (${game.timed} of ${game.plays.length} plays have a time)`))
    : h('p', { class: 'muted small no-video', text: 'No video for this game.' });

  const list = h('div', { class: 'plays', id: 'plays' });
  let last = null;
  game.plays.forEach((p, i) => {
    const group = halfName(p) + (p.team !== NO_TEAM ? ` · ${p.team} batting` : '');
    if (group !== last) {
      const score = p.awayBefore !== null && p.homeBefore !== null ? `${p.awayBefore}–${p.homeBefore}` : '';
      list.append(h('div', { class: 'half' }, h('span', { text: group || 'Plate appearances' }), score ? h('span', { class: 'muted', text: score }) : null));
      last = group;
    }
    list.append(playRow(p, i));
  });

  const valued = game.plays.some((p) => p.wp);
  main.append(h('div', { class: 'game-grid' }, head, video, valued ? wpSection(game) : null,
    h('section', { class: 'game-right' }, h('h2', { text: 'Every play' }), pitchKey(), list), boxScore(game)));
  if (valued) main.append(bigPlays(game), whoMoved(game));
  main.append(h('p', { class: 'scoresheet-link small' }, game.scoresheet
    ? h('a', { href: game.scoresheet, target: '_blank', rel: 'noopener noreferrer', text: 'Official scoresheet (PDF) ↗' })
    : h('span', { class: 'muted', text: 'No scoresheet linked for this game.' })));
}

// ---------- win probability ----------

// Whose chances the chart and sentence follow: our team if it played, else the home team.
function wpSide(game) {
  const us = ourTeam(model.games.flatMap((g) => g.teams));
  return us && us === game.away && us !== game.home ? 'away' : 'home';
}

function wpSection(game) {
  const plays = game.plays.filter((p) => p.wp);
  const lede = h('p', { class: 'lede' });
  if (game.score) {
    const { away, home } = game.score;
    if (away === home) lede.append(`It ended level at ${home}. `);
    else lede.append(`${home > away ? game.home : game.away} won ${Math.max(home, away)}–${Math.min(home, away)}. `);
  }
  const big = plays.slice().sort((a, b) => Math.abs(b.wp.wpa) - Math.abs(a.wp.wpa))[0];
  if (big) {
    lede.append(`The biggest swing was ${big.batter || 'a play'} in the ${big.half === 'top' ? 'top' : 'bottom'} of the ${ordinal(big.inning)}: `,
      big.video !== null ? h('button', { class: 'link', onclick: () => seek(big.video, true), text: big.desc }) : big.desc,
      `, worth ${sgn(big.wp.wpa)} points to ${big.team}`);
    const err = big.wp.wpa - big.wp.wpaClean;
    if (big.wp.errorFielder && Math.abs(err) >= 0.05) {
      lede.append(`. Made cleanly, it would have been worth ${sgn(big.wp.wpaClean)}, so the error by ${big.wp.errorFielder} alone was worth ${sgn(err)} to them.`);
    } else lede.append('.');
  }
  const team = wpSide(game) === 'home' ? game.home : game.away;
  return h('section', { class: 'wp' },
    h('h2', {}, `Win probability${team ? `: ${team}` : ''} `, helpLink('help-wp', 'win probability')),
    lede,
    h('div', { class: 'chart', id: 'wp-chart' }),
    h('p', { class: 'muted small', text: 'Point at the line to see a play; tap it to jump the video there.' }));
}

function drawWpChart() {
  const el = document.getElementById('wp-chart');
  const game = model.games.find((g) => g.id === ui.game);
  if (!el || !game) return;
  const plays = game.plays.filter((p) => p.wp).sort((a, b) => a.seq - b.seq); // the order of play
  const home = wpSide(game) === 'home';
  const team = home ? game.home : game.away;
  const val = (w) => 100 * (home ? w : 1 - w);
  const pts = [{ i: 0, v: val(plays[0].wp.homeWeBefore), p: null }, ...plays.map((p, i) => ({ i: i + 1, v: val(p.wp.homeWeAfter), p }))];
  const W = Math.max(280, el.clientWidth);
  const H = 220;
  const m = { t: 14, r: 12, b: 24, l: 40 };
  const x = (i) => m.l + (i / plays.length) * (W - m.l - m.r);
  const y = (v) => m.t + (1 - v / 100) * (H - m.t - m.b);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img',
    'aria-label': `Chance that ${team} win, after each of the ${plays.length} plays` });
  // Inning starts
  const starts = [];
  plays.forEach((p, i) => { if (p.half === 'top' && (i === 0 || plays[i - 1].inning !== p.inning)) starts.push({ i, inning: p.inning }); });
  starts.forEach((st, k) => {
    svg.append(s('line', { x1: x(st.i), x2: x(st.i), y1: m.t, y2: H - m.b, class: 'grid' }));
    if (W >= 420 || k % 2 === 0) { const t = s('text', { x: x(st.i) + 3, y: H - 7, class: 'axis' }); t.textContent = `Inn ${st.inning}`; svg.append(t); }
  });
  for (const v of [0, 25, 50, 75, 100]) {
    const t = s('text', { x: m.l - 6, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' });
    t.textContent = `${v}%`;
    svg.append(t);
  }
  svg.append(s('line', { x1: m.l, x2: W - m.r, y1: y(50), y2: y(50), class: 'ref' }));
  svg.append(s('path', { d: pts.map((q, k) => `${k ? 'L' : 'M'}${x(q.i).toFixed(1)},${y(q.v).toFixed(1)}`).join(''), class: 'line' }));
  const dot = s('circle', { r: 4, class: 'dot', visibility: 'hidden' });
  svg.append(dot);
  const hit = s('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' });
  svg.append(hit);
  const at = (ev) => {
    const r = svg.getBoundingClientRect();
    const mx = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.max(1, Math.min(plays.length, Math.round(((mx - m.l) / (W - m.l - m.r)) * plays.length)));
    return { q: pts[i], scale: r.width / W };
  };
  hoverTip(hit, (ev) => {
    const { q } = at(ev);
    const p = q.p;
    dot.setAttribute('cx', x(q.i));
    dot.setAttribute('cy', y(q.v));
    dot.setAttribute('visibility', 'visible');
    return { key: q.i, lines: [
      tipHead(`${halfName(p)} · ${p.batter || ''}`),
      h('div', { text: p.desc }),
      p.pitches.length ? h('div', {}, pitchTiles(p.pitches)) : null,
      tipVal(`${Math.round(q.v)}%`, `${team} to win`),
      tipLine(`WPA ${sgn(p.wp.wpa)} for ${p.team} · leverage ${(p.wp.li ?? 0).toFixed(1)}`),
      p.video !== null ? h('div', { class: 'tip-v', text: '▶ Tap to play it' }) : null,
    ] };
  }, () => dot.setAttribute('visibility', 'hidden'));
  hit.addEventListener('click', (ev) => { const { q } = at(ev); if (q.p.video !== null) seek(q.p.video, true); });
  if (plays.some((p) => p.video !== null)) hit.style.cursor = 'pointer';
  el.replaceChildren(svg);
}

function wpaCell(v) {
  return h('td', { class: v > 0.05 ? 'pos' : v < -0.05 ? 'neg' : '', text: sgn(v) });
}

function bigPlays(game) {
  const rows = game.plays.filter((p) => p.wp).sort((a, b) => Math.abs(b.wp.wpa) - Math.abs(a.wp.wpa)).slice(0, 8);
  return h('section', { id: 'big-plays' }, h('h2', {}, 'Biggest plays ', helpLink('help-wp', 'WPA and leverage')),
    h('p', { class: 'muted small', text: 'The eight plays that moved the chance of winning the most.' }),
    h('div', { class: 'scroll' }, h('table', { class: 'stats' },
      h('thead', {}, h('tr', {}, ...['Play', 'Inning', 'Batter', 'Score before', 'Pitches', 'Leverage', 'WPA', 'Error by'].map((t) => h('th', { text: t })))),
      h('tbody', {}, ...rows.map((p) => h('tr', {},
        h('th', { class: 'wrap', 'data-short': p.code }, p.video !== null ? h('button', { class: 'link', title: 'Play it in the video', onclick: () => seek(p.video, true), text: `▶ ${p.desc}` }) : p.desc),
        h('td', { 'data-sort': p.seq, text: halfName(p) }), h('td', { class: 'left', text: p.batter }),
        h('td', { text: p.awayBefore !== null ? `${p.awayBefore}–${p.homeBefore}` : '' }),
        h('td', { 'data-sort': p.pitches.length }, pitchTiles(p.pitches)), h('td', { text: (p.wp.li ?? 0).toFixed(1) }), wpaCell(p.wp.wpa),
        h('td', { class: 'left', text: p.wp.errorFielder })))))));
}

function whoMoved(game) {
  const ps = gamePlayers(game.plays);
  const teams = gameTeams(game.plays);
  const opt = (v, n = 1) => (v === null ? '' : sgn(v, n));
  return h('section', { id: 'game-players' }, h('h2', {}, 'Who moved the game ', helpLink('help-wp', 'the credit for each play')),
    h('div', { class: 'scroll' }, h('table', { class: 'stats' },
      h('thead', {}, h('tr', {}, ...['Player', 'Team', 'Roles', 'PA', 'Avg leverage', 'Hitting', 'Running', 'Pitching', 'Fielding', 'Errors', 'Net WPA', 'Net runs'].map((t) => h('th', { text: t })))),
      h('tbody', {}, ...ps.map((r) => h('tr', {},
        h('th', { text: r.who }), h('td', { class: 'left', text: r.team }), h('td', { class: 'left', text: r.roles }),
        h('td', { text: r.pa ?? '' }), h('td', { text: r.avgLi === null ? '' : r.avgLi.toFixed(1) }),
        h('td', { text: opt(r.hit) }), h('td', { text: opt(r.run) }), h('td', { text: opt(r.pit) }), h('td', { text: opt(r.fld) }),
        h('td', { text: r.e ?? '' }), wpaCell(r.wpa), h('td', { text: sgn(r.re24, 2) })))))),
    h('h3', { id: 'team-totals' }, 'Team totals ', helpLink('help-wp', 'team totals')),
    h('div', { class: 'scroll' }, h('table', { class: 'stats' },
      h('thead', {}, h('tr', {}, ...['Team', 'Hitters', 'Runners', 'Given away', 'Batting', 'Batting, runs', 'Pitchers', 'Fielders', 'Fielding', 'Fielding, runs'].map((t) => h('th', { text: t })))),
      h('tbody', {}, ...teams.map((r) => h('tr', {},
        h('th', { text: r.team }), ...[r.hit, r.run, r.given, r.bat].map((v) => h('td', { text: sgn(v) })), h('td', { text: sgn(r.batRuns, 2) }),
        ...[r.pit, r.fielders, r.fld].map((v) => h('td', { text: sgn(v) })), h('td', { text: sgn(r.fldRuns, 2) })))))));
}

// The run model's full tables, for the "How the numbers work" page.
const RATE_SHORT = { out: 'Out', walk: 'BB/HBP', single: '1B', double: '2B', triple: '3B', hr: 'HR', dp: 'DP', adv: 'WP/PB/BK', steal: 'SB', caught: 'CS/PO' };

function reModelTable() {
  const d2 = (v) => (v === null ? '–' : v.toFixed(2));
  return h('div', { class: 'scroll' }, h('table', { class: 'stats' },
    h('thead', {}, h('tr', {}, ...['Bases', '0 outs', '1 out', '2 outs', 'Observed, 0 outs', 'Times', 'Observed, 1 out', 'Times', 'Observed, 2 outs', 'Times'].map((x) => h('th', { text: x })))),
    h('tbody', {}, ...model.runModel.re.map((r) => h('tr', {}, h('th', { class: 'mono', text: r.bases }), ...r.re.map((v) => h('td', { text: d2(v) })),
      ...[0, 1, 2].flatMap((o) => [h('td', { class: r.n[o] < 5 ? 'faint' : '', text: d2(r.obs[o]) }), h('td', { class: r.n[o] < 5 ? 'faint' : '', text: String(r.n[o]) })]))))));
}

function ratesModelTable() {
  const p1 = (v) => (v === null ? '–' : `${(100 * v).toFixed(1)}%`);
  return h('div', {},
    h('div', { class: 'scroll' }, h('table', { class: 'stats' },
      h('thead', {}, h('tr', {}, ...['Event', 'Times', 'Out of', 'Counted over', 'Observed', 'Typical', 'Used by the model'].map((x) => h('th', { text: x })))),
      h('tbody', {}, ...model.runModel.rates.map((r) => h('tr', {}, h('th', { title: r.label, text: RATE_SHORT[r.outcome] || r.outcome }),
        h('td', { text: String(r.count) }), h('td', { text: String(r.chances) }), h('td', { class: 'left', text: r.per }),
        h('td', { text: p1(r.observed) }), h('td', { text: p1(r.prior) }), h('td', { text: p1(r.rate) })))))),
    h('p', { class: 'muted small', text: `${[...OUTCOMES, ...RUNNING].map((o) => `${RATE_SHORT[o.outcome]} = ${o.label}`).join('; ')}.` }));
}

// ---------- how the numbers work (help.js) ----------

// Opens the explanations, at one section (an id in help.js) or the top.
function openHelp(section) {
  go({ tab: 'help', helpSec: section || null }, !section);
  if (section) requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView({ block: 'start' }));
}

// A small ? next to a heading, to the explanation of what's under it.
const helpLink = (section, what) => h('button', { class: 'help-link', title: `How ${what} works`, 'aria-label': `How ${what} works`,
  onclick: () => openHelp(section), text: '?' });

function renderHelp(main) {
  const sections = helpSections({ priorChances: PRIOR_CHANCES, innings: INNINGS, fit: model.runModel.fit, avgSwing: model.runModel.avgSwing, league: model.runModel.league });
  main.append(h('section', { class: 'help' },
    h('h1', { text: 'How the numbers work' }),
    h('p', { class: 'muted', text: 'What every number on the dashboard means and how it is worked out. Batting average, OBP and slugging are as usual.' }),
    h('nav', { class: 'help-toc', 'aria-label': 'Sections' }, ...sections.map((sec) => h('button', { class: 'chip',
      onclick: () => {
        ui.helpSec = sec.id; // so the address (and a shared link) points at it
        remember({ pt: place(), y: window.scrollY }, false);
        document.getElementById(sec.id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      },
      text: sec.title }))),
    ...sections.map((sec) => h('section', { id: sec.id, class: 'help-sec' }, h('h2', { text: sec.title }),
      ...sec.blocks.map((b) => {
        if (b.p) return h('p', { text: b.p });
        if (b.h) return h('h3', { text: b.h });
        if (b.example) return h('p', { class: 'help-ex' }, h('strong', { text: 'Example. ' }), b.example);
        if (b.key === 'pitches') return pitchKey(true);
        if (b.dl) return h('dl', {}, ...b.dl.flatMap(([term, text]) => [h('dt', { text: term }), h('dd', { text })]));
        if (b.table) return h('div', { class: 'scroll' }, h('table', { class: 'stats help-t' },
          h('thead', {}, h('tr', {}, ...b.table.head.map((x) => h('th', { text: x })))),
          h('tbody', {}, ...b.table.rows.map((r) => h('tr', {}, h('th', { class: 'wrap', text: r[0] }), ...r.slice(1).map((x) => h('td', { text: x })))))));
        if (b.model === 're') return reModelTable();
        if (b.model === 'rates') return ratesModelTable();
        return null;
      }))),
    lastLoad ? h('p', { class: 'muted small', id: 'load-time', text: loadText() }) : null));
}

// ---------- leaderboards ----------

function renderLeaders(main, plays) {
  const teams = [...new Set(plays.flatMap((p) => [p.team, p.opp]))].filter((t) => t !== NO_TEAM);
  if (!plays.length || !teams.length) { main.append(empty('Nothing to rank in this selection yet.')); return; }
  if (ui.lbTeam !== ALL && !teams.includes(ui.lbTeam)) ui.lbTeam = ourTeam(teams);
  const all = ui.lbTeam === ALL;
  main.append(h('div', { class: 'controls' },
    h('select', { 'aria-label': 'Team', onchange: (e) => go({ lbTeam: e.target.value }) },
      h('option', { value: ALL, selected: all, text: 'All teams' }),
      ...teams.map((t) => h('option', { value: t, selected: t === ui.lbTeam, text: t })))),
  h('p', { class: 'muted small', text: "Top 5 on each board. Streaks carry over from one game to the next in date order (GAME 1 before GAME 2 on the same day); active means it's still going. Ties share a rank." }));
  for (const [side, title, role] of [['hit', 'Hitters', 'batter'], ['pit', 'Pitchers', 'pitcher']]) {
    const boards = leaderboards(plays, model.games, side, all ? null : ui.lbTeam);
    main.append(h('h2', { class: 'lb-side', text: all ? `${title}: all teams` : `${ui.lbTeam} ${title.toLowerCase()}` }));
    for (const good of [true, false]) {
      main.append(h('h3', { class: `lb-h ${good ? 'good' : 'bad'}`, text: good ? 'The good' : 'The bad' }),
        h('div', { class: 'lb-grid' }, ...BOARDS[side].filter((b) => b.good === good).map((b) => board(b, boards[b.id] || [], role, all))));
    }
  }
}

function board(b, rows, role, all) {
  const fmt = (v) => (b.fmt === 'pct' ? `${v}%` : b.fmt === 'dec' ? Number(v).toFixed(1)
    : b.fmt === 'sgn1' ? sgn(v, 1) : b.fmt === 'sgn2' ? sgn(v, 2) : String(v));
  return h('section', { class: 'lb', id: `lb-${b.id}` }, h('h4', { text: b.title }), b.note ? h('p', { class: 'muted small', text: b.note }) : null,
    h('table', { class: 'lb-t' },
      h('thead', {}, h('tr', {}, h('th', { text: '#' }), h('th', { text: 'Name' }), h('th', { text: b.unit }))),
      h('tbody', {}, ...(rows.length ? rows.map((r) => h('tr', { class: r.rank === 1 ? 'first' : '' },
        h('td', { class: 'rank', text: String(r.rank) }),
        h('td', {}, h('button', { class: 'link', onclick: () => openPerson(role, { key: `${r.team}\u0000${r.who}`, team: r.team, name: r.who }), text: r.who }),
          r.active ? h('span', { class: 'active', title: 'Still going: their latest chance kept it alive', text: 'active' }) : null,
          all ? h('small', { class: 'lb-team', text: r.team }) : null,
          r.detail ? h('small', { text: r.detail }) : null),
        h('td', { class: 'val', text: fmt(r.value) })))
        : [h('tr', {}, h('td', { colspan: 3, class: 'muted', text: 'Nobody yet' }))]))));
}

function playRow(p, i) {
  const timed = p.video !== null && ui.tab === 'games';
  // A div, not a button: its pitches can be buttons of their own. The ▶ is the keyboard's way in.
  const row = h('div', {
    class: `play${p.isPa ? '' : ' between'}${timed ? ' timed' : ''}`,
    'data-i': i,
    'data-sec': timed ? p.video : null,
    title: timed ? 'Play it in the video' : null,
    onclick: timed ? () => seek(p.video, true) : null,
  },
  timed ? h('button', { class: 't', 'aria-label': `Play it in the video: ${p.isPa ? p.batter || 'Batter' : p.desc || p.code}`, text: '▶' })
    : h('span', { class: 't', 'aria-hidden': 'true' }),
  h('span', { class: 'who' },
    h('strong', { text: p.isPa ? p.batter || 'Batter' : p.desc || p.code }),
    p.isPa ? h('span', { class: 'desc', text: p.desc }) : null,
    p.pitcher && p.isPa ? h('span', { class: 'muted small', text: `vs ${p.pitcher}` }) : null,
    // Both from the batting team's side, which the half-inning header already names.
    p.wp ? h('span', { class: 'muted small' },
      'WPA ', h('span', { class: p.wp.wpa > 0.05 ? 'pos' : p.wp.wpa < -0.05 ? 'neg' : '', text: sgn(p.wp.wpa) }),
      ' · RE24 ', h('span', { class: p.wp.re24 > 0.005 ? 'pos' : p.wp.re24 < -0.005 ? 'neg' : '', text: sgn(p.wp.re24, 2) }),
      ` · leverage ${(p.wp.li ?? 0).toFixed(1)}`) : null),
  pitchTiles(p.pitches, ui.tab === 'games' ? (q) => seek(q.video, true) : null),
  playLinkButton(p));
  return row;
}

const LETTER = { ball: 'B', called_strike: 'C', swinging_strike: 'S', foul: 'F', in_play: 'X' };
const RESULT_NAME = { ball: 'ball', called_strike: 'called strike', swinging_strike: 'swing and miss', foul: 'foul', in_play: 'in play' };

// onPitch(pitch): with it, a pitch that has a video time is a button that plays it.
function pitchTiles(pitches, onPitch = null) {
  if (!pitches.length) return h('span', { class: 'tiles' });
  const hasMph = (p) => p.mph !== null && p.mph !== undefined;
  // With radar speeds, each tile gets its mph underneath; the at-bat's fastest in bold.
  const timed = pitches.some(hasMph);
  const top = timed ? Math.max(...pitches.filter(hasMph).map((p) => p.mph)) : null;
  return h('span', { class: `tiles${timed ? ' with-mph' : ''}`, 'aria-label': `${pitches.length} pitches` },
    ...pitches.map((p) => {
      const seekable = onPitch && p.video !== null && p.video !== undefined;
      const title = [PITCH_TYPES[p.type] || p.type, p.zone === 'IN' ? 'in the zone' : p.zone === 'OUT' ? 'out of the zone' : '', RESULT_NAME[p.result]]
        .filter(Boolean).join(', ') + (p.balls !== null ? ` (${p.balls}-${p.strikes})` : '') + (hasMph(p) ? `, ${p.mph} mph` : '');
      const tile = h(seekable ? 'button' : 'span', {
        class: `tile t-${p.type || 'x'}${p.result === 'ball' ? ' ball' : ''}${p.zone === 'OUT' && ['SWING', 'FOUL', 'IN_PLAY'].includes(p.action) ? ' chase' : ''}${seekable ? ' seek' : ''}`,
        title: seekable ? `${title}: play this pitch` : title,
        'aria-label': seekable ? `Play this pitch: ${title}` : null,
        onclick: seekable ? (e) => { e.stopPropagation(); onPitch(p); } : null,
        text: LETTER[p.result] || '·',
      });
      if (!timed) return tile;
      return h('span', { class: 'tcol' }, tile,
        h('span', { class: `mph-cap${p.mph === top ? ' top' : ''}`, 'aria-hidden': 'true', text: hasMph(p) ? String(Math.round(p.mph)) : '' }));
    }));
}

function pitchKey(visible = false) {
  const k = (cls, letter, label) => h('span', { class: 'key-i' }, h('span', { class: `tile ${cls}`, text: letter }), label);
  return h('div', { class: 'key', 'aria-hidden': visible ? null : 'true' },
    k('t-x ball', 'B', 'ball'), k('t-x', 'C', 'called'), k('t-x', 'S', 'swing & miss'), k('t-x', 'F', 'foul'), k('t-x', 'X', 'in play'),
    k('t-FB', '', 'fastball'), k('t-CB', '', 'curveball'), k('t-x chase', '', 'chase'));
}

function boxScore(game) {
  const teams = [...new Set(game.plays.map((p) => p.team))];
  return h('section', { class: 'box' }, h('h2', { text: 'Box score' }), h('h3', { text: 'Batting' }),
    ...teams.map((t) => {
      const ps = players(game.plays.filter((p) => p.team === t), 'batter');
      if (!ps.length) return null;
      return h('div', { class: 'scroll' }, h('table', { class: 'stats' },
        h('caption', { text: t }),
        h('thead', {}, h('tr', {}, ...['Batter', 'PA', 'AB', 'H', 'BB', 'K', 'RBI'].map((x) => h('th', { text: x })))),
        h('tbody', {}, ...ps.map((p) => h('tr', {},
          h('th', {}, h('button', { class: 'link', onclick: () => openPerson('batter', p), text: p.name })),
          ...[p.line.pa, p.line.ab, p.line.h, p.line.bb, p.line.k, game.source === 'pbp' ? p.line.rbi : '–'].map((v) => h('td', { text: int(v) })))))));
    }),
    pitchingBox(game));
}

// Each pitcher's line in the game, by the fielding team: the batters faced and what they did,
// then pitch by pitch (when the app recorded the pitches): how each pitch ended (the letters of
// the play list), the fastball share, the strike and swing rates, and the radar speed if any.
function pitchingBox(game) {
  const pitched = game.plays.filter((p) => p.pitcher);
  if (!pitched.length) return null;
  const all = pitched.flatMap((p) => p.pitches);
  const tracked = all.length > 0;
  const timed = all.some((q) => q.mph !== null && q.mph !== undefined);
  const teams = [...new Set(pitched.map((p) => p.opp))];
  const head = ['Pitcher', 'BF', 'H', 'BB', 'K'];
  const tip = { BF: 'Batters faced', P: 'Pitches', 'Str %': 'Strikes (anything but a ball)', B: 'Balls', C: 'Called strikes',
    S: 'Swings and misses', F: 'Fouls', X: 'Put in play', 'FB %': 'Fastballs, of the pitches with a type',
    '1st-K %': 'First pitches that were strikes', 'CSW %': 'Called + swinging strikes, of all pitches',
    'Whiff %': 'Misses, of the swings', 'Chase %': 'Swings at pitches out of the zone', 'Zone %': 'Pitches in the zone',
    mph: 'Average radar speed (top in brackets)' };
  if (tracked) head.push('P', 'Str %', 'B', 'C', 'S', 'F', 'X', 'FB %', '1st-K %', 'CSW %', 'Whiff %', 'Chase %', 'Zone %');
  if (timed) head.push('mph');
  const row = (p) => {
    const s = p.line;
    const n = s.pitch;
    const pitches = p.plays.flatMap((q) => q.pitches);
    const res = (r) => pitches.filter((q) => q.result === r).length;
    const typed = pitches.filter((q) => q.type).length;
    const cells = [Math.max(s.batters, s.pa), s.h, s.bb, s.k].map((v) => int(v));
    if (tracked) {
      cells.push(int(n.pitches), pct(n.strikePct), ...['ball', 'called_strike', 'swinging_strike', 'foul', 'in_play'].map((r) => int(res(r))),
        pct(typed ? pitches.filter((q) => q.type === 'FB').length / typed : null),
        pct(n.firstStrikePct), pct(n.cswPct), pct(n.whiffPct), pct(n.chasePct), pct(n.zonePct));
    }
    if (timed) {
      const sp = speedLine(pitches);
      cells.push(sp.avg === null ? '–' : `${Math.round(sp.avg)} (${Math.round(sp.max)})`);
    }
    return cells;
  };
  const tables = teams.map((t) => {
    const ps = players(pitched.filter((p) => p.opp === t), 'pitcher');
    if (!ps.length) return null;
    return h('div', { class: 'scroll' }, h('table', { class: 'stats' },
      h('caption', { text: t }),
      h('thead', {}, h('tr', {}, ...head.map((x) => h('th', { title: tip[x] || null, text: x })))),
      h('tbody', {}, ...ps.map((p) => h('tr', {},
        h('th', {}, h('button', { class: 'link', onclick: () => openPerson('pitcher', p), text: p.name })),
        ...row(p).map((v) => h('td', { text: v })))))));
  }).filter(Boolean);
  if (!tables.length) return null;
  return h('div', { class: 'pitching' }, h('h3', { text: 'Pitching' }), ...tables,
    tracked ? h('p', { class: 'muted small', text: 'BF batters faced, P pitches. How each pitch ended: B ball, C called strike, S swing and miss, F foul, X in play. 1st-K % first pitches for a strike; CSW % called and swinging strikes; Whiff % misses of the swings; Chase % swings at pitches out of the zone; Zone % pitches in the zone.' + (timed ? ' mph: average radar speed, top in brackets.' : '') }) : null);
}

// ---------- the video ----------

let apiState = 'idle'; // idle → loading → ready | failed
const apiWaiters = [];

function youtubeApi() {
  if (apiState === 'ready') return Promise.resolve();
  if (apiState === 'failed') return Promise.reject(new Error('api'));
  return new Promise((resolve, reject) => {
    apiWaiters.push({ resolve, reject });
    if (apiState === 'loading') return;
    apiState = 'loading';
    window.onYouTubeIframeAPIReady = () => { apiState = 'ready'; apiWaiters.splice(0).forEach((w) => w.resolve()); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiState = 'failed'; apiWaiters.splice(0).forEach((w) => w.reject(new Error('api'))); };
    document.head.append(s);
  });
}

function videoId(link) {
  const m = /[?&]v=([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/.exec(link || '');
  return m ? m[1] : null;
}

function videoMsg(text, link) {
  const el = document.getElementById('video-msg');
  if (!el) return;
  el.replaceChildren();
  el.hidden = !text;
  if (!text) return;
  el.append(text);
  if (link) el.append(' ', h('a', { href: link, target: '_blank', rel: 'noopener', text: 'Open it on YouTube' }));
}

function startPlayer() {
  const game = model.games.find((g) => g.id === ui.game);
  const id = videoId(game?.video);
  if (!id || !document.getElementById('player')) return;
  const seekTo = pendingSeek && pendingSeek.game === game.id ? pendingSeek.sec : null;
  pendingSeek = null;
  youtubeApi().then(() => {
    if (!document.getElementById('player') || ui.game !== game.id) return;
    const p = new window.YT.Player('player', {
      host: 'https://www.youtube-nocookie.com',
      videoId: id,
      playerVars: { rel: 0, playsinline: 1, ...(seekTo !== null ? { start: Math.floor(seekTo) } : {}) },
      events: {
        onReady: () => {
          videoMsg('');
          if (seekTo !== null) { p.seekTo(seekTo, true); p.playVideo(); }
          highlight(seekTo ?? 0, seekTo !== null);
        },
        onError: (e) => {
          videoMsg(e.data === 101 || e.data === 150 || e.data === 153
            ? "This video's owner doesn't let it play outside YouTube."
            : "YouTube couldn't play this video.", game.video);
        },
      },
    });
    player = p;
    playerVideo = id;
    followTimer = setInterval(() => {
      if (!ui.follow || !player?.getPlayerState || player.getPlayerState() !== 1) return;
      highlight(player.getCurrentTime(), true);
    }, 700);
  }, () => videoMsg("YouTube's player couldn't load here.", game.video));
}

function destroyPlayer() {
  clearInterval(followTimer);
  followTimer = null;
  try { player?.destroy?.(); } catch { /* already gone */ }
  player = null;
  playerVideo = null;
}

// YouTube ignores seekTo on a video that hasn't started yet (unstarted or cued; iPhones especially),
// and playVideo then starts it from 0:00. So a video that isn't going yet is loaded at that second.
const NOT_STARTED = [-1, 5];

function seek(sec, play) {
  if (!player?.seekTo) return;
  linkPlay = null; // the user has moved on from a shared play
  if (play && playerVideo && player.loadVideoById && NOT_STARTED.includes(player.getPlayerState?.())) {
    player.loadVideoById({ videoId: playerVideo, startSeconds: Math.floor(sec) });
  } else {
    player.seekTo(sec, true);
    if (play) player.playVideo();
  }
  highlight(sec, false);
  document.querySelector('.video-wrap')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// Marks the last play that starts at or before `sec`; scrolls the list to it when following.
function highlight(sec, scroll) {
  const rows = [...document.querySelectorAll('#plays .play[data-sec]')];
  let cur = null;
  for (const r of rows) if (Number(r.dataset.sec) <= sec + 0.5) cur = r;
  for (const r of document.querySelectorAll('#plays .play.cur')) if (r !== cur) r.classList.remove('cur');
  if (!cur || cur.classList.contains('cur')) return;
  cur.classList.add('cur');
  if (scroll) {
    const list = document.getElementById('plays');
    if (list.scrollHeight > list.clientHeight + 4) {
      // Wide screens: the list scrolls on its own, beside the video.
      list.scrollTo({ top: cur.offsetTop - list.offsetTop - list.clientHeight / 3, behavior: 'smooth' });
    } else {
      // Phones: the page scrolls, under the header and the video that stick at the top. Keep the
      // play just below the video when it would be hidden under it or off the bottom of the screen.
      const covered = (document.querySelector('.video-wrap')?.getBoundingClientRect().bottom ?? 0) + 8;
      const r = cur.getBoundingClientRect();
      if (r.top < covered || r.bottom > window.innerHeight) window.scrollBy({ top: r.top - covered, behavior: 'smooth' });
    }
  }
}

// ---------- a play's video, over the page ----------
// ▶ on a hitter's or pitcher's plate appearance plays it in a pop-up, so the page stays where it
// is. The pop-up is a step in the history too: Back closes it. "Open the game" goes to the Games
// tab at that moment; Close (or Esc, or a tap outside) closes it.

let clip = null; // { dialog, player }

function watch(p, at = p.video) {
  const game = model.games.find((g) => g.id === p.game);
  const id = videoId(game?.video);
  if (!game || !id || at === null) { openGame(p); return; }
  closeClip(true);
  remember({ pt: place(), y: window.scrollY }, false);
  remember({ pt: place(), y: window.scrollY, clip: true }, true);
  const msg = h('div', { class: 'video-msg', text: 'Loading the video…' });
  const box = h('div', { class: 'video' }, h('div', { id: 'clip-player' }), msg);
  const dialog = h('dialog', { class: 'clip', 'aria-label': 'Play video' },
    h('div', { class: 'clip-head' },
      h('div', { class: 'who' },
        h('strong', { text: `${halfName(p)} · ${p.batter || ''}${p.pitcher ? ` vs ${p.pitcher}` : ''}` }),
        h('span', { class: 'desc', text: p.isPa ? (p.desc || OUTCOME_LABELS[p.outcome] || '') : 'Not finished' }),
        h('span', { class: 'muted small', text: `${fmtDate(game.date)} · ${game.title}` })),
      h('button', { class: 'icon clip-x', 'aria-label': 'Close', title: 'Close', onclick: () => closeClip(false), text: '✕' })),
    box,
    p.pitches.length ? pitchTiles(p.pitches, (q) => { const pl = clip?.player; if (pl?.seekTo) { pl.seekTo(q.video, true); pl.playVideo(); } }) : null,
    h('div', { class: 'buttons' },
      h('button', { onclick: () => closeClip(false), text: 'Close' }),
      p.seq !== null && p.seq !== undefined ? h('button', { onclick: () => sharePlay(p), text: 'Share link' }) : null,
      h('button', { class: 'primary', onclick: () => openGame(p, true), text: 'Open the game' })));
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); closeClip(false); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) closeClip(false); }); // the backdrop
  document.body.append(dialog);
  clip = { dialog, player: null };
  dialog.showModal();
  const mine = clip;
  youtubeApi().then(() => {
    if (clip !== mine) return;
    mine.player = new window.YT.Player('clip-player', {
      host: 'https://www.youtube-nocookie.com',
      videoId: id,
      playerVars: { rel: 0, playsinline: 1, autoplay: 1, start: Math.floor(at) },
      events: {
        onReady: () => {
          msg.hidden = true;
          const pl = mine.player;
          pl.seekTo(at, true);
          pl.playVideo();
        },
        onError: (e) => {
          msg.hidden = false;
          msg.replaceChildren(e.data === 101 || e.data === 150 || e.data === 153 ? "This video's owner doesn't let it play outside YouTube. " : "YouTube couldn't play this video. ",
            h('a', { href: game.video, target: '_blank', rel: 'noopener', text: 'Open it on YouTube' }));
        },
      },
    });
  }, () => { msg.replaceChildren("YouTube's player couldn't load here. ", h('a', { href: game.video, target: '_blank', rel: 'noopener', text: 'Open it on YouTube' })); });
}

// fromHistory: the history step is already gone (Back was pressed, or it is being replaced).
function closeClip(fromHistory) {
  if (!clip) return;
  const { dialog, player: pl } = clip;
  clip = null;
  try { pl?.destroy?.(); } catch { /* already gone */ }
  if (dialog.open) dialog.close();
  dialog.remove();
  if (!fromHistory && history.state && history.state.clip) history.back();
}

// The Games tab at that play. From the pop-up, the game takes the pop-up's place in the history,
// so Back from the game returns to the hitter or pitcher.
function openGame(p, fromClip = false) {
  pendingSeek = { game: p.game, sec: p.video };
  const change = { tab: 'games', game: p.game, ...(ui.session !== 'all' && p.session !== ui.session ? { session: 'all' } : {}) };
  if (!fromClip || !(history.state && history.state.clip)) { closeClip(false); go(change); return; }
  closeClip(true);
  linkPlay = null;
  Object.assign(ui, change);
  savePrefs();
  render();
  remember({ pt: place(), y: 0 }, false);
  window.scrollTo(0, 0);
}

// ---------- hitters and pitchers ----------

// Every number the two tabs can show or compare. get(line) gives the value; num/den the counts it
// rests on (a value on fewer than 5 is shown faded); type(line, t) the same for one pitch type.
const pt = (s, t) => s.pitch.byType[t];
const METRICS = {
  batter: [
    { id: 'qab', label: 'QAB %', long: 'Quality at-bats', get: (s) => s.qabPct, num: (s) => s.qab, den: (s) => s.tracked, noun: 'plate appearances with pitches', trend: true },
    { id: 'avg', label: 'AVG', long: 'Batting average', fmt: 'avg', get: (s) => s.avg, num: (s) => s.h, den: (s) => s.ab, noun: 'at-bats' },
    { id: 'obp', label: 'OBP', long: 'On-base percentage', fmt: 'avg', get: (s) => s.obp, num: (s) => s.h + s.bb + s.hbp, den: (s) => s.ab + s.bb + s.hbp + s.sf, noun: 'plate appearances' },
    { id: 'slg', label: 'SLG', long: 'Slugging', fmt: 'avg', get: (s) => s.slg, num: (s) => s.tb, den: (s) => s.ab, noun: 'at-bats (total bases)' },
    { id: 'swing', label: 'Swing %', long: 'Swing rate', neutral: true, get: (s) => s.pitch.swingPct, num: (s) => s.pitch.swings, den: (s) => s.pitch.pitches, noun: 'pitches', type: (s, t) => [pt(s, t).swingPct, pt(s, t).pitches] },
    { id: 'whiff', label: 'Whiff %', long: 'Whiff rate', lowGood: true, get: (s) => s.pitch.whiffPct, num: (s) => s.pitch.whiffs, den: (s) => s.pitch.swings, noun: 'swings', trend: true, type: (s, t) => [pt(s, t).whiffPct, pt(s, t).swings] },
    { id: 'chase', label: 'Chase %', long: 'Chase rate', lowGood: true, get: (s) => s.pitch.chasePct, num: (s) => s.pitch.chases, den: (s) => s.pitch.outZone, noun: 'pitches out of the zone', trend: true, type: (s, t) => [pt(s, t).chasePct, pt(s, t).outZone] },
    { id: 'zswing', label: 'Zone swing %', long: 'Swings at pitches in the zone', get: (s) => s.pitch.zSwingPct, num: (s) => s.pitch.zSwings, den: (s) => s.pitch.inZone, noun: 'pitches in the zone' },
    { id: 'fpswing', label: '1st-pitch swing %', long: 'First-pitch swing rate', neutral: true, get: (s) => s.pitch.firstSwingPct, num: (s) => s.pitch.firstSwings, den: (s) => s.pitch.first, noun: 'first pitches' },
    { id: 'twok', label: '2-strike whiff %', long: 'Whiff rate with two strikes', lowGood: true, get: (s) => s.pitch.twokWhiffPct, num: (s) => s.pitch.twokWhiffs, den: (s) => s.pitch.twokSwings, noun: '2-strike swings' },
    { id: 'freeze', label: 'Freeze %', long: 'Freeze rate', lowGood: true, get: (s) => s.pitch.freezePct, num: (s) => s.pitch.freezes, den: (s) => s.pitch.twok, noun: '2-strike pitches in the zone', trend: true, type: (s, t) => [pt(s, t).freezePct, pt(s, t).twok] },
    { id: 'k', label: 'K %', long: 'Strikeout rate', lowGood: true, get: (s) => s.kPct, num: (s) => s.k, den: (s) => s.pa, noun: 'plate appearances' },
    { id: 'bb', label: 'BB %', long: 'Walk rate', get: (s) => s.bbPct, num: (s) => s.bb, den: (s) => s.pa, noun: 'plate appearances' },
    { id: 'babip', label: 'BABIP', long: 'Average on balls in play', fmt: 'avg', get: (s) => s.babip, num: (s) => s.h - s.hr, den: (s) => s.babipDen, noun: 'balls in play (hits other than HR)' },
    { id: 'ld', label: 'LD %', long: 'Line-drive rate', get: (s) => s.ldPct, num: (s) => s.ld, den: (s) => s.typed, noun: 'balls in play with their type' },
    { id: 'gb', label: 'GB %', long: 'Ground-ball rate', neutral: true, get: (s) => s.gbPct, num: (s) => s.gb, den: (s) => s.typed, noun: 'balls in play with their type' },
    { id: 'fly', label: 'Fly %', long: 'Fly-ball rate', neutral: true, get: (s) => s.flyPct, num: (s) => s.fly, den: (s) => s.typed, noun: 'balls in play with their type' },
  ],
  pitcher: [
    { id: 'strike', label: 'Strike %', long: 'Strike rate', get: (s) => s.pitch.strikePct, num: (s) => s.pitch.strikes, den: (s) => s.pitch.pitches, noun: 'pitches', trend: true, type: (s, t) => [pt(s, t).strikePct, pt(s, t).pitches] },
    { id: 'fps', label: '1st-pitch strike %', long: 'First-pitch strikes', get: (s) => s.pitch.firstStrikePct, num: (s) => s.pitch.firstStrikes, den: (s) => s.pitch.first, noun: 'batters', trend: true },
    { id: 'oo', label: '1-1 strike %', long: '1-1 strikes', get: (s) => s.ooPct, num: (s) => s.ooStrikes, den: (s) => s.ooPitches, noun: 'pitches at 1-1', trend: true },
    { id: 'putaway', label: 'Putaway %', long: 'Putaway rate', get: (s) => s.putawayPct, num: (s) => s.putaways, den: (s) => s.twokPas, noun: 'batters with 2 strikes', trend: true },
    { id: 'quick', label: 'Quick out %', long: 'Quick outs', get: (s) => s.quickPct, num: (s) => s.quickOuts, den: (s) => s.tracked, noun: 'batters (out in 3 pitches or fewer)' },
    { id: 'leadoff', label: 'Leadoff retired %', long: 'Leadoff batters retired', get: (s) => s.leadoffPct, num: (s) => s.leadoffOuts, den: (s) => s.leadoffs, noun: 'leadoff batters' },
    { id: 'zone', label: 'Zone %', long: 'In the zone', get: (s) => s.pitch.zonePct, num: (s) => s.pitch.inZone, den: (s) => s.pitch.pitches, noun: 'pitches', type: (s, t) => [pt(s, t).zonePct, pt(s, t).pitches] },
    { id: 'three', label: '3-ball count %', long: 'Batters who got to three balls', lowGood: true, get: (s) => s.threeBallPct, num: (s) => s.threeBall, den: (s) => s.batters, noun: 'batters' },
    { id: 'whiff', label: 'Whiff %', long: 'Whiff rate', get: (s) => s.pitch.whiffPct, num: (s) => s.pitch.whiffs, den: (s) => s.pitch.swings, noun: 'swings', type: (s, t) => [pt(s, t).whiffPct, pt(s, t).swings] },
    { id: 'chase', label: 'Chase %', long: 'Chase rate', get: (s) => s.pitch.chasePct, num: (s) => s.pitch.chases, den: (s) => s.pitch.outZone, noun: 'pitches out of the zone', type: (s, t) => [pt(s, t).chasePct, pt(s, t).outZone] },
    { id: 'csw', label: 'CSW %', long: 'Called + swinging strikes', get: (s) => s.pitch.cswPct, num: (s) => s.pitch.csw, den: (s) => s.pitch.pitches, noun: 'pitches' },
    { id: 'freeze', label: 'Freeze %', long: 'Freeze rate', get: (s) => s.pitch.freezePct, num: (s) => s.pitch.freezes, den: (s) => s.pitch.twok, noun: '2-strike pitches in the zone', type: (s, t) => [pt(s, t).freezePct, pt(s, t).twok] },
    { id: 'k', label: 'K %', long: 'Strikeout rate', get: (s) => s.kPct, num: (s) => s.k, den: (s) => s.pa, noun: 'batters faced' },
    { id: 'bb', label: 'BB %', long: 'Walk rate', lowGood: true, get: (s) => s.bbPct, num: (s) => s.bb, den: (s) => s.pa, noun: 'batters faced' },
    { id: 'avg', label: 'AVG against', long: 'Batting average against', lowGood: true, fmt: 'avg', get: (s) => s.avg, num: (s) => s.h, den: (s) => s.ab, noun: 'at-bats' },
    { id: 'babip', label: 'BABIP against', long: 'Average on balls in play against', lowGood: true, fmt: 'avg', get: (s) => s.babip, num: (s) => s.h - s.hr, den: (s) => s.babipDen, noun: 'balls in play (hits other than HR)' },
    { id: 'gb', label: 'GB %', long: 'Ground-ball rate', get: (s) => s.gbPct, num: (s) => s.gb, den: (s) => s.typed, noun: 'balls in play with their type' },
    { id: 'ld', label: 'LD %', long: 'Line-drive rate', lowGood: true, get: (s) => s.ldPct, num: (s) => s.ld, den: (s) => s.typed, noun: 'balls in play with their type' },
    { id: 'fly', label: 'Fly %', long: 'Fly-ball rate', neutral: true, get: (s) => s.flyPct, num: (s) => s.fly, den: (s) => s.typed, noun: 'balls in play with their type' },
  ],
};
const fmtMetric = (m, v) => (m.fmt === 'avg' ? avg(v) : pct(v));
const metricOf = (role, id) => METRICS[role].find((m) => m.id === id) || METRICS[role][0];

// ---------- adjusted for opponents (adjust.js) ----------
// Fitted once per load and session choice: every game in the selection, all teams.

let adjCache = null;
function adjusted(plays) {
  if (!adjCache || adjCache.model !== model || adjCache.session !== ui.session) adjCache = { model, session: ui.session, value: adjustAll(plays) };
  return adjCache.value;
}

// The adjusted numbers of a player (by key) or, with no player, a team, on metric m:
// { n, raw, adj, opp, league } or null where m isn't adjusted.
function adjOf(adj, role, m, person, team) {
  const fitted = ADJUSTED[m.id] && adj[m.id];
  if (!fitted) return null;
  const batter = role === 'batter';
  const r = person ? (batter ? fitted.batter : fitted.pitcher).get(person.key) : (batter ? fitted.bTeam : fitted.pTeam).get(team);
  return r ? { ...r, league: fitted.league } : null;
}

// A difference between rates: points for percentages (+3.1), thousandths for averages (+.012).
const fmtDiff = (m, d) => (d === null || d === undefined ? '–' : m.fmt === 'avg'
  ? `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d).toFixed(3).replace(/^0/, '')}` : sgn(d * 100));

// How the opponents faced moved a rate, in words, for the side `role` is on.
function oppWords(m, a, role) {
  const d = a.opp - a.league;
  if (Math.abs(d) < 0.005) return 'Opponents about average';
  // Opponents that push the rate the player's bad way made it harder for them.
  const goodUp = !m.lowGood;
  const tough = m.neutral ? null : (d > 0) !== goodUp;
  return `Opponents ${fmtDiff(m, d)} vs league${tough === null ? '' : tough ? ' (tougher)' : ' (easier)'}`;
}

// Win probability and runs added over the season (winprob.js), once per load and session choice.
let valCache = null;
function season(plays) {
  if (!valCache || valCache.model !== model || valCache.session !== ui.session) valCache = { model, session: ui.session, value: seasonValues(plays) };
  return valCache.value;
}

const TEAM = '__team__';
const ALL = '__all__'; // the leaderboards' "All teams"

function openPerson(role, person) {
  go(role === 'batter' ? { tab: 'hitters', hitter: person.key, hitTeam: person.team } : { tab: 'pitchers', pitcher: person.key, pitTeam: person.team });
}

function renderPeople(main, plays, role) {
  const batter = role === 'batter';
  const all = players(plays, role);
  if (!all.length) { main.append(empty(batter ? 'No hitters in this selection yet.' : 'No pitchers in this selection yet.')); return; }
  const teams = [...new Set(all.map((p) => p.team))];
  const teamKey = batter ? 'hitTeam' : 'pitTeam';
  const personKey = batter ? 'hitter' : 'pitcher';
  if (!teams.includes(ui[teamKey])) ui[teamKey] = ourTeam(teams);
  const team = ui[teamKey];
  const roster = all.filter((p) => p.team === team);
  const vals = season(plays);
  // Runners and fielders who never batted (a pinch runner): their running and fielding still count.
  if (batter) {
    for (const r of vals.values()) {
      if (r.team === team && r.bat && !roster.some((p) => p.key === r.key)) roster.push({ key: r.key, team, name: r.who, plays: [], line: line([]) });
    }
  }
  const teamPlays = plays.filter((p) => (batter ? p.team : p.opp) === team);
  const teamWp = { ...sumValues(roster.map((p) => vals.get(p.key)).filter(Boolean)),
    games: new Set(teamPlays.filter((p) => p.wp).map((p) => p.game)).size };
  const teamLine = line(teamPlays);
  if (ui[personKey] !== TEAM && !roster.some((p) => p.key === ui[personKey])) ui[personKey] = TEAM;
  const person = roster.find((p) => p.key === ui[personKey]) || null;
  const subject = person ? person.plays : teamPlays;
  const s = person ? person.line : teamLine;
  const word = batter ? 'hitters' : 'pitchers';
  const adj = adjusted(plays);
  const adjust = (m) => adjOf(adj, role, m, person, team);

  main.append(h('div', { class: 'controls' },
    h('select', { 'aria-label': 'Team', onchange: (e) => go({ [teamKey]: e.target.value, [personKey]: TEAM }, false) },
      ...teams.map((t) => h('option', { value: t, selected: t === team, text: t }))),
    h('select', { class: 'grow', 'aria-label': batter ? 'Hitter' : 'Pitcher', onchange: (e) => go({ [personKey]: e.target.value }, false) },
      h('option', { value: TEAM, selected: !person, text: `Whole team: all ${roster.length} ${word}` }),
      ...roster.map((p) => h('option', { value: p.key, selected: p === person, text: `${p.name} (${p.line.pa} ${batter ? 'PA' : 'BF'})` })))));

  main.append(h('section', { class: 'person' },
    h('h1', { text: person ? person.name : `${team} ${word}` }),
    h('p', { class: 'muted', text: `${person ? `${team} · ` : ''}${plural(s.games, 'game')} · ${plural(s.pa, batter ? 'plate appearance' : 'batter faced', batter ? 'plate appearances' : 'batters faced')} · ${plural(s.pitch.pitches, 'pitch', 'pitches')} recorded` }),
    kpis(role, s, person ? teamLine : null, adjust, person ? vals.get(person.key) : teamWp)));

  // Game by game
  const trendMetrics = METRICS[role].filter((m) => m.trend);
  main.append(h('section', { id: batter ? 'hit-trend' : 'pit-trend' }, h('h2', { text: 'Game by game' }),
    h('p', { class: 'muted small', text: `Each game in date order${person ? `, for ${person.name}; the grey line is the whole team` : ' for the whole team'}. Bigger dots rest on more chances; hollow ones on fewer than 5. The dashed line is the rate over all the games.` }),
    trends(trendMetrics, byGame(subject, model.games), person ? byGame(teamPlays, model.games) : null, s)));

  const cum = cumulativeValues(plays, model.games, team, role);
  if (cum.length) main.append(seasonSoFar(role, cum, roster, person, team));

  // Within the team
  main.append(compareSection(role, roster, teamLine, person, adj, team));
  main.append(peopleTable(role, roster, teamLine, person, vals, teamWp, adj, team));

  if (person) {
    const counts = outcomeCounts(person.plays);
    if (counts.length) {
      const max = Math.max(...counts.map((c) => c.count));
      main.append(h('section', {}, h('h2', { text: batter ? 'Results' : 'Results against' }),
        h('div', { class: 'bars' }, ...counts.map((c) => {
          const bar = h('span', { class: `meter o-${c.outcome}` });
          bar.style.width = `${Math.max(4, (c.count / max) * 100)}%`;
          return h('div', { class: 'bar-row' }, h('span', { class: 'bar-l', text: c.label }), h('span', { class: 'bar-track' }, bar), h('span', { class: 'bar-v', text: String(c.count) }));
        }))));
    }
  }
  main.append(...[battedSection(role, subject, person ? person.name : `${team} ${word}`)].filter(Boolean));
  const pitches = subject.flatMap((p) => p.pitches);
  if (pitches.length) {
    main.append(arsenalTable(role, person ? null : roster, pitches));
    const speed = speedSection(role, subject, pitches, person ? null : roster);
    if (speed) main.append(speed);
    if (!batter) main.append(countSection(pitches));
  }
  main.append(...[versusTable(role, subject, person, team)].filter(Boolean));
  if (person) main.append(paList(person.plays, role));
}

function kpis(role, s, team, adjust, wp) {
  const batter = role === 'batter';
  const pn = s.pitch;
  const card = (m, extraHint) => {
    const v = m.get(s);
    const den = m.den(s);
    const t = team ? m.get(team) : null;
    const a = adjust(m);
    return h('div', { class: `kpi${den && den < 5 ? ' thin' : ''}` },
      h('span', { class: 'kpi-l', text: m.long }),
      h('span', { class: 'kpi-v', text: fmtMetric(m, v) }),
      h('span', { class: 'kpi-h', text: extraHint || `${m.num(s)} of ${den} ${m.noun}` }),
      a ? h('span', { class: 'kpi-a', title: `Against average opponents. ${oppWords(m, a, role)}. League ${fmtMetric(m, a.league)}.` },
        'Adjusted ', h('strong', { text: fmtMetric(m, a.adj) })) : null,
      team ? h('span', { class: `kpi-t${({ 1: ' up', '-1': ' down' })[better(m, v, t)] || ''}`, text: `Team ${fmtMetric(m, t)}` }) : null);
  };
  const plain = (label, value, hint) => h('div', { class: 'kpi' }, h('span', { class: 'kpi-l', text: label }), h('span', { class: 'kpi-v', text: value }), h('span', { class: 'kpi-h', text: hint }));
  const M = (id) => metricOf(role, id);
  const cards = batter ? [
    card(M('qab')), card(M('avg'), `${s.h} for ${s.ab}`), card(M('obp')), card(M('slg'), `${s.tb} total bases`),
    card(M('swing')), card(M('whiff')), card(M('chase')),
    card(M('k'), `${plural(s.k, 'strikeout')}${s.lookingK ? `, ${s.lookingK} looking` : ''}`),
    card(M('bb'), `${plural(s.bb, 'walk')}${s.hbp ? `, ${s.hbp} HBP` : ''}`),
    plain('Freezes', int(pn.freezes), 'called third strikes'),
    card(M('freeze')),
    plain('Freeze rate FB / CB', `${pct(pn.byType.FB.freezePct)} / ${pct(pn.byType.CB.freezePct)}`, '2-strike fastballs / curveballs in the zone'),
    plain('Pitches / PA', s.perPa === null ? '–' : s.perPa.toFixed(1), `${plural(pn.pitches, 'pitch', 'pitches')} seen`),
    card(M('babip')), card(M('ld')),
    plain('Ground / line / fly', `${pct(s.gbPct)} / ${pct(s.ldPct)} / ${pct(s.flyPct)}`, `${s.typed} of ${plural(s.bip, 'ball')} in play with their type`),
  ] : [
    plain('Pitches', int(pn.pitches), `${plural(s.batters, 'batter')} with a pitch`),
    card(M('strike')), card(M('fps')), card(M('oo')), card(M('putaway')), card(M('quick')), card(M('leadoff')),
    card(M('whiff')), card(M('chase')), card(M('csw')),
    plain('K / BB', `${s.k} / ${s.bb}`, 'strikeouts / walks'), card(M('k')), card(M('bb')), card(M('avg'), `${plural(s.h, 'hit')} in ${s.ab} AB`),
    plain('Freezes', int(pn.freezes), 'called third strikes'), card(M('freeze')),
    plain('Freeze rate FB / CB', `${pct(pn.byType.FB.freezePct)} / ${pct(pn.byType.CB.freezePct)}`, '2-strike fastballs / curveballs in the zone'),
    card(M('babip')), card(M('gb')),
    plain('Ground / line / fly', `${pct(s.gbPct)} / ${pct(s.ldPct)} / ${pct(s.flyPct)}`, `${s.typed} of ${plural(s.bip, 'ball')} in play with their type`),
  ];
  // Win probability and runs added, from the scoresheet games.
  const net = wp && (batter ? wp.bat : wp.pitNet);
  if (net) {
    const games = wp.games ?? (batter ? wp.batGames : wp.pitGames);
    const parts = (batter ? [['hitting', wp.hit], ['running', wp.run], ['fielding', wp.fld]] : [['pitching', wp.pit], ['running game', wp.runGame]])
      .filter(([, x]) => x).map(([l, x]) => `${l} ${sgn(x.wpa)}`).join(' · ');
    cards.push(
      plain('Net WPA', sgn(net.wpa), parts),
      plain('Net runs', sgn(net.runs, 2), `RE24 in ${plural(games, 'scoresheet game')}`),
    );
    if (batter) cards.push(plain('Steals', `${wp.sb} / ${wp.cs}`, `stolen / caught or picked off${wp.e ? ` · ${plural(wp.e, 'error')}` : ''}`));
  }
  return h('div', { class: 'kpis' }, ...cards);
}

// ---------- charts ----------

// Small line charts, one per metric, one point per game. `team` (a player's team, same games) is
// drawn in grey behind.
function trends(metrics, rows, teamRows, overall) {
  const box = h('div', { class: 'trends' });
  if (!rows.length) { box.append(empty('No games in this selection.')); return box; }
  for (const m of metrics) {
    const panel = h('div', { class: 'trend' }, h('h3', { text: m.long }),
      h('p', { class: 'muted small' }, 'All games ', h('strong', { text: fmtMetric(m, m.get(overall)) }), ` (${m.num(overall)} of ${m.den(overall)} ${m.noun})`));
    const chart = h('div', { class: 'chart-box' });
    panel.append(chart);
    box.append(panel);
    later(() => drawTrend(chart, m, rows, teamRows, m.get(overall)));
  }
  return box;
}

function drawTrend(el, m, rows, teamRows, overall) {
  const W = Math.max(220, el.clientWidth);
  const H = 130;
  const L = 36;
  const R = 12;
  const T = 14;
  const B = 22;
  const max = m.fmt === 'avg' ? Math.max(0.5, ...rows.map((r) => m.get(r.line) ?? 0)) : 1;
  const x = (i) => (rows.length > 1 ? L + 8 + (i / (rows.length - 1)) * (W - L - R - 16) : (L + W - R) / 2);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': `${m.long} in each game` });
  for (const v of [0, max / 2, max]) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }));
    const t = s('text', { x: L - 6, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' });
    t.textContent = fmtMetric(m, v);
    svg.append(t);
  }
  const maxLabels = Math.max(2, Math.floor((W - L - R) / 48));
  const step = Math.ceil(rows.length / maxLabels);
  rows.forEach((r, i) => {
    if (i % step && i !== rows.length - 1) return;
    if (i !== rows.length - 1 && rows.length - 1 - i < step && i) return;
    const t = s('text', { x: x(i), y: H - 6, class: 'axis', 'text-anchor': rows.length === 1 ? 'middle' : i === 0 ? 'start' : i === rows.length - 1 ? 'end' : 'middle' });
    t.textContent = r.label;
    svg.append(t);
  });
  if (overall !== null) svg.append(s('line', { x1: L, x2: W - R, y1: y(overall), y2: y(overall), class: 'ref' }));
  const path = (pts, cls) => { if (pts.length > 1) svg.append(s('path', { d: pts.map((q, k) => `${k ? 'L' : 'M'}${x(q.i).toFixed(1)},${y(q.v).toFixed(1)}`).join(''), class: cls })); };
  if (teamRows) {
    const byId = new Map(teamRows.map((r) => [r.id, r]));
    path(rows.map((r, i) => ({ i, v: m.get(byId.get(r.id)?.line ?? r.line) })).filter((q) => q.v !== null), 'line team');
  }
  const pts = rows.map((r, i) => ({ i, r, v: m.get(r.line) })).filter((q) => q.v !== null);
  path(pts, 'line');
  const guide = s('line', { y1: T, y2: H - B, class: 'guide', visibility: 'hidden' });
  svg.append(guide);
  const maxDen = Math.max(...pts.map((q) => m.den(q.r.line)));
  const dots = pts.map((q) => {
    const den = m.den(q.r.line);
    const c = s('circle', { cx: x(q.i), cy: y(q.v), r: dotR(den, maxDen, 2.5, 7.5).toFixed(1), class: den < 5 ? 'pt hollow' : 'pt',
      'aria-label': `${q.r.title}: ${fmtMetric(m, q.v)} (${m.num(q.r.line)} of ${den} ${m.noun})` });
    svg.append(c);
    return c;
  });
  if (!pts.length) { const t = s('text', { x: W / 2, y: y(max / 2), class: 'axis', 'text-anchor': 'middle' }); t.textContent = 'Nothing to count yet'; svg.append(t); }
  if (pts.length) {
    // Anywhere over the chart: the nearest game.
    const hit = s('rect', { x: L, y: 0, width: W - L, height: H, fill: 'transparent' });
    svg.append(hit);
    const teamById = teamRows ? new Map(teamRows.map((r) => [r.id, r])) : null;
    let hot = null;
    const off = () => { hot?.classList.remove('hot'); hot = null; guide.setAttribute('visibility', 'hidden'); };
    hoverTip(hit, (ev) => {
      const r = svg.getBoundingClientRect();
      const mx = ((ev.clientX - r.left) / r.width) * W;
      let k = 0;
      pts.forEach((q, j) => { if (Math.abs(x(q.i) - mx) < Math.abs(x(pts[k].i) - mx)) k = j; });
      const q = pts[k];
      if (hot !== dots[k]) { off(); hot = dots[k]; hot.classList.add('hot'); }
      guide.setAttribute('x1', x(q.i)); guide.setAttribute('x2', x(q.i)); guide.setAttribute('visibility', 'visible');
      const den = m.den(q.r.line);
      const tl = teamById?.get(q.r.id)?.line;
      const tv = tl ? m.get(tl) : null;
      return { key: k, lines: [
        tipHead(`${q.r.label} · ${q.r.title}`),
        tipVal(fmtMetric(m, q.v), `${m.num(q.r.line)} of ${den} ${m.noun}`),
        den < 5 ? tipLine('Fewer than 5: a small sample') : null,
        tv !== null && tv !== undefined ? tipLine(`Team that game ${fmtMetric(m, tv)}`) : null,
        overall !== null ? tipLine(`All games ${fmtMetric(m, overall)}`) : null,
      ] };
    }, off);
  }
  el.replaceChildren(svg);
}

// Win probability and runs added, added up game after game, for the player picked or the whole
// team. Hitters: combined, hitting (with running) and fielding, three lines. Pitchers: their net,
// with the other pitchers of the team faint behind.
const SOFAR_LINES = { batter: [['net', 'Combined', ''], ['batting', 'Hitting & running', 's-a'], ['fielding', 'Fielding', 's-b']] };
function seasonSoFar(role, cum, roster, person, team) {
  const batter = role === 'batter';
  const box = h('div', { class: 'trends' });
  const end = cum[cum.length - 1];
  const now = person ? end.totals.get(person.key) : end.team.total;
  for (const [f, title] of [['wpa', 'Win probability added'], ['runs', 'Runs added (RE24)']]) {
    const d = f === 'wpa' ? 1 : 2;
    const chart = h('div', { class: 'chart-box' });
    const lines = SOFAR_LINES[role];
    box.append(h('div', { class: 'trend' }, h('h3', { text: title }),
      h('p', { class: 'muted small' }, `So far${lines ? ', combined' : ''} `, h('strong', { text: now ? sgn(now.net[f], d) : '–' }), ` (${plural(cum.length, 'scoresheet game')})`),
      lines ? h('div', { class: 'key' }, ...lines.map(([k, label, cls]) => h('span', { class: 'key-i' },
        h('span', { class: `swatch ${cls || 's-net'}` }), `${label}${now ? ` ${sgn(now[k][f], d)}` : ''}`))) : null,
      chart));
    later(() => drawSoFar(chart, f, cum, role, roster, person));
  }
  return h('section', { id: batter ? 'hit-sofar' : 'pit-sofar' }, h('h2', {}, 'Season so far ', helpLink('help-wp', 'WPA and runs')),
    h('p', { class: 'muted small', text: batter
      ? `Value added up game after game, in the scoresheet games, ${person ? `for ${person.name} (dots mark the games they played)` : `for all ${team} hitters`}: hitting and running, fielding, and the two combined. Above zero is better than average. Tap a game to see it${person ? ' in their plate appearances below' : ''}.`
      : `Net pitching and running game value added up game after game, in the scoresheet games${person ? `, for ${person.name}; the faint lines are the other ${team} pitchers. Dots mark the games they pitched` : ` for all ${team} pitchers`}. Above zero is better than average. Tap a game to see it${person ? ' in the batters they faced below' : ''}.` }),
    box);
}

function drawSoFar(el, f, cum, role, roster, person) {
  const d = f === 'wpa' ? 1 : 2;
  const W = Math.max(220, el.clientWidth);
  const H = 150;
  const L = 40;
  const R = 12;
  const T = 14;
  const B = 22;
  // Slot 0 is the start of the season (zero); slot k the total after game k.
  const series = (key, part) => [0, ...cum.map((g) => (key ? g.totals.get(key)?.[part][f] ?? 0 : g.team.total[part][f]))];
  const who = person ? person.key : null;
  const lines = (SOFAR_LINES[role] || [['net', 'Net', '']]).map(([part, label, cls]) => ({ part, label, cls, vals: series(who, part) }));
  const main = lines[0].vals;
  const mates = person && !SOFAR_LINES[role]
    ? roster.filter((p) => p.key !== person.key && cum[cum.length - 1].totals.has(p.key)).map((p) => series(p.key, 'net')) : [];
  const all = [...lines.map((l) => l.vals), ...mates].flat();
  let lo = Math.min(0, ...all);
  let hi = Math.max(0, ...all);
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.08;
  const yLo = lo - pad;
  const yHi = hi + pad;
  const n = cum.length;
  const x = (i) => L + 8 + (i / n) * (W - L - R - 16);
  const y = (v) => T + (1 - (v - yLo) / (yHi - yLo)) * (H - T - B);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img',
    'aria-label': `${f === 'wpa' ? 'Win probability' : 'Runs'} added so far, game by game: ${lines.map((l) => `${l.label} ${sgn(l.vals[n], d)}`).join(', ')} after ${plural(n, 'game')}` });
  for (const v of [lo, 0, hi].filter((v, i, a) => a.indexOf(v) === i)) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? 'ref' : 'grid' }));
    const t = s('text', { x: L - 6, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' });
    t.textContent = v === 0 ? '0' : sgn(v, f === 'wpa' ? 0 : 1);
    svg.append(t);
  }
  const maxLabels = Math.max(2, Math.floor((W - L - R) / 48));
  const step = Math.ceil(n / maxLabels);
  cum.forEach((g, k) => {
    if (k % step && k !== n - 1) return;
    if (k !== n - 1 && n - 1 - k < step && k) return;
    const t = s('text', { x: x(k + 1), y: H - 6, class: 'axis', 'text-anchor': n === 1 ? 'middle' : k === n - 1 ? 'end' : 'middle' });
    t.textContent = g.label;
    svg.append(t);
  });
  const path = (vs, cls) => svg.append(s('path', { d: vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(''), class: cls }));
  for (const m of mates) path(m, 'line mate');
  for (const l of lines.slice(1).reverse()) path(l.vals, `line ${l.cls}`);
  path(main, 'line');
  const played = (g) => !person || g.players.has(person.key);
  const dots = cum.map((g, k) => {
    if (!played(g)) return null;
    const c = s('circle', { cx: x(k + 1), cy: y(main[k + 1]), r: 3.5, class: 'pt' });
    svg.append(c);
    return c;
  });
  const guide = s('line', { y1: T, y2: H - B, class: 'guide', visibility: 'hidden' });
  svg.append(guide);
  const hit = s('rect', { x: L, y: 0, width: W - L, height: H, fill: 'transparent' });
  svg.append(hit);
  let hot = null;
  const off = () => { hot?.classList.remove('hot'); hot = null; guide.setAttribute('visibility', 'hidden'); };
  hoverTip(hit, (ev) => {
    const r = svg.getBoundingClientRect();
    const mx = ((ev.clientX - r.left) / r.width) * W;
    const k = Math.min(n - 1, Math.max(0, Math.round(((mx - L - 8) / (W - L - R - 16)) * n) - 1));
    const g = cum[k];
    if (hot !== dots[k]) { off(); hot = dots[k]; hot?.classList.add('hot'); }
    guide.setAttribute('x1', x(k + 1)); guide.setAttribute('x2', x(k + 1)); guide.setAttribute('visibility', 'visible');
    const that = person ? g.players.get(person.key) : g.team.game;
    const split = (v) => lines.slice(1).map((l) => `${l.label.toLowerCase()} ${sgn(v[l.part][f], d)}`).join(' · ');
    return { key: k, lines: [
      tipHead(`${g.label} · ${g.title}`),
      tipVal(sgn(main[k + 1], d), lines.length > 1 ? 'combined so far' : 'so far'),
      lines.length > 1 ? tipLine(lines.slice(1).map((l) => `${l.label} ${sgn(l.vals[k + 1], d)}`).join(' · ')) : null,
      !that ? tipLine("Didn't play") : tipLine(`That game ${sgn(that.net[f], d)}${lines.length > 1 ? ` (${split(that)})` : ''}`),
      tipLine(person && g.players.has(person.key) ? 'Tap to see their plate appearances in it' : 'Tap to open the game', 'tip-v'),
    ] };
  }, off);
  hit.style.cursor = 'pointer';
  hit.addEventListener('click', (ev) => {
    const r = svg.getBoundingClientRect();
    const mx = ((ev.clientX - r.left) / r.width) * W;
    const k = Math.min(n - 1, Math.max(0, Math.round(((mx - L - 8) / (W - L - R - 16)) * n) - 1));
    showGame(cum[k].id);
  });
  el.replaceChildren(svg);
}

// Dot sizes: a dot's area grows with what it rests on (its sample size), from lo to hi radius
// for the biggest in the chart.
const dotR = (den, maxDen, lo, hi) => lo + (hi - lo) * Math.sqrt(Math.max(0, den) / Math.max(1, maxDen));

// The team side by side on one metric: a row per player, the dot their rate (fastball and curveball
// dots too where it applies), the dashed line the team's.
function compareSection(role, roster, teamLine, person, adj, team) {
  const key = role === 'batter' ? 'hitCmp' : 'pitCmp';
  // The stat picked, or the first one anybody has numbers for (no pitches recorded: no QAB).
  const has = (x) => roster.some((p) => x.den(p.line) > 0);
  const m = [metricOf(role, ui[key]), ...METRICS[role]].find(has) || metricOf(role, ui[key]);
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Compare on' },
    ...METRICS[role].map((x) => h('button', { class: x.id === m.id ? 'chip on' : 'chip', 'aria-pressed': String(x.id === m.id),
      onclick: () => { ui[key] = x.id; savePrefs(); render(); }, text: x.label })));
  const chart = h('div', { class: 'chart-box cmp' });
  const can = !!ADJUSTED[m.id];
  const on = can && ui.adjust;
  const rows = roster.map((p) => {
    const r = { p, v: m.get(p.line), den: m.den(p.line) };
    if (on) { r.a = adjOf(adj, role, m, p); r.raw = r.v; r.v = r.a ? r.a.adj : null; }
    return r;
  }).filter((r) => r.den > 0)
    .sort((a, b) => (b.v ?? -1) - (a.v ?? -1) || b.den - a.den);
  const teamA = on ? adjOf(adj, role, m, null, team) : null;
  later(() => drawCompare(chart, m, rows, on ? teamA?.adj ?? null : m.get(teamLine), person, role, on));
  const toggle = h('label', { class: `adj-toggle${can ? '' : ' off'}` },
    h('input', { type: 'checkbox', checked: on, disabled: !can, onchange: (e) => { ui.adjust = e.target.checked; savePrefs(); render(); } }),
    ' Adjust for opponents', can ? null : h('span', { class: 'muted', text: ` (not for ${m.label})` }), helpLink('help-adjusted', 'the adjustment'));
  return h('section', { id: role === 'batter' ? 'hit-compare' : 'pit-compare' },
    h('h2', { text: `Compare ${role === 'batter' ? 'hitters' : 'pitchers'}` }), chips, toggle,
    h('p', { class: 'muted small', text: on
      ? `${m.long} against average opponents: the dot is the adjusted rate, the small ring their own, and the line how far the opponents they faced moved it. Few chances pull a player toward the team. The dashed line is the whole team, adjusted. Tap a name to open that player.`
      : `${m.long}: ${m.noun === 'pitches' ? 'out of' : 'over'} ${m.noun}. ${m.type ? 'Blue and orange dots are fastballs and curveballs. ' : ''}The dashed line is the whole team. Bigger dots rest on more; hollow ones on fewer than 5. Tap a name to open that player.` }),
    rows.length ? chart : empty('Nothing to compare yet.'));
}

function drawCompare(el, m, rows, teamV, person, role, adjusted = false) {
  const W = Math.max(280, el.clientWidth);
  const rowH = 26;
  const L = Math.min(150, Math.round(W * 0.34));
  const R = 48;
  const T = 18;
  const H = T + rows.length * rowH + 6;
  const max = m.fmt === 'avg' ? Math.max(0.5, ...rows.map((r) => Math.max(r.v ?? 0, r.raw ?? 0))) : 1;
  const x = (v) => L + (v / max) * (W - L - R);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': `${m.long} by player${adjusted ? ', adjusted for opponents' : ''}` });
  for (const v of [0, max / 2, max]) {
    svg.append(s('line', { x1: x(v), x2: x(v), y1: T - 4, y2: H - 4, class: 'grid' }));
    const t = s('text', { x: x(v), y: 11, class: 'axis', 'text-anchor': v === 0 ? 'start' : v === max ? 'end' : 'middle' });
    t.textContent = fmtMetric(m, v);
    svg.append(t);
  }
  if (teamV !== null) svg.append(s('line', { x1: x(teamV), x2: x(teamV), y1: T - 4, y2: H - 4, class: 'ref' }));
  const maxDen = Math.max(...rows.map((r) => r.den));
  const maxTypeDen = m.type ? Math.max(1, ...rows.flatMap((r) => ['FB', 'CB'].map((t) => m.type(r.p.line, t)[1] || 0))) : 1;
  rows.forEach((r, i) => {
    const cy = T + i * rowH + rowH / 2;
    const sel = person && r.p.key === person.key;
    // A row is one group, so pointing anywhere along it shows that player's numbers.
    const g = s('g', { class: 'cmp-row' });
    g.append(s('rect', { x: 0, y: cy - rowH / 2, width: W, height: rowH, class: sel ? 'sel-row' : 'row-bg' }));
    const name = s('text', { x: L - 8, y: cy + 4, 'text-anchor': 'end', class: `name${sel ? ' on' : ''}` });
    const nm = r.p.name;
    name.textContent = nm.length > L / 7 ? `${nm.slice(0, Math.floor(L / 7) - 1)}…` : nm;
    name.addEventListener('click', () => openPerson(role, r.p));
    g.append(name);
    g.append(s('line', { x1: L, x2: W - R, y1: cy, y2: cy, class: 'track' }));
    const types = [];
    if (adjusted && r.raw !== null && r.raw !== undefined && r.v !== null) {
      // Where they'd be unadjusted: a small ring, joined to the adjusted dot.
      g.append(s('line', { x1: x(r.raw), x2: x(r.v), y1: cy, y2: cy, class: 'shift' }));
      g.append(s('circle', { cx: x(r.raw), cy, r: 3, class: 'raw-pt' }));
    }
    if (m.type && !adjusted) {
      for (const t of ['FB', 'CB']) {
        const [v, den] = m.type(r.p.line, t);
        if (v === null) continue;
        types.push({ t, v, den });
        g.append(s('circle', { cx: x(v), cy, r: dotR(den, maxTypeDen, 2, 6).toFixed(1), class: `pt-${t}${den < 5 ? ' hollow' : ''}`,
          'aria-label': `${nm}, ${t === 'FB' ? 'fastballs' : 'curveballs'}: ${fmtMetric(m, v)} (of ${den})` }));
      }
    }
    if (r.v !== null) {
      g.append(s('circle', { cx: x(r.v), cy, r: dotR(r.den, maxDen, 3, 9).toFixed(1), class: `pt${r.den < 5 ? ' hollow' : ''}`,
        'aria-label': `${nm}: ${fmtMetric(m, r.v)} (${m.num(r.p.line)} of ${r.den} ${m.noun})` }));
    }
    const val = s('text', { x: W - 4, y: cy + 4, 'text-anchor': 'end', class: `val${r.den < 5 ? ' faint' : ''}` });
    val.textContent = fmtMetric(m, r.v);
    g.append(val);
    svg.append(g);
    hoverTip(g, () => {
      g.classList.add('hot');
      if (adjusted) {
        return { key: i, lines: [
          tipHead(nm),
          tipVal(fmtMetric(m, r.v), 'vs average opponents'),
          tipLine(`Own ${fmtMetric(m, r.raw)} (${m.num(r.p.line)} of ${r.den} ${m.noun})`, ''),
          r.a ? tipLine(oppWords(m, r.a, role)) : null,
          r.a ? tipLine(`League ${fmtMetric(m, r.a.league)}${teamV !== null ? ` · team ${fmtMetric(m, teamV)}` : ''}`) : null,
        ] };
      }
      return { key: i, lines: [
        tipHead(nm),
        tipVal(fmtMetric(m, r.v), `${m.num(r.p.line)} of ${r.den} ${m.noun}`),
        ...types.map((q) => h('div', { class: 'tip-type' }, h('span', { class: `tile t-${q.t}` }),
          `${q.t === 'FB' ? 'Fastballs' : 'Curveballs'} ${fmtMetric(m, q.v)}`, h('span', { class: 'muted', text: ` of ${q.den}` }))),
        r.den < 5 ? tipLine('Fewer than 5: a small sample') : null,
        teamV !== null ? tipLine(`Team ${fmtMetric(m, teamV)}`) : null,
      ] };
    }, () => g.classList.remove('hot'));
  });
  el.replaceChildren(svg);
}

// Every player in the team, every number, sortable. Faded rates rest on fewer than 5.
function peopleTable(role, roster, teamLine, person, vals, teamWp, adj, team) {
  const batter = role === 'batter';
  const M = (id) => metricOf(role, id);
  const rate = (m) => ({ label: m.label, get: m.get, fmt: (v) => fmtMetric(m, v), thin: (s) => m.den(s) < 5 });
  const type = (m, t) => ({ label: `${m.label.replace(' %', '')} % ${t}`, get: (s) => m.type(s, t)[0], fmt: pct, thin: (s) => m.type(s, t)[1] < 5 });
  const n = (label, get) => ({ label, get, fmt: int });
  // Win probability and runs added (scoresheet games), from the player's season values in s.wp.
  const w = (label, get, d = 1) => ({ label, get: (s) => (s.wp ? get(s.wp) ?? null : null), fmt: (v) => sgn(v, d) });
  const wn = (label, get) => ({ label, get: (s) => (s.wp ? get(s.wp) : null), fmt: int });
  // Linear-weight hitting (model.js leagueValues) and the pitching lines from scoresheet games.
  const dec = (n) => (v) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : v.toFixed(n));
  const linear = [
    { label: 'wOBA', get: (s) => s.woba, fmt: avg, thin: (s) => s.wobaPa < 5 },
    { label: 'wRAA', get: (s) => s.wraa, fmt: (v) => sgn(v, 1), thin: (s) => s.wobaPa < 5 },
    { label: 'wRC+', get: (s) => s.wrcPlus, fmt: dec(0), thin: (s) => s.pa < 5 },
  ];
  const sheetLine = (get) => (s) => (s.outs ? get(s) : null);
  const thinIp = (s) => s.outs < 9;
  const innings = [
    { label: 'IP', get: sheetLine((s) => s.outs), fmt: (o) => (o === null ? '–' : `${Math.floor(o / 3)}.${o % 3}`) },
    n('R', sheetLine((s) => s.ra)),
    { label: 'RA9', get: sheetLine((s) => s.ra9), fmt: dec(2), thin: thinIp },
    { label: 'FIP', get: sheetLine((s) => s.fip), fmt: dec(2), thin: thinIp },
  ];
  const cols = batter ? [
    n('G', (s) => s.games), n('PA', (s) => s.pa), n('Pitches', (s) => s.pitch.pitches), rate(M('qab')),
    rate(M('avg')), rate(M('obp')), rate(M('slg')), ...linear, n('H', (s) => s.h), n('XBH', (s) => s.xbh), n('BB', (s) => s.bb), n('HBP', (s) => s.hbp), n('K', (s) => s.k),
    rate(M('swing')), rate(M('whiff')), type(M('whiff'), 'FB'), type(M('whiff'), 'CB'), rate(M('chase')), type(M('chase'), 'FB'), type(M('chase'), 'CB'),
    rate(M('zswing')), rate(M('fpswing')), rate(M('twok')), n('Freezes', (s) => s.pitch.freezes), rate(M('freeze')), type(M('freeze'), 'FB'), type(M('freeze'), 'CB'),
    n('BIP', (s) => s.bip), rate(M('babip')), rate(M('gb')), rate(M('ld')), rate(M('fly')),
    wn('Scoresheet G', (x) => x.games ?? x.batGames), w('Hitting WPA', (x) => x.hit?.wpa), w('Running WPA', (x) => x.run?.wpa),
    wn('SB', (x) => x.sb), wn('CS/PK', (x) => x.cs), w('Fielding WPA', (x) => x.fld?.wpa), wn('E', (x) => x.e),
    w('Net WPA', (x) => x.bat?.wpa),
    w('Hitting runs', (x) => x.hit?.runs, 2), w('Running runs', (x) => x.run?.runs, 2), w('Fielding runs', (x) => x.fld?.runs, 2),
    w('Net runs', (x) => x.bat?.runs, 2),
  ] : [
    n('G', (s) => s.games), n('BF', (s) => s.pa), ...innings, n('Pitches', (s) => s.pitch.pitches),
    { label: 'Pitches / BF', get: (s) => s.perPa, fmt: (v) => (v === null ? '–' : v.toFixed(1)) },
    rate(M('strike')), rate(M('fps')), rate(M('oo')), rate(M('putaway')), rate(M('quick')), rate(M('leadoff')), rate(M('zone')), rate(M('three')),
    rate(M('whiff')), rate(M('chase')), rate(M('csw')),
    { label: 'FB %', get: (s) => s.pitch.byType.FB.usage, fmt: pct }, { label: 'CB %', get: (s) => s.pitch.byType.CB.usage, fmt: pct },
    n('Freezes', (s) => s.pitch.freezes), rate(M('freeze')), type(M('freeze'), 'FB'), type(M('freeze'), 'CB'),
    rate(M('k')), rate(M('bb')), n('K', (s) => s.k), n('BB', (s) => s.bb), n('H', (s) => s.h), rate(M('avg')),
    n('BIP', (s) => s.bip), rate(M('babip')), rate(M('gb')), rate(M('ld')), rate(M('fly')),
    wn('Scoresheet G', (x) => x.games ?? x.pitGames), w('Pitching WPA', (x) => x.pit?.wpa), w('Running game WPA', (x) => x.runGame?.wpa),
    w('Net WPA', (x) => x.pitNet?.wpa),
    w('Pitching runs', (x) => x.pit?.runs, 2), w('Running game runs', (x) => x.runGame?.runs, 2), w('Net runs', (x) => x.pitNet?.runs, 2),
  ];
  // "Adjust for opponents" (the same setting as the compare chart's) shows the adjusted rates instead.
  const adjusted = adjustedTable(role, roster, person, adj, team);
  const on = !!adjusted && ui.adjust;
  const toggle = h('label', { class: `adj-toggle${adjusted ? '' : ' off'}` },
    h('input', { type: 'checkbox', checked: on, disabled: !adjusted, onchange: (e) => { ui.adjust = e.target.checked; savePrefs(); render(); } }),
    ' Adjust for opponents', adjusted ? null : h('span', { class: 'muted', text: ' (nothing to adjust yet)' }), helpLink('help-adjusted', 'the adjustment'));
  const head = h('h2', { text: batter ? 'Hitters' : 'Pitchers' });
  if (on) return h('section', { id: batter ? 'batters' : 'pitchers-table' }, head, toggle, ...adjusted);
  return h('section', { id: batter ? 'batters' : 'pitchers-table' }, head, toggle,
    h('p', { class: 'muted small' }, 'Tap a column to sort, or a name to open that player. Faded rates rest on fewer than 5 chances. ',
      `The win probability (WPA) and runs columns at the end come from the scoresheet games only${batter ? '; errors count as the out for the hitter and against the fielder' : '; errors behind the pitcher count against the fielder'}. `,
      helpLink('help-wp', 'WPA and runs')),
    sortTable({
      sortKey: batter ? 'hitSort' : 'pitSort', defaultCol: batter ? 'PA' : 'BF', nameHead: batter ? 'Hitter' : 'Pitcher', cols,
      rows: roster.map((p) => ({ key: p.key, name: p.name, line: { ...p.line, wp: vals.get(p.key) || null }, sel: !!person && p.key === person.key, open: () => openPerson(role, p) })),
      foot: { name: 'Whole team', line: { ...teamLine, wp: teamWp } },
    }));
}

// Each adjusted rate for every player in the team: against average opponents, and how much the
// opponents they faced moved it (points against the league). The note, the league line and the
// table, shown in place of the players' table when "Adjust for opponents" is on; null when there
// is nothing to adjust.
function adjustedTable(role, roster, person, adj, team) {
  const batter = role === 'batter';
  const ms = METRICS[role].filter((m) => ADJUSTED[m.id] && adj[m.id]);
  if (!ms.length || !roster.length) return null;
  const cols = [];
  for (const m of ms) {
    cols.push({ label: m.label, get: (s) => s[m.id]?.adj ?? null, fmt: (v) => fmtMetric(m, v) });
    cols.push({ label: `${m.label} opp.`, get: (s) => (s[m.id] ? s[m.id].opp - s[m.id].league : null), fmt: (v) => fmtDiff(m, v), opp: true });
  }
  const lineOf = (p) => Object.fromEntries(ms.map((m) => [m.id, adjOf(adj, role, m, p, team)]));
  const league = ms.map((m) => `${m.label} ${fmtMetric(m, adj[m.id].league)}`).join(' · ');
  return [
    h('p', { class: 'muted small', text: `Each rate as it would be against an average ${batter ? 'pitcher and defense' : 'lineup'}, from every game in the sheet fitted together, so the ${batter ? 'pitchers' : 'hitters'} faced are judged by what they did against everyone else. A player with few chances is pulled toward the team. "opp." is how much the opponents faced pushed the rate, in points against the league: for a ${batter ? "hitter's K %, +3 means pitchers who strike out 3 points more than average" : "pitcher's K %, +3 means lineups that strike out 3 points more than average"}. The more teams' games are in the sheet, the more this can be trusted.` }),
    h('p', { class: 'muted small', text: `League: ${league}.` }),
    sortTable({
      sortKey: batter ? 'hitAdjSort' : 'pitAdjSort', defaultCol: ms[0].label, nameHead: batter ? 'Hitter' : 'Pitcher', cols,
      rows: roster.map((p) => ({ key: p.key, name: p.name, line: lineOf(p), sel: !!person && p.key === person.key, open: () => openPerson(role, p) })),
      foot: { name: 'Whole team', line: Object.fromEntries(ms.map((m) => [m.id, adjOf(adj, role, m, null, team)])) },
    }),
  ];
}

// A table of players and numbers that sorts on any column (state in ui[sortKey]). Each row:
// { key, name, line, team?, sel?, open? }; `teamCol` adds a team column; `foot` a totals row.
// A column tap draws the page again: where the table was scrolled to is kept for the new one.
let keepScroll = null;
function sortTable({ sortKey, defaultCol, nameHead, cols, rows, foot, teamCol = false }) {
  const sort = ui[sortKey] && (ui[sortKey].col === 'name' || cols.some((c) => c.label === ui[sortKey].col)) ? ui[sortKey] : { col: defaultCol, dir: -1 };
  const col = cols.find((c) => c.label === sort.col) || cols.find((c) => c.label === defaultCol);
  const sorted = rows.slice().sort((a, b) => {
    if (sort.col === 'name') return sort.dir * a.name.localeCompare(b.name);
    const va = col.get(a.line);
    const vb = col.get(b.line);
    if (va === null || va === undefined) return 1;
    if (vb === null || vb === undefined) return -1;
    return sort.dir * (va - vb) || a.name.localeCompare(b.name);
  });
  const head = (label, id) => h('th', {
    class: `sort${sort.col === id ? (sort.dir > 0 ? ' asc' : ' desc') : ''}`, tabindex: 0, role: 'button',
    'aria-sort': sort.col === id ? (sort.dir > 0 ? 'ascending' : 'descending') : null,
    onclick: (e) => {
      keepScroll = { key: sortKey, x: e.currentTarget.closest('.scroll')?.scrollLeft ?? 0 };
      ui[sortKey] = { col: id, dir: sort.col === id ? -sort.dir : id === 'name' ? 1 : -1 };
      render();
    },
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } },
    text: label,
  });
  const cell = (c, l) => { const v = c.get(l); return h('td', { class: c.thin && c.thin(l) ? 'faint' : '', text: c.fmt(v ?? null) }); };
  return h('div', { class: 'scroll', 'data-sort-key': sortKey }, h('table', { class: 'stats' },
    h('thead', {}, h('tr', {}, head(nameHead, 'name'), teamCol ? h('th', { text: 'Team' }) : null, ...cols.map((c) => head(c.label, c.label)))),
    h('tbody', {}, ...sorted.map((r) => h('tr', { class: r.sel ? 'sel' : '' },
      h('th', {}, r.open ? h('button', { class: 'link', onclick: r.open, text: r.name }) : r.name),
      teamCol ? h('td', { class: 'left', text: r.team }) : null,
      ...cols.map((c) => cell(c, r.line))))),
    foot ? h('tfoot', {}, h('tr', {}, h('th', { text: foot.name }), teamCol ? h('td') : null,
      ...cols.map((c) => (c.label === 'G' ? h('td', { text: int(foot.line.games) }) : cell(c, foot.line))))) : null));
}

function arsenalTable(role, roster, pitches) {
  const batter = role === 'batter';
  const head = ['Pitch', batter ? 'Seen' : 'Thrown', 'Usage', 'Zone %', 'Strike %', 'Swing %', 'Whiff %', 'Chase %', 'CSW %', 'Freezes', 'Freeze %'];
  const cells = (r) => [int(r.pitches), pct(r.usage), pct(r.zonePct), pct(r.strikePct), pct(r.swingPct), pct(r.whiffPct), pct(r.chasePct), pct(r.cswPct), int(r.freezes), pct(r.freezePct)];
  const groups = roster && !batter ? roster.filter((p) => p.line.pitch.pitches).map((p) => ({ who: p.name, list: arsenal(p.plays.flatMap((q) => q.pitches)) }))
    : [{ who: null, list: arsenal(pitches) }];
  return h('section', { id: 'arsenal' }, h('h2', { text: batter ? 'By pitch type seen' : 'Arsenal' }),
    !batter ? h('p', { class: 'muted small', text: 'Each pitch type: how often, how many in the zone, and how batters handled them.' }) : null,
    h('div', { class: 'scroll' }, h('table', { class: 'stats' },
      h('thead', {}, h('tr', {}, ...(groups[0].who !== null ? [h('th', { text: 'Pitcher' })] : []), ...head.map((x) => h('th', { text: x })))),
      h('tbody', {}, ...groups.flatMap((g) => g.list.map((r, i) => h('tr', {},
        ...(g.who !== null ? [h('th', { class: i ? 'repeat' : null, text: g.who })] : []),
        h(g.who !== null ? 'td' : 'th', { class: 'left', text: PITCH_TYPES[r.type] || r.type }),
        ...cells(r).map((v) => h('td', { text: v })))))))));
}

// ---------- pitch speed (model.js speeds) ----------
// Only where the camera's radar timed some of the pitches.

const mph = (v) => (v === null || v === undefined ? '–' : v.toFixed(1));
const mphDiff = (v) => (v === null || v === undefined ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(1)}`);

function speedSection(role, plays, pitches, roster) {
  const batter = role === 'batter';
  const sp = speeds(pitches);
  if (!sp.timed) return null;
  const fb = sp.byType.find((t) => t.type === 'FB');
  const cb = sp.byType.find((t) => t.type === 'CB');
  const tile = (label, value, hint, n) => h('div', { class: `kpi${n !== undefined && n < 5 ? ' thin' : ''}` },
    h('span', { class: 'kpi-l', text: label }), h('span', { class: 'kpi-v', text: value }), h('span', { class: 'kpi-h', text: hint }));
  const table = (head, rows) => h('div', { class: 'scroll' }, h('table', { class: 'stats' },
    h('thead', {}, h('tr', {}, ...head.map((x) => h('th', { text: x })))),
    h('tbody', {}, ...rows)));
  const row = (first, cells, thin) => h('tr', {}, h('th', { class: 'left', text: first }),
    ...cells.map((v) => h('td', { class: thin ? 'faint' : '', text: v })));
  const typeName = (t) => PITCH_TYPES[t] || t || 'No type';
  const parts = [
    h('h2', {}, batter ? 'Speed faced ' : 'Pitch speed ', helpLink('help-speed', 'pitch speed')),
    h('p', { class: 'muted small', text: `${sp.timed} of ${plural(sp.pitches, 'pitch', 'pitches')} timed by the camera's radar, in mph.` }),
    h('div', { class: 'kpis' },
      tile('Average', mph(sp.avg), `${plural(sp.timed, 'pitch', 'pitches')}`, sp.timed),
      tile('Top', mph(sp.max), `lowest ${mph(sp.min)}`, sp.timed),
      fb ? tile('Fastball', mph(fb.avg), `top ${mph(fb.max)} · ${plural(fb.timed, 'pitch', 'pitches')}`, fb.timed) : null,
      cb ? tile('Curveball', mph(cb.avg), `top ${mph(cb.max)} · ${plural(cb.timed, 'pitch', 'pitches')}`, cb.timed) : null,
      sp.gap !== null ? tile('FB − CB', mphDiff(sp.gap), 'how much slower the curveball is', Math.min(fb.timed, cb.timed)) : null),
  ];
  // The whole team: each pitcher's speed.
  if (roster && !batter) {
    const rows = roster.map((p) => ({ name: p.name, sp: speeds(p.plays.flatMap((q) => q.pitches)) })).filter((r) => r.sp.timed)
      .sort((a, b) => b.sp.avg - a.sp.avg);
    if (rows.length > 1) {
      const t = (r, type) => r.sp.byType.find((x) => x.type === type);
      parts.push(h('h3', { text: 'By pitcher' }), table(['Pitcher', 'Timed', 'Average', 'Top', 'FB avg', 'CB avg'],
        rows.map((r) => row(r.name, [int(r.sp.timed), mph(r.sp.avg), mph(r.sp.max), mph(t(r, 'FB')?.avg), mph(t(r, 'CB')?.avg)], r.sp.timed < 5))));
    }
  }
  if (sp.byType.length > 1) {
    parts.push(h('h3', { text: 'By pitch type' }), table(['Pitch', 'Timed', 'Average', 'Top', 'Lowest'],
      sp.byType.map((t) => row(typeName(t.type), [int(t.timed), mph(t.avg), mph(t.max), mph(t.min)], t.timed < 5))));
  }
  if (!batter && sp.byCount.length > 1) {
    const first = sp.byCount[0].avg;
    parts.push(h('h3', { text: 'As the outing goes on' }),
      h('p', { class: 'muted small', text: 'By the pitcher\'s pitch count in the game. A drop late in the outing can mean a tired arm.' }),
      table(['Pitches', 'Timed', 'Average', 'Top', `vs pitches ${sp.byCount[0].from}–${sp.byCount[0].to}`],
        sp.byCount.map((g) => row(g.to === Infinity ? `${g.from}+` : `${g.from}–${g.to}`,
          [int(g.timed), mph(g.avg), mph(g.max), g === sp.byCount[0] ? '' : mphDiff(g.avg - first)], g.timed < 5))));
  }
  if (sp.bands.length > 1) {
    parts.push(h('h3', { text: 'By speed' }),
      h('p', { class: 'muted small', text: `How ${batter ? 'the hitter' : 'batters'} handled pitches at each speed, in ${SPEED_BAND} mph bands.` }),
      table(['Speed', 'Pitches', 'Strike %', 'Swing %', 'Whiff %', 'CSW %', 'In play'],
        sp.bands.map((b) => row(`${b.from}–${(b.to - 0.1).toFixed(1)}`, [int(b.timed), pct(b.strikePct), pct(b.swingPct), pct(b.whiffPct), pct(b.cswPct),
          int(b.inPlay)], b.timed < 5))));
  }
  const games = speedByGame(plays, model.games);
  if (games.length > 1) {
    parts.push(h('h3', { text: 'Game by game' }), table(['Game', 'Timed', 'Average', 'Top', 'FB avg'],
      games.map((g) => row(g.label, [int(g.timed), mph(g.avg), mph(g.max), mph(g.fb.avg)], g.timed < 5))));
  }
  return h('section', { id: batter ? 'hit-speed' : 'pit-speed' }, ...parts);
}

// ---------- balls in play ----------

// A bar of what the balls in play became: hits, reached on an error or fielder's choice, outs.
function resultBar(r) {
  const bar = h('span', { class: 'res-bar', title: `${r.h} hits · ${r.roe + r.fc} reached on error or FC · ${r.outs} outs` });
  for (const [cls, v] of [['hit', r.h], ['reach', r.roe + r.fc], ['out', r.outs]]) {
    if (!v) continue;
    const seg = h('span', { class: `seg ${cls}` });
    seg.style.width = `${(v / r.n) * 100}%`;
    bar.append(seg);
  }
  return bar;
}

const BIP_COLS = [
  ['BIP', (r) => int(r.n)], ['Share', (r) => pct(r.share)], ['Result', resultBar],
  ['H', (r) => int(r.h)], ['1B', (r) => int(r.s1)], ['2B', (r) => int(r.d)], ['3B', (r) => int(r.t)], ['HR', (r) => int(r.hr)],
  ['Outs', (r) => int(r.outs)], ['E / FC', (r) => int(r.roe + r.fc)], ['Hit %', (r) => pct(r.hitPct), true], ['AVG', (r) => avg(r.avg), true], ['SLG', (r) => avg(r.slg), true],
];
const MIX_COLS = [['GB %', (r) => pct(r.gbPct), true], ['LD %', (r) => pct(r.ldPct), true], ['Fly %', (r) => pct(r.flyPct), true]];

function bipTable(id, first, rows, mix, foot) {
  const cols = mix ? [...BIP_COLS, ...MIX_COLS] : BIP_COLS;
  const tr = (r, tag = 'th') => h('tr', { class: r.n ? '' : 'none' }, h(tag, { class: 'left', text: r.label }),
    ...cols.map(([, f, rate]) => h('td', { class: rate && r.n < 5 ? 'faint' : '' }, f(r))));
  return h('div', { class: 'scroll' }, h('table', { class: 'stats bip', id },
    h('thead', {}, h('tr', {}, h('th', { text: first }), ...cols.map(([l]) => h('th', { text: l })))),
    h('tbody', {}, ...rows.map((r) => tr(r))),
    foot ? h('tfoot', {}, tr(foot)) : null));
}

// The field from above, each fielder's spot sized by the balls in play hit to him; the green arc
// is the share of them that went for hits.
const FIELD_SPOTS = { P: [150, 190], C: [150, 252], '1B': [212, 172], '2B': [186, 138], SS: [114, 138], '3B': [88, 172], LF: [64, 108], CF: [150, 72], RF: [236, 108] };
function fieldChart(b) {
  const svg = s('svg', { viewBox: '0 0 300 278', class: 'field', role: 'img', 'aria-label': 'Balls in play by fielder' });
  svg.append(s('path', { d: 'M150 245 L8.6 103.6 A200 200 0 0 1 291.4 103.6 Z', class: 'grass' }));
  svg.append(s('path', { d: 'M150 245 L205 190 L150 135 L95 190 Z', class: 'dirt' }));
  const max = Math.max(1, ...Object.values(b.byPosition).map((r) => r.n));
  for (const [pos, [x, y]] of Object.entries(FIELD_SPOTS)) {
    const r = b.byPosition[pos];
    const rad = r.n ? 11 + 11 * Math.sqrt(r.n / max) : 9;
    const g = s('g', { class: r.n ? 'spot' : 'spot none' });
    g.append(s('circle', { cx: x, cy: y, r: rad.toFixed(1), class: 'spot-bg' }));
    if (r.h) {
      const C = 2 * Math.PI * rad;
      g.append(s('circle', { cx: x, cy: y, r: rad.toFixed(1), class: 'spot-hit', 'stroke-dasharray': `${((r.h / r.n) * C).toFixed(1)} ${C.toFixed(1)}`, transform: `rotate(-90 ${x} ${y})` }));
    }
    const label = s('text', { x, y: y + 4, class: 'spot-n' });
    label.textContent = r.n ? String(r.n) : '';
    const pl = s('text', { x, y: y - rad - 4, class: 'spot-pos' });
    pl.textContent = pos;
    g.append(label, pl);
    hoverTip(g, () => ({ key: pos, lines: [tipHead(`To the ${pos === 'P' ? 'pitcher' : pos === 'C' ? 'catcher' : pos}`),
      tipVal(plural(r.n, 'ball'), r.n ? `in play, ${pct(r.share)} of those with a fielder` : 'in play'),
      r.n ? tipLine(`${plural(r.h, 'hit')}${r.h ? ` (${[['1B', r.s1], ['2B', r.d], ['3B', r.t], ['HR', r.hr]].filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(', ')})` : ''} · ${plural(r.outs, 'out')}${r.roe + r.fc ? ` · ${r.roe + r.fc} E / FC` : ''}`) : null,
      r.n ? tipLine(`AVG ${avg(r.avg)} · ground ${pct(r.gbPct)}, line ${pct(r.ldPct)}, fly ${pct(r.flyPct)}`) : null] }));
    svg.append(g);
  }
  return h('div', { class: 'field-box' }, svg);
}

function battedSection(role, plays, who) {
  const batter = role === 'batter';
  const b = battedBalls(plays);
  if (!b.total.n) return null;
  const key = h('div', { class: 'key' },
    h('span', { class: 'key-i' }, h('span', { class: 'tile res hit' }), 'hit'),
    h('span', { class: 'key-i' }, h('span', { class: 'tile res reach' }), 'reached on error or FC'),
    h('span', { class: 'key-i' }, h('span', { class: 'tile res out' }), 'out'));
  const total = { ...b.total, label: 'All balls in play', share: null };
  return h('section', { id: batter ? 'hit-bip' : 'pit-bip' }, h('h2', {}, batter ? 'Balls in play ' : 'Balls in play against ', helpLink('help-bip', 'the ball-in-play splits')),
    h('p', { class: 'muted small', text: `${who}: ${plural(b.total.n, 'ball')} put in play, ${plural(b.total.h, 'hit')} (${pct(b.total.hitPct)}). Faded rates rest on fewer than 5 balls.` }),
    h('h3', { text: 'How it was hit' }),
    bipTable(batter ? 'hit-bip-type' : 'pit-bip-type', 'Type', b.byType, false, total),
    b.byType.some((r) => r.key === '') ? h('p', { class: 'muted small', text: 'Not recorded: scoresheet hits, double plays and errors say nothing of how the ball was hit unless the app recorded the same plate appearance.' }) : null,
    key,
    h('h3', { text: 'Where it went' }),
    b.placed ? h('div', { class: 'field-wrap' }, fieldChart(b),
      h('div', { class: 'field-side' },
        h('p', { class: 'muted small', text: `By the fielder who played it (${b.placed} of ${b.total.n} balls in play say who). Bigger spots had more balls; the green arc is the share that went for hits. Left and right are as seen from home plate.` }),
        bipTable(batter ? 'hit-bip-area' : 'pit-bip-area', 'Area', b.byArea, true))) : h('p', { class: 'muted small', text: 'No ball in play here says which fielder played it.' }),
    h('h3', { text: 'Which pitch was hit' }),
    b.pitched ? h('div', {},
      h('p', { class: 'muted small', text: `The pitch put in play: in or out of the zone as the recorder called it, and its type (${b.pitched} of ${b.total.n} balls in play have their pitches).` }),
      bipTable(batter ? 'hit-bip-pitch' : 'pit-bip-pitch', 'Pitch', b.byPitch.map((r) => ({ ...r, label: PITCH_TYPES[r.key] || r.label })), true))
      : h('p', { class: 'muted small', text: 'None of these balls in play has its pitches recorded.' }));
}

function countSection(pitches) {
  const cells = countGrid(pitches);
  return h('section', { id: 'counts' }, h('h2', { text: 'Swing rate and pitch mix by count' }),
    h('p', { class: 'muted small', text: 'Each box is a ball-strike count. The big number is how often batters swung; the bar is the mix of pitches thrown in that count.' }),
    h('div', { class: 'count-grid' }, ...cells.map((c) => {
      const bar = h('span', { class: 'mix' }, ...c.mix.filter((x) => x.share).map((x) => { const seg = h('span', { class: `seg t-${x.type}`, title: `${PITCH_TYPES[x.type]} ${pct(x.share)}` }); seg.style.width = `${x.share * 100}%`; return seg; }));
      return h('div', { class: `count${c.pitches ? '' : ' none'}` },
        h('span', { class: 'count-l', text: `${c.balls}-${c.strikes}` }),
        h('span', { class: 'count-v', text: c.pitches ? pct(c.swingPct) : '–' }),
        h('span', { class: 'muted small', text: c.pitches ? `swung · ${plural(c.pitches, 'pitch', 'pitches')}` : 'no pitches' }), bar);
    })),
    h('div', { class: 'key' }, h('span', { class: 'key-i' }, h('span', { class: 'tile t-FB' }), 'fastball'), h('span', { class: 'key-i' }, h('span', { class: 'tile t-CB' }), 'curveball')));
}

// How a pitcher (or the team's pitchers) did against each batter faced, or a hitter (or the team's
// hitters) against each pitcher: every number both sides share, one row per opponent.
function versusTable(role, plays, person, team) {
  const batter = role === 'batter';
  const other = batter ? 'pitcher' : 'batter';
  const rows = versus(plays, other).filter((r) => r.line.batters || r.line.pa);
  if (!rows.length) return null;
  const B = (id) => metricOf('batter', id);
  const P = (id) => metricOf('pitcher', id);
  const rate = (m) => ({ label: m.label, get: m.get, fmt: (v) => fmtMetric(m, v), thin: (s) => m.den(s) < 5 });
  const n = (label, get) => ({ label, get, fmt: int });
  const cols = [
    n('PA', (s) => s.pa), n('Pitches', (s) => s.pitch.pitches),
    { label: 'Pitches / PA', get: (s) => s.perPa, fmt: (v) => (v === null ? '–' : v.toFixed(1)) },
    n('AB', (s) => s.ab), n('H', (s) => s.h), n('XBH', (s) => s.xbh), n('HR', (s) => s.hr), n('BB', (s) => s.bb), n('HBP', (s) => s.hbp), n('K', (s) => s.k),
    rate(B('avg')), rate(B('obp')), rate(B('slg')), rate(B('qab')), rate(B('k')), rate(B('bb')),
    rate(P('strike')), rate(P('fps')), rate(P('zone')), rate(P('csw')),
    rate(B('swing')), rate(B('zswing')), rate(B('fpswing')), rate(B('whiff')), rate(B('twok')), rate(B('chase')),
    n('Freezes', (s) => s.pitch.freezes), rate(B('freeze')),
  ];
  const who = person ? person.name : `${team} ${batter ? 'hitters' : 'pitchers'}`;
  const many = new Set(rows.map((r) => r.team)).size > 1;
  return h('section', { id: batter ? 'vs-pitchers' : 'matchups' }, h('h2', { text: batter ? 'Against each pitcher' : 'Against each batter' }),
    h('p', { class: 'muted small', text: `${who} against each ${other} faced${person ? '' : ', all together'}.${batter ? '' : " The rates are the batters': a high whiff rate is good for the pitcher."} Tap a column to sort, or a name to open that ${other}. Faded rates rest on fewer than 5 chances.` }),
    sortTable({
      sortKey: batter ? 'hitVsSort' : 'pitVsSort', defaultCol: 'PA', nameHead: batter ? 'Pitcher' : 'Batter', cols, teamCol: many,
      rows: rows.map((r) => ({ key: r.key, name: r.name, team: r.team, line: r.line, open: () => openPerson(other, r) })),
      foot: { name: batter ? 'All pitchers' : 'All batters', line: line(plays) },
    }));
}

// What the play's description adds to its result: "Triple; Leidinger M scores" under "Triple" is
// "Leidinger M scores"; nothing when it only repeats the result.
function paNote(p) {
  const label = OUTCOME_LABELS[p.outcome];
  if (!p.isPa || !p.desc || p.desc === label) return '';
  return label && p.desc.startsWith(`${label}; `) ? p.desc.slice(label.length + 2) : p.desc;
}

const paGameId = (game) => `pa-${game}`;

// From a dot on the season chart: that game in the list of plate appearances at the bottom of the
// page, or, when it isn't there (a whole team, or a game they didn't play), the game itself.
function showGame(gameId) {
  const el = document.getElementById(paGameId(gameId));
  if (!el) { go({ tab: 'games', game: gameId, ...(ui.session === 'bp' ? { session: 'all' } : {}) }); return; }
  el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth; // restart the animation
  el.classList.add('flash');
}

function paList(plays, role) {
  const batter = role === 'batter';
  const pas = plays.filter((p) => p.isPa || p.pitches.length);
  const byGameMap = new Map();
  for (const p of pas) { if (!byGameMap.has(p.game)) byGameMap.set(p.game, []); byGameMap.get(p.game).push(p); }
  const games = model.games.filter((g) => byGameMap.has(g.id));
  const timed = pas.filter((p) => p.video !== null).length;
  return h('section', {}, h('h2', { text: batter ? 'Plate appearances' : 'Batters faced' }),
    timed ? h('p', { class: 'muted small', text: `${timed} of ${pas.length} have video: tap ▶ to see it${pas.some((p) => p.pitches.some((q) => q.video !== null)) ? ', or a pitch to see just that pitch' : ''}.` }) : null,
    h('div', { class: 'pa-list' }, ...games.map((g) => h('div', { class: 'pa-game', id: paGameId(g.id) },
      h('div', { class: 'half' }, h('span', { text: `${fmtDate(g.date)} · ${g.title}` }), g.score ? h('span', { class: 'muted', text: `${g.score.away}–${g.score.home}` }) : null),
      ...byGameMap.get(g.id).map((p) => h('div', { class: 'pa' },
        h('span', { class: 'pa-inn muted small', text: halfName(p).replace('Bottom', 'Bot') }),
        h('span', { class: 'pa-main' },
          h('span', { class: 'pa-top' },
            h('strong', { text: p.isPa ? (OUTCOME_LABELS[p.outcome] || p.desc) : 'Not finished' }),
            pitchTiles(p.pitches, (q) => watch(p, q.video))),
          h('span', { class: 'pa-line', text: batter ? (p.pitcher ? `vs ${p.pitcher}` : '') : p.batter }),
          paNote(p) ? h('span', { class: 'pa-line muted', text: paNote(p) }) : null),
        h('span', { class: 'pa-act' },
          p.video !== null ? h('button', { class: 'watch', title: 'Watch it in the game video', 'aria-label': 'Watch it in the game video', onclick: () => watch(p), text: '▶' }) : null,
          playLinkButton(p))))))));
}

boot();
