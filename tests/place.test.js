// Links to a page of the team dashboard (dashboard/place.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { placeFromHash, placeToHash, ALL_TEAMS } from '../dashboard/place.js';
import { isSetupLinkHash, isViewerLinkHash, decodeViewerLink } from '../js/connect.js';
import { helpSections } from '../dashboard/help.js';

const round = (pl) => placeFromHash(`#${placeToHash(pl)}`);

test('every kind of page goes there and back', () => {
  const places = [
    { tab: 'games', session: 'game', game: '2026-04-11- @ FLAMINGOS GAME 2' },
    { tab: 'games', session: 'all', game: '2026-05-01 BP', play: 12 },
    { tab: 'games', session: 'game', game: 'G', play: 0 },
    { tab: 'hitters', session: 'game', team: 'Skylarks', person: 'Leidinger Max' },
    { tab: 'hitters', session: 'bp', team: 'Skylarks' },
    { tab: 'pitchers', session: 'all', team: 'Bad Homburg Hornets & Co.', person: "O'Neil, J. #22 / ä" },
    { tab: 'leaders', session: 'game', team: ALL_TEAMS },
    { tab: 'leaders', session: 'game', team: 'Skylarks' },
    { tab: 'help', section: 'help-wp' },
    { tab: 'help' },
    { tab: 'hitters', session: 'game' },
  ];
  for (const pl of places) assert.deepEqual(round(pl), pl, JSON.stringify(pl));
});

test('only what the tab uses goes in, and the defaults stay out', () => {
  assert.equal(placeToHash({ tab: 'games', session: 'game', game: 'G', team: 'X', person: 'Y', section: 'help-wp' }), 'tab=games&game=G');
  assert.equal(placeToHash({ tab: 'help', session: 'bp', section: 'help-wp' }), 'tab=help&sec=help-wp');
  assert.equal(placeToHash({ tab: 'pitchers', session: 'bp', team: 'Sky larks', person: 'Ace' }), 'tab=pitchers&s=bp&team=Sky+larks&pitcher=Ace');
  // A player without a team can't be found: neither goes in.
  assert.equal(placeToHash({ tab: 'hitters', person: 'Max' }), 'tab=hitters');
  // A play without its game means nothing.
  assert.equal(placeToHash({ tab: 'games', play: 3 }), 'tab=games');
  assert.equal(placeToHash({ tab: 'nowhere' }), '');
  assert.equal(placeToHash(null), '');
});

test('never taken for a dashboard or setup link, and never one of them', () => {
  const hashes = [
    placeToHash({ tab: 'hitters', session: 'bp', team: 'v=', person: 'c=x&view=y' }),
    placeToHash({ tab: 'games', game: 'connect=1&v=abc.def', play: 1 }),
    placeToHash({ tab: 'leaders', team: 'view=' }),
  ];
  for (const h of hashes) {
    assert.ok(!isViewerLinkHash(`#${h}`), h);
    assert.ok(!isSetupLinkHash(`#${h}`), h);
    assert.equal(decodeViewerLink(`https://x.github.io/PitchTracker/dashboard/#${h}`), null, h);
  }
  // And the other way round: a dashboard link is not a place.
  assert.equal(placeFromHash('#v=AKfycbTestDeployment0123456789_abcdefghij.viewer-key-0123456789abcdef'), null);
  assert.equal(placeFromHash('#c=abc'), null);
  assert.equal(placeFromHash(''), null);
  assert.equal(placeFromHash('#'), null);
});

test('what does not fit is left out, never trusted', () => {
  assert.equal(placeFromHash('#tab=admin'), null);
  assert.deepEqual(placeFromHash('#tab=games&s=everything&game=G&play=-1'), { tab: 'games', session: 'game', game: 'G' });
  assert.deepEqual(placeFromHash('#tab=games&game=G&play=1.5'), { tab: 'games', session: 'game', game: 'G' });
  assert.deepEqual(placeFromHash('#tab=games&play=4'), { tab: 'games', session: 'game' });
  assert.deepEqual(placeFromHash('#tab=help&sec=<img>'), { tab: 'help' });
  assert.deepEqual(placeFromHash('#tab=help&sec=help-wp&s=bp'), { tab: 'help', section: 'help-wp' });
  assert.deepEqual(placeFromHash(`#tab=hitters&team=${'x'.repeat(201)}&hitter=Max`), { tab: 'hitters', session: 'game' });
  assert.deepEqual(placeFromHash('#tab=hitters&team=Sky&hitter=%00Max'), { tab: 'hitters', session: 'game', team: 'Sky' });
  assert.deepEqual(placeFromHash('#tab=hitters&team=+++&hitter=Max'), { tab: 'hitters', session: 'game' });
  assert.equal(placeFromHash(`#tab=games&game=${'g'.repeat(1001)}`), null);
  // The other tab's player name is not this tab's.
  assert.deepEqual(placeFromHash('#tab=pitchers&team=Sky&hitter=Max'), { tab: 'pitchers', session: 'game', team: 'Sky' });
});

test('every help section can be linked to', () => {
  for (const sec of helpSections({ priorChances: 20, innings: 7 })) {
    assert.deepEqual(round({ tab: 'help', section: sec.id }), { tab: 'help', section: sec.id });
  }
});
