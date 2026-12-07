// The team dashboard's numbers (dashboard/model.js), from data shaped like the script sends it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel, scoresheetLink, line, outcomeOf, arsenal, players, gameTitle, filterSession, outcomeCounts, byGame, countGrid, versus, better, atBatOrder, autoVideoTime, AUTO_VIDEO_LEAD_SECONDS, pitchVideoTimes, battedBalls, speeds, speedLine, speedByGame, SPEED_COUNT_GROUPS } from '../dashboard/model.js';

const tab = (cols, rows) => ({ cols, rows: rows.map((r) => cols.map((c) => r[c] ?? '')) });
const PBP_COLS = ['game_id', 'date', 'event_seq', 'inning', 'half', 'batting_team', 'fielding_team', 'batter', 'pitcher',
  'event_code', 'event_desc', 'is_pa', 'is_ab', 'is_hit', 'bases', 'rbi', 'runs_on_play', 'away_score_before', 'home_score_before'];
const PITCH_COLS = ['game_id', 'inning', 'half', 'pa_number', 'pitch_number', 'pitch_in_pa', 'batter', 'pitcher',
  'balls_before', 'strikes_before', 'pitch_type', 'zone', 'action', 'result', 'session_type'];
const PA_COLS = ['game_id', 'inning', 'half', 'batting_team', 'pitching_team', 'pa_number', 'batter', 'pitcher', 'result',
  'result_label', 'category', 'session_type'];

const G = '2026-04-11- @ FLAMINGOS GAME 2';
const ev = (seq, half, batter, code, extra = {}) => ({
  game_id: G, date: '2026-04-11', event_seq: seq, inning: 1, half,
  batting_team: half === 'top' ? 'Skylarks' : 'Flamingos', fielding_team: half === 'top' ? 'Flamingos' : 'Skylarks',
  batter, pitcher: half === 'top' ? 'Ace' : 'Our P', event_code: code, event_desc: code, is_pa: 1,
  is_ab: ['BB', 'HBP', 'SF'].includes(code) ? 0 : 1, is_hit: ['1B', '2B', 'HR'].includes(code) ? 1 : 0,
  bases: { '1B': 1, '2B': 2, HR: 4 }[code] ?? 0, rbi: 0, runs_on_play: 0, away_score_before: 0, home_score_before: 0, ...extra,
});
const pitch = (game, pa, n, type, zone, action, result, extra = {}) => ({
  game_id: game, inning: 1, half: 'top', pa_number: pa, pitch_in_pa: n, pitch_number: n, pitch_type: type, zone, action, result,
  balls_before: 0, strikes_before: 0, session_type: 'game', ...extra,
});

function sample() {
  return {
    pbp: tab(PBP_COLS, [
      ev(2, 'top', 'Leidinger Max', '1B'),
      ev(1, 'top', 'Tournoux Syan', 'K'),
      ev(3, 'top', 'Leidinger Max', 'SB', { is_pa: 0, is_ab: 0, event_desc: 'Leidinger M steals 2B' }),
      ev(4, 'top', 'Mannel Julius', 'HR', { rbi: 2, runs_on_play: 2 }),
      ev(5, 'bottom', 'Speck', 'BB', { away_score_before: 2 }),
      ev(6, 'bottom', 'Gimon', 'GO', { away_score_before: 2, runs_on_play: 1 }),
    ]),
    // The app recorded the first two top-half plate appearances of that game (and a BP session).
    pas: tab(PA_COLS, [
      { game_id: G, inning: 1, half: 'top', pa_number: 1, batter: 'Syan', result: 'K' },
      { game_id: G, inning: 1, half: 'top', pa_number: 2, batter: 'Max', result: '1B' },
      { game_id: '2026-05-01 BP', inning: '', half: '', batting_team: 'Skylarks', pitching_team: 'Skylarks', pa_number: 1, batter: 'Max', pitcher: 'Our P', result: 'BB', session_type: 'bp' },
    ]),
    pitches: tab(PITCH_COLS, [
      pitch(G, 1, 2, 'CB', 'OUT', 'SWING', 'swinging_strike', { strikes_before: 1 }),
      pitch(G, 1, 1, 'FB', 'IN', 'TAKE', 'called_strike'),
      pitch(G, 1, 3, 'FB', 'IN', 'TAKE', 'called_strike', { strikes_before: 2 }),
      pitch(G, 2, 1, 'FB', 'IN', 'IN_PLAY', 'in_play'),
      pitch('2026-05-01 BP', 1, 1, 'FB', 'OUT', 'TAKE', 'ball', { session_type: 'bp' }),
      pitch('2026-05-01 BP', 2, 1, 'CB', 'IN', 'FOUL', 'foul', { session_type: 'bp' }), // PA still going: no PA row
    ]),
    videoTimes: tab(['game_id', 'event_seq', 'event_code', 'batter', 'seconds'], [
      { game_id: G, event_seq: 1, event_code: 'K', batter: 'Tournoux Syan', seconds: 1292 },
      // Stamped on a play that has changed since: not linked
      { game_id: G, event_seq: 2, event_code: 'WP', batter: 'Leidinger Max', seconds: 1400 },
      { game_id: G, event_seq: 4, event_code: 'HR', batter: 'Mannel Julius', seconds: 0 },
    ]),
    videos: { [G]: 'https://www.youtube.com/watch?v=VAInWKzHcfA' },
  };
}

test('scoresheet games: plays in order, app pitches matched by half-inning order, checked video times', () => {
  const m = buildModel(sample());
  const plays = m.plays.filter((p) => p.game === G);
  // At-bat order: the steal (event 3) happened during the home run's at-bat (event 4), so it comes after it.
  assert.deepEqual(plays.map((p) => [p.seq, p.code, p.isPa]), [[1, 'K', true], [2, '1B', true], [4, 'HR', true], [3, 'SB', false], [5, 'BB', true], [6, 'GO', true]]);
  // Names come from the scoresheet; pitches from the app, sorted
  assert.equal(plays[0].batter, 'Tournoux Syan');
  assert.deepEqual(plays[0].pitches.map((p) => p.result), ['called_strike', 'swinging_strike', 'called_strike']);
  assert.deepEqual(plays[1].pitches.map((p) => p.result), ['in_play']);
  assert.deepEqual(plays[2].pitches, [], 'the app had no third plate appearance');
  assert.deepEqual(plays.map((p) => p.video), [1292, null, 0, null, null, null]);
  const g = m.games.find((x) => x.id === G);
  assert.deepEqual([g.away, g.home, g.score, g.timed, g.video, g.source], ['Skylarks', 'Flamingos', { away: 2, home: 1 }, 2,
    'https://www.youtube.com/watch?v=VAInWKzHcfA', 'pbp']);
  assert.equal(g.title, '@ FLAMINGOS GAME 2');
});

test('app-only sessions: plate appearances from the app, unfinished ones count for pitches only', () => {
  const m = buildModel(sample());
  const bp = m.plays.filter((p) => p.game === '2026-05-01 BP');
  assert.deepEqual(bp.map((p) => [p.outcome, p.isPa, p.session, p.pitches.length]), [['BB', true, 'bp', 1], ['', false, 'bp', 1]]);
  assert.equal(m.games.find((g) => g.id === '2026-05-01 BP').session, 'bp');
  assert.deepEqual(m.games.map((g) => g.id), ['2026-05-01 BP', G], 'newest first');
  assert.equal(filterSession(m.plays, 'game').every((p) => p.session === 'game'), true);
  assert.equal(filterSession(m.plays, 'all').length, m.plays.length);
});

test('batting and pitching lines', () => {
  const m = buildModel(sample());
  const games = filterSession(m.plays, 'game');
  const top = line(games.filter((p) => p.half === 'top'));
  assert.deepEqual([top.pa, top.ab, top.h, top.hr, top.k, top.rbi, top.tb], [3, 3, 2, 1, 1, 2, 5]);
  assert.equal(top.avg, 2 / 3);
  assert.equal(top.slg, 5 / 3);
  assert.equal(top.lookingK, 1, 'strike three was called');
  assert.deepEqual([top.pitch.pitches, top.pitch.swings, top.pitch.whiffs, top.pitch.chases, top.pitch.first, top.pitch.firstStrikes],
    [4, 2, 1, 1, 2, 2]);
  assert.equal(top.pitch.cswPct, 3 / 4);
  const bottom = line(games.filter((p) => p.half === 'bottom'));
  assert.deepEqual([bottom.pa, bottom.ab, bottom.bb, bottom.obp], [2, 1, 1, 0.5]);

  const pitchers = players(games, 'pitcher');
  assert.deepEqual(pitchers.map((p) => [p.team, p.name, p.line.pa]), [['Flamingos', 'Ace', 3], ['Skylarks', 'Our P', 2]]);
  const hitters = players(games, 'batter');
  assert.deepEqual(hitters.filter((p) => p.name === 'Leidinger Max').map((p) => p.line.pa), [1], 'a stolen base is not a plate appearance');
  assert.deepEqual(outcomeCounts(games).map((c) => [c.outcome, c.count]), [['1B', 1], ['HR', 1], ['BB', 1], ['K', 1], ['OUT', 1]]);
});

test('arsenal by pitch type', () => {
  const m = buildModel(sample());
  const rows = arsenal(filterSession(m.plays, 'game').flatMap((p) => p.pitches));
  assert.deepEqual(rows.map((r) => [r.type, r.pitches, r.usage]), [['FB', 3, 0.75], ['CB', 1, 0.25]]);
  assert.equal(rows[1].chasePct, 1);
});

test('result codes from scoresheets and from the app mean the same thing', () => {
  const cases = { K: 'K', 'K-PB': 'K', 'K-WP': 'K', BB: 'BB', IBB: 'BB', HBP: 'HBP', '1B': '1B', HR: 'HR', SF: 'SF', SAC_FLY: 'SF',
    SH: 'SH', SAC_BUNT: 'SH', ROE: 'ROE', E_GROUND: 'ROE', FC: 'FC', GO: 'OUT', DP: 'OUT', PO: 'OUT', OUT_RULE: 'OUT', '': '' };
  for (const [code, want] of Object.entries(cases)) assert.equal(outcomeOf(code), want, code);
});

test('game titles drop the date', () => {
  assert.equal(gameTitle('2026-04-11- @ FLAMINGOS GAME 2'), '@ FLAMINGOS GAME 2');
  assert.equal(gameTitle('2026-05-30 vs Braunschweig'), 'vs Braunschweig');
  assert.equal(gameTitle('Friendly'), 'Friendly');
});

test('an empty sheet gives an empty dashboard', () => {
  const m = buildModel({ pbp: { cols: [], rows: [] }, pas: { cols: [], rows: [] }, pitches: { cols: [], rows: [] }, videoTimes: { cols: [], rows: [] }, videos: {} });
  assert.deepEqual([m.plays, m.games], [[], []]);
});

test('plate-appearance rates: quality at-bats, 1-1 strikes, putaways, quick outs, leadoff retired', () => {
  const q = (balls, strikes, action, result, extra = {}) => ({ type: 'FB', zone: 'IN', action, result, balls, strikes, inPa: null, paEnd: '', ...extra });
  const pa = (outcome, pitches, extra = {}) => ({ game: 'g', seq: 1, isPa: true, outcome, ab: !['BB'].includes(outcome), hit: outcome === '1B',
    bases: outcome === '1B' ? 1 : 0, rbi: 0, pitches, ...extra });
  const plays = [
    // 6 pitches: a quality at-bat even though it's an out; reached 2 strikes, not a putaway
    pa('OUT', [q(0, 0, 'TAKE', 'ball'), q(1, 0, 'TAKE', 'called_strike'), q(1, 1, 'FOUL', 'foul'), q(1, 2, 'TAKE', 'ball'), q(2, 2, 'TAKE', 'ball'), q(3, 2, 'IN_PLAY', 'in_play')], { leadoff: true }),
    // two 2-strike fouls: quality; strikeout = putaway
    pa('K', [q(0, 0, 'SWING', 'swinging_strike'), q(0, 1, 'SWING', 'swinging_strike'), q(0, 2, 'FOUL', 'foul'), q(0, 2, 'FOUL', 'foul'), q(0, 2, 'SWING', 'swinging_strike', { paEnd: 'strikeout' })]),
    // a walk: quality; out in 3 or fewer it isn't
    pa('BB', [q(0, 0, 'TAKE', 'ball'), q(1, 0, 'TAKE', 'ball'), q(2, 0, 'TAKE', 'ball'), q(3, 0, 'TAKE', 'ball', { paEnd: 'walk' })], { leadoff: true }),
    // a quick out, first pitch
    pa('OUT', [q(0, 0, 'IN_PLAY', 'in_play')]),
    // a plate appearance with no pitches recorded counts for results only
    pa('1B', []),
  ];
  const s = line(plays);
  assert.deepEqual([s.pa, s.tracked, s.qab, s.qabPct], [5, 4, 3, 0.75]);
  assert.deepEqual([s.ooPitches, s.ooStrikes], [1, 1], 'one pitch thrown at 1-1, a foul');
  assert.deepEqual([s.twokPas, s.putaways], [2, 1]);
  assert.deepEqual([s.quickOuts, s.leadoffs, s.leadoffOuts], [1, 2, 1]);
  assert.deepEqual([s.threeBall, s.pitch.freezes, s.pitch.twokSwings, s.pitch.twokWhiffs], [2, 0, 4, 1]);
  assert.equal(s.pitch.byType.FB.pitches, 16);
});

test('game by game in date order, the count grid and matchups', () => {
  const m = buildModel(sample());
  const rows = byGame(m.plays, m.games);
  assert.deepEqual(rows.map((r) => [r.label, r.line.pa]), [['04/11 G2', 5], ['05/01', 1]]);
  const grid = countGrid(m.plays.flatMap((p) => p.pitches));
  assert.equal(grid.length, 12);
  const first = grid.find((c) => c.balls === 0 && c.strikes === 0);
  assert.deepEqual([first.pitches, first.swingPct], [4, 0.5], "a ball in play and a foul at 0-0");
  const game = filterSession(m.plays, 'game');
  // Ace's batters, one row each, those with pitches recorded first; the team's pitchers against them.
  const vb = versus(game.filter((p) => p.pitcher === 'Ace'), 'batter');
  assert.deepEqual(vb.map((r) => [r.name, r.team, r.line.pa]), [['Leidinger Max', 'Skylarks', 1], ['Tournoux Syan', 'Skylarks', 1], ['Mannel Julius', 'Skylarks', 1]]);
  // A hitter against each pitcher: the Flamingos' batters only saw Our P.
  const vp = versus(game.filter((p) => p.team === 'Flamingos'), 'pitcher');
  assert.deepEqual(vp.map((r) => [r.name, r.team, r.line.pa]), [['Our P', 'Skylarks', 2]]);
  assert.equal(m.plays.find((p) => p.seq === 1 && p.half === 'top').leadoff, true);
  assert.equal(m.plays.find((p) => p.seq === 5).leadoff, true, 'first of the bottom half');
});

test('at-bat order: each plate appearance, then the plays during it; a third-out pickoff stays last', () => {
  const p = (seq, code, isPa, half = 'top') => ({ seq, code, isPa, inning: 1, half });
  const list = [p(1, '1B', true), p(2, 'SB', false), p(3, 'WP', false), p(4, 'FO', true), p(5, 'PK', false), p(6, 'K', true, 'bottom')];
  assert.deepEqual(atBatOrder(list).map((x) => x.code), ['1B', 'FO', 'SB', 'WP', 'PK', 'K']);
});

test('better: high is good unless lowGood, neutral and ties are neither', () => {
  assert.equal(better({}, 0.4, 0.3), 1);
  assert.equal(better({}, 0.2, 0.3), -1);
  assert.equal(better({ lowGood: true }, 0.2, 0.3), 1, "a hitter's whiff rate under the team's is good");
  assert.equal(better({ lowGood: true }, 0.4, 0.3), -1);
  assert.equal(better({ lowGood: true }, 0.3, 0.3), 0, 'equal is neither');
  assert.equal(better({}, 0.3, 0.3), 0);
  assert.equal(better({ neutral: true }, 0.9, 0.1), 0);
  assert.equal(better({}, null, 0.1), 0);
});

test('each game carries its scoresheet link, only when it is a federation scoresheet URL', () => {
  const URL_OK = 'https://bsm.baseball-softball.de/matches/59813/combined_scoresheets/Spiel-10220503-1';
  const m = buildModel({ ...sample(), scoresheets: { [G]: URL_OK } });
  assert.equal(m.games.find((g) => g.id === G).scoresheet, URL_OK);
  assert.ok(m.games.filter((g) => g.id !== G).every((g) => g.scoresheet === null), 'other games have none');
  assert.equal(buildModel(sample()).games.find((g) => g.id === G).scoresheet, null, 'an older script sends no links');
  for (const bad of ['javascript:alert(1)', 'http://bsm.baseball-softball.de/matches/1/combined_scoresheets/Spiel-1-1',
    'https://evil.example/matches/1/combined_scoresheets/Spiel-1-1', `${URL_OK}?x`, 42, null]) {
    assert.equal(scoresheetLink(bad), null, String(bad));
  }
});

test("each pitch's video time follows its play's, in games scored live", () => {
  const day = (d) => Date.parse(`${d}T18:00:00Z`) / 1000; // an evening game
  const q = (at) => ({ at, video: 'x' });
  const L = '2027-05-01 LIVE GAME 1';
  const T = '2027-05-02 TYPED GAME 1';
  const S = '2026-04-11 SPRING GAME 1';
  const O = '2027-05-03 ONE GAME 1';
  const l = day('2027-05-01');
  const plays = [
    { game: L, video: 100, pitches: [q(l), q(l + 20), q(l + 45)] },
    { game: L, video: null, pitches: [q(l + 200), q(l + 215)] }, // no time for the play: none for its pitches
    { game: L, video: 300, pitches: [q(null), q(l + 300), q(l + 300 + 20 * 60)] }, // untimed and stray taps
    { game: T, video: 50, pitches: [q(day('2027-05-02')), q(day('2027-05-02') + 1), q(day('2027-05-02') + 3)] }, // typed in quickly
    { game: T, video: 80, pitches: [q(day('2027-05-02') + 60), q(day('2027-05-02') + 61)] },
    // Scored from the video months later, at the video's pace: taps spaced like live ones, but not that day
    { game: S, video: 90, pitches: [q(day('2026-11-20')), q(day('2026-11-20') + 20)] },
    { game: O, video: 70, pitches: [q(day('2027-05-03'))] }, // single pitches: nothing to judge, the play's time
    { game: 'NO DATE', video: 10, pitches: [q(l), q(l + 20)] },
  ];
  pitchVideoTimes(plays);
  const v = (i) => plays[i].pitches.map((x) => x.video);
  assert.deepEqual(v(0), [100, 120, 145]);
  assert.deepEqual(v(1), [null, null]);
  assert.deepEqual(v(2), [null, 300, null]);
  assert.deepEqual(v(3), [null, null, null]);
  assert.deepEqual(v(4), [null, null]);
  assert.deepEqual(v(5), [null, null]);
  assert.deepEqual(v(6), [70]);
  assert.deepEqual(v(7), [null, null]);
});

test('video times are worked out from the stream start where nobody stamped one', () => {
  const START = Date.parse('2026-04-11T14:00:00Z');
  const t = (sec) => START / 1000 + sec; // seconds since 1970, `sec` after the video starts
  const data = sample();
  const cols = [...PITCH_COLS, 'recorded_at'];
  data.pitches = tab(cols, [
    pitch(G, 1, 1, 'FB', 'IN', 'TAKE', 'called_strike', { recorded_at: t(1290) }),
    pitch(G, 1, 2, 'CB', 'OUT', 'SWING', 'swinging_strike', { recorded_at: t(1310) }),
    pitch(G, 2, 1, 'FB', 'IN', 'IN_PLAY', 'in_play', { recorded_at: t(1400) }),
    pitch('2026-05-01 BP', 1, 1, 'FB', 'OUT', 'TAKE', 'ball', { session_type: 'bp', recorded_at: t(5) }),
  ]);
  data.pas = { cols: [...PA_COLS, 'recorded_at'], rows: data.pas.rows.map((r) => [...r, '']) };
  data.videoStarts = { [G]: { at: START, adjust: 0 } };
  const game = buildModel(data).games.find((g) => g.id === G);
  const play = (seq) => game.plays.find((p) => p.seq === seq);
  assert.equal(play(1).video, 1292, 'stamped by hand: kept');
  assert.equal(play(1).videoAuto, undefined);
  assert.equal(play(2).video, 1400 - AUTO_VIDEO_LEAD_SECONDS, 'from its first pitch');
  assert.equal(play(2).videoAuto, true);
  assert.deepEqual(play(1).pitches.map((x) => x.video), [1292, 1312], "pitches: from the play's time, 20 s apart");
  assert.equal(play(3).video, null, 'a steal has no pitch of its own');
  assert.equal(game.timed, 3);
  // The hand adjustment moves every worked-out time; a play before the video started gets none.
  data.videoStarts[G].adjust = -5;
  assert.equal(buildModel(data).games.find((g) => g.id === G).plays.find((p) => p.seq === 2).video, 1385);
  assert.equal(autoVideoTime({ pitches: [{ at: t(3) }] }, { at: START, adjust: 0 }), null);
  assert.equal(autoVideoTime({ pitches: [], at: t(100) }, { at: START, adjust: 0 }), 90, 'no pitch: when the result was recorded');
  assert.equal(autoVideoTime({ pitches: [{ at: null }] }, { at: START, adjust: 0 }), null);
  // The top of the 1st has three plate appearances on the scoresheet and only the first two in the app:
  // those two still pair up by name, so they keep their times (checked above).
  // In the bottom of the 1st the app missed Speck and has only Gimon: paired with Speck's plate
  // appearance, the names disagree, so no time from there on (rather than Gimon's time on Speck's).
  const row = (c0, o) => c0.map((c) => o[c] ?? '');
  const extra = { ...data,
    pas: { ...data.pas, rows: [...data.pas.rows, row(data.pas.cols, { game_id: G, inning: 1, half: 'bottom', pa_number: 3, batter: 'Gimon', result: 'GO' })] },
    pitches: { ...data.pitches, rows: [...data.pitches.rows, row(cols, pitch(G, 3, 1, 'FB', 'IN', 'IN_PLAY', 'in_play', { half: 'bottom', recorded_at: t(1500) }))] },
    videoStarts: { [G]: { at: START, adjust: 0 } } };
  const g2 = buildModel(extra).games.find((g) => g.id === G);
  assert.equal(g2.plays.find((p) => p.seq === 5).pitches.length, 1, 'still gets the pitches, as before');
  assert.equal(g2.plays.find((p) => p.seq === 5).video, null);
  assert.equal(g2.plays.find((p) => p.seq === 6).video, null);
  assert.equal(g2.plays.find((p) => p.seq === 2).video, 1390, 'other half-innings keep theirs');
  // Named the same, the pairing is trusted even though the counts differ.
  extra.pas.rows[extra.pas.rows.length - 1] = row(data.pas.cols, { game_id: G, inning: 1, half: 'bottom', pa_number: 3, batter: 'Speck', result: 'BB' });
  assert.equal(buildModel(extra).games.find((g) => g.id === G).plays.find((p) => p.seq === 5).video, 1490);
  // Live BP works the same; a game without a start time gets nothing worked out.
  data.videoStarts = { '2026-05-01 BP': { at: START - 20000, adjust: 0 } };
  const m = buildModel(data);
  assert.equal(m.games.find((g) => g.id === '2026-05-01 BP').plays[0].video, 15);
  assert.equal(m.games.find((g) => g.id === G).plays.find((p) => p.seq === 2).video, null);
});

test('balls in play: how they were hit, where they went, which pitch, hit or not', () => {
  const G2 = '2026-04-12 vs TIGERS';
  const pe = (seq, batter, code, desc, extra = {}) => ({ ...ev(seq, 'top', batter, code, extra), game_id: G2, event_desc: desc,
    is_ab: ['BB', 'HBP', 'SF', 'SH'].includes(code) ? 0 : 1, is_hit: ['1B', '2B', '3B', 'HR'].includes(code) ? 1 : 0,
    bases: { '1B': 1, '2B': 2, '3B': 3, HR: 4 }[code] ?? 0 });
  const data = {
    pbp: tab([...PBP_COLS, 'error_position'], [
      pe(1, 'A', '1B', 'Single'), // the app says: line drive to CF
      pe(2, 'B', 'GO', 'Ground out 6-3'),
      pe(3, 'C', 'FO', 'Fly out F8; Speck scores'),
      pe(4, 'D', 'PO', 'Pop out F4'),
      pe(5, 'E', 'DP', 'Double play 4-6-3'),
      pe(6, 'F', 'ROE', 'Reached on error (E5 Gimon)', { error_position: 5 }),
      pe(7, 'G', '2B', 'Double'), // no app row: type and fielder unknown
      pe(8, 'H', 'K', 'Strikeout'),
      pe(9, 'I', 'SF', 'Sacrifice fly F9'),
      pe(10, 'J', 'GO', '"Slow roller, 2 score"'), // a description written by hand names no fielder
    ]),
    pas: tab([...PA_COLS, 'batted_ball', 'fielder'], [
      { game_id: G2, inning: 1, half: 'top', pa_number: 1, batter: 'A', result: '1B', batted_ball: 'line', fielder: 'CF' },
      { game_id: G2, inning: 1, half: 'top', pa_number: 2, batter: 'B', result: 'GO', batted_ball: 'ground', fielder: 'SS' },
      // An app-only game: a hit with its type, an out from before the type was asked, an out by rule.
      { game_id: '2026-05-01 vs X', inning: 1, half: 'top', pa_number: 1, batter: 'A', result: '1B', batted_ball: 'ground', fielder: 'LF' },
      { game_id: '2026-05-01 vs X', inning: 1, half: 'top', pa_number: 2, batter: 'B', result: 'LO', fielder: '3B' },
      { game_id: '2026-05-01 vs X', inning: 1, half: 'top', pa_number: 3, batter: 'C', result: 'OUT_RULE' },
    ]),
    pitches: tab(PITCH_COLS, [
      pitch(G2, 1, 1, 'FB', 'IN', 'IN_PLAY', 'in_play'),
      pitch(G2, 2, 1, 'CB', 'OUT', 'TAKE', 'ball'),
      pitch(G2, 2, 2, 'CB', 'OUT', 'IN_PLAY', 'in_play', { balls_before: 1 }),
    ]),
  };
  const m = buildModel(data);
  const by = (game, seq) => m.plays.find((p) => p.game === game && p.seq === seq);
  const got = (game, seq) => { const p = by(game, seq); return [p.bip, p.battedBall, p.fielder]; };
  assert.deepEqual(got(G2, 1), [true, 'line', 'CF'], 'a scoresheet hit takes the app\'s type and fielder');
  assert.deepEqual(got(G2, 2), [true, 'ground', 'SS']);
  assert.deepEqual(got(G2, 3), [true, 'fly', 'CF']);
  assert.deepEqual(got(G2, 4), [true, 'pop', '2B']);
  assert.deepEqual(got(G2, 5), [true, 'ground', '2B'], 'a double play thrown from an infielder is a ground ball');
  assert.deepEqual(got(G2, 6), [true, '', '3B'], 'reached on error: the fielder charged');
  assert.deepEqual(got(G2, 7), [true, '', '']);
  assert.deepEqual(got(G2, 8), [false, '', '']);
  assert.deepEqual(got(G2, 9), [true, 'fly', 'RF']);
  assert.deepEqual(got(G2, 10), [true, 'ground', '']);
  assert.deepEqual(got('2026-05-01 vs X', 1), [true, 'ground', 'LF']);
  assert.deepEqual(got('2026-05-01 vs X', 2), [true, 'line', '3B'], 'an older app row: type from the result');
  assert.deepEqual(got('2026-05-01 vs X', 3), [false, '', ''], 'an out by rule is not a ball in play');

  const g2 = m.plays.filter((p) => p.game === G2);
  const s = line(g2);
  assert.equal(s.bip, 9);
  assert.equal(s.typed, 7);
  assert.deepEqual([s.gb, s.ld, s.fly, s.pu], [3, 1, 3, 1]);
  assert.equal(s.gbPct, 3 / 7);
  // BABIP: 2 hits, none HR, over 9 AB − 1 K − 0 HR + 1 SF.
  assert.equal(s.babipDen, 9);
  assert.equal(s.babip, 2 / 9);

  const b = battedBalls(g2);
  assert.equal(b.total.n, 9);
  assert.deepEqual([b.total.h, b.total.outs, b.total.roe, b.total.fc], [2, 6, 1, 0]);
  const type = Object.fromEntries(b.byType.map((r) => [r.key, r]));
  assert.deepEqual(Object.keys(type), ['ground', 'line', 'fly', 'pop', ''], 'only types that happened, not recorded last');
  assert.deepEqual([type.line.n, type.line.h, type.line.s1, type.line.avg], [1, 1, 1, 1]);
  assert.deepEqual([type.ground.n, type.ground.h, type.ground.outs], [3, 0, 3]);
  assert.deepEqual([type.fly.n, type.fly.outs, type.fly.ab, type.fly.avg], [2, 2, 1, 0], 'a sac fly is an out but not an at-bat');
  assert.deepEqual([type[''].n, type[''].h, type[''].d, type[''].roe, type[''].share], [2, 1, 1, 1, null]);
  assert.equal(type.ground.share, 3 / 7);
  assert.equal(b.placed, 7);
  assert.deepEqual([b.byPosition.CF.n, b.byPosition.CF.h, b.byPosition.CF.outs], [2, 1, 1]);
  assert.equal(b.byPosition.P.n, 0);
  const area = Object.fromEntries(b.byArea.map((r) => [r.key, r]));
  assert.deepEqual([area.left.n, area.middle.n, area.right.n, area.infield.n, area.outfield.n], [2, 2, 3, 4, 3]);
  assert.equal(b.pitched, 2);
  const pitchRow = Object.fromEntries(b.byPitch.map((r) => [r.key, r]));
  assert.deepEqual([pitchRow.IN.n, pitchRow.IN.h, pitchRow.OUT.n, pitchRow.OUT.h, pitchRow.FB.n, pitchRow.CB.n], [1, 1, 1, 0, 1, 1]);
  assert.equal(battedBalls([]).total.n, 0);
});

// ---- pitch speed ----
test("pitch speed: the radar's speed comes with each pitch; pitches without one are left out of every number", () => {
  const BP = '2026-12-06-BP';
  const COLS = [...PITCH_COLS, 'pitcher_pitch_count', 'speed_mph'];
  const p = (pa, n, type, result, mph, count) => pitch(BP, pa, n, type, 'IN', result === 'ball' ? 'TAKE' : result === 'in_play' ? 'IN_PLAY' : 'SWING', result,
    { session_type: 'bp', pitcher: 'Ace', pitcher_pitch_count: count, speed_mph: mph });
  const data = {
    pas: tab(PA_COLS, [{ game_id: BP, pa_number: 1, batter: 'Kim', pitcher: 'Ace', result: '1B', batting_team: 'Sky', pitching_team: 'Sky', session_type: 'bp' }]),
    pitches: tab(COLS, [
      p(1, 1, 'FB', 'ball', 61.5, 1), p(1, 2, 'FB', 'swinging_strike', 63, 2), p(1, 3, 'CB', 'ball', 52, 3),
      p(1, 4, 'FB', 'in_play', '', 4), // no reading
      p(1, 5, 'FB', 'ball', 300, 5), // not a believable speed: none
    ]),
  };
  const m = buildModel(data);
  const pitches = m.plays.flatMap((x) => x.pitches);
  assert.deepEqual(pitches.map((x) => [x.mph, x.count]), [[61.5, 1], [63, 2], [52, 3], [null, 4], [null, 5]]);
  const sp = speeds(pitches);
  assert.deepEqual([sp.timed, sp.pitches, sp.max, sp.min], [3, 5, 63, 52]);
  assert.ok(Math.abs(sp.avg - (61.5 + 63 + 52) / 3) < 1e-9);
  assert.deepEqual(sp.byType.map((t) => [t.type, t.timed, t.avg, t.max]), [['FB', 2, 62.25, 63], ['CB', 1, 52, 52]]);
  assert.equal(sp.gap, 10.25);
  // Bands of 5 mph, fastest first, with how batters handled them
  assert.deepEqual(sp.bands.map((b) => [b.from, b.timed, b.swings, b.whiffs, b.balls, b.inPlay]), [[60, 2, 1, 1, 1, 0], [50, 1, 0, 0, 1, 0]]);
  assert.deepEqual(sp.byCount.map((g) => [g.from, g.timed]), [[1, 3]]);
  assert.deepEqual(speedLine([]), { timed: 0, pitches: 0, avg: null, max: null, min: null });
  assert.equal(speeds(pitches.filter((x) => x.type === 'FB')).gap, null, 'no curveball: no gap');
  const games = speedByGame(m.plays, m.games);
  assert.deepEqual(games.map((g) => [g.id, g.timed, g.max, g.fb.avg]), [[BP, 3, 63, 62.25]]);
  // A session with no speed at all has nothing to show
  assert.deepEqual(speedByGame(buildModel(sample()).plays, buildModel(sample()).games), []);
  assert.equal(speeds(buildModel(sample()).plays.flatMap((x) => x.pitches)).timed, 0);
});

test('pitch speed: by pitch count in the game, in groups of 15', () => {
  assert.deepEqual(SPEED_COUNT_GROUPS[0], [1, 15]);
  const list = [[1, 70], [15, 70], [16, 68], [40, 66], [80, 60], [null, 99]].map(([count, mph]) => ({ type: 'FB', count, mph }));
  const sp = speeds(list);
  assert.deepEqual(sp.byCount.map((g) => [g.from, g.to, g.timed, g.avg]), [[1, 15, 2, 70], [16, 30, 1, 68], [31, 45, 1, 66], [76, Infinity, 1, 60]]);
  assert.equal(sp.timed, 6, 'a pitch without a count still counts everywhere else');
});
