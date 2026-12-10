// Practice planner page: club-app login, practice picker, the drag board and the rotation plan.
// The plan itself is practice/plan.js; talking to the club app is practice/club.js.
import { plan, clock, autoGroups } from './plan.js';
import { clubClient, cleanToken, eventLabel, berlinTime, berlinDate, mergeZones, ZONES, ClubError } from './club.js';
import { buildBpHandoff } from '../js/handoff.js';

const KEY = 'practice-planner:v1';
const MANUAL = 'manual';
const ZONE_INFO = {
  pitch: ['Pitching', ''],
  catch: ['Catching', ''],
  hit: ['Hitting', ''],
  maybe: ['Maybe', ''],
  out: ['Not here', ''],
};
const SIDE = { if: 'IF', of: 'OF' };
// Little badges for every role in a player's club-app profile: P, C, IF, OF (leaving out the one
// the column already says).
function badges(id, skip = '') {
  const p = people.get(id) || {};
  const fields = p.fields || (p.side ? [p.side] : []);
  const r = [p.p && skip !== 'p' ? 'p' : '', p.c && skip !== 'c' ? 'c' : '', ...fields].filter(Boolean);
  return r.map((x) => `<i class="sd sd-${x}">${x === 'p' ? 'P' : x === 'c' ? 'C' : SIDE[x]}</i>`).join('');
}
const STATE_LABEL = { in: '', maybe: 'maybe', out: 'out', '': 'no reply', guest: 'guest' };

// ---------- saved state (this browser only) ----------
let store;
try { store = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { store = {}; }
store.settings ||= { groups: 'auto', cycles: 1, face: 1, mins: 12 };
if (store.settings.face == null) { store.settings.face = store.settings.two ? 2 : 1; delete store.settings.two; }
store.boards ||= {};
store.rosters ||= {};
store.events ||= [];
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* full or blocked: keep going */ } };

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const letter = (i) => String.fromCharCode(65 + i);
const and = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a.at(-1) : a[0] || '');

let people = new Map(); // id → { name, state, comment }
let zones = Object.fromEntries(ZONES.map((k) => [k, []]));
let sel = null;
let busy = false;

const nm = (id) => esc(people.get(id)?.name || '?');
const list = (ids) => (ids.length ? ids.map(nm).join(', ') : '<span class="muted">nobody</span>');
const curId = () => store.eventId || '';
const curEvent = () => store.events.find((e) => e.id === curId());
const board = () => (store.boards[curId()] ||= {});
const startOf = () => board().start || (curEvent() ? berlinTime(curEvent().starttime) : '') || '17:30';

// ---------- loading a practice onto the board ----------
function loadBoard() {
  const id = curId();
  const roster = id === MANUAL ? [] : store.rosters[id]?.roster || [];
  const b = board();
  people = new Map(roster.map((p) => [p.id, p]));
  for (const [xid, name] of Object.entries(b.extra || {})) people.set(xid, { id: xid, name, state: 'guest', comment: '' });
  zones = mergeZones(roster, b.zones ? b : null);
  sel = null;
}
// Remember the arrangement, with each player's answer at the time.
function keep() {
  const b = board();
  b.zones = zones;
  b.states = Object.fromEntries([...people.values()].filter((p) => p.state !== 'guest').map((p) => [p.id, p.state]));
  b.extra ||= {};
  save();
}

// ---------- club app ----------
const client = () => clubClient(store.token);

function showLogin(msg = '') {
  $('login').hidden = false;
  $('planner').hidden = true;
  $('results').hidden = true;
  $('loginerr').textContent = msg;
  renderAccount();
}
function showPlanner() {
  $('login').hidden = true;
  $('planner').hidden = false;
  $('results').hidden = false;
  renderAccount();
}
function renderAccount() {
  const a = $('acct');
  if (store.manual) a.innerHTML = '<span class="who">Without the club app</span><button class="link" id="out" type="button">Use the club app</button>';
  else if (store.token) a.innerHTML = `<span class="who">${esc(store.who || 'Logged in')}</span><button class="link" id="out" type="button">Log out</button>`;
  else a.innerHTML = '';
}
async function signedIn(res) {
  store.token = res.token;
  const r = res.record || {};
  store.who = [r.first_name, r.last_name].filter(Boolean).join(' ') || r.email || '';
  store.manual = false;
  save();
}

async function refreshAll() {
  if (busy || store.manual || !store.token) return;
  busy = true;
  $('refresh').disabled = true;
  $('everr').textContent = '';
  try {
    await signedIn(await client().refresh());
    const evs = await client().events();
    store.events = evs.map((e) => ({ id: e.id, title: e.title, starttime: e.starttime, team: e.team, additional_teams: e.additional_teams || [], expand: { team: { name: e.expand?.team?.name || '' } } }));
    if (!store.events.some((e) => e.id === curId())) store.eventId = store.events[0]?.id || '';
    // Forget boards and attendance of practices that are over.
    const keepIds = new Set(store.events.map((e) => e.id));
    for (const k of Object.keys(store.boards)) if (k !== MANUAL && !keepIds.has(k)) delete store.boards[k];
    for (const k of Object.keys(store.rosters)) if (!keepIds.has(k)) delete store.rosters[k];
    save();
    renderPicker();
    await loadAttendance();
  } catch (e) {
    if (e instanceof ClubError && (e.status === 401 || e.status === 403)) {
      delete store.token; save();
      showLogin('Your club-app login has expired or was refused. Log in again.');
    } else {
      $('everr').textContent = e.message || String(e);
    }
  } finally {
    busy = false;
    $('refresh').disabled = false;
  }
}
async function loadAttendance() {
  const ev = curEvent();
  if (!ev) { loadBoard(); render(); return; }
  try {
    const roster = await client().attendance(ev);
    store.rosters[ev.id] = { at: Date.now(), roster };
    save();
  } catch (e) {
    $('everr').textContent = e.message || String(e);
  }
  if (ev.id === curId()) { loadBoard(); render(); }
}

// ---------- rendering ----------
function renderPicker() {
  const s = $('ev');
  if (store.manual) {
    s.innerHTML = `<option value="${MANUAL}">Without the club app</option>`;
    s.disabled = true;
  } else {
    s.disabled = !store.events.length;
    s.innerHTML = store.events.length
      ? store.events.map((e) => `<option value="${esc(e.id)}">${esc(eventLabel(e))}</option>`).join('')
      : '<option value="">No practices coming up</option>';
  }
  s.value = curId();
  $('refresh').hidden = !!store.manual;
}
function renderStamp() {
  const r = store.rosters[curId()];
  $('stamp').textContent = store.manual ? '' : r ? `Attendance from ${new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
}

function chip(id, k, i) {
  const p = people.get(id) || {};
  const label = store.manual && p.state === 'guest' ? '' : STATE_LABEL[p.state] ?? '';
  const show = label && !(k === 'maybe' && p.state === 'maybe');
  const sub = p.comment || '';
  return `<li><button type="button" class="chip${sel === id ? ' sel' : ''}" data-id="${esc(id)}" aria-pressed="${sel === id}">`
    + (k === 'pitch' || k === 'catch' ? `<span class="ord">${i + 1}</span>` : '')
    + `<span class="nm">${esc(p.name || '?')}${badges(id, k === 'pitch' ? 'p' : k === 'catch' ? 'c' : '')}${show || sub ? `<small>${show ? `<span class="st st-${esc(p.state || 'none')}">${esc(label)}</span>` : ''}${show && sub ? ' · ' : ''}${esc(sub)}</small>` : ''}</span>`
    + '<span class="grip" aria-hidden="true">⋮⋮</span></button></li>';
}
function renderBoard() {
  $('board').innerHTML = ZONES.map((k) => `<section class="zone z-${k}${sel ? ' target' : ''}" data-z="${k}">
    <header><h3>${ZONE_INFO[k][0]}</h3><span class="n">${zones[k].length}</span>${k === 'out' && zones.out.length ? `<button type="button" class="fold" aria-expanded="${!!store.openOut}">${store.openOut ? 'Hide' : 'Show'}</button>` : ''}</header>
    <ol${k === 'out' && !store.openOut ? ' hidden' : ''}>${zones[k].map((id, i) => chip(id, k, i)).join('')}</ol>
    ${ZONE_INFO[k][1] ? `<div class="hint">${ZONE_INFO[k][1]}</div>` : ''}
    ${k === 'hit' ? '<form class="add" id="addf"><input id="addn" placeholder="Add a player" aria-label="Add a player" autocomplete="off"><button class="btn" type="submit">Add</button></form>' : ''}
  </section>`).join('');
}

// One line that says what the folded settings are set to.
function renderSettingsLine(pl, face) {
  const st = store.settings;
  $('setline').textContent = [st.groups === 'auto' ? `Auto groups (${pl.G})` : `${pl.G} groups`, `${pl.L}× through`, face > 1 ? `faces ${face} pitchers` : '', `${startOf()} start`, `${st.mins} min`].filter(Boolean).join(' · ');
}

function render() {
  renderPicker();
  renderStamp();
  const st = store.settings;
  const maxFace = Math.max(1, Math.min(6, zones.pitch.length));
  const face = Math.min(st.face || 1, maxFace);
  const sides = Object.fromEntries([...people.values()].filter((p) => p.side).map((p) => [p.id, p.side]));
  const pl = plan(zones, { ...st, face }, sides);
  renderSettingsLine(pl, face);
  const gs = $('groups');
  gs.innerHTML = `<option value="auto">Auto (${autoGroups(zones.pitch.length)})</option>` + [2, 3, 4, 5, 6].map((n) => `<option>${n}</option>`).join('');
  gs.value = String(st.groups);
  const fs = $('face');
  fs.innerHTML = Array.from({ length: maxFace }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
  fs.value = String(face);
  fs.disabled = maxFace < 2;
  const cs = $('cycles');
  cs.innerHTML = Array.from({ length: Math.max(3, face) }, (_, i) => `<option value="${i + 1}"${i + 1 < face ? ' disabled' : ''}>${i + 1}</option>`).join('');
  cs.value = String(pl.L);
  $('start').value = startOf();
  $('mins').value = st.mins;
  renderBoard();

  const start = startOf(), mins = st.mins, at = (n) => clock(start, mins, n);
  const n = pl.all.length;
  const sizes = pl.groups.map((g) => g.length), lo = Math.min(...sizes), hi = Math.max(...sizes);
  const faces = (rs) => {
    const c = new Map();
    rs.forEach((r) => { const p = pl.duty[r].p; c.set(p, (c.get(p) || 0) + 1); });
    const np = zones.pitch.length;
    if (np > 1 && c.size === np && [...c.values()].every((k) => k === 1)) return np === 2 ? 'both pitchers' : `all ${np} pitchers`;
    return [...c].map(([id, k]) => (id ? nm(id) : 'Coach') + (k > 1 ? ' ×' + k : '')).join(', ');
  };
  const rlist = (rs) => (rs.length ? 'round' + (rs.length > 1 ? 's ' : ' ') + and(rs.map((r) => r + 1)) : 'no rounds');

  const msgs = [];
  const ok = (t) => msgs.push(`<p class="ok">${t}</p>`), bad = (t) => msgs.push(`<p class="alert">${t}</p>`), info = (t) => msgs.push(`<p class="info">${t}</p>`);
  if (!n) {
    $('stats').innerHTML = '';
    info('Nobody in Pitching, Catching or Hitting yet. Drag players in, or add them.');
  } else {
    const stat = (v, l) => `<div><b>${v}</b><span>${l}</span></div>`;
    $('stats').innerHTML = stat(n, n === 1 ? 'player' : 'players') + stat(pl.G, `group${pl.G === 1 ? '' : 's'} of ${lo === hi ? lo : lo + '–' + hi}`)
      + stat(pl.rounds.length, `round${pl.rounds.length === 1 ? '' : 's'}`) + stat(`${at(0)}–${at(pl.rounds.length)}`, `${mins} min a round`);
    if (pl.short.length) bad(`${list(pl.short.map((f) => f.id))} ${pl.short.length > 1 ? 'get' : 'gets'} fewer live rounds (on duty too long). Add another ${zones.catch.includes(pl.short[0].id) ? 'catcher' : 'pitcher'} or more groups.`);
    else ok(`Everyone hits live ${pl.L === 1 ? 'once' : pl.L + ' times'}.`);
    if (pl.few.length) bad(`Group ${and(pl.few.map(letter))} ${pl.few.length > 1 ? 'face' : 'faces'} fewer than ${pl.face} different pitchers. Try a different number of groups.`);
    else if (pl.rep.length) bad(`Group ${and(pl.rep.map(letter))} ${pl.rep.length > 1 ? 'face' : 'faces'} a pitcher twice. Try a different number of groups.`);
    else if (pl.L > 1 && pl.want > 1 && pl.groups.some((g) => g.length)) ok(`Every hitter faces ${pl.want === pl.L ? (pl.L === 2 ? 'both pitchers' : 'a different pitcher each time') : pl.want + ' different pitchers'}.`);
    if (!zones.pitch.length) info('Nobody is pitching, so a coach throws.');
  }
  $('sum').innerHTML = msgs.join('');
  renderRecordLink();

  const span = (id, f) => {
    const r = pl.duty.map((d, i) => (d[f] === id ? i + 1 : 0)).filter(Boolean);
    return !r.length ? '' : r.length === 1 ? 'R' + r[0] : 'R' + r[0] + '–' + r.at(-1);
  };
  const tag = (id) => {
    const p = span(id, 'p'), c = span(id, 'c');
    return (p ? `<span class="tag t-p">pitches ${p}</span>` : '') + (c ? `<span class="tag t-c">catches ${c}</span>` : '');
  };
  const many = pl.L > 1 && zones.pitch.length;
  const sideOf = (g, i) => {
    const s = new Set(g.map((id) => people.get(id)?.side).filter(Boolean));
    if (s.size < 2) return s.has('if') ? 'infield' : s.has('of') ? 'outfield' : '';
    return pl.gside[i] === 'if' ? 'mostly infield' : pl.gside[i] === 'of' ? 'mostly outfield' : 'infield + outfield';
  };
  const rshort = (rs) => (rs.length ? 'R' + rs.map((r) => r + 1).join(', ') : 'no rounds');
  $('grps').innerHTML = !n ? '<p class="muted">The groups appear here.</p>' : pl.groups.map((g, i) => `<div class="grp"><h3>Group ${letter(i)}${sideOf(g, i) ? ` <span class="gs">${sideOf(g, i)}</span>` : ''}</h3><p>Live ${rshort(pl.gr[i])}${many ? ` · faces ${faces(pl.gr[i])}` : ''}</p><ul>${g.length ? g.map((id) => `<li>${nm(id)}</li>`).join('') : '<li class="muted">No hitters</li>'}</ul></div>`).join('')
    + (pl.floaters.length ? `<div class="grp fl"><h3>Pitchers and catchers</h3><ul>${pl.floaters.map((f) => `<li>${nm(f.id)}${badges(f.id, zones.pitch.includes(f.id) ? 'p' : 'c')}${tag(f.id)} <span class="fx">${f.rounds.length ? `live ${rshort(f.rounds)}${many ? ' · faces ' + faces(f.rounds) : ''}` : '<span class="warn">no live round</span>'}</span></li>`).join('')}</ul></div>` : '');
  $('rounds').innerHTML = !n ? '' : pl.rounds.map((r) => `<li class="rd"><div class="rt"><time>${at(r.n)}</time><span>R${r.n + 1}</span></div><div class="rb">
    <div class="duo"><span class="d-p"><b>P</b>${r.p ? nm(r.p) : 'Coach'}</span><span class="d-c"><b>C</b>${r.c ? nm(r.c) : 'Nobody'}</span></div>
    <div class="d-l"><b>${letter(r.g)}${r.ex.length ? '+' + r.ex.length : ''}</b>${list(r.grp)}${r.ex.length ? `<span class="fx">${r.grp.length ? ' + ' : ''}${r.ex.map(nm).join(', ')}</span>` : ''}</div>
    <div class="d-k">Cage: ${list(r.cage) || '–'}</div></div></li>`).join('');
  const rows = pl.all.map((id) => {
    let live = 0;
    const cells = pl.rounds.map((r) => {
      if (r.p === id) return '<td class="P">P</td>';
      if (r.c === id) return '<td class="C">C</td>';
      if (r.live.includes(id)) { live++; return '<td class="L">L</td>'; }
      return '<td class="K">·</td>';
    }).join('');
    return `<tr><th scope="row">${nm(id)}</th>${cells}<td class="tot">${live}</td></tr>`;
  });
  $('grid').innerHTML = !n ? '' : `<thead><tr><th></th>${pl.rounds.map((r) => `<th>${r.n + 1}<small>${at(r.n)}</small></th>`).join('')}<th>Live</th></tr></thead><tbody>${rows.join('')}</tbody>`;
}

// Into the app's live BP setup with the planned players (js/handoff.js).
function renderRecordLink() {
  const a = $('rec');
  const ids = [...zones.pitch, ...zones.catch, ...zones.hit];
  const ev = curEvent();
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  a.href = '../' + buildBpHandoff({
    date: (ev && berlinDate(ev.starttime)) || today,
    team: ev?.expand?.team?.name || '',
    players: ids.map((id) => people.get(id)?.name || ''),
    pitchers: zones.pitch.length,
  });
  a.setAttribute('aria-disabled', String(!ids.length));
}

// ---------- editing the board ----------
function move(id, zone, at) {
  for (const k of ZONES) {
    const i = zones[k].indexOf(id);
    if (i >= 0) { zones[k].splice(i, 1); if (k === zone && at > i) at--; }
  }
  const L = zones[zone];
  L.splice(at == null || at > L.length ? L.length : at, 0, id);
  sel = null;
  keep();
  render();
}
const where = (id) => ZONES.find((k) => zones[k].includes(id));

// Drag: mouse anywhere on a name, touch/pen on the handle (so the page still scrolls).
let drag = null;
const boardEl = $('board');
boardEl.addEventListener('pointerdown', (e) => {
  const c = e.target.closest('.chip');
  if (!c || e.button > 0) return;
  if (e.pointerType !== 'mouse' && !e.target.closest('.grip')) return;
  drag = { id: c.dataset.id, x: e.clientX, y: e.clientY, on: false, chip: c };
  c.setPointerCapture(e.pointerId);
});
function dropAt(id, x, y) {
  const z = document.elementFromPoint(x, y)?.closest('.zone');
  if (!z) return null;
  const chips = [...z.querySelectorAll('.chip')].filter((c) => c.dataset.id !== id);
  let at = chips.length;
  for (let i = 0; i < chips.length; i++) {
    const b = chips[i].getBoundingClientRect();
    if (y < b.top + b.height / 2) { at = i; break; }
  }
  const real = zones[z.dataset.z];
  return { z, zone: z.dataset.z, at: chips[at] ? real.indexOf(chips[at].dataset.id) : real.length, before: chips[at] };
}
boardEl.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.on) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    drag.on = true;
    drag.chip.classList.add('ghosted');
    drag.g = document.createElement('div');
    drag.g.className = 'ghost';
    drag.g.textContent = people.get(drag.id)?.name || '';
    document.body.append(drag.g);
  }
  drag.g.style.left = e.clientX + 12 + 'px';
  drag.g.style.top = e.clientY - 18 + 'px';
  document.querySelectorAll('.zone.over').forEach((z) => z.classList.remove('over'));
  document.querySelector('.mark')?.remove();
  const d = dropAt(drag.id, e.clientX, e.clientY);
  if (!d) return;
  d.z.classList.add('over');
  const m = document.createElement('li');
  m.className = 'mark';
  if (d.before) d.before.parentNode.before(m); else d.z.querySelector('ol').append(m);
});
boardEl.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.on) {
    d.g.remove();
    d.chip.dataset.dragged = '1';
    const t = dropAt(d.id, e.clientX, e.clientY);
    if (t) move(d.id, t.zone, t.at); else render();
  }
});
boardEl.addEventListener('pointercancel', () => { drag?.g?.remove(); drag = null; render(); });
boardEl.addEventListener('click', (e) => {
  if (e.target.closest('.fold') && !sel) { store.openOut = !store.openOut; save(); renderBoard(); return; }
  const c = e.target.closest('.chip');
  if (c) {
    if (c.dataset.dragged) return;
    sel = sel === c.dataset.id ? null : c.dataset.id;
    renderBoard();
    boardEl.querySelector(`[data-id="${CSS.escape(sel || c.dataset.id)}"]`)?.focus();
    return;
  }
  const z = e.target.closest('.zone');
  if (sel && z && !e.target.closest('.add')) move(sel, z.dataset.z);
});
boardEl.addEventListener('keydown', (e) => {
  const c = e.target.closest('.chip');
  if (!c) return;
  const id = c.dataset.id, k = where(id), i = zones[k].indexOf(id), zi = ZONES.indexOf(k);
  let done = true;
  if (e.key === 'ArrowUp' && i > 0) move(id, k, i - 1);
  else if (e.key === 'ArrowDown' && i < zones[k].length - 1) move(id, k, i + 2);
  else if (e.key === 'ArrowLeft' && zi > 0) move(id, ZONES[zi - 1]);
  else if (e.key === 'ArrowRight' && zi < ZONES.length - 1) move(id, ZONES[zi + 1]);
  else if (e.key === 'Escape') { sel = null; renderBoard(); }
  else done = false;
  if (done) { e.preventDefault(); boardEl.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus(); }
});
boardEl.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('addn').value.trim();
  if (!v) return;
  const id = 'x' + Date.now().toString(36);
  const b = board();
  (b.extra ||= {})[id] = v;
  people.set(id, { id, name: v, state: 'guest', comment: '' });
  zones.hit.push(id);
  keep();
  render();
  $('addn').focus();
});

// ---------- controls ----------
$('groups').addEventListener('change', (e) => { store.settings.groups = e.target.value === 'auto' ? 'auto' : +e.target.value; save(); render(); });
$('cycles').addEventListener('change', (e) => { store.settings.cycles = +e.target.value; save(); render(); });
$('face').addEventListener('change', (e) => {
  store.settings.face = +e.target.value;
  if (store.settings.cycles < store.settings.face) store.settings.cycles = store.settings.face;
  save(); render();
});
$('start').addEventListener('change', (e) => { if (e.target.value) { board().start = e.target.value; save(); render(); } });
$('mins').addEventListener('change', (e) => {
  const v = Math.round(+e.target.value);
  if (v >= 1 && v <= 90) { store.settings.mins = v; save(); }
  render();
});
$('reset').addEventListener('click', () => {
  const b = board();
  delete b.zones; delete b.states; delete b.extra; delete b.start;
  save(); loadBoard(); render();
});
$('ev').addEventListener('change', (e) => {
  store.eventId = e.target.value;
  save(); loadBoard(); render();
  loadAttendance();
});
$('refresh').addEventListener('click', () => refreshAll());

$('pwform').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginerr').textContent = '';
  try {
    await signedIn(await clubClient('').login($('email').value.trim(), $('pw').value));
    $('pw').value = '';
    enter();
  } catch (err) {
    $('loginerr').textContent = err.status === 400 ? 'Wrong email or password.' : err.message;
  }
});
$('tokform').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginerr').textContent = '';
  const t = cleanToken($('tok').value);
  if (!t) { $('loginerr').textContent = 'That doesn\'t look like a token. It starts with eyJ and has two dots in it.'; return; }
  try {
    await signedIn(await clubClient(t).refresh());
    $('tok').value = '';
    enter();
  } catch (err) {
    $('loginerr').textContent = err.status === 401 || err.status === 403 ? 'The club app didn\'t accept that token.' : err.message;
  }
});
$('manual').addEventListener('click', () => {
  store.manual = true;
  store.eventId = MANUAL;
  save();
  enter();
});
$('acct').addEventListener('click', (e) => {
  if (e.target.id !== 'out') return;
  if (store.manual) { store.manual = false; store.eventId = store.events[0]?.id || ''; save(); boot(); return; }
  delete store.token; delete store.who; store.rosters = {};
  save();
  showLogin();
});

const hd = $('helpd');
$('helpb').addEventListener('click', () => { try { hd.showModal(); } catch { hd.setAttribute('open', ''); } });
$('helpx').addEventListener('click', () => hd.close());
hd.addEventListener('click', (e) => { if (e.target === hd) hd.close(); });

// ---------- start ----------
function enter() {
  showPlanner();
  if (store.manual) store.eventId = MANUAL;
  loadBoard();
  render();
  refreshAll();
}
function boot() {
  if (store.manual || store.token) enter();
  else showLogin();
}
boot();
