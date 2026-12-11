// Drawing the page: the header and tabs, and tables that sort on any column and keep names in view.

import { h } from '../../js/dom.js';
import { sheetCode } from '../../js/connect.js';
import { filterSession } from '../model.js';
import { S } from './state.js';
import { appUrl, int, later, root, savePrefs, ui } from './common.js';
import { load, setStatus, statusText } from './data.js';
import { go, linkIcon, linkPlace, markPlay, pageTitle, place, remember, share } from './nav.js';
import { drawWpChart, openHelp, renderGames, renderHelp, renderLeaders } from './games.js';
import { destroyPlayer, startPlayer } from './video.js';
import { renderPeople } from './people.js';

// ---------- layout ----------

export function render() {
  destroyPlayer();
  S.drawQueue = [];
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
      h('button', { id: 'refresh', class: `icon${S.loading ? ' busy' : ''}`, disabled: S.loading, title: 'Read the sheet again',
        'aria-label': S.loading ? 'Reading the sheet' : 'Refresh', onclick: () => load(true) }, h('span', { text: '↻' })),
      h('button', { id: 'help', class: `icon help${ui.tab === 'help' ? ' on' : ''}`, title: 'How the numbers work', 'aria-label': 'How the numbers work',
        'aria-pressed': String(ui.tab === 'help'), onclick: () => (ui.tab === 'help' ? history.back() : openHelp()), text: '?' })));
  const main = h('main', { class: 'page' });
  const plays = filterSession(S.model.plays, ui.session);
  if (ui.tab === 'games') renderGames(main);
  else if (ui.tab === 'hitters') renderPeople(main, plays, 'batter');
  else if (ui.tab === 'pitchers') renderPeople(main, plays, 'pitcher');
  else if (ui.tab === 'help') renderHelp(main);
  else renderLeaders(main, plays);
  const footer = h('footer', { class: 'foot' },
    h('span', { id: 'status', text: S.loading ? 'Checking the sheet…' : statusText() }),
    h('span', { id: 'sheet', class: 'muted' }));
  root.replaceChildren(header, main, footer);
  sheetCode(S.conn.url).then((c) => { const el = document.getElementById('sheet'); if (el) el.textContent = `Sheet ${c}`; });
  watchHeader();
  if (ui.tab === 'games') {
    later(drawWpChart);
    if (S.linkPlay && S.linkPlay.game === ui.game) later(() => markPlay(S.linkPlay));
    startPlayer();
  }
  redraw();
}

function redraw() {
  for (const fn of S.drawQueue) fn();
  document.querySelectorAll('main table.stats, main table.lb-t').forEach(sortable);
  document.querySelectorAll('.scroll > table.stats:not(.help-t)').forEach(freezeNames);
  if (S.keepScroll) {
    const el = document.querySelector(`.scroll[data-sort-key="${S.keepScroll.key}"]`);
    if (el) el.scrollLeft = S.keepScroll.x;
    S.keepScroll = null;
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
  return String(text).split(/[\s-]+/).filter(Boolean)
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
  resizeFrame = requestAnimationFrame(() => { if (S.model) redraw(); });
});

setInterval(() => { if (S.model && !S.loading && !document.getElementById('status')?.classList.contains('err')) setStatus(statusText()); }, 30000);

export function empty(text) {
  return h('p', { class: 'empty', text });
}
// A table of players and numbers that sorts on any column (state in ui[sortKey]). Each row:
// { key, name, line, team?, sel?, open? }; `teamCol` adds a team column; `foot` a totals row.
// A column tap draws the page again: where the table was scrolled to is kept for the new one.
export function sortTable({ sortKey, defaultCol, nameHead, cols, rows, foot, teamCol = false }) {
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
      S.keepScroll = { key: sortKey, x: e.currentTarget.closest('.scroll')?.scrollLeft ?? 0 };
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
