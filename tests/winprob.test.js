// Run expectancy, win probability and leaderboards for the team dashboard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rates, model, valuePlays, gamePlayers, gameTeams, seasonValues, sumValues, baseLabel } from '../dashboard/winprob.js';
import { BOARDS, longestRun, top, leaderboards } from '../dashboard/leaders.js';
import { buildModel, cumulativeValues } from '../dashboard/model.js';

const typical = model(rates([], []));

test('the model with typical rates: sensible run expectancy and a fair start', () => {
  const re = (b, o) => typical.re[b * 3 + o];
  assert.ok(re(0, 0) > 0.3 && re(0, 0) < 1.5, `bases empty, no outs: ${re(0, 0)}`);
  assert.ok(re(7, 0) > re(0, 0), 'bases loaded is worth more');
  for (let b = 0; b < 8; b++) assert.ok(re(b, 0) > re(b, 1) && re(b, 1) > re(b, 2), `fewer runs with more outs (${baseLabel(b)})`);
  const start = typical.we(1, true, 0, 0, 0);
  assert.ok(start > 0.4 && start < 0.65, `home team before the first pitch: ${start}`);
  assert.equal(typical.we(7, false, 0, 3, 1), 1, 'home ahead after 7 full innings: won');
  assert.ok(typical.we(7, true, 0, 0, 5) > 0.95, 'home up 5 going into the top of the 7th');
  assert.ok(typical.we(1, true, 0, 0, -12) < 0.02);
});

test('rates blend this league with typical rates', () => {
  const pbp = Array.from({ length: 50 }, (_, i) => ({ game_id: 'g', event_seq: i + 1, is_pa: 1, event_code: 'HR' }));
  const r = Object.fromEntries(rates(pbp, []).map((x) => [x.outcome, x]));
  assert.equal(r.hr.count, 50);
  assert.equal(r.hr.rate, (50 + 50 * 0.015) / 100, 'worth 50 plate appearances of the typical rate');
  // The app's plate appearances count only for games with no scoresheet, and never live BP
  const app = [{ game_id: 'g', result: 'K' }, { game_id: 'h', result: 'K' }, { game_id: 'i', result: 'K', session_type: 'bp' }];
  assert.equal(Object.fromEntries(rates(pbp, app).map((x) => [x.outcome, x])).out.count, 1);
});

// A short game: the home team (Home) wins 1-0 on a walk-off home run in the bottom of the 7th.
function walkOff() {
  const ev = [];
  let seq = 0;
  for (let inn = 1; inn <= 7; inn++) {
    for (const half of ['top', 'bottom']) {
      const last = inn === 7 && half === 'bottom';
      for (let o = 0; o < (last ? 1 : 3); o++) {
        ev.push({ game_id: 'G', event_seq: ++seq, inning: inn, half, batting_team: half === 'top' ? 'Away' : 'Home',
          fielding_team: half === 'top' ? 'Home' : 'Away', batter: last ? 'Hero' : `B${o}`, pitcher: half === 'top' ? 'HomeP' : 'AwayP',
          event_code: last ? 'HR' : 'K', event_desc: last ? 'Home run' : 'Strikeout', is_pa: 1, outs_before: o, outs_after: last ? 0 : o + 1,
          runs_on_play: last ? 1 : 0, away_score_before: 0, home_score_before: 0 });
      }
    }
  }
  return ev;
}

test('a walk-off home run: the biggest play, and the game ends at 100%', () => {
  const v = valuePlays(walkOff(), typical);
  const last = v.get(`G|${walkOff().length}`);
  assert.equal(last.homeWeAfter, 1);
  assert.ok(last.wpa > 30, `walk-off WPA ${last.wpa}`);
  assert.ok(last.li > 1.5, 'high leverage');
  const first = v.get('G|1');
  assert.ok(first.wpa > 0 === false, 'a strikeout of the leadoff hitter is bad for the batting team');
  // WPA for the home team adds up to its final minus starting chance
  const all = [...v.values()];
  const homeWpa = walkOff().reduce((a, e, i) => a + (e.half === 'bottom' ? 1 : -1) * all[i].wpa, 0);
  assert.ok(Math.abs(homeWpa - 100 * (1 - first.homeWeBefore)) < 1e-9);
});

test('who moved the game and team totals', () => {
  const data = (rows) => ({ cols: Object.keys(rows[0]), rows: rows.map((r) => Object.values(r)) });
  const m = buildModel({ pbp: data(walkOff()), pas: { cols: [], rows: [] }, pitches: { cols: [], rows: [] }, videoTimes: { cols: [], rows: [] }, videos: {} });
  const plays = m.plays.filter((p) => p.game === 'G');
  const ps = gamePlayers(plays);
  assert.equal(ps[0].who, 'Hero', 'the walk-off hitter tops the list');
  assert.equal(ps[ps.length - 1].who, 'AwayP', 'the pitcher who gave it up is last');
  const t = Object.fromEntries(gameTeams(plays).map((r) => [r.team, r]));
  assert.ok(Math.abs(t.Home.bat + t.Away.fld) < 1e-9, "a team's fielding is the other's batting, flipped");
  assert.ok(Math.abs(t.Home.hit + t.Home.run + t.Home.given - t.Home.bat) < 1e-9, 'batting adds up');
  assert.equal(m.games[0].score.home, 1);
});

test('streaks: longest run, and whether it is still going', () => {
  const r = longestRun([1, 1, 0, 1, 1, 1], (x) => x === 1);
  assert.deepEqual([r.len, r.active], [3, true]);
  assert.deepEqual([longestRun([1, 1, 0], (x) => x === 1).active, longestRun([], () => true).len], [false, 0]);
  const t = top([{ who: 'A', value: 3 }, { who: 'B', value: 5 }, { who: 'C', value: 3 }, { who: 'D', value: 0 }]);
  assert.deepEqual(t.map((x) => [x.rank, x.who]), [[1, 'B'], [2, 'A'], [2, 'C']], 'ties share a rank; zero is left off');
  assert.deepEqual(top([{ who: 'A', value: 0 }, { who: 'B', value: 10 }], true).map((x) => x.who), ['A', 'B'], 'low boards keep zero');
});

test('leaderboards from plays: streaks across games in date order, rates with a minimum', () => {
  const pitch = (action, zone, result, extra = {}) => ({ type: 'FB', zone, action, result, balls: 0, strikes: 0, inPa: 1, paEnd: '', ...extra });
  const play = (game, seq, batter, outcome, pitches) => ({ game, seq, batter, pitcher: 'P', team: 'Us', opp: 'Them', isPa: true, outcome,
    hit: ['1B', '2B'].includes(outcome), pitches, session: 'game' });
  const games = [{ id: '2026-04-02 G', date: '2026-04-02', number: null }, { id: '2026-04-01 G', date: '2026-04-01', number: null }];
  // Listed newest game first: streaks must still run in date order.
  const plays = [
    play('2026-04-02 G', 1, 'Ann', '1B', [pitch('FOUL', 'IN', 'foul'), pitch('IN_PLAY', 'IN', 'in_play')]),
    play('2026-04-01 G', 1, 'Ann', 'BB', [pitch('SWING', 'OUT', 'swinging_strike'), pitch('FOUL', 'IN', 'foul')]),
    play('2026-04-01 G', 2, 'Bob', 'K', [pitch('TAKE', 'IN', 'called_strike', { strikes: 2, paEnd: 'strikeout' })]),
  ];
  const b = leaderboards(plays, games, 'hit', 'Us');
  assert.deepEqual(b.h_contact_streak.map((r) => [r.who, r.value, r.active, r.detail]), [['Ann', 3, true, '04/01 → 04/02']]);
  assert.deepEqual(b.h_onbase_streak.map((r) => [r.who, r.value]), [['Ann', 2]]);
  assert.deepEqual(b.h_k_looking.map((r) => [r.who, r.value]), [['Bob', 1]]);
  assert.deepEqual(b.h_k.map((r) => [r.who, r.value]), [['Bob', 1]]);
  assert.deepEqual(b.h_whiff_rate, [], 'fewer than 10 swings: not ranked');
  const p = leaderboards(plays, games, 'pit', 'Them');
  assert.deepEqual(p.p_strike_streak.map((r) => [r.who, r.value]), [['P', 5]]);
  assert.deepEqual(leaderboards(plays, games, 'pit', 'Us').p_k, [], 'Us did not pitch');
  // All teams: everybody ranked, each row saying whose team; same name in two teams stays apart.
  const more = [...plays, { ...play('2026-04-02 G', 2, 'Bob', 'K', [pitch('TAKE', 'IN', 'called_strike', { strikes: 2, paEnd: 'strikeout' })]), team: 'Them', opp: 'Us', pitcher: 'Q' }];
  const all = leaderboards(more, games, 'hit', null);
  assert.deepEqual(all.h_k.map((r) => [r.who, r.team, r.value]), [['Bob', 'Them', 1], ['Bob', 'Us', 1]]);
  assert.deepEqual(leaderboards(more, games, 'pit', null).p_k.map((r) => [r.who, r.team]), [['P', 'Them'], ['Q', 'Us']]);
  assert.equal(b.h_k[0].team, 'Us');
  // Strikeouts and walks are results: a scoresheet plate appearance with no tracked pitches counts.
  const paper = [...plays, play('2026-04-02 G', 3, 'Cy', 'K', []), play('2026-04-02 G', 4, 'Cy', 'K', []), play('2026-04-02 G', 5, 'Bob', 'BB', [])];
  const pp = leaderboards(paper, games, 'pit', 'Them');
  assert.deepEqual(pp.p_k.map((r) => [r.who, r.value, r.detail]), [['P', 3, 'in 6 PA']]);
  assert.deepEqual(pp.p_walks.map((r) => [r.who, r.value]), [['P', 2]]);
  assert.deepEqual(pp.p_bb_rate.map((r) => [r.who, r.value, r.detail]), [['P', 33, '2 of 6 batters']]);
  const ph = leaderboards(paper, games, 'hit', 'Us');
  assert.deepEqual(ph.h_k.map((r) => [r.who, r.value]), [['Cy', 2], ['Bob', 1]]);
  assert.deepEqual(ph.h_walks.map((r) => [r.who, r.value]), [['Ann', 1], ['Bob', 1]]);
});

// Three plays with made-up values: Ann reaches on Fred's error, Pinch (who never bats) steals on
// the catcher Cat, and Ann is picked off by the pitcher himself.
function seasonPlays() {
  const wp = (o) => ({ wpa: 0, wpaClean: 0, re24: 0, re24Clean: 0, li: 1, errorFielder: '', fielders: '', runner: '', ...o });
  const base = { game: 'G1', team: 'Us', opp: 'Them', batter: 'Ann', pitcher: 'P', pitches: [], session: 'game' };
  return [
    { ...base, seq: 1, code: 'ROE', isPa: true, outcome: 'ROE', wp: wp({ wpa: 10, wpaClean: -3, re24: 0.8, re24Clean: -0.3, errorFielder: 'Fred' }) },
    { ...base, seq: 2, code: 'SB', isPa: false, wp: wp({ wpa: 2, wpaClean: 2, re24: 0.2, re24Clean: 0.2, runner: 'Pinch', fielders: 'Cat' }) },
    { ...base, seq: 3, code: 'PK', isPa: false, wp: wp({ wpa: -4, wpaClean: -4, re24: -0.5, re24Clean: -0.5, runner: 'Ann', fielders: 'P' }) },
    { ...base, game: 'G2', seq: 1, code: 'K', isPa: true, outcome: 'K', wp: null }, // an app-only game: no value
  ];
}

test('season totals: errors count as the out for the hitter, steals split between runner, pitcher and catcher', () => {
  const v = seasonValues(seasonPlays());
  const get = (who, team) => v.get(`${team}\u0000${who}`);
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  const ann = get('Ann', 'Us');
  close(ann.hit.wpa, -3);
  close(ann.run.wpa, -4);
  close(ann.bat.wpa, -7);
  close(ann.bat.runs, -0.8);
  assert.deepEqual([ann.pa, ann.sb, ann.cs, ann.fld, ann.pit, ann.pitNet, ann.batGames], [1, 0, 1, null, null, null, 1]);
  const pinch = get('Pinch', 'Us');
  assert.deepEqual([pinch.hit, pinch.pa, pinch.sb], [null, 0, 1], 'a runner who never batted');
  close(pinch.bat.wpa, 2);
  const fred = get('Fred', 'Them');
  close(fred.fld.wpa, -13);
  close(fred.fld.runs, -1.1);
  assert.equal(fred.e, 1);
  const p = get('P', 'Them');
  close(p.pit.wpa, 3);
  close(p.runGame.wpa, 3); // half of the steal (-1), all of his own pickoff (+4)
  close(p.pitNet.wpa, 6);
  assert.deepEqual([p.bf, p.bat, p.pitGames], [1, null, 1]);
  close(get('Cat', 'Them').fld.wpa, -1);
  const t = sumValues([ann, pinch]);
  close(t.bat.wpa, -5);
  assert.deepEqual([t.pa, t.sb, t.cs, t.fld], [1, 1, 1, null]);
});

test('leaderboards: win probability and runs added, with the bad boards below zero only', () => {
  const games = [{ id: 'G1', date: '2026-04-01', number: null }, { id: 'G2', date: '2026-04-02', number: null }];
  const b = leaderboards(seasonPlays(), games, 'hit', 'Us');
  assert.deepEqual(b.h_wpa.map((r) => [r.who, r.value, r.detail]), [['Pinch', 2, 'running +2.0 · 1 game']]);
  assert.deepEqual(b.h_wpa_low.map((r) => [r.who, r.value, r.detail]), [['Ann', -7, 'hitting −3.0, running −4.0 · 1 game']]);
  assert.deepEqual(b.h_runs_low.map((r) => [r.who, r.value]), [['Ann', -0.8]]);
  const p = leaderboards(seasonPlays(), games, 'pit', 'Them');
  assert.deepEqual(p.p_wpa.map((r) => [r.who, r.value]), [['P', 6]]);
  assert.deepEqual(p.p_wpa_low, []);
  const all = leaderboards(seasonPlays(), games, 'hit', null);
  assert.deepEqual(all.h_wpa_low.map((r) => [r.who, r.team]), [['Fred', 'Them'], ['Ann', 'Us'], ['Cat', 'Them']], 'fielders count on the hitters side');
});

test('every leaderboard has its board', () => {
  for (const side of ['hit', 'pit']) {
    const b = leaderboards(seasonPlays(), [], side, null);
    assert.deepEqual(Object.keys(b).sort(), BOARDS[side].map((x) => x.id).sort());
  }
});

test('season so far: running totals game by game, carried over the games a player missed', () => {
  const games = [{ id: 'G3', date: '2026-04-03', number: null, title: 'Third' }, { id: 'G1', date: '2026-04-01', number: null, title: 'First' },
    { id: 'G2', date: '2026-04-02', number: null, title: 'Second' }];
  const g3 = { game: 'G3', seq: 1, team: 'Us', opp: 'Them', batter: 'Bo', pitcher: 'P', code: '1B', isPa: true, outcome: '1B', pitches: [],
    wp: { wpa: 5, wpaClean: 5, re24: 0.4, re24Clean: 0.4, li: 1, errorFielder: '', fielders: '', runner: '' } };
  const c = cumulativeValues([...seasonPlays(), g3], games, 'Us', 'batter');
  assert.deepEqual(c.map((g) => [g.id, g.label]), [['G1', '04/01'], ['G3', '04/03']], 'date order; a game with no values is left out');
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  close(c[0].team.game.net.wpa, -5); // Ann -7, Pinch +2
  close(c[1].team.total.net.wpa, 0);
  close(c[1].team.total.net.runs, -0.6 + 0.4);
  for (const g of c) for (const v of [g.team.game, g.team.total, ...g.totals.values()]) {
    close(v.batting.wpa + v.fielding.wpa, v.net.wpa); // the parts add up to the combined line
  }
  const ann = 'Us\u0000Ann';
  close(c[1].totals.get(ann).net.wpa, -7);
  close(c[1].totals.get(ann).batting.wpa, -7);
  close(c[1].totals.get(ann).fielding.wpa, 0);
  assert.ok(!c[1].players.has(ann), 'Ann missed G3: her total carries over');
  close(c[0].players.get(ann).batting.runs, -0.8);
  const p = cumulativeValues(seasonPlays(), games, 'Them', 'pitcher');
  close(p[0].totals.get('Them\u0000P').net.wpa, 6);
  close(p[0].totals.get('Them\u0000P').runGame.wpa, 3);
  close(cumulativeValues(seasonPlays(), games, 'Them', 'batter')[0].team.total.fielding.wpa, -14); // Fred -13, Cat -1
});
