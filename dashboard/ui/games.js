// The Games tab (a game, its win probability and play-by-play), the help page and the leaderboards.

import { h } from '../../js/dom.js';
import { PITCH_TYPES } from '../../js/game.js';
import { players, NO_TEAM, speedLine } from '../model.js';
import { gamePlayers, gameTeams, OUTCOMES, RUNNING, INNINGS } from '../winprob.js';
import { BOARDS, leaderboards } from '../leaders.js';
import { PRIOR_CHANCES } from '../adjust.js';
import { helpSections } from '../help.js';
import { S } from './state.js';
import {
  fmtDate, gameLabel, halfName, hoverTip, int, ordinal, ourTeam, pct, s, savePrefs, sgn, tipHead,
  tipLine, tipVal, ui,
} from './common.js';
import { loadText } from './data.js';
import { go, place, playLinkButton, remember } from './nav.js';
import { empty } from './layout.js';
import { seek } from './video.js';
import { ALL, openPerson } from './people.js';

// ---------- games ----------

export function renderGames(main) {
  const games = S.model.games.filter((g) => ui.session === 'all' || g.session === ui.session);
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
  const us = ourTeam(S.model.games.flatMap((g) => g.teams));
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

export function drawWpChart() {
  const el = document.getElementById('wp-chart');
  const game = S.model.games.find((g) => g.id === ui.game);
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
    h('tbody', {}, ...S.model.runModel.re.map((r) => h('tr', {}, h('th', { class: 'mono', text: r.bases }), ...r.re.map((v) => h('td', { text: d2(v) })),
      ...[0, 1, 2].flatMap((o) => [h('td', { class: r.n[o] < 5 ? 'faint' : '', text: d2(r.obs[o]) }), h('td', { class: r.n[o] < 5 ? 'faint' : '', text: String(r.n[o]) })]))))));
}

function ratesModelTable() {
  const p1 = (v) => (v === null ? '–' : `${(100 * v).toFixed(1)}%`);
  return h('div', {},
    h('div', { class: 'scroll' }, h('table', { class: 'stats' },
      h('thead', {}, h('tr', {}, ...['Event', 'Times', 'Out of', 'Counted over', 'Observed', 'Typical', 'Used by the model'].map((x) => h('th', { text: x })))),
      h('tbody', {}, ...S.model.runModel.rates.map((r) => h('tr', {}, h('th', { title: r.label, text: RATE_SHORT[r.outcome] || r.outcome }),
        h('td', { text: String(r.count) }), h('td', { text: String(r.chances) }), h('td', { class: 'left', text: r.per }),
        h('td', { text: p1(r.observed) }), h('td', { text: p1(r.prior) }), h('td', { text: p1(r.rate) })))))),
    h('p', { class: 'muted small', text: `${[...OUTCOMES, ...RUNNING].map((o) => `${RATE_SHORT[o.outcome]} = ${o.label}`).join('; ')}.` }));
}

// ---------- how the numbers work (help.js) ----------

// Opens the explanations, at one section (an id in help.js) or the top.
export function openHelp(section) {
  go({ tab: 'help', helpSec: section || null }, !section);
  if (section) requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView({ block: 'start' }));
}

// A small ? next to a heading, to the explanation of what's under it.
export const helpLink = (section, what) => h('button', { class: 'help-link', title: `How ${what} works`, 'aria-label': `How ${what} works`,
  onclick: () => openHelp(section), text: '?' });

export function renderHelp(main) {
  const sections = helpSections({ priorChances: PRIOR_CHANCES, innings: INNINGS, fit: S.model.runModel.fit, avgSwing: S.model.runModel.avgSwing, league: S.model.runModel.league });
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
    S.lastLoad ? h('p', { class: 'muted small', id: 'load-time', text: loadText() }) : null));
}

// ---------- leaderboards ----------

export function renderLeaders(main, plays) {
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
    const boards = leaderboards(plays, S.model.games, side, all ? null : ui.lbTeam);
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
export function pitchTiles(pitches, onPitch = null) {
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
