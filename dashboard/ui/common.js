// Pieces every part of the dashboard uses: the page's settings (ui), small helpers and chart tooltips.

import { h } from '../../js/dom.js';
import { buildViewerLink } from '../../js/connect.js';
import { S } from './state.js';

export const STORE = 'pt-dashboard';
const PREFS = 'pt-dashboard-prefs';
export const TIMEOUT_MS = 60000;
export const STALE_MS = 5 * 60 * 1000; // read again when the page comes back after this long

export const root = document.getElementById('root');

// Opened from the installed app, the dashboard replaces it in the same full-screen window, which
// has no back button: the app leaves its own address here so the header can lead back to it.
export const appUrl = (() => {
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
export const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
export const linkInAddress = navigator.standalone === false;
// The page's address for a place's fragment (place.js): with the dashboard link where it's kept.
export function address(placeHash) {
  const key = linkInAddress && S.conn ? buildViewerLink('', S.conn).split('#')[1] : '';
  const hash = [placeHash, key].filter(Boolean).join('&');
  return hash ? `#${hash}` : location.pathname + location.search;
}
export const backButton = () => (appUrl ? h('button', { onclick: () => location.assign(appUrl), text: 'Back to the app' }) : null); // how long the last read took, part by part (shown on the help page)
export const ui = {
  tab: 'games', session: 'game', game: null, hitter: null, pitcher: null, hitTeam: null, pitTeam: null, lbTeam: null, follow: true,
  hitCmp: 'qab', pitCmp: 'strike', hitSort: null, pitSort: null, hitVsSort: null, pitVsSort: null, hitAdjSort: null, pitAdjSort: null,
  adjust: false, helpSec: null,
  ...readPrefs(),
};
export const later = (fn) => { S.drawQueue.push(fn); }; // { game, seq }: the play a shared link points to, until the user moves on

// ---------- small helpers ----------

export function readJson(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}
export function writeJson(key, value) {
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
export function savePrefs() {
  writeJson(PREFS, { tab: ui.tab, session: ui.session, follow: ui.follow, hitTeam: ui.hitTeam, pitTeam: ui.pitTeam, lbTeam: ui.lbTeam,
    hitCmp: ui.hitCmp, pitCmp: ui.pitCmp, adjust: ui.adjust });
}

export const pct = (v) => (v === null || v === undefined ? '–' : `${Math.round(v * 100)}%`);
export const avg = (v) => (v === null || v === undefined ? '–' : v.toFixed(3).replace(/^0/, ''));
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const int = (v) => (v === null || v === undefined ? '–' : String(v));
// Signed, with a real minus sign: +12.3, −4.0.
export const sgn = (v, n = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '–'
  : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(n)}`);
export const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th');
const SVG = 'http://www.w3.org/2000/svg';
export function s(tag, attrs) {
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
export function hoverTip(el, build, leave) {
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
export const tipHead = (text) => h('div', { class: 'tip-h', text });
export const tipVal = (value, rest) => h('div', { class: 'tip-big' }, h('strong', { text: value }), rest ? h('span', { class: 'muted', text: ` ${rest}` }) : null);
export const tipLine = (text, cls = 'muted') => h('div', { class: cls, text });

// The team in the most games is most likely "us" (opponents change from game to game).
export function ourTeam(teams) {
  const inGames = (t) => S.model.games.filter((g) => g.teams.includes(t)).length;
  return teams.slice().sort((a, b) => inGames(b) - inGames(a))[0];
}

export function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
}

export function gameLabel(g) {
  const score = g.score ? ` · ${g.score.away}–${g.score.home}` : '';
  const bp = g.session === 'bp' ? ' · live BP' : '';
  return `${fmtDate(g.date) || 'No date'} · ${g.title}${bp}${score}${g.video ? ' · video' : ''}`;
}

export const halfName = (p) => (p.half === 'top' ? `Top ${p.inning}` : p.half === 'bottom' ? `Bottom ${p.inning}` : p.inning ? `Inning ${p.inning}` : '');

export const ago = (ms) => {
  const min = Math.round((Date.now() - ms) / 60000);
  return min < 1 ? 'just now' : min === 1 ? '1 min ago' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
};
