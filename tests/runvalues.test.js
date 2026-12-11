// The run model learning where runners go, the scoresheet codes it counts, runs charged to the
// pitcher responsible, and the linear-weight stats (wOBA, wRC+, FIP).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rates, model, advances, outcomeValues, PRIOR_MOVES } from '../dashboard/winprob.js';
import { buildModel, outcomeOf, chargedRuns, line, players, wobaClass } from '../dashboard/model.js';

const tab = (rows) => {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return { cols, rows: rows.map((r) => cols.map((c) => r[c] ?? '')) };
};
const empty = { cols: [], rows: [] };

test('a strikeout looking (KL) is a strikeout, not a ball in play', () => {
  assert.equal(outcomeOf('KL'), 'K');
  assert.equal(outcomeOf('K-E'), 'K');
  assert.equal(outcomeOf('KX'), 'OUT');
});

test('every plate-appearance code of the scoresheet notation counts in the run model', () => {
  const codes = { KL: 'out', OUT: 'out', TP: 'out', 'K-E': 'single' };
  for (const [code, outcome] of Object.entries(codes)) {
    const r = Object.fromEntries(rates([{ game_id: 'g', event_seq: 1, is_pa: 1, event_code: code }], []).map((x) => [x.outcome, x]));
    assert.equal(r[outcome].count, 1, code);
  }
  // An advance on an error is a base-running play like a wild pitch
  const r = rates([{ game_id: 'g', event_seq: 1, is_pa: 0, event_code: 'E', runner_1b_before: 'A' }], []);
  assert.equal(r.find((x) => x.outcome === 'adv').count, 1);
});

test('where runners go is learned from the play-by-play, blended with the simple rule', () => {
  // A runner on 3rd with one out who always scores on the out (a sacrifice fly or a ground ball)
  const pbp = Array.from({ length: 40 }, (_, i) => ({ game_id: 'g', event_seq: i + 1, is_pa: 1, event_code: 'SF',
    outs_before: 1, runner_3b_before: 'R', outs_after: 2, runs_on_play: 1 }));
  const adv = advances(pbp);
  assert.equal(adv.out[4 * 3 + 1].get('0|1|1'), 40);
  const plain = model(rates([], []));
  const learned = model(rates([], []), undefined, adv);
  // The out from 3rd with one out is now worth a run 40 / (40 + PRIOR_MOVES) of the time
  const gain = learned.re[4 * 3 + 1] - plain.re[4 * 3 + 1];
  assert.ok(gain > 0.15, `a runner on 3rd with one out is worth more: +${gain}`);
  assert.equal(PRIOR_MOVES, 10);
  // States never seen keep the rule
  assert.ok(Math.abs(learned.re[0 * 3 + 2] - plain.re[0 * 3 + 2]) < 1e-9);
});

test('runs are charged to the pitcher who let the runner on, not the reliever who inherited him', () => {
  const ev = [
    { event_seq: 1, inning: 1, half: 'top', is_pa: 1, batter: 'A', pitcher: 'Starter', runner_1b_after: 'A', runs_on_play: 0 },
    { event_seq: 2, inning: 1, half: 'top', is_pa: 1, batter: 'B', pitcher: 'Starter', runner_1b_before: 'A', runner_1b_after: 'B', runner_2b_after: 'A', runs_on_play: 0 },
    // Reliever in: a double scores both runners; the batter is his
    { event_seq: 3, inning: 1, half: 'top', is_pa: 1, batter: 'C', pitcher: 'Reliever', runner_1b_before: 'B', runner_2b_before: 'A', runner_2b_after: 'C', runs_on_play: 2 },
    // A pinch runner for C stays the reliever's; a home run scores him and the batter
    { event_seq: 4, inning: 1, half: 'top', is_pa: 0, event_code: 'PR', batter: 'D', pitcher: 'Reliever', runner_2b_before: 'C', runner_2b_after: 'P', runs_on_play: 0 },
    { event_seq: 5, inning: 1, half: 'top', is_pa: 1, batter: 'D', pitcher: 'Reliever', runner_2b_before: 'P', runs_on_play: 2 },
  ];
  const c = chargedRuns(ev);
  assert.equal(c.get('1'), 1, 'A was let on by the starter');
  assert.equal(c.get('2'), 1, 'so was B');
  assert.equal(c.get('3'), 1, 'C (and his pinch runner) by the reliever');
  assert.equal(c.get('5'), 1, 'and D');
  // On a play where a runner scores and another is out, the lead runner is the one who scored
  const dp = [
    { event_seq: 1, inning: 2, half: 'top', is_pa: 1, batter: 'A', runner_3b_after: 'A' },
    { event_seq: 2, inning: 2, half: 'top', is_pa: 1, batter: 'B', runner_3b_before: 'A', runner_1b_after: 'B', runner_3b_after: 'A' },
    { event_seq: 3, inning: 2, half: 'top', is_pa: 1, batter: 'C', runner_3b_before: 'A', runner_1b_before: 'B', runs_on_play: 1 },
  ];
  assert.deepEqual([...chargedRuns(dp)], [['1', 1]]);
});

// A small league: two teams, every out a strikeout or ground out, so the numbers can be checked.
function league() {
  const rows = [];
  let seq = 0;
  const codes = ['1B', 'K', 'BB', 'GO', '2B', 'K', 'HR', 'GO', 'HBP', 'K', 'IBB', 'GO', '3B', 'SF'];
  let score = { away: 0, home: 0 };
  for (let inning = 1; inning <= 2; inning++) {
    for (const half of ['top', 'bottom']) {
      let outs = 0;
      let bases = ['', '', ''];
      while (outs < 3) {
        const code = codes[seq % codes.length];
        const batter = `${half === 'top' ? 'Away' : 'Home'} ${(seq % 5) + 1}`;
        const before = [...bases];
        let runs = 0;
        let made = 0;
        if (code === 'K' || code === 'GO' || code === 'SF') made = 1;
        if (code === 'SF' && bases[2] && outs < 2) { runs = 1; bases[2] = ''; }
        if (code === '1B') { runs = (bases[2] ? 1 : 0) + (bases[1] ? 1 : 0); bases = [batter, bases[0], '']; }
        if (code === '2B') { runs = (bases[2] ? 1 : 0) + (bases[1] ? 1 : 0); bases = ['', batter, bases[0]]; }
        if (code === '3B') { runs = bases.filter(Boolean).length; bases = ['', '', batter]; }
        if (code === 'HR') { runs = bases.filter(Boolean).length + 1; bases = ['', '', '']; }
        if (['BB', 'HBP', 'IBB'].includes(code)) {
          if (bases[0] && bases[1] && bases[2]) runs = 1;
          bases = [batter, bases[0] ? bases[0] : bases[1], bases[0] && bases[1] ? bases[1] : bases[2]];
        }
        seq++;
        rows.push({ game_id: '2026-05-01- G', event_seq: seq, inning, half, batting_team: half === 'top' ? 'Away' : 'Home',
          fielding_team: half === 'top' ? 'Home' : 'Away', batter, pitcher: half === 'top' ? 'Home P' : 'Away P', event_code: code,
          is_pa: 1, outs_before: outs, runner_1b_before: before[0], runner_2b_before: before[1], runner_3b_before: before[2],
          outs_on_play: made, outs_after: outs + made, runner_1b_after: outs + made >= 3 ? '' : bases[0],
          runner_2b_after: outs + made >= 3 ? '' : bases[1], runner_3b_after: outs + made >= 3 ? '' : bases[2], runs_on_play: runs,
          away_score_before: score.away, home_score_before: score.home });
        score = half === 'top' ? { ...score, away: score.away + runs } : { ...score, home: score.home + runs };
        outs += made;
        if (outs >= 3) bases = ['', '', ''];
      }
    }
  }
  return buildModel({ pbp: tab(rows), pas: empty, pitches: empty });
}

test('linear weights: the order of events, and wOBA scaled to the league OBP', () => {
  const m = league();
  const lg = m.runModel.league;
  const w = lg.weights;
  assert.ok(w.BB < w['1B'] && w['1B'] < w['2B'] && w['2B'] < w['3B'] && w['3B'] < w.HR, JSON.stringify(w));
  assert.equal(w.OUT, 0);
  const all = line(m.plays);
  assert.ok(Math.abs(all.woba - lg.woba) < 1e-9, 'the league wOBA');
  assert.ok(Math.abs(all.wrcPlus - 100) < 1e-9, 'the league is a 100 wRC+');
  assert.ok(Math.abs(all.wraa) < 1e-9);
  // Intentional walks and sacrifice bunts are not in wOBA
  assert.equal(wobaClass({ isPa: true, code: 'IBB', outcome: 'BB' }), null);
  assert.equal(wobaClass({ isPa: true, code: 'SH', outcome: 'SH' }), null);
  assert.equal(wobaClass({ isPa: true, code: 'ROE', outcome: 'ROE' }), 'OUT');
  // The model's own values (the starting guess) are in order too
  const v = outcomeValues(m.runModel.fit);
  assert.ok(v.out < 0 && v.walk < v.single && v.single < v.double && v.double < v.triple && v.triple < v.hr);
});

test('pitching lines: innings, runs charged, RA9 and FIP (the league FIP equals its RA9)', () => {
  const m = league();
  const all = line(m.plays);
  assert.equal(all.outs, 12, 'two innings each');
  assert.equal(all.ra, m.plays.reduce((a, p) => a + p.runs, 0));
  assert.ok(Math.abs(all.ra9 - (27 * all.ra) / all.outs) < 1e-9);
  assert.ok(Math.abs(all.fip - all.ra9) < 1e-9, `league FIP ${all.fip} = RA9 ${all.ra9}`);
  const home = players(m.plays, 'pitcher').find((r) => r.name === 'Home P').line;
  assert.equal(home.outs, 6);
  // App-only games have no outs or runs: no innings
  const app = buildModel({ pbp: empty, pitches: empty,
    pas: tab([{ game_id: '2026-05-02- A', pa_number: 1, batter: 'X', pitcher: 'Y', result: 'K', batting_team: 'A', pitching_team: 'B' }]) });
  const l = line(app.plays);
  assert.equal(l.outs, 0);
  assert.equal(l.ra9, null);
  assert.equal(l.fip, null);
});
