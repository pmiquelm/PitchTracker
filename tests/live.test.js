// Live score: runs, bases, the batter's line and the state sent to the camera's graphic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { replay, batterLine, buildLiveState, teamShort } from '../js/game.js';

let seq = 0;
const ev = (type, data = {}, extra = {}) => ({ id: `e${++seq}`, seq, type, data, deleted: 0, ...extra });
const p = (pitchType, zone, action) => ev('pitch', { pitchType, zone, action });
const game = {
  key: 'g', gameId: '2026-11-30-LIVE', live: true,
  teams: [
    { name: 'Tigers', pitcher: 'AwayAce', lineup: [{ number: '1', name: 'A1' }, { number: '2', name: 'A2' }, { number: '3', name: 'A3' }] },
    { name: 'Home', pitcher: 'HomeAce', lineup: [{ number: '7', name: 'H1' }, { number: '8', name: 'H2' }] },
  ],
};
const walk = () => Array.from({ length: 4 }, () => p('FB', 'OUT', 'TAKE'));
const k = () => [p('FB', 'IN', 'TAKE'), p('FB', 'IN', 'TAKE'), p('FB', 'IN', 'TAKE')];
const bip = (category, result) => [p('FB', 'IN', 'IN_PLAY'), ev('outcome', { category, result, fielder: '' })];

test('runs and bases by hand, undo by dropping the event', () => {
  const evs = [ev('score', { team: 0, delta: 1 }), ev('score', { team: 0, delta: 1 }), ev('score', { team: 1, delta: 1 }),
    ev('base', { base: 1 }), ev('base', { base: 2 }), ev('base', { base: 2 })];
  const s = replay(game, evs);
  assert.deepEqual(s.score, [2, 1]);
  assert.deepEqual(s.bases, [false, true, false]);
  assert.deepEqual(replay(game, [ev('score', { team: 1, delta: -1 })]).score, [0, 0], 'never below zero');
  assert.deepEqual(replay(game, evs.slice(0, -1)).bases, [false, true, true]);
});

test('walks force runners; with the bases loaded a run scores', () => {
  assert.deepEqual(replay(game, walk()).bases, [true, false, false]);
  assert.deepEqual(replay(game, [...walk(), ...walk()]).bases, [true, true, false]);
  // Runner on third only: a walk doesn't move them
  assert.deepEqual(replay(game, [ev('base', { base: 2 }), ...walk()]).bases, [true, false, true]);
  const loaded = replay(game, [...walk(), ...walk(), ...walk(), ...walk()]);
  assert.deepEqual([loaded.bases, loaded.score], [[true, true, true], [1, 0]]);
  // Hit by pitch and intentional walk too
  const hbp = replay(game, [ev('nextBatter', { reason: 'HBP' }), ev('nextBatter', { reason: 'IBB' })]);
  assert.deepEqual(hbp.bases, [true, true, false]);
  assert.deepEqual(replay(game, [ev('nextBatter', { reason: 'other' })]).bases, [false, false, false]);
});

test('home run scores everyone on base and clears the bases', () => {
  const s = replay(game, [...walk(), ev('base', { base: 2 }), ...bip('hit', 'HR')]);
  assert.deepEqual([s.score, s.bases], [[3, 0], [false, false, false]]);
});

test('three outs clear the bases; runs go to the team that was batting', () => {
  const s = replay(game, [...walk(), ...k(), ...k(), ...k()]);
  assert.deepEqual([s.half, s.bases], ['bottom', [false, false, false]]);
  const s2 = replay(game, [...k(), ...k(), ...k(), ...bip('hit', 'HR')]);
  assert.deepEqual(s2.score, [0, 1]);
  // A manual change of half-inning clears them too
  assert.deepEqual(replay(game, [ev('base', { base: 0 }), ev('half', { delta: 1 })]).bases, [false, false, false]);
});

test("the batter's line: hits-at bats, then what they did", () => {
  // A1 strikes out, A2 walks, A3 singles; back to A1
  const evs = [...k(), ...walk(), ...bip('hit', '1B')];
  const s = replay(game, evs);
  assert.equal(batterLine(s), '0-1, Strikeout');
  assert.equal(batterLine(replay(game, [...k()])), '', 'before their first plate appearance');
  const s3 = replay(game, [...evs, ...bip('hit', '2B'), ev('nextBatter', { reason: 'HBP' }), ev('nextBatter', { reason: 'other' })]);
  assert.equal(batterLine(s3), '1-2, K, 2B');
  // Walks, HBP and sacrifices are not at bats
  const nb = (reason) => ev('nextBatter', { reason });
  assert.equal(batterLine(replay(game, [nb('HBP'), nb('other'), nb('other')])), '0-0, Hit by pitch');
  assert.equal(batterLine(replay(game, [...bip('sac', 'SAC_BUNT'), nb('other'), nb('other'), ...bip('error', 'E_GROUND'), nb('other'), nb('other')])), '0-1, SAC, E');
});

test('team short names', () => {
  assert.equal(teamShort('Home'), 'HOME');
  assert.equal(teamShort('Tigers'), 'TIG');
  assert.equal(teamShort('Red Sox'), 'SOX');
  assert.equal(teamShort('Bonn Capitals'), 'CAP');
  assert.equal(teamShort('Berlin Skylarks'), 'SKY');
  assert.equal(teamShort('Berlin Flamingos'), 'FLA');
  assert.equal(teamShort('Köln Cardinals 2'), 'CAR');
  assert.equal(teamShort('Bonn'), 'BONN');
  assert.equal(teamShort(''), '');
});

test('the live state has everything the graphic draws', () => {
  const s = replay(game, [...walk(), p('FB', 'OUT', 'TAKE'), p('FB', 'IN', 'SWING'), ev('score', { team: 1, delta: 2 })]);
  const live = buildLiveState(game, s, 1234);
  assert.deepEqual(live, {
    v: 1, gameKey: 'g', gameId: '2026-11-30-LIVE', changedAt: 1234, pitchId: '',
    away: { name: 'Tigers', short: 'TIG', runs: 0 },
    home: { name: 'Home', short: 'HOME', runs: 2 },
    inning: 1, half: 'top', outs: 0, balls: 1, strikes: 1,
    bases: [true, false, false], inPlay: false,
    pitcher: { name: 'HomeAce', pitches: 6 },
    batter: { name: 'A2', number: '2', line: '' },
  });
  assert.equal(JSON.stringify(live).length < 2000, true);
  // The pitch the last tap recorded, by its Pitches row id: the camera sends its radar speed with it
  assert.equal(buildLiveState(game, s, 1234, 'abc-123').pitchId, 'abc-123');
});

test('live BP: the count, the pitcher and the batter with their line in this session', () => {
  const bpGame = { key: 'bp', gameId: '2026-12-05-BP', mode: 'bp', live: true, teams: [{ name: 'Berlin Skylarks', lineup: [], pitcher: 'Ace' }] };
  const up = (name, number = '') => ev('batterUp', { name, number });
  // Kim strikes out, Ruiz walks, Kim singles, then Kim is up again with a ball
  const s = replay(bpGame, [up('Kim', '12'), ...k(), up('Ruiz'), ...walk(), up('Kim', '12'), ...bip('hit', '1B'),
    up('Kim', '12'), p('FB', 'OUT', 'TAKE')]);
  assert.deepEqual(buildLiveState(bpGame, s, 99, 'ev-9'), {
    v: 1, mode: 'bp', gameKey: 'bp', gameId: '2026-12-05-BP', changedAt: 99, pitchId: 'ev-9',
    team: { name: 'Berlin Skylarks', short: 'SKY' },
    balls: 1, strikes: 0, inPlay: false,
    pitcher: { name: 'Ace', pitches: 9 },
    batter: { name: 'Kim', number: '12', line: '1-2, K, 1B' },
  });
  // Between at-bats the last batter stays up, with the result just added
  const after = replay(bpGame, [up('Kim', '12'), ...k()]);
  assert.deepEqual([after.awaitingBatter, buildLiveState(bpGame, after, 1).batter],
    [true, { name: 'Kim', number: '12', line: '0-1, Strikeout' }]);
  // A new pitcher starts at 0 pitches; the ball in play shows until its outcome is chosen
  const inPlay = replay(bpGame, [up('Kim'), p('FB', 'IN', 'TAKE'), ev('pitcher', { name: 'Bo' }), p('FB', 'IN', 'IN_PLAY')]);
  const live = buildLiveState(bpGame, inPlay, 1);
  assert.deepEqual([live.pitcher, live.inPlay], [{ name: 'Bo', pitches: 1 }, true]);
});
