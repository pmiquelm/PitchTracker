// The dashboard's "How the numbers work" page (dashboard/help.js).
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { helpSections, wpExamples } from '../dashboard/help.js';
import { PRIOR_CHANCES } from '../dashboard/adjust.js';
import { INNINGS, rates, model } from '../dashboard/winprob.js';

test('sections are well formed, with unique ids', () => {
  const sections = helpSections({ priorChances: PRIOR_CHANCES, innings: INNINGS });
  const ids = sections.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of sections) {
    assert.match(s.id, /^help-[a-z]+$/);
    assert.ok(s.title && s.blocks.length);
    for (const b of s.blocks) assert.ok(b.p || b.h || b.example || b.key || ['re', 'rates'].includes(b.model)
      || (b.table && b.table.rows.every((r) => r.length === b.table.head.length)) || (b.dl && b.dl.every((d) => d.length === 2 && d[0] && d[1])), JSON.stringify(b));
  }
  // Every help link in the dashboard's code points at one of these.
  const code = ['dash.js', ...readdirSync(new URL('../dashboard/ui/', import.meta.url)).map((f) => `ui/${f}`)]
    .map((f) => readFileSync(new URL(`../dashboard/${f}`, import.meta.url), 'utf8')).join('\n');
  const linked = [...code.matchAll(/(?:helpLink|openHelp)\('(help-[a-z-]+)'/g)].map((m) => m[1]);
  assert.ok(linked.length >= 2, 'help links found');
  for (const id of linked) assert.ok(ids.includes(id), id);
});

test('numbers that can change come from the code', () => {
  const text = JSON.stringify(helpSections({ priorChances: PRIOR_CHANCES, innings: INNINGS }));
  assert.ok(text.includes(`${PRIOR_CHANCES} chances at their team`));
  assert.ok(text.includes(`${INNINGS} innings`));
});

test('worked win probability examples come from the model, and make sense', () => {
  const fit = model(rates([], [])); // no games yet: the typical rates
  const ex = wpExamples(fit, 0.04);
  const pct = (s) => Number(s.replace('%', ''));
  const num = (s) => Number(s.replace('−', '-').replace('+', ''));
  assert.equal(ex.chances[0][1], '50%'); // both teams the same to the model
  const chance = Object.fromEntries(ex.chances.map(([k, v]) => [k, pct(v)]));
  assert.ok(chance['Home team up 5–2, start of the top of the 7th'] > chance['Home team up 3–2, start of the top of the 7th']);
  assert.ok(chance['Tied, bottom of the 7th, runner on 3rd, one out'] > chance['Tied, bottom of the 7th, nobody on, no outs']);
  const re = Object.fromEntries(ex.reRows.map(([k, v]) => [k, num(v)]));
  assert.ok(re['Bases loaded, no outs'] > re['Nobody on, no outs'] && re['Nobody on, no outs'] > re['Nobody on, two outs']);
  // The late go-ahead homer matters more than an early one, which matters more than one in a blowout.
  assert.ok(num(ex.wpa.late) > num(ex.wpa.early) && num(ex.wpa.early) > num(ex.wpa.blow) && num(ex.wpa.blow) >= 0);
  const lev = ex.leverage.map(([, v]) => Number(v));
  assert.ok(lev[3] > lev[0] && lev[0] > lev[4]);
  assert.ok(num(ex.re24.single) > 0 && num(ex.re24.k) < 0);
  assert.ok(num(ex.error.wpa) > 0 && num(ex.error.wpaClean) < 0 && num(ex.error.charged) > 0);
  // Every example is in the page's text.
  const text = JSON.stringify(helpSections({ priorChances: PRIOR_CHANCES, innings: INNINGS, fit, avgSwing: 0.04 }));
  for (const v of [ex.wpa.late, ex.error.charged, ex.re24.k]) assert.ok(text.includes(v));
  assert.equal(wpExamples(null), null);
});
