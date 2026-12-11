// Going back and the address: every place in the dashboard has its own address (place.js), so it can be shared.

import { h } from '../../js/dom.js';
import { decodeViewerLink, isViewerLinkHash } from '../../js/connect.js';
import { placeFromHash, placeToHash, ALL_TEAMS } from '../place.js';
import { S } from './state.js';
import { address, s, savePrefs, ui } from './common.js';
import { render } from './layout.js';
import { closeClip } from './video.js';
import { ALL, TEAM } from './people.js';

// ---------- going back, and the address ----------
// Each move to another place (a tab, game, team or player) is a step in the browser's history, so
// the back gesture or button returns to the place before (and where it was scrolled to) instead of
// leaving the dashboard. The address follows along (place.js): copied, or sent with the share
// button, it opens the same page on a teammate's device, and a reload stays where it was.

const PLACE = ['tab', 'game', 'hitter', 'pitcher', 'hitTeam', 'pitTeam', 'lbTeam'];
// The help section rides along (Back returns to it) but isn't a place of its own.
export const place = () => ({ ...Object.fromEntries(PLACE.map((k) => [k, ui[k] ?? null])), helpSec: ui.helpSec ?? null });
const samePlace = (a, b) => !!a && !!b && PLACE.every((k) => (a[k] ?? null) === (b[k] ?? null));

// The page on screen as a link (place.js), optionally at one play of the game.
export function linkPlace(extra = {}) {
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

export function remember(entry, push) {
  const url = address(S.model ? placeToHash(linkPlace()) : '');
  try { history[push ? 'pushState' : 'replaceState'](entry, '', url); } catch { /* some embeds refuse: no history then */ }
}

export function go(change, toTop = true) {
  const before = place();
  remember({ pt: before, y: window.scrollY }, false);
  S.linkPlay = null;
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
  if (S.clip) { closeClip(true); if (samePlace(st, place())) return; }
  if (!st || !S.model) return;
  S.linkPlay = null;
  Object.assign(ui, { helpSec: null, ...st });
  savePrefs();
  render();
  const y = e.state.y || 0;
  requestAnimationFrame(() => window.scrollTo(0, y));
});

// A shared link opened while the dashboard is already open in this tab only changes the address.
window.addEventListener('hashchange', () => {
  if (!S.model || (history.state && history.state.pt)) return;
  // Another sheet's dashboard link: open it as a fresh visit would (with the sheet-code check).
  if (isViewerLinkHash(location.hash)) {
    const c = decodeViewerLink(location.hash);
    if (!c || c.url !== S.conn.url || c.key !== S.conn.key) { location.reload(); return; }
  }
  const pl = placeFromHash(location.hash);
  if (!pl) return;
  closeClip(true);
  showPlace(pl);
});

// The first time the data is on screen: at the place a link (or the reload) asked for, if any.
export function showFirst() {
  const pl = S.pendingPlace;
  S.pendingPlace = null;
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
    const game = S.model.games.find((g) => g.id === pl.game);
    if (game) {
      change.game = game.id;
      if (change.session !== 'all' && game.session !== change.session) change.session = 'all';
      const p = pl.play !== undefined ? game.plays.find((x) => x.seq === pl.play) : null;
      S.linkPlay = p ? { game: game.id, seq: p.seq } : null;
      S.pendingSeek = p ? seekOf(S.linkPlay) : null;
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
    if (S.linkPlay) markPlay(S.linkPlay, true);
  });
}

// The video moment of a play from a link (null: no video time; the row is still marked).
export function seekOf(lp) {
  const p = S.model.games.find((g) => g.id === lp.game)?.plays.find((x) => x.seq === lp.seq);
  return p && p.video !== null ? { game: lp.game, sec: p.video } : null;
}

// Marks a shared play in the game's list (on every drawing, until the user moves on); `reveal`
// brings it into view, once, when the link opens.
export function markPlay(lp, reveal = false) {
  const game = S.model.games.find((g) => g.id === lp.game);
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

export async function share(pl, title) {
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
export function linkIcon() {
  const svg = s('svg', { viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  svg.append(s('path', { d: 'M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5' }),
    s('path', { d: 'M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5' }));
  return svg;
}

export function pageTitle() {
  const pl = linkPlace();
  if (pl.tab === 'games') return S.model.games.find((g) => g.id === pl.game)?.title || 'Game';
  if (pl.tab === 'hitters' || pl.tab === 'pitchers') return pl.person || `${pl.team} ${pl.tab}`;
  if (pl.tab === 'leaders') return 'Leaders';
  return 'How the numbers work';
}

// A link to one play: the Games tab, at that play (and its moment in the video).
export const sharePlay = (p, e) => {
  e?.stopPropagation();
  const game = S.model.games.find((g) => g.id === p.game);
  share({ tab: 'games', session: ui.session === 'all' || p.session === ui.session ? ui.session : 'all', game: p.game, play: p.seq },
    `${p.batter || 'Play'}${game ? ` · ${game.title}` : ''}`);
};
export const playLinkButton = (p) => (p.seq === null || p.seq === undefined ? null
  : h('button', { class: 'plink', title: 'Share a link to this play', 'aria-label': 'Share a link to this play', onclick: (e) => sharePlay(p, e) }, linkIcon()));
