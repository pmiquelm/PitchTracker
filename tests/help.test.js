// The dashboard's "How the numbers work" page (dashboard/help.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { helpSections } from '../dashboard/help.js';
import { PRIOR_CHANCES } from '../dashboard/adjust.js';
import { INNINGS } from '../dashboard/winprob.js';

test('sections are well formed, with unique ids', () => {
  const sections = helpSections({ priorChances: PRIOR_CHANCES, innings: INNINGS });
  const ids = sections.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of sections) {
    assert.match(s.id, /^help-[a-z]+$/);
    assert.ok(s.title && s.blocks.length);
    for (const b of s.blocks) assert.ok(b.p || b.h || b.example || b.key || (b.dl && b.dl.every((d) => d.length === 2 && d[0] && d[1])), JSON.stringify(b));
  }
  // The help links in dash.js point at these.
  for (const id of ['help-wp', 'help-adjusted']) assert.ok(ids.includes(id));
});

test('numbers that can change come from the code', () => {
  const text = JSON.stringify(helpSections({ priorChances: PRIOR_CHANCES, innings: INNINGS }));
  assert.ok(text.includes(`${PRIOR_CHANCES} chances at their team`));
  assert.ok(text.includes(`${INNINGS} innings`));
});
