// End-to-end browser test of the team dashboard (Playwright, phone emulation, mocked sheet script).
// Opens a dashboard link, then every tab, a game, a hitter, a pitcher and the help page, and
// fails on any page error. Data: a real game from the scoresheet skill's example
// (tests/fixtures/example-game-pbp.json, made by scoresheet.py), twice (two dates), with pitches
// and plate appearances the app would have recorded for its first innings, and a live BP session.
// Run: python3 -m http.server 8765 & node tests/e2e-dashboard.cjs /tmp/shots
const { chromium, devices } = require('playwright');
const assert = require('assert');
const path = require('path');
const OUT = process.argv[2];

const pbpRows = require('./fixtures/example-game-pbp.json');
const PBP_HEAD = pbpRows[0];
const tab = (cols, objs) => ({ cols, rows: objs.map((o) => cols.map((c) => o[c] ?? '')) });

function data() {
  const g1 = pbpRows.slice(1).map((r) => Object.fromEntries(PBP_HEAD.map((h, i) => [h, r[i]])));
  const G1 = g1[0].game_id;
  const G2 = '2026-05-02- FLAMINGOS GAME 1';
  const g2 = g1.map((e) => ({ ...e, game_id: G2, date: '2026-05-02' }));
  const pitches = [];
  const pas = [];
  const types = ['FB', 'CB'];
  for (const [game, events] of [[G1, g1], [G2, g2]]) {
    let pa = 0;
    for (const e of events.filter((x) => Number(x.is_pa) === 1 && Number(x.inning) <= 3)) {
      pa += 1;
      const n = 1 + (pa % 4);
      for (let i = 0; i < n; i++) {
        const last = i === n - 1;
        const action = last ? (e.event_code === 'K' ? 'SWING' : e.event_code === 'BB' ? 'TAKE' : 'IN_PLAY') : ['TAKE', 'FOUL', 'SWING'][i % 3];
        const zone = action === 'TAKE' && e.event_code === 'BB' ? 'OUT' : ['IN', 'OUT'][(pa + i) % 2];
        const result = { TAKE: zone === 'IN' ? 'called_strike' : 'ball', SWING: 'swinging_strike', FOUL: 'foul', IN_PLAY: 'in_play' }[action];
        pitches.push({ game_id: game, inning: e.inning, half: e.half, batting_team: e.batting_team, pitching_team: e.fielding_team,
          pa_number: pa, pitch_number: pitches.length + 1, pitch_in_pa: i + 1, batter: e.batter, pitcher: e.pitcher,
          balls_before: 0, strikes_before: Math.min(i, 2), pitch_type: types[(pa + i) % 2], zone, action, result,
          pa_end: last ? 'x' : '', session_type: 'game', recorded_at: `${e.date}T18:${String(10 + (pa % 50)).padStart(2, '0')}:00.000Z`,
          pitcher_pitch_count: pitches.length + 1, speed_mph: 60 + ((pa * 7 + i) % 15) });
      }
      pas.push({ game_id: game, inning: e.inning, half: e.half, batting_team: e.batting_team, pitching_team: e.fielding_team,
        pa_number: pa, batter: e.batter, pitcher: e.pitcher, pitches: n, result: e.event_code, result_label: e.event_desc,
        category: '', batted_ball: '', fielder: '', session_type: 'game', recorded_at: '' });
    }
  }
  // A live BP session: one team's pitchers against its own hitters.
  const BP = '2026-05-05 BP';
  for (let i = 0; i < 6; i++) {
    pitches.push({ game_id: BP, batting_team: 'Berlin Skylarks', pitching_team: 'Berlin Skylarks', pa_number: 1 + Math.floor(i / 2),
      pitch_in_pa: 1 + (i % 2), pitch_number: i + 1, batter: g1[i].batter, pitcher: 'Our P', balls_before: 0, strikes_before: i % 2,
      pitch_type: 'FB', zone: 'IN', action: 'TAKE', result: 'called_strike', session_type: 'bp' });
  }
  const DASH_PITCH = ['game_id', 'inning', 'half', 'batting_team', 'pitching_team', 'pa_number', 'pitch_number', 'pitch_in_pa', 'batter',
    'pitcher', 'balls_before', 'strikes_before', 'pitch_type', 'zone', 'action', 'result', 'pa_end', 'session_type', 'recorded_at',
    'pitcher_pitch_count', 'speed_mph'];
  const DASH_PA = ['game_id', 'inning', 'half', 'batting_team', 'pitching_team', 'pa_number', 'batter', 'pitcher', 'pitches', 'result',
    'result_label', 'category', 'batted_ball', 'fielder', 'session_type', 'recorded_at'];
  return {
    pitches: tab(DASH_PITCH, pitches),
    pas: tab(DASH_PA, pas),
    pbp: tab(PBP_HEAD, [...g1, ...g2]),
    videoTimes: tab(['game_id', 'event_seq', 'event_code', 'batter', 'seconds'], [{ game_id: G1, event_seq: 1, event_code: 'K', batter: g1[0].batter, seconds: 120 }]),
    videos: { [G1]: 'https://www.youtube.com/watch?v=VAInWKzHcfA' },
    videoStarts: {},
    scoresheets: {},
  };
}

(async () => {
  const { buildViewerLink } = await import(path.join(__dirname, '..', 'js', 'connect.js'));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 14'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  // Nothing from other hosts in this test (YouTube's player script is simply not there).
  await ctx.route(/^https:\/\/(?!script\.google\.com)/, (route) => route.abort());
  let reads = 0;
  const body = JSON.stringify({ ok: true, version: 24, at: new Date().toISOString(), hash: 'h1', ms: {}, ...data() });
  await ctx.route('https://script.google.com/**', async (route) => {
    const req = JSON.parse(route.request().postData() || '{}');
    if (req.action === 'dashboard') {
      assert.equal(req.key, 'viewer-key-0123456789abcdef');
      reads += 1;
      return route.fulfill({ status: 200, contentType: 'application/json', body: req.have === 'h1' ? JSON.stringify({ ok: true, version: 24, hash: 'h1', unchanged: true }) : body });
    }
    if (req.action === 'liveState') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, version: 24, live: null }) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'unexpected' }) });
  });

  const link = buildViewerLink('http://localhost:8765/dashboard/', { url: 'https://script.google.com/macros/s/AKfycbTEST0123456789abcdefghij/exec', key: 'viewer-key-0123456789abcdef' });
  await page.goto(link);
  await page.waitForSelector('text=Open the team dashboard?');
  await page.click('button:has-text("Open")');
  const hasText = (s) => page.waitForFunction((x) => document.body.innerText.includes(x), s, { timeout: 15000 });
  await hasText('FLAMINGOS');
  assert.ok(reads >= 1, 'the dashboard read the sheet');
  // The key is kept on the device and taken out of the address.
  assert.ok(!page.url().includes('viewer-key'), page.url());
  await page.screenshot({ path: `${OUT}/d1-games.png` });

  const shot = async (hash, name, text) => {
    await page.evaluate((h) => { location.hash = h; }, hash);
    if (text) await hasText(text);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  };
  await shot('tab=games&game=2026-04-11-+%40+FLAMINGOS+GAME+2', 'd2-game', 'Strikeout');
  await shot('tab=games&s=bp', 'd3-bp');
  await shot('tab=hitters', 'd4-hitters');
  await shot('tab=hitters&team=Berlin+Skylarks&hitter=Tournoux+Syan', 'd5-hitter');
  await shot('tab=pitchers', 'd6-pitchers');
  await shot('tab=pitchers&team=Berlin+Flamingos&pitcher=Kurzawa+Rodriguez+Patrich+Crichy', 'd7-pitcher');
  await shot('tab=leaders', 'd8-leaders');
  await shot('tab=help', 'd9-help', 'Where the numbers come from');

  // A second visit shows the copy kept on the device and asks the sheet only whether it changed.
  const before = reads;
  await page.reload();
  await hasText('Where the numbers come from');
  await page.waitForFunction(() => true);
  await page.waitForTimeout(800);
  assert.equal(reads, before + 1, 'read the sheet again once');
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('E2E DASHBOARD OK');
})().catch((e) => { console.error(e); process.exit(1); });
