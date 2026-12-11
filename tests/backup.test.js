import test from 'node:test';
import assert from 'node:assert/strict';
import { backupProblem, csvCell, toCSV } from '../js/backup.js';
import { buildPitchRow, initialState } from '../js/game.js';

const game = { key: 'k1', gameId: '2026-05-01-TEST', createdAt: 1, teams: [{ name: 'A', lineup: [{ name: 'Ann' }] }, { name: 'B', lineup: [{ name: 'Bo' }] }] };
const pitch = (id, seq) => {
  const ev = { id, gameKey: 'k1', seq, type: 'pitch', data: { pitchType: 'FB', zone: 'IN', action: 'TAKE' }, createdAt: 1000 + seq, deleted: 0, dirty: 1, rev: 1 };
  ev.row = { ...buildPitchRow(game, initialState(game), ev.data, ev), recorded_by: 'me' };
  return ev;
};
const file = (events, g = game) => ({ format: 'pitchtracker-backup', version: 1, game: g, events });

test('a backup the app wrote is accepted', () => {
  assert.equal(backupProblem(file([pitch('a', 1), pitch('b', 2), { id: 'c', gameKey: 'k1', seq: 3, type: 'outs', data: { delta: 1 }, createdAt: 5 }])), null);
});

test('anything else is refused before it is stored', () => {
  assert.match(backupProblem({ format: 'other' }), /Not a PitchTracker backup/);
  assert.match(backupProblem(file([], { gameId: 'x' })), /no valid game/);
  const bad = [
    { ...pitch('a', 1), gameKey: 'other' },                         // another game's event
    { ...pitch('a', 1), seq: 'x' },                                 // no order
    { ...pitch('a', 1), row: { ...pitch('a', 1).row, id: 'zzz' } }, // a row under another id
    { ...pitch('a', 1), row: { ...pitch('a', 1).row, game_id: 'another game' } },
    { ...pitch('a', 1), row: { ...pitch('a', 1).row, evil: 1 } },   // a column the sheet doesn't have
    { ...pitch('a', 1), row: { ...pitch('a', 1).row, batter: { x: 1 } } },
    { ...pitch('a', 1), paRow: 'text' },
    null,
  ];
  for (const e of bad) assert.match(backupProblem(file([e])), /damaged/, JSON.stringify(e));
});

test('CSV cells that a spreadsheet would read as formulas are made text', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+49 30'), "'+49 30");
  assert.equal(csvCell('@me'), "'@me");
  assert.equal(csvCell('-3'), '-3');
  assert.equal(csvCell(-3), '-3');
  assert.equal(csvCell('Ann, Bo'), '"Ann, Bo"');
  assert.equal(csvCell(null), '');
  assert.match(toCSV([pitch('a', 1)]).split('\n')[0], /^id,game_id,/);
});
