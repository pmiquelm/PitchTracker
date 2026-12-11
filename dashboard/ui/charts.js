// Charts: counts, zones, the season so far, pitch speed and balls in play.

import { h } from '../../js/dom.js';
import { PITCH_TYPES } from '../../js/game.js';
import {
  arsenal, line, countGrid, versus, OUTCOME_LABELS, battedBalls, speeds, speedByGame, SPEED_BAND,
} from '../model.js';
import { ADJUSTED } from '../adjust.js';
import { S } from './state.js';
import {
  avg, fmtDate, halfName, hoverTip, int, later, pct, plural, s, savePrefs, sgn, tipHead, tipLine,
  tipVal, ui,
} from './common.js';
import { go, playLinkButton } from './nav.js';
import { empty, render, sortTable } from './layout.js';
import { helpLink, pitchTiles } from './games.js';
import { watch } from './video.js';
import { METRICS, adjOf, fmtDiff, fmtMetric, metricOf, openPerson, oppWords } from './people.js';

// ---------- charts ----------

// Small line charts, one per metric, one point per game. `team` (a player's team, same games) is
// drawn in grey behind.
export function trends(metrics, rows, teamRows, overall) {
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
export function seasonSoFar(role, cum, roster, person, team) {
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
export function compareSection(role, roster, teamLine, person, adj, team) {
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
export function peopleTable(role, roster, teamLine, person, vals, teamWp, adj, team) {
  const batter = role === 'batter';
  const M = (id) => metricOf(role, id);
  const rate = (m) => ({ label: m.label, get: m.get, fmt: (v) => fmtMetric(m, v), thin: (s) => m.den(s) < 5 });
  const type = (m, t) => ({ label: `${m.label.replace(' %', '')} % ${t}`, get: (s) => m.type(s, t)[0], fmt: pct, thin: (s) => m.type(s, t)[1] < 5 });
  const n = (label, get) => ({ label, get, fmt: int });
  // Win probability and runs added (scoresheet games), from the player's season values in s.wp.
  const w = (label, get, d = 1) => ({ label, get: (s) => (s.wp ? get(s.wp) ?? null : null), fmt: (v) => sgn(v, d) });
  const wn = (label, get) => ({ label, get: (s) => (s.wp ? get(s.wp) : null), fmt: int });
  // Linear-weight hitting (model.js leagueValues) and the pitching lines from scoresheet games.
  const dec = (d) => (v) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : v.toFixed(d));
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

export function arsenalTable(role, roster, pitches) {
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

export function speedSection(role, plays, pitches, roster) {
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
  const games = speedByGame(plays, S.model.games);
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

export function battedSection(role, plays, who) {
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

export function countSection(pitches) {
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
export function versusTable(role, plays, person, team) {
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

export function paList(plays, role) {
  const batter = role === 'batter';
  const pas = plays.filter((p) => p.isPa || p.pitches.length);
  const byGameMap = new Map();
  for (const p of pas) { if (!byGameMap.has(p.game)) byGameMap.set(p.game, []); byGameMap.get(p.game).push(p); }
  const games = S.model.games.filter((g) => byGameMap.has(g.id));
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
