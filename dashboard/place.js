// Where the dashboard is, written in the #fragment of its address, so a page can be shared:
//   #tab=hitters&team=Skylarks&hitter=Leidinger+Max
//   #tab=games&game=2026-04-11-…&play=4        (play: the play's number in that game)
//   #tab=pitchers&s=bp&team=Skylarks           (s: the sessions shown, when not just games)
//   #tab=leaders&team=*                        (* = all teams)
//   #tab=help&sec=help-wp                      (a section of "How the numbers work")
// A place link never carries the viewer key: it opens only for someone who already has the team
// dashboard on their device (or connects first), so forwarding one gives nobody access. Its
// names are never v, view, c or connect, so it can't be taken for a dashboard or setup link.
// Pure: no DOM and no storage, so it is unit-tested.

export const TABS = ['games', 'hitters', 'pitchers', 'leaders', 'help'];
export const ALL_TEAMS = '*';
const SESSIONS = ['game', 'bp', 'all'];
const MAX = 200; // longest name or id taken from a link
const SECTION = /^help-[a-z0-9-]{1,40}$/;

const text = (v) => (typeof v === 'string' && v.trim() && v.length <= MAX && !/[\u0000-\u001f]/.test(v) ? v.trim() : null);

// { tab, session, game, play, team, person, section } → the fragment, without the '#'.
// Only what the tab uses goes in.
export function placeToHash(pl) {
  const q = new URLSearchParams();
  if (!pl || !TABS.includes(pl.tab)) return '';
  q.set('tab', pl.tab);
  if (pl.tab !== 'help' && pl.session && pl.session !== 'game' && SESSIONS.includes(pl.session)) q.set('s', pl.session);
  if (pl.tab === 'games') {
    if (text(pl.game)) q.set('game', pl.game);
    if (text(pl.game) && Number.isInteger(pl.play) && pl.play >= 0) q.set('play', String(pl.play));
  } else if (pl.tab === 'hitters' || pl.tab === 'pitchers') {
    if (text(pl.team)) {
      q.set('team', pl.team);
      if (text(pl.person)) q.set(pl.tab === 'hitters' ? 'hitter' : 'pitcher', pl.person);
    }
  } else if (pl.tab === 'leaders') {
    if (text(pl.team)) q.set('team', pl.team);
  } else if (pl.tab === 'help') {
    if (SECTION.test(pl.section || '')) q.set('sec', pl.section);
  }
  return q.toString();
}

// The fragment (with or without the '#') → a place, or null when it isn't a place link. Anything
// that doesn't fit is left out, never trusted: the dashboard then shows what it would anyway.
export function placeFromHash(hash) {
  const s = String(hash || '').replace(/^#/, '');
  if (!s || s.length > 1000) return null;
  let q;
  try { q = new URLSearchParams(s); } catch { return null; }
  const tab = q.get('tab');
  if (!TABS.includes(tab)) return null;
  const pl = { tab };
  if (tab !== 'help') pl.session = SESSIONS.includes(q.get('s')) ? q.get('s') : 'game';
  if (tab === 'games') {
    const game = text(q.get('game'));
    if (game) {
      pl.game = game;
      const play = q.get('play');
      if (play && /^\d{1,7}$/.test(play)) pl.play = Number(play);
    }
  } else if (tab === 'hitters' || tab === 'pitchers') {
    const team = text(q.get('team'));
    if (team) {
      pl.team = team;
      const person = text(q.get(tab === 'hitters' ? 'hitter' : 'pitcher'));
      if (person) pl.person = person;
    }
  } else if (tab === 'leaders') {
    const team = text(q.get('team'));
    if (team) pl.team = team;
  } else {
    const sec = q.get('sec');
    if (sec && SECTION.test(sec)) pl.section = sec;
  }
  return pl;
}
