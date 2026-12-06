import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRosters, findByName, findByNumber } from '../js/roster.js';

test('normalizeRosters keeps clean strings and drops junk', () => {
  assert.deepEqual(normalizeRosters(null), []);
  assert.deepEqual(normalizeRosters([
    { name: '  Tigers\n', players: [{ number: 7, name: ' Lopez ', pos: 'SS' }, { name: '' }, null, { name: 'Kim' }] },
    { name: 'Empty', players: [] },
    'nope',
    { players: [{ name: 'Ann' }] },
  ]), [
    { name: 'Tigers', players: [{ number: '7', name: 'Lopez' }, { number: '', name: 'Kim' }] },
    { name: 'Roster 2', players: [{ number: '', name: 'Ann' }] },
  ]);
  const long = normalizeRosters([{ name: 'x', players: Array.from({ length: 99 }, (_, i) => ({ name: 'P'.repeat(200) + i })) }]);
  assert.equal(long[0].players.length, 40);
  assert.equal(long[0].players[0].name.length, 60);
});

test('findByName ignores case and spacing; findByNumber refuses to guess', () => {
  const players = [{ number: '7', name: 'Ana Lopez' }, { number: '12', name: 'Kim' }, { number: '12', name: 'Park' }];
  assert.equal(findByName(players, '  ana   LOPEZ ')?.name, 'Ana Lopez');
  assert.equal(findByName(players, 'Ana'), null);
  assert.equal(findByName(players, ''), null);
  assert.equal(findByNumber(players, ' 7')?.name, 'Ana Lopez');
  assert.equal(findByNumber(players, '12'), null, 'two players wear 12');
  assert.equal(findByNumber(players, ''), null);
});

test('normalizeSheetGames keeps dated games with two teams and nine lineup spots', async () => {
  const { normalizeSheetGames } = await import('../js/roster.js');
  const out = normalizeSheetGames([
    { id: '2026-04-11- @ FLAMINGOS GAME 2', date: '2026-04-11', teams: [
      { name: 'Skylarks', pitcher: 'Ace', lineup: ['A', 'B\nC', '', null] },
      { name: ' Flamingos ', pitcher: '', lineup: ['X'] }] },
    { id: '2026-04-11- @ FLAMINGOS GAME 2', teams: [] }, // duplicate
    { id: 'no date', teams: [] },
    null,
    { id: '2026-05-01-X' }, // no teams yet
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].teams[0], { name: 'Skylarks', pitcher: 'Ace', lineup: ['A', 'B C', '', '', '', '', '', '', ''] });
  assert.equal(out[0].teams[1].name, 'Flamingos');
  assert.deepEqual(out[1].teams[1], { name: '', pitcher: '', lineup: Array(9).fill('') });
  assert.deepEqual(normalizeSheetGames('x'), []);
});

test('rosterForTeam matches the team name, ignoring case and spacing', async () => {
  const { rosterForTeam } = await import('../js/roster.js');
  const rosters = [{ name: 'Skylarks', players: [] }, { name: 'Flamingos  B', players: [] }];
  assert.equal(rosterForTeam(rosters, ' skylarks '), rosters[0]);
  assert.equal(rosterForTeam(rosters, 'FLAMINGOS B'), rosters[1]);
  assert.equal(rosterForTeam(rosters, 'Other'), null);
  assert.equal(rosterForTeam(rosters, ''), null);
});
