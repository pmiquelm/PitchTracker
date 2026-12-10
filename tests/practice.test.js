// The practice planner: rotations (practice/plan.js) and the club-app attendance (practice/club.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, clock } from '../practice/plan.js';
import { rolesOf, cleanToken, rosterFrom, defaultZones, mergeZones, clubClient, eventLabel, CLIENT_ID } from '../practice/club.js';

const names = (pre, n) => Array.from({ length: n }, (_, i) => pre + (i + 1));
const liveCount = (pl, id) => pl.rounds.filter((r) => r.live.includes(id)).length;
const facedBy = (pl, id) => pl.rounds.filter((r) => r.live.includes(id)).map((r) => r.p);

function checkBasics(pl) {
  for (const r of pl.rounds) {
    assert.ok(!r.live.includes(r.p) && !r.live.includes(r.c), 'nobody hits live while on duty');
    assert.ok(!r.cage.includes(r.p) && !r.cage.includes(r.c), 'nobody is in the cage while on duty');
    const all = [...r.live, ...r.cage, r.p, r.c].filter(Boolean);
    assert.equal(new Set(all).size, all.length, 'everyone has one job per round');
    assert.equal(all.length, pl.all.length);
  }
}
// Each person's duty rounds are one unbroken stretch.
function checkStretches(pl, ids) {
  for (const id of ids) for (const f of ['p', 'c']) {
    const rs = pl.duty.map((d, r) => (d[f] === id ? r : -1)).filter((r) => r >= 0);
    if (rs.length) assert.equal(rs.at(-1) - rs[0] + 1, rs.length, `${id} works in one go`);
  }
}

test('one time through: everyone hits live once, groups take turns', () => {
  const z = { pitch: names('P', 3), catch: names('C', 2), hit: names('H', 7) };
  const pl = plan(z, { groups: 'auto', cycles: 1, face: 1 });
  assert.equal(pl.G, 3);
  assert.equal(pl.rounds.length, 3);
  checkBasics(pl);
  checkStretches(pl, [...z.pitch, ...z.catch]);
  for (const id of pl.all) assert.equal(liveCount(pl, id), 1, id);
  assert.deepEqual(pl.rounds.map((r) => r.g), [0, 1, 2]);
});

test('2 pitchers, 2 catchers, 8 hitters, face 2 pitchers: every hitter faces both', () => {
  const z = { pitch: ['P1', 'P2'], catch: ['C1', 'C2'], hit: names('H', 8) };
  const pl = plan(z, { groups: 'auto', cycles: 1, face: 2 });
  assert.equal(pl.L, 2);
  checkBasics(pl);
  checkStretches(pl, ['P1', 'P2', 'C1', 'C2']);
  for (const id of pl.all) assert.equal(liveCount(pl, id), 2, id);
  for (const h of z.hit) assert.equal(new Set(facedBy(pl, h)).size, 2, h);
  assert.deepEqual(pl.groups.map((g) => g.length), [4, 4]);
  assert.ok(pl.rounds.every((r) => r.live.length === 6));
  assert.deepEqual([pl.short, pl.few, pl.rep], [[], [], []]);
});

test('3 pitchers, 3 times through: each hitter faces each pitcher once', () => {
  const z = { pitch: names('P', 3), catch: names('C', 2), hit: names('H', 7) };
  const pl = plan(z, { groups: 'auto', cycles: 3, face: 2 });
  checkBasics(pl);
  for (const h of z.hit) assert.equal(new Set(facedBy(pl, h)).size, 3, h);
  for (const id of pl.all) assert.equal(liveCount(pl, id), 3, id);
});

test('pitchers faced: each hitter faces that many different pitchers, with times through raised to match', () => {
  for (const [np, k] of [[3, 3], [4, 3], [4, 4]]) {
    const z = { pitch: names('P', np), catch: names('C', 2), hit: names('H', 8) };
    const pl = plan(z, { groups: 'auto', cycles: 1, face: k });
    assert.equal(pl.L, k);
    checkBasics(pl);
    checkStretches(pl, [...z.pitch, ...z.catch]);
    for (const h of z.hit) assert.ok(new Set(facedBy(pl, h)).size >= k, `${h} ${np}p k=${k}`);
    assert.deepEqual(pl.few, []);
  }
  assert.equal(plan({ pitch: ['P1'], catch: [], hit: ['H1'] }, { groups: 2, cycles: 1, two: true }).L, 2, 'old saved settings still work');
});

test('hitter groups keep infielders and outfielders apart as far as the numbers allow', () => {
  const H = ['O1', 'I1', 'U1', 'O2', 'I2', 'U2', 'I3', 'O3'];
  const sides = { I1: 'if', I2: 'if', I3: 'if', O1: 'of', O2: 'of', O3: 'of' };
  const pl = plan({ pitch: ['P1', 'P2'], catch: ['C1'], hit: H }, { groups: 2, cycles: 1 }, sides);
  const bySide = (g) => g.map((id) => (sides[id] || '?')[0]).join('');
  assert.deepEqual(pl.groups.map(bySide).sort(), ['?ooo', 'iii?'].sort());
  const three = plan({ pitch: ['P1'], catch: [], hit: H }, { groups: 3, cycles: 1 }, sides);
  assert.deepEqual(three.groups.map((g) => g.length).sort(), [2, 3, 3]);
  assert.ok(three.groups.every((g) => !(g.some((id) => sides[id] === 'if') && g.some((id) => sides[id] === 'of'))), 'no group mixes them');
  // Without positions the groups are runs of the board order.
  assert.deepEqual(plan({ pitch: [], catch: [], hit: ['A', 'B', 'C', 'D'] }, { groups: 2, cycles: 1 }).groups.flat().sort(), ['A', 'B', 'C', 'D']);
});

test('an infield pitcher throws to outfielders and hits with infielders', () => {
  const H = ['I1', 'I2', 'I3', 'O1', 'O2', 'O3'];
  const sides = { I1: 'if', I2: 'if', I3: 'if', O1: 'of', O2: 'of', O3: 'of', PI: 'if', PO: 'of', CI: 'if' };
  const pl = plan({ pitch: ['PI', 'PO'], catch: ['CI'], hit: H }, { groups: 2, cycles: 1 }, sides);
  checkBasics(pl);
  for (const r of pl.rounds) assert.ok(pl.gside[r.g] && sides[r.p] !== pl.gside[r.g], `round ${r.n}: ${r.p} pitches to the ${pl.gside[r.g]} group`);
  for (const f of pl.floaters) for (const r of f.rounds) assert.equal(pl.gside[pl.rounds[r].g], sides[f.id], `${f.id} hits with own side`);
  // Facing different pitchers comes first: twice through with 2 pitchers, each group faces both.
  const two = plan({ pitch: ['PI', 'PO'], catch: ['CI'], hit: H }, { groups: 2, cycles: 2 }, sides);
  assert.deepEqual(two.mix, [2, 2]);
  // 3 groups, 3 pitchers: no pitcher throws to his own side's group.
  const s3 = { ...sides, I4: 'if', O4: 'of', PU: '' };
  const three = plan({ pitch: ['PI', 'PO', 'PU'], catch: ['CI'], hit: [...H, 'I4', 'O4', 'U1', 'U2'] }, { groups: 3, cycles: 1 }, s3);
  for (const r of three.rounds) assert.ok(!s3[r.p] || s3[r.p] !== three.gside[r.g], `${r.p} vs ${three.gside[r.g]}`);
  // With nobody's side known, the plan is the same as before.
  const z = { pitch: ['P1', 'P2'], catch: ['C1', 'C2'], hit: names('H', 8) };
  assert.deepEqual(plan(z, { groups: 'auto', cycles: 2 }, {}).rounds, plan(z, { groups: 'auto', cycles: 2 }).rounds);
});

test('rolesOf: pitcher, catcher, the side of the first field position, and every side they play', () => {
  assert.deepEqual(rolesOf({ position: ['1', '3'] }), { p: true, c: false, side: 'if', fields: ['if'] });
  assert.deepEqual(rolesOf({ position: ['1', '2', '10'] }), { p: true, c: true, side: 'of', fields: ['of'] });
  assert.deepEqual(rolesOf({ position: ['6', '8'] }), { p: false, c: false, side: 'if', fields: ['if', 'of'] });
  assert.deepEqual(rolesOf({ position: ['12'] }), { p: false, c: false, side: '', fields: [] });
  assert.deepEqual(rolesOf({}), { p: false, c: false, side: '', fields: [] });
});

test('a pitcher avoids hitting live right before his turn when he can', () => {
  for (const groups of [2, 3, 4]) for (const cycles of [1, 2]) {
    const z = { pitch: names('P', 3), catch: names('C', 2), hit: names('H', 7) };
    const pl = plan(z, { groups, cycles, face: 1 });
    for (const f of pl.floaters.filter((x) => x.id.startsWith('P'))) {
      const first = pl.duty.findIndex((d) => d.p === f.id);
      if (first <= 0) continue;
      const free = pl.duty.map((d, r) => (d.p !== f.id && d.c !== f.id ? r : -1)).filter((r) => r >= 0);
      const others = free.filter((r) => r !== first - 1);
      if (others.length >= f.rounds.length) assert.ok(!f.rounds.includes(first - 1), `${f.id} ${groups}x${cycles}`);
    }
  }
});

test('same input, same plan; a lone catcher on duty every round is flagged', () => {
  const z = { pitch: names('P', 4), catch: ['C1'], hit: names('H', 9) };
  const a = plan(z, { groups: 6, cycles: 3, face: 2 }), b = plan(z, { groups: 6, cycles: 3, face: 2 });
  assert.deepEqual(a.rounds, b.rounds);
  assert.deepEqual(a.short.map((f) => f.id), ['C1']);
});

test('no pitchers means a coach throws; empty board gives empty rounds', () => {
  const pl = plan({ pitch: [], catch: [], hit: ['A', 'B'] }, { groups: 'auto', cycles: 1 });
  assert.equal(pl.G, 3);
  assert.ok(pl.rounds.every((r) => r.p === null));
  const e = plan({ pitch: [], catch: [], hit: [] }, { groups: 2, cycles: 1 });
  assert.ok(e.rounds.every((r) => !r.live.length));
});

test('clock', () => {
  assert.equal(clock('17:30', 12, 0), '17:30');
  assert.equal(clock('17:30', 12, 3), '18:06');
  assert.equal(clock('23:50', 15, 1), '00:05');
});

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6IngifQ.c2lnbmF0dXJl';
test('cleanToken accepts the usual ways of pasting it, and nothing else', () => {
  assert.equal(cleanToken(JWT), JWT);
  assert.equal(cleanToken(` "Bearer ${JWT}" `), JWT);
  assert.equal(cleanToken(JSON.stringify({ token: JWT, record: { id: 'x' } })), JWT);
  assert.equal(cleanToken('hello'), '');
  assert.equal(cleanToken('{"token": 1'), '');
  assert.equal(cleanToken(`${JWT}"><script>`), '');
});

const user = (id, last, first, position = []) => ({ id, last_name: last, first_name: first, position });
const roster = rosterFrom([
  { state: 'in', comment: ' late ', expand: { user: user('u1', 'Granowski', 'Henri', ['1']) } },
  { state: 'in', expand: { user: user('u2', 'Perez', 'Aslay', ['2', '3']) } },
  { state: 'in', expand: { user: user('u3', 'Hirt', 'Baptist') } },
  { state: 'maybe', expand: { user: user('u4', 'Mai', 'Duc') } },
  { state: 'out', expand: { user: user('u5', 'Mannel', 'Julius', ['1']) } },
  { state: 'in', expand: {} },
], [user('u3', 'Hirt', 'Baptist'), user('u6', 'Radicke', 'Jonas')]);

test('rosterFrom: answers plus members who have not answered, sorted by name', () => {
  assert.deepEqual(roster.map((p) => [p.id, p.name, p.state]), [
    ['u1', 'Granowski Henri', 'in'], ['u3', 'Hirt Baptist', 'in'], ['u4', 'Mai Duc', 'maybe'],
    ['u5', 'Mannel Julius', 'out'], ['u2', 'Perez Aslay', 'in'], ['u6', 'Radicke Jonas', ''],
  ]);
  assert.equal(roster[0].comment, 'late');
  assert.deepEqual([roster[0].p, roster[4].c, roster[1].p], [true, true, false]);
});

test('defaultZones: coming by position, maybe apart, out and no answer not here', () => {
  assert.deepEqual(defaultZones(roster), { pitch: ['u1'], catch: ['u2'], hit: ['u3'], maybe: ['u4'], out: ['u5', 'u6'] });
});

test('mergeZones keeps the coach\'s board unless an answer changed', () => {
  const saved = {
    zones: { pitch: ['u3', 'u1'], catch: [], hit: ['u2', 'x1', 'u4'], maybe: [], out: ['u5', 'u6'] },
    states: { u1: 'in', u2: 'in', u3: 'in', u4: 'maybe', u5: 'out', u6: '' },
    extra: { x1: 'Guest' },
  };
  assert.deepEqual(mergeZones(roster, saved), { pitch: ['u3', 'u1'], catch: [], hit: ['u2', 'x1', 'u4'], maybe: [], out: ['u5', 'u6'] });
  // u4 now says out, u6 now says in, u7 is new: those follow their answers.
  const fresh = roster.map((p) => (p.id === 'u4' ? { ...p, state: 'out' } : p.id === 'u6' ? { ...p, state: 'in' } : p));
  fresh.push({ id: 'u7', name: 'Zz', state: 'in', p: false, c: true, comment: '' });
  assert.deepEqual(mergeZones(fresh, saved), { pitch: ['u3', 'u1'], catch: ['u7'], hit: ['u2', 'x1', 'u6'], maybe: [], out: ['u5', 'u4'] });
  assert.deepEqual(mergeZones(roster, null), defaultZones(roster));
});

test('clubClient: read-only calls with the token and the identifying header', async () => {
  const calls = [];
  const fake = async (url, opt) => {
    calls.push({ url: new URL(url), opt });
    const u = new URL(url);
    const body = u.pathname.endsWith('/participations/records') ? { items: [{ state: 'in', expand: { user: user('u1', 'A', 'B') } }] }
      : u.pathname.endsWith('/users/records') ? { items: [user('u2', 'C', 'D')] } : { items: [] };
    return { ok: true, status: 200, json: async () => body };
  };
  const c = clubClient(JWT, fake);
  const r = await c.attendance({ id: 'ev1"x', team: 't1', additional_teams: ['t2'] });
  assert.deepEqual(r.map((p) => p.id), ['u1', 'u2']);
  for (const { url, opt } of calls) {
    assert.equal(url.origin, 'https://app.berlinskylarks.de');
    assert.equal(opt.method, 'GET');
    assert.equal(opt.headers.Authorization, JWT);
    assert.equal(opt.headers['X-Client'], CLIENT_ID);
    assert.equal(opt.credentials, 'omit');
  }
  assert.equal(calls[0].url.searchParams.get('filter'), 'event = "ev1x"');
  assert.equal(calls[1].url.searchParams.get('filter'), 'teams ?~ "t1" || teams ?~ "t2"');
  await c.events();
  assert.match(calls[2].url.searchParams.get('filter'), /type = "practice"/);
});

test('clubClient: a refused login is a 401 ClubError', async () => {
  const c = clubClient(JWT, async () => ({ ok: false, status: 401, json: async () => ({ message: 'x' }) }));
  await assert.rejects(c.refresh(), (e) => e.status === 401);
  const off = clubClient(JWT, async () => { throw new TypeError('offline'); });
  await assert.rejects(off.events(), (e) => e.status === 0);
});

test('eventLabel is in Berlin time', () => {
  assert.equal(eventLabel({ starttime: '2026-12-08 18:30:00.000Z', title: 'Training', expand: { team: { name: 'Team 1' } } }), 'Tue 8 Dec · 19:30 · Training (Team 1)');
});
