// Rates adjusted for the opposition: what a hitter or pitcher would have done against an average
// opponent, from every game in the sheet at once.
//
// For each rate (strikeout rate, whiff rate, ...) every chance (a plate appearance, a swing, a
// pitch) is a yes or no, and its chance of a yes is modelled as
//
//   logit P(yes) = league + batting team + batter + fielding team + pitcher
//
// All the effects are fitted together (penalized logistic regression), so a pitcher who faced
// strong hitters is credited for it, and those hitters are judged knowing the pitchers they faced.
// The penalty pulls every effect toward zero (average): a player is worth PRIOR_CHANCES chances
// of average play before any of their own, and a player is first compared with their team, so a
// newcomer with three plate appearances stays close to their team's level. Teams have the same
// pull, which barely matters once a team has played a game or two.
//
// The more teams play each other in the sheet, the better this separates "our hitters are good"
// from "their pitchers are bad": with only our own games, every opponent is measured only
// against us.
//
// What a player gets, for each rate:
//   raw   their plain rate
//   adj   their rate against an average opponent (with the pull toward their team)
//   opp   what an average player would have done against the opponents they faced: above the
//         league rate means tougher (for a hitter's strikeouts) or easier, depending on the rate
//   n     their chances
// Pure functions, no DOM: unit-tested in tests/adjust.test.js.

import { CATEGORY, isQab } from './model.js';

export const PRIOR_CHANCES = 40;

const SWINGS = ['SWING', 'FOUL', 'IN_PLAY'];
const onBase = (p) => p.hit || p.outcome === 'BB' || p.outcome === 'HBP';

// Each rate: the chances in a play, as a list of yes (1) / no (0). Same definitions as line() in
// model.js, so `raw` here matches the rest of the dashboard.
export const ADJUSTED = {
  k: { label: 'K %', chances: (p) => (p.isPa ? [p.outcome === 'K' ? 1 : 0] : []) },
  bb: { label: 'BB %', chances: (p) => (p.isPa ? [p.outcome === 'BB' ? 1 : 0] : []) },
  obp: { label: 'OBP', chances: (p) => (p.isPa && (p.ab || ['BB', 'HBP', 'SF'].includes(p.outcome)) ? [onBase(p) ? 1 : 0] : []) },
  avg: { label: 'AVG', chances: (p) => (p.isPa && p.ab ? [p.hit ? 1 : 0] : []) },
  qab: { label: 'QAB %', chances: (p) => (p.isPa && p.pitches.length ? [isQab(p) ? 1 : 0] : []) },
  whiff: { label: 'Whiff %', chances: (p) => p.pitches.filter((q) => SWINGS.includes(q.action)).map((q) => (q.action === 'SWING' ? 1 : 0)) },
  chase: { label: 'Chase %', chances: (p) => p.pitches.filter((q) => q.zone === 'OUT').map((q) => (SWINGS.includes(q.action) ? 1 : 0)) },
  strike: { label: 'Strike %', chances: (p) => p.pitches.map((q) => (q.result === 'ball' ? 0 : 1)) },
  csw: { label: 'CSW %', chances: (p) => p.pitches.map((q) => (q.result === 'called_strike' || q.action === 'SWING' ? 1 : 0)) },
};

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const logit = (p) => Math.log(p / (1 - p));

export const batterKey = (p) => (p.batter ? `${p.team}\u0000${p.batter}` : null);
export const pitcherKey = (p) => (p.pitcher ? `${p.opp}\u0000${p.pitcher}` : null);

// Fits one rate. `cells` are chances grouped by who was involved: { bt, b, pt, pi, n, y } (batting
// team, batter key, fielding team, pitcher key, chances, yeses); b or pi may be null (unknown
// name: only the team counts). Returns the fitted effects.
export function fit(cells, { prior = PRIOR_CHANCES, maxSweeps = 500, tol = 1e-7 } = {}) {
  const N = cells.reduce((a, c) => a + c.n, 0);
  const Y = cells.reduce((a, c) => a + c.y, 0);
  if (!N) return null;
  // The league rate, kept off 0 and 1 so the logit is finite.
  const base = Math.min(1 - 0.5 / N, Math.max(0.5 / N, Y / N));
  // The pull: `prior` chances' worth of information at the league rate.
  const lambda = prior * base * (1 - base);
  const groups = [['bt', 'bTeam'], ['b', 'batter'], ['pt', 'pTeam'], ['pi', 'pitcher']];
  const eff = { bTeam: new Map(), batter: new Map(), pTeam: new Map(), pitcher: new Map() };
  const members = { bTeam: new Map(), batter: new Map(), pTeam: new Map(), pitcher: new Map() };
  for (const [field, g] of groups) {
    for (let i = 0; i < cells.length; i++) {
      const k = cells[i][field];
      if (k === null || k === undefined) continue;
      if (!members[g].has(k)) { members[g].set(k, []); eff[g].set(k, 0); }
      members[g].get(k).push(i);
    }
  }
  let mu = logit(base);
  const eta = cells.map(() => mu);
  const step = (list, theta, pen) => {
    let grad = -pen * theta;
    let hess = pen;
    for (const i of list) {
      const p = sigmoid(eta[i]);
      grad += cells[i].y - cells[i].n * p;
      hess += cells[i].n * p * (1 - p);
    }
    return hess > 0 ? grad / hess : 0;
  };
  const all = cells.map((_, i) => i);
  let sweeps = 0;
  for (; sweeps < maxSweeps; sweeps++) {
    let biggest = 0;
    const d = step(all, 0, 0); // the league level: not pulled anywhere
    mu += d;
    for (const i of all) eta[i] += d;
    biggest = Math.abs(d);
    for (const [, g] of groups) {
      for (const [k, list] of members[g]) {
        const theta = eff[g].get(k);
        const delta = step(list, theta, lambda);
        if (!delta) continue;
        eff[g].set(k, theta + delta);
        for (const i of list) eta[i] += delta;
        biggest = Math.max(biggest, Math.abs(delta));
      }
    }
    if (biggest < tol) break;
  }
  return { mu, lambda, base, sweeps, ...eff };
}

// Chances of one rate in the plays, grouped by batter, pitcher and both teams.
export function cellsOf(plays, rate) {
  const by = new Map();
  for (const p of plays) {
    const ys = rate.chances(p);
    if (!ys.length) continue;
    const b = batterKey(p);
    const pi = pitcherKey(p);
    const key = `${p.team}\u0001${b}\u0001${p.opp}\u0001${pi}`;
    let c = by.get(key);
    if (!c) { c = { bt: p.team, b, pt: p.opp, pi, n: 0, y: 0 }; by.set(key, c); }
    c.n += ys.length;
    c.y += ys.reduce((a, v) => a + v, 0);
  }
  return [...by.values()];
}

// What the fit says about each batter, pitcher and team on one rate.
function summarize(cells, f) {
  const out = { league: sigmoid(f.mu), base: f.base, batter: new Map(), pitcher: new Map(), bTeam: new Map(), pTeam: new Map() };
  const g = (m, k) => (k === null || k === undefined ? 0 : m.get(k) || 0);
  // For each chance: the batting side's strength (what it would do against an average pitcher)
  // and the fielding side's (what an average hitter would do against it).
  const add = (map, key, c, own, other) => {
    if (key === null || key === undefined) return;
    let s = map.get(key);
    if (!s) { s = { n: 0, y: 0, own, opp: 0 }; map.set(key, s); }
    s.n += c.n;
    s.y += c.y;
    s.opp += c.n * sigmoid(f.mu + other);
  };
  for (const c of cells) {
    const batSide = g(f.bTeam, c.bt) + g(f.batter, c.b);
    const fieldSide = g(f.pTeam, c.pt) + g(f.pitcher, c.pi);
    add(out.batter, c.b, c, f.mu + batSide, fieldSide);
    add(out.pitcher, c.pi, c, f.mu + fieldSide, batSide);
    add(out.bTeam, c.bt, c, f.mu + g(f.bTeam, c.bt), fieldSide);
    add(out.pTeam, c.pt, c, f.mu + g(f.pTeam, c.pt), batSide);
  }
  for (const map of [out.batter, out.pitcher, out.bTeam, out.pTeam]) {
    for (const [k, s] of map) map.set(k, { n: s.n, raw: s.y / s.n, adj: sigmoid(s.own), opp: s.opp / s.n });
  }
  return out;
}

// Every rate in ADJUSTED, fitted on the plays: { [id]: { league, batter, pitcher, bTeam, pTeam } }
// where each map holds { n, raw, adj, opp } by player key (team + name, as players() in model.js)
// or team name.
export function adjustAll(plays, opts) {
  const out = {};
  for (const [id, rate] of Object.entries(ADJUSTED)) {
    const cells = cellsOf(plays, rate);
    const f = fit(cells, opts);
    out[id] = f ? summarize(cells, f) : null;
  }
  return out;
}
