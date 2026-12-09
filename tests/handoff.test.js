// From the practice planner to the app's live BP setup (js/handoff.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBpHandoff, parseBpHandoff, isBpHandoffHash, matchPlayers } from '../js/handoff.js';

const hashOf = (o) => '#bp=' + encodeURIComponent(JSON.stringify(o));
const good = { v: 1, d: '2026-12-08', t: 'Team 1', p: ['Granowski Henri', 'Perez Aslay', 'Hirt Bappi'], n: 1 };

test('round trip: what the planner builds, the app reads back', () => {
  const h = buildBpHandoff({ date: '2026-12-08', team: 'Team 1', players: ['Granowski Henri', 'Leidinger Fritz', 'Perez Aslay', 'Hirt Bappi'], pitchers: 2 });
  assert.ok(isBpHandoffHash(h));
  assert.deepEqual(parseBpHandoff(h), { date: '2026-12-08', team: 'Team 1', players: ['Granowski Henri', 'Leidinger Fritz', 'Perez Aslay', 'Hirt Bappi'], pitchers: 2 });
});

test('the planner only builds links the app accepts', () => {
  const h = buildBpHandoff({ date: '2026-12-08', team: 'T<1>', players: ['A <b>x</b>', 'A <b>x</b>', 'Zoë Ñúñez-O’Neil', '  ', '🙂', ...Array.from({ length: 70 }, (_, i) => 'P' + i)], pitchers: 2 });
  const p = parseBpHandoff(h);
  assert.ok(p);
  assert.equal(p.players.length, 60);
  assert.deepEqual(p.players.slice(0, 2), ['A b x /b', 'Zoë Ñúñez-O’Neil']);
  assert.equal(p.pitchers, 1); // the duplicate pitcher was dropped
  assert.equal(p.team, 'T 1');
});

test('the app rejects anything off', () => {
  assert.ok(parseBpHandoff(hashOf(good)));
  const bad = [
    '', '#c=abc', '#bp=', '#bp=%7B', '#bp=' + 'x'.repeat(9000),
    hashOf({ ...good, v: 2 }), hashOf([good]),
    hashOf({ ...good, d: '2026-13-01' }), hashOf({ ...good, d: '2026-02-30' }), hashOf({ ...good, d: '08.12.2026' }),
    hashOf({ ...good, t: 5 }), hashOf({ ...good, t: '<script>' }),
    hashOf({ ...good, p: [] }), hashOf({ ...good, p: 'Hirt' }), hashOf({ ...good, p: ['Hirt', 'Hirt'] }),
    hashOf({ ...good, p: ['<img src=x onerror=alert(1)>'] }), hashOf({ ...good, p: [7] }), hashOf({ ...good, p: ['x'.repeat(61)] }),
    hashOf({ ...good, p: Array.from({ length: 61 }, (_, i) => 'P' + i), n: 0 }),
    hashOf({ ...good, n: 4 }), hashOf({ ...good, n: -1 }), hashOf({ ...good, n: 1.5 }), hashOf({ ...good, n: '1' }),
  ];
  for (const h of bad) assert.equal(parseBpHandoff(h), null, h.slice(0, 80));
});

const rosters = [
  { name: 'Flamingos', players: [{ number: '9', name: 'Hirt Peter' }] },
  { name: 'Skylarks', players: [
    { number: '21', name: 'Granowski Henri' }, { number: '12', name: 'Perez Portal Aslay' }, { number: '7', name: 'Hirt Baptist' },
    { number: '4', name: 'Leidinger Max' }, { number: '18', name: 'Leidinger Fritz' }, { number: '3', name: 'Nunez Jose' },
  ] },
];

test('matching: exact (case and accents aside), then last name + initial when unambiguous', () => {
  const m = matchPlayers(['granowski henri', 'Perez Aslay', 'Hirt Bappi', 'Núñez José', 'Neu Nora'], rosters);
  assert.equal(m.roster.name, 'Skylarks');
  assert.deepEqual(m.players, [
    { number: '21', name: 'Granowski Henri' }, { number: '12', name: 'Perez Portal Aslay' }, { number: '7', name: 'Hirt Baptist' },
    { number: '3', name: 'Nunez Jose' }, { number: '', name: 'Neu Nora' },
  ]);
  assert.deepEqual(m.unmatched, ['Neu Nora']);
});

test('matching: a missing middle name still matches, when nobody else fits', () => {
  const r = [{ name: 'S', players: [{ number: '5', name: 'Vohmann Jaiden Stevens' }, { number: '6', name: 'Mai Duc Khang' }, { number: '7', name: 'Tournoux Syan' }] }];
  const m = matchPlayers(['Vohmann Jaiden', 'Mai Khang', 'Tournoux - Aladinian Syan'], r);
  assert.deepEqual(m.players.map((p) => p.number), ['5', '6', '7']);
  assert.deepEqual(m.unmatched, []);
  // Two players it could be: no match.
  const two = [{ name: 'S', players: [{ number: '1', name: 'Vohmann Jaiden Stevens' }, { number: '2', name: 'Vohmann Jaiden Paul' }] }];
  assert.deepEqual(matchPlayers(['Vohmann Jaiden'], two).unmatched, ['Vohmann Jaiden']);
  // A different first name: no match.
  assert.deepEqual(matchPlayers(['Vohmann Kai'], r).unmatched, ['Vohmann Kai']);
});

test('matching never guesses between two possible players', () => {
  // Two roster players fit "Leidinger F…"? No: Max and Fritz differ. But two planned names that fit
  // the same roster player both stay unmatched.
  const r = [{ name: 'S', players: [{ number: '1', name: 'Leidinger Fritz' }, { number: '2', name: 'Leidinger Fiona' }] }];
  assert.deepEqual(matchPlayers(['Leidinger F.'], r).unmatched, ['Leidinger F.']);
  const r2 = [{ name: 'S', players: [{ number: '1', name: 'Hirt Baptist' }] }];
  assert.deepEqual(matchPlayers(['Hirt Bappi', 'Hirt Ben'], r2).unmatched, ['Hirt Bappi', 'Hirt Ben']);
  assert.deepEqual(matchPlayers(['Hirt Bappi'], []), { roster: null, players: [{ number: '', name: 'Hirt Bappi' }], unmatched: ['Hirt Bappi'] });
});
