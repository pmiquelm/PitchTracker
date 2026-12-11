// The Hitters and Pitchers tabs, and the rates adjusted for opponents (adjust.js).

import { h } from '../../js/dom.js';
import { outcomeCounts, players, line, byGame, better, cumulativeValues } from '../model.js';
import { seasonValues, sumValues } from '../winprob.js';
import { ADJUSTED, adjustAll } from '../adjust.js';
import { S } from './state.js';
import { avg, int, ourTeam, pct, plural, sgn, ui } from './common.js';
import { go } from './nav.js';
import { empty } from './layout.js';
import {
  arsenalTable, battedSection, compareSection, countSection, paList, peopleTable, seasonSoFar,
  speedSection, trends, versusTable,
} from './charts.js';

// ---------- hitters and pitchers ----------

// Every number the two tabs can show or compare. get(line) gives the value; num/den the counts it
// rests on (a value on fewer than 5 is shown faded); type(line, t) the same for one pitch type.
const pt = (s, t) => s.pitch.byType[t];
export const METRICS = {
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
export const fmtMetric = (m, v) => (m.fmt === 'avg' ? avg(v) : pct(v));
export const metricOf = (role, id) => METRICS[role].find((m) => m.id === id) || METRICS[role][0];

// ---------- adjusted for opponents (adjust.js) ----------
// Fitted once per load and session choice: every game in the selection, all teams.

let adjCache = null;
function adjusted(plays) {
  if (!adjCache || adjCache.model !== S.model || adjCache.session !== ui.session) adjCache = { model: S.model, session: ui.session, value: adjustAll(plays) };
  return adjCache.value;
}

// The adjusted numbers of a player (by key) or, with no player, a team, on metric m:
// { n, raw, adj, opp, league } or null where m isn't adjusted.
export function adjOf(adj, role, m, person, team) {
  const fitted = ADJUSTED[m.id] && adj[m.id];
  if (!fitted) return null;
  const batter = role === 'batter';
  const r = person ? (batter ? fitted.batter : fitted.pitcher).get(person.key) : (batter ? fitted.bTeam : fitted.pTeam).get(team);
  return r ? { ...r, league: fitted.league } : null;
}

// A difference between rates: points for percentages (+3.1), thousandths for averages (+.012).
export const fmtDiff = (m, d) => (d === null || d === undefined ? '–' : m.fmt === 'avg'
  ? `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d).toFixed(3).replace(/^0/, '')}` : sgn(d * 100));

// How the opponents faced moved a rate, in words, for the side `role` is on.
export function oppWords(m, a, role) {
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
  if (!valCache || valCache.model !== S.model || valCache.session !== ui.session) valCache = { model: S.model, session: ui.session, value: seasonValues(plays) };
  return valCache.value;
}

export const TEAM = '__team__';
export const ALL = '__all__'; // the leaderboards' "All teams"

export function openPerson(role, person) {
  go(role === 'batter' ? { tab: 'hitters', hitter: person.key, hitTeam: person.team } : { tab: 'pitchers', pitcher: person.key, pitTeam: person.team });
}

export function renderPeople(main, plays, role) {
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
    trends(trendMetrics, byGame(subject, S.model.games), person ? byGame(teamPlays, S.model.games) : null, s)));

  const cum = cumulativeValues(plays, S.model.games, team, role);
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
