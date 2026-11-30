// Opponent-adjusted rates (dashboard/adjust.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ADJUSTED, adjustAll, cellsOf, fit } from '../dashboard/adjust.js';
import { line } from '../dashboard/model.js';

const pa = (batter, pitcher, outcome, extra = {}) => ({
  isPa: true, outcome, ab: !['BB', 'HBP', 'SF', 'SH', 'CI'].includes(outcome), hit: ['1B', '2B', '3B', 'HR'].includes(outcome),
  pitches: [], team: 'Bats', opp: 'Arms', batter, pitcher, ...extra,
});
const pitch = (zone, action, result, strikes = 0) => ({ zone, action, result, strikes, balls: 0, inPa: null, type: 'FB', paEnd: '' });
const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const key = (team, name) => `${team}\u0000${name}`;

// n plate appearances of `batter` against `pitcher`, with strikeouts as the model would expect
// on average for the given logit effects (rounded): data that has an exact answer.
function matchup(batter, pitcher, n, logitK, teams = {}) {
  const k = Math.round(n * sigmoid(logitK));
  return Array.from({ length: n }, (_, i) => pa(batter, pitcher, i < k ? 'K' : 'OUT', teams));
}

test('raw rates match the dashboard line for every adjusted rate', () => {
  const plays = [
    pa('Ann', 'Ace', 'K', { pitches: [pitch('IN', 'TAKE', 'called_strike'), pitch('OUT', 'SWING', 'swinging_strike', 1), pitch('IN', 'SWING', 'swinging_strike', 2)] }),
    pa('Ann', 'Ace', 'BB', { pitches: [pitch('OUT', 'TAKE', 'ball'), pitch('OUT', 'FOUL', 'foul'), pitch('OUT', 'TAKE', 'ball')] }),
    pa('Bob', 'Ace', '1B', { pitches: [pitch('IN', 'IN_PLAY', 'in_play')] }),
    pa('Bob', 'Deuce', 'SF'),
    pa('Bob', 'Deuce', 'HBP'),
    pa('Cy', 'Deuce', 'OUT', { pitches: [pitch('OUT', 'SWING', 'swinging_strike'), pitch('IN', 'FOUL', 'foul', 1), pitch('IN', 'FOUL', 'foul', 2), pitch('IN', 'FOUL', 'foul', 2), pitch('IN', 'IN_PLAY', 'in_play', 2)] }),
    { ...pa('Cy', 'Deuce', ''), isPa: false, pitches: [pitch('OUT', 'TAKE', 'ball')] }, // not finished: pitches only
  ];
  const s = line(plays);
  const want = { k: s.kPct, bb: s.bbPct, obp: s.obp, avg: s.avg, qab: s.qabPct, whiff: s.pitch.whiffPct, chase: s.pitch.chasePct, strike: s.pitch.strikePct, csw: s.pitch.cswPct };
  const adj = adjustAll(plays);
  for (const id of Object.keys(ADJUSTED)) {
    const t = adj[id].bTeam.get('Bats');
    assert.ok(Math.abs(t.raw - want[id]) < 1e-12, `${id}: ${t.raw} vs ${want[id]}`);
  }
});

test('two hitters as good as each other, one facing a tough pitcher, come out level', () => {
  // True strikeout effects: Tough +1, Soft −1; Xavi and Yuri both 0. A third hitter faces both
  // pitchers, which is what tells the model how far apart the pitchers are.
  const mu = Math.log(0.25 / 0.75);
  const plays = [
    ...matchup('Xavi', 'Tough', 200, mu + 1),
    ...matchup('Yuri', 'Soft', 200, mu - 1),
    ...matchup('Zed', 'Tough', 200, mu + 1),
    ...matchup('Zed', 'Soft', 200, mu - 1),
  ];
  const k = adjustAll(plays, { prior: 5 }).k;
  const x = k.batter.get(key('Bats', 'Xavi'));
  const y = k.batter.get(key('Bats', 'Yuri'));
  assert.ok(x.raw - y.raw > 0.25, 'raw: very different');
  assert.ok(Math.abs(x.adj - y.adj) < 0.02, `adjusted: level (${x.adj} vs ${y.adj})`);
  assert.ok(x.opp > 0.4 && y.opp < 0.15, 'opponents: Xavi faced the tough one');
  const tough = k.pitcher.get(key('Arms', 'Tough'));
  const soft = k.pitcher.get(key('Arms', 'Soft'));
  assert.ok(tough.adj > soft.adj + 0.25);
  assert.equal(tough.n, 400);
});

test('a strong lineup does not make the pitchers it faced look bad, once they face others too', () => {
  // Strong hitters (−1.2 on strikeouts) face only pitcher P; P and Q both face average hitters.
  // P and Q are the same pitcher in truth.
  const mu = Math.log(0.25 / 0.75);
  const plays = [
    ...matchup('Strong1', 'P', 150, mu - 1.2, { team: 'Giants' }),
    ...matchup('Strong2', 'P', 150, mu - 1.2, { team: 'Giants' }),
    ...matchup('Avg1', 'P', 150, mu, { team: 'Mice' }),
    ...matchup('Avg1', 'Q', 150, mu, { team: 'Mice' }),
    ...matchup('Avg2', 'Q', 150, mu, { team: 'Mice' }),
  ];
  const k = adjustAll(plays, { prior: 5 }).k;
  const p = k.pitcher.get(key('Arms', 'P'));
  const q = k.pitcher.get(key('Arms', 'Q'));
  assert.ok(q.raw - p.raw > 0.07, 'raw: P looks worse');
  assert.ok(Math.abs(p.adj - q.adj) < 0.02, `adjusted: the same (${p.adj} vs ${q.adj})`);
  assert.ok(k.bTeam.get('Giants').adj < k.bTeam.get('Mice').adj - 0.1, 'the strong lineup is found strong');
});

test('a few chances stay close to the team, not to their own extreme rate', () => {
  const plays = [
    ...matchup('Regular', 'Ace', 120, Math.log(0.3 / 0.7)),
    pa('Newbie', 'Ace', 'K'), pa('Newbie', 'Ace', 'K'),
  ];
  const k = adjustAll(plays).k;
  const nb = k.batter.get(key('Bats', 'Newbie'));
  assert.equal(nb.raw, 1);
  assert.ok(nb.adj < 0.45, `pulled back toward the team (${nb.adj})`);
  assert.ok(nb.adj > k.batter.get(key('Bats', 'Regular')).adj, 'but a little above it');
});

test('chances without a name count for the team only; nothing to count gives null', () => {
  const plays = [pa('', 'Ace', 'K'), pa('', 'Ace', 'OUT'), pa('Ann', '', 'BB')];
  const adj = adjustAll(plays);
  assert.equal(adj.k.batter.size, 1);
  assert.equal(adj.k.pitcher.size, 1);
  assert.equal(adj.k.bTeam.get('Bats').n, 3);
  assert.equal(adj.whiff, null);
  assert.equal(fit([]), null);
});

test('the fit converges and groups chances by who was involved', () => {
  const plays = [...matchup('A', 'P', 30, -1), ...matchup('B', 'P', 30, 0), ...matchup('A', 'Q', 30, 0.5)];
  const cells = cellsOf(plays, ADJUSTED.k);
  assert.equal(cells.length, 3);
  assert.deepEqual(cells.map((c) => c.n), [30, 30, 30]);
  const f = fit(cells);
  assert.ok(f.sweeps < 500);
  // At the optimum the league level makes predicted strikeouts add up to the real ones.
  const pred = cells.reduce((a, c) => a + c.n * sigmoid(f.mu + f.bTeam.get(c.bt) + f.batter.get(c.b) + f.pTeam.get(c.pt) + f.pitcher.get(c.pi)), 0);
  assert.ok(Math.abs(pred - cells.reduce((a, c) => a + c.y, 0)) < 1e-4);
});
