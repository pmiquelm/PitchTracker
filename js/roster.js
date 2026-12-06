// Team rosters, downloaded from the sheet's Rosters tab. They only help fill in
// lineups: games keep the names they were started with, so a roster that changes
// (or disappears) later never changes recorded pitches.

const MAX_ROSTERS = 20;
const MAX_PLAYERS = 40;
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// Turns whatever the script sent into [{ name, players: [{ number, name }] }].
export function normalizeRosters(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const r of raw.slice(0, MAX_ROSTERS)) {
    if (!r || !Array.isArray(r.players)) continue;
    const players = [];
    for (const p of r.players.slice(0, MAX_PLAYERS)) {
      const name = clean(p?.name, 60);
      if (name) players.push({ number: clean(p.number, 4), name });
    }
    if (players.length) out.push({ name: clean(r.name, 60) || `Roster ${out.length + 1}`, players });
  }
  return out;
}

const key = (s) => String(s ?? '').trim().toLowerCase();

// The roster player a typed name means (exact match, ignoring case and spacing).
export function findByName(players, name) {
  const k = key(name).replace(/\s+/g, ' ');
  return k ? (players || []).find((p) => key(p.name) === k) || null : null;
}

export function findByNumber(players, number) {
  const k = key(number);
  if (!k) return null;
  const hits = (players || []).filter((p) => key(p.number) === k);
  return hits.length === 1 ? hits[0] : null; // two players sharing a number: don't guess
}

// Games already in the sheet's PlayByPlay (the `games` action), to track pitches for one of
// them under the same game ID. Turns whatever the script sent into
// [{ id, date, teams: [away, home] }], each team { name, pitcher, lineup: [9 names, '' = unknown] }.
const MAX_GAMES = 60;
const LINEUP = 9;
const GAME_ID = /^\s*\d{4}-\d{2}-\d{2}/; // the app's game IDs start with the date (gameDate in game.js)
export function normalizeSheetGames(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const g of raw.slice(0, MAX_GAMES)) {
    const id = clean(g?.id, 80);
    if (!GAME_ID.test(id) || out.some((o) => o.id === id)) continue;
    const teams = [0, 1].map((t) => {
      const team = Array.isArray(g.teams) ? g.teams[t] : null;
      const lineup = Array.isArray(team?.lineup) ? team.lineup : [];
      return {
        name: clean(team?.name, 60),
        pitcher: clean(team?.pitcher, 60),
        lineup: Array.from({ length: LINEUP }, (_, i) => clean(lineup[i], 60)),
      };
    });
    out.push({ id, date: clean(g.date, 10), teams });
  }
  return out;
}

// The roster that goes with a team name from the sheet (same name, ignoring case and spacing).
export function rosterForTeam(rosters, name) {
  const k = key(name).replace(/\s+/g, ' ');
  return k ? (rosters || []).find((r) => key(r.name).replace(/\s+/g, ' ') === k) || null : null;
}
