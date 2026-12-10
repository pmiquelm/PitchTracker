// The club's attendance app (Skylarks Diamond Planner, a PocketBase server): who is coming to
// which practice. Read only: this page never writes to it. The pure helpers are unit-tested;
// `clubClient` takes a fetch function so tests can stand in for the server.

export const CLUB_URL = 'https://app.berlinskylarks.de';
// Sent with every request so the app's operators can tell these requests apart.
export const CLIENT_ID = 'skylarks-practice-planner/0.1';

// Accepts a token as pasted: bare, with "Bearer ", in quotes, or the whole
// {"token":"…","record":{…}} value the app keeps in the browser.
export function cleanToken(s) {
  let t = String(s || '').trim();
  if (t.startsWith('{')) {
    try { t = String(JSON.parse(t).token || ''); } catch { return ''; }
  }
  t = t.replace(/^["']|["']$/g, '').replace(/^Bearer\s+/i, '').trim();
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(t) ? t : '';
}

// PocketBase dates: "2026-12-08 18:30:00.000Z" (UTC).
export const parseDate = (s) => new Date(String(s || '').replace(' ', 'T'));

const BERLIN = 'Europe/Berlin';
// "19:30" in Berlin time.
export function berlinTime(s) {
  const d = parseDate(s);
  if (isNaN(d)) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: BERLIN, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}
// "2026-12-08", the practice's date in Berlin.
export function berlinDate(s) {
  const d = parseDate(s);
  return isNaN(d) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: BERLIN, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
// "Tue 8 Dec · 19:30 · Training (Team 1)"
export function eventLabel(ev) {
  const d = parseDate(ev.starttime);
  const day = isNaN(d) ? '' : new Intl.DateTimeFormat('en-GB', { timeZone: BERLIN, weekday: 'short', day: 'numeric', month: 'short' }).format(d).replace(',', '');
  const team = ev.expand?.team?.name;
  return [day, berlinTime(ev.starttime), (ev.title || 'Practice') + (team ? ` (${team})` : '')].filter(Boolean).join(' · ');
}

// Profile positions: "1" pitcher, "2" catcher (the app's BaseballFieldPosition).
// Infield or outfield from the first field position listed (3–6 and 11 "Infield" are infield,
// 7–10 "Outfield" outfield); '' when none is. `fields` has every side they play, in profile order.
const INFIELD = ['3', '4', '5', '6', '11'], OUTFIELD = ['7', '8', '9', '10'];
export function rolesOf(user) {
  const p = (user?.position || []).map(String);
  const f = p.find((x) => INFIELD.includes(x) || OUTFIELD.includes(x));
  const fields = [...new Set(p.map((x) => (INFIELD.includes(x) ? 'if' : OUTFIELD.includes(x) ? 'of' : '')).filter(Boolean))];
  return { p: p.includes('1'), c: p.includes('2'), side: f ? (INFIELD.includes(f) ? 'if' : 'of') : '', fields };
}
const nameOf = (u) => [u?.last_name, u?.first_name].map((x) => String(x || '').trim()).filter(Boolean).join(' ') || String(u?.display_name || u?.username || 'Player');

// One list of players for an event: everyone who answered, plus team members who haven't
// (state ''). Sorted by name.
export function rosterFrom(participations, members = []) {
  const out = new Map();
  for (const p of participations || []) {
    const u = p.expand?.user;
    if (!u?.id) continue;
    out.set(u.id, { id: u.id, name: nameOf(u), state: ['in', 'out', 'maybe'].includes(p.state) ? p.state : '', comment: String(p.comment || '').trim(), ...rolesOf(u) });
  }
  for (const u of members || []) {
    if (!u?.id || out.has(u.id)) continue;
    out.set(u.id, { id: u.id, name: nameOf(u), state: '', comment: '', ...rolesOf(u) });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

export const ZONES = ['pitch', 'catch', 'hit', 'maybe', 'out'];

// Where each player starts on the board: coming → Pitching/Catching by profile position, else
// Hitting; maybe → Maybe; out or no answer → Not here.
export function defaultZone(pl) {
  if (pl.state === 'in') return pl.p ? 'pitch' : pl.c ? 'catch' : 'hit';
  if (pl.state === 'maybe') return 'maybe';
  return 'out';
}
export function defaultZones(roster) {
  const z = Object.fromEntries(ZONES.map((k) => [k, []]));
  for (const pl of roster) z[defaultZone(pl)].push(pl.id);
  return z;
}

// The coach's own arrangement (saved.zones, made when each player had saved.states[id]) on top
// of fresh attendance: a player keeps their saved place and order unless their answer changed
// since, in which case they go where the new answer puts them. Players added by hand
// (saved.extra) stay where they were put.
export function mergeZones(roster, saved) {
  const z = defaultZones([]);
  if (!saved?.zones) return defaultZones(roster);
  const byId = new Map(roster.map((p) => [p.id, p]));
  const placed = new Set();
  for (const k of ZONES) for (const id of saved.zones[k] || []) {
    if (placed.has(id)) continue;
    const pl = byId.get(id);
    if (pl ? (saved.states?.[id] ?? '') === pl.state : saved.extra?.[id]) { z[k].push(id); placed.add(id); }
  }
  for (const pl of roster) if (!placed.has(pl.id)) { z[defaultZone(pl)].push(pl.id); placed.add(pl.id); }
  return z;
}

export class ClubError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

// Calls to the club's API with the member's token (stored only in this browser).
export function clubClient(token, fetchFn = (...a) => fetch(...a)) {
  const call = async (path, { method = 'GET', query, body, auth = true } = {}) => {
    const url = new URL(path, CLUB_URL);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const headers = { 'X-Client': CLIENT_ID };
    if (auth && token) headers.Authorization = token;
    if (body) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetchFn(url.toString(), { method, headers, body: body ? JSON.stringify(body) : undefined, credentials: 'omit', cache: 'no-store' });
    } catch {
      throw new ClubError('Can\'t reach the club app. Check your connection.', 0);
    }
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (!res.ok) {
      const msg = res.status === 401 || res.status === 403 ? 'The club app didn\'t accept the login. Log in again.' : (data?.message || `The club app answered ${res.status}.`);
      throw new ClubError(msg, res.status);
    }
    return data;
  };
  const list = (collection, query) => call(`/api/collections/${collection}/records`, { query: { perPage: '500', skipTotal: '1', ...query } }).then((d) => d?.items || []);
  return {
    // Email and password → { token, record }.
    login: (email, password) => call('/api/collections/users/auth-with-password', { method: 'POST', body: { identity: email, password }, auth: false }),
    // Checks the token and gets a fresh one → { token, record }.
    refresh: () => call('/api/collections/users/auth-refresh', { method: 'POST' }),
    // Practices from today on, soonest first.
    events: () => list('events', {
      filter: 'starttime >= @todayStart && type = "practice" && cancelled = false',
      sort: 'starttime', perPage: '40', expand: 'team',
      fields: 'id,title,starttime,team,additional_teams,expand.team.name',
    }),
    // Everyone's answer for one practice, and the members of its teams (to list who hasn't answered).
    async attendance(ev) {
      const teams = [ev.team, ...(ev.additional_teams || [])].filter(Boolean);
      const parts = await list('participations', {
        filter: `event = "${String(ev.id).replace(/[^A-Za-z0-9]/g, '')}"`, expand: 'user',
        fields: 'state,comment,expand.user.id,expand.user.first_name,expand.user.last_name,expand.user.display_name,expand.user.position',
      });
      let members = [];
      if (teams.length) {
        try {
          members = await list('users', {
            filter: teams.map((t) => `teams ?~ "${String(t).replace(/[^A-Za-z0-9]/g, '')}"`).join(' || '),
            fields: 'id,first_name,last_name,display_name,position',
          });
        } catch { /* only used to list who hasn't answered */ }
      }
      return rosterFrom(parts, members);
    },
  };
}
