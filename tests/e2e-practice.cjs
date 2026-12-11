// End-to-end browser test of the practice planner (Playwright, phone emulation, mocked club app).
// Logs in, loads a practice's attendance, checks the plan and the hand-over link to the app's
// live BP setup, and that the planner only ever reads from the club app (and says who it is).
// Run: python3 -m http.server 8765 & node tests/e2e-practice.cjs /tmp/shots
const { chromium, devices } = require('playwright');
const assert = require('assert');
const path = require('path');
const OUT = process.argv[2];

const user = (id, first, last, position) => ({ id, first_name: first, last_name: last, display_name: '', position });
const players = [
  user('u1', 'Ann', 'Pitcher', ['1']), user('u2', 'Ben', 'Thrower', ['1', '7']), user('u3', 'Cy', 'Catcher', ['2']),
  ...['Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ida'].map((n, i) => user(`h${i}`, n, 'Hitter', [String(4 + (i % 6))])),
];

(async () => {
  const { parseBpHandoff } = await import(path.join(__dirname, '..', 'js', 'handoff.js'));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 14'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const calls = [];
  await ctx.route('https://app.berlinskylarks.de/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    calls.push({ method: req.method(), path: url.pathname, client: req.headers()['x-client'] });
    const ok = (body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' } });
    if (url.pathname.endsWith('/auth-with-password') || url.pathname.endsWith('/auth-refresh')) {
      return ok({ token: 'aaa.bbb.ccc', record: { first_name: 'Coach', last_name: 'K' } });
    }
    if (url.pathname.endsWith('/events/records')) {
      return ok({ items: [{ id: 'ev1', title: 'Training', starttime: '2026-12-15 17:30:00.000Z', team: 't1', additional_teams: [], expand: { team: { name: 'Team 1' } } }] });
    }
    if (url.pathname.endsWith('/participations/records')) {
      return ok({ items: players.map((u) => ({ state: 'in', comment: '', expand: { user: u } })) });
    }
    if (url.pathname.endsWith('/users/records')) return ok({ items: [] });
    return route.fulfill({ status: 404, body: '{}' });
  });

  await page.goto('http://localhost:8765/practice/');
  await page.waitForSelector('#login:not([hidden])');
  await page.fill('#email', 'coach@example.com');
  await page.fill('#pw', 'secret');
  await page.click('#pwform button[type=submit]');
  await page.waitForSelector('#planner:not([hidden])');
  await page.waitForFunction(() => document.querySelectorAll('#board .chip').length === 9);
  await page.screenshot({ path: `${OUT}/p1-board.png`, fullPage: true });

  // Pitchers and the catcher start in their columns, from their club-app profiles.
  const column = (z) => page.$$eval(`.z-${z} .chip .nm`, (els) => els.map((e) => e.firstChild.textContent));
  assert.deepEqual(await column('pitch'), ['Pitcher Ann', 'Thrower Ben']);
  assert.deepEqual(await column('catch'), ['Catcher Cy']);
  assert.equal((await column('hit')).length, 6);
  assert.ok(await page.$$eval('#rounds li', (els) => els.length) > 0, 'a plan, round by round');

  // The hand-over link fills the app's live BP setup with these players.
  const href = await page.getAttribute('#rec', 'href');
  const plan = parseBpHandoff(new URL(href, 'http://localhost:8765/practice/').hash);
  assert.ok(plan, `a valid hand-over link: ${href}`);
  await page.click('#rec');
  await page.waitForSelector('text=Live BP');
  await page.screenshot({ path: `${OUT}/p2-app-bp-setup.png` });

  // Read only, and always with its name (CLAUDE.md): only the two login calls are POSTs.
  assert.ok(calls.length >= 4);
  for (const c of calls.filter((x) => x.method !== 'OPTIONS')) {
    assert.equal(c.client, 'skylarks-practice-planner/0.1', `${c.method} ${c.path}`);
    if (c.method !== 'GET') assert.match(c.path, /\/auth-(with-password|refresh)$/, `${c.method} ${c.path}`);
  }
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('E2E PRACTICE OK');
})().catch((e) => { console.error(e); process.exit(1); });
