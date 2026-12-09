// From the practice planner (practice/) to the app's live BP setup: the planned players travel in
// the address, as #bp=… . A link that fills in a form is treated like a setup link: the app only
// accepts a small, well-formed plan, and nothing is recorded until the coach taps Start.
// Pure (no DOM or storage): the planner and the app both import it.

const MAX_PLAYERS = 60;
const MAX_HASH = 8000;
const NAME = /^[\p{L}\p{M}\p{N} .,'’()\/#-]{1,60}$/u;
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

export const isBpHandoffHash = (hash) => /^#bp=/.test(hash || '');

// { date: 'YYYY-MM-DD', team, players: [names, pitchers first], pitchers: how many of them pitch }
// Names are trimmed to what parseBpHandoff accepts, so any roster makes a valid link.
const safe = (s) => clean(String(s ?? '').replace(/[^\p{L}\p{M}\p{N} .,'’()\/#-]/gu, ' ')).slice(0, 60).trim();
export function buildBpHandoff({ date, team, players, pitchers }) {
  const p = [];
  let n = 0;
  (players || []).forEach((x, i) => {
    const name = safe(x);
    if (!name || p.includes(name) || p.length >= MAX_PLAYERS) return;
    p.push(name);
    if (i < (pitchers || 0)) n++;
  });
  return '#bp=' + encodeURIComponent(JSON.stringify({ v: 1, d: date, t: safe(team), p, n }));
}

const realDate = (d) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(d + 'T12:00:00Z');
  return !isNaN(t) && t.toISOString().slice(0, 10) === d;
};

// The plan in a #bp=… address, or null if anything about it is off.
export function parseBpHandoff(hash) {
  if (!isBpHandoffHash(hash) || hash.length > MAX_HASH) return null;
  let o;
  try { o = JSON.parse(decodeURIComponent(hash.slice(4))); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.v !== 1) return null;
  if (typeof o.d !== 'string' || !realDate(o.d)) return null;
  if (o.t != null && typeof o.t !== 'string') return null;
  const team = clean(o.t);
  if (team && !NAME.test(team)) return null;
  if (!Array.isArray(o.p) || !o.p.length || o.p.length > MAX_PLAYERS) return null;
  const players = [];
  for (const x of o.p) {
    if (typeof x !== 'string') return null;
    const name = clean(x);
    if (!NAME.test(name)) return null;
    if (!players.includes(name)) players.push(name);
  }
  if (players.length !== o.p.length) return null;
  if (!Number.isInteger(o.n) || o.n < 0 || o.n > players.length) return null;
  return { date: o.d, team, players, pitchers: o.n };
}

// ---------- matching club-app names to the sheet's rosters ----------
const norm = (s) => clean(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = (s) => norm(s).split(' ').filter(Boolean);
// Two names that may be the same person: same first word (the last name), and either the same
// initial of the last word ("Hirt Bappi" ~ "Hirt Baptist", "Perez Aslay" ~ "Perez Portal Aslay"),
// or every other word of one is in the other ("Vohmann Jaiden" ~ "Vohmann Jaiden Stevens").
const loose = (s) => { const w = words(s); return w.length > 1 ? w[0] + ' ' + w.at(-1)[0] : ''; };
const within = (a, b) => a.length > 1 && a.slice(1).every((x) => b.slice(1).includes(x));
function fits(x, y) {
  const a = words(x), b = words(y);
  if (a.length < 2 || b.length < 2 || a[0] !== b[0]) return false;
  return loose(x) === loose(y) || within(a, b) || within(b, a);
}

function matchIn(names, roster) {
  const players = roster?.players || [];
  const out = names.map((name) => players.find((p) => norm(p.name) === norm(name)) || null);
  names.forEach((name, i) => {
    if (out[i]) return;
    const hits = players.filter((p) => !out.includes(p) && fits(name, p.name));
    if (hits.length !== 1) return;
    const rivals = names.filter((n, j) => !out[j] && fits(n, hits[0].name));
    if (rivals.length === 1) out[i] = hits[0]; // only when it can't be someone else
  });
  return out;
}

// The planned names against the saved rosters: the roster most of them are on, each player as
// that roster has them (name and number) where found, and the names found on none.
export function matchPlayers(names, rosters) {
  let best = null, bestHits = [], bestCount = 0;
  for (const r of rosters || []) {
    const hits = matchIn(names, r);
    const count = hits.filter(Boolean).length;
    if (count > bestCount) { best = r; bestHits = hits; bestCount = count; }
  }
  const players = names.map((name, i) => (bestHits[i] ? { number: bestHits[i].number || '', name: bestHits[i].name } : { number: '', name }));
  return { roster: best, players, unmatched: names.filter((_, i) => !bestHits[i]) };
}
