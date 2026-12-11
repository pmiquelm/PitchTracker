// The tracker screen: the pads, the ball-in-play decision tree, live BP and the live score.
// Every tap is saved to IndexedDB (addEvent) before the screen moves on.

import * as db from '../db.js';
import {
  PITCH_TYPES, ACTIONS, RESULT_LABELS, PA_END_LABELS, PA_RESULTS, OUTCOME_TREE, BATTED_BALLS,
  NEXT_BATTER_REASONS, BP_NEXT_REASONS, replay, buildPitchRow, pitchPaRow, outcomePaRow,
  nextBatterPaRow, activeEvents, battingIndex, battingTeam, fieldingTeam, currentBatter, halfLabel,
  gameTeams, buildLiveState, batterLine, teamShort,
} from '../game.js';
import { sendLive, endLive, getLiveStatus, onLiveStatus } from '../live.js';
import { syncSoon, refreshPending, getSyncStatus } from '../sync.js';
import { findByName, findByNumber } from '../roster.js';
import { esc } from '../dom.js';
import { S } from './state.js';
import { app, badgeHTML, openDialog, playerLabel, showSyncDialog, toast, uuid } from './common.js';
import { showHome } from './home.js';
import { rosterDatalist, rosterPlayerLabel } from './setup.js';
import { showLineupDialog, showLogDialog, showMenu } from './tracker-dialogs.js';
import { recorderLabel } from './settings.js';

// The pads' choices so far, for the pitch being entered.
let sel = { pitchType: null, zone: null, action: null };
const NO_TREE = Object.freeze({ category: null, result: null, battedBall: null });
let tree = NO_TREE; // ball-in-play decision tree progress
let picking = false; // live BP: changing the batter in the middle of an at-bat

// ---------- tracker ----------
export async function showTracker(key) {
  const game = await db.getGame(key);
  if (!game) { showHome(); return; }
  const events = await db.getEvents(key);
  S.current = { game, events, state: replay(game, events) };
  // Leave a history entry so Android's Back button comes back here (see popstate in boot).
  if (!history.state?.tracker) history.pushState({ tracker: true }, '', location.href);
  sel = { pitchType: null, zone: null, action: null };
  tree = NO_TREE;
  picking = false;
  renderTracker();
  pushLive();
}

// A live game sends its state to the camera's score graphic after every change.
export function pushLive() {
  if (!S.current?.game.live) {
    // Turned off in this game: tell the camera to take the graphic down, then stop.
    if (getLiveStatus().active) endLive({ v: 1, gameKey: S.current.game.key, gameId: S.current.game.gameId, off: true });
    return;
  }
  const last = activeEvents(S.current.events).at(-1);
  sendLive(buildLiveState(S.current.game, S.current.state, last?.createdAt || S.current.game.createdAt, last?.type === 'pitch' ? last.id : ''));
}

function nextSeq() {
  return S.current.events.reduce((m, e) => Math.max(m, e.seq), 0) + 1;
}

// Saves an event (and any rows it changes) to disk, then replays the game.
// Events that end a plate appearance carry a `paRow` for the PlateAppearances sheet.
export async function addEvent(type, data, extra = {}) {
  const { game, state } = S.current;
  const ev = {
    id: uuid(), gameKey: game.key, seq: nextSeq(), type, data,
    createdAt: Date.now(), deleted: 0, dirty: 0, rev: 1, ...extra,
  };
  const changed = []; // other events whose rows this one updates
  if (type === 'pitch') {
    ev.row = buildPitchRow(game, state, data, ev);
    ev.row.recorded_by = recorderLabel();
    const pa = pitchPaRow(game, state, data, ev);
    if (pa) ev.paRow = pa;
  } else if (type === 'outcome') {
    ev.paRow = outcomePaRow(game, state, data, ev);
    // The ball-in-play pitch row gets the result too.
    const pitch = S.current.events.find((e) => e.id === data.pitchId);
    if (pitch?.row) changed.push(withRow(pitch, { pa_result: data.result }));
  } else if (type === 'nextBatter') {
    const pa = nextBatterPaRow(game, state, data.reason, ev);
    if (pa) ev.paRow = pa;
  }
  if (ev.paRow) ev.paRow.recorded_by = recorderLabel();
  if (ev.row || ev.paRow) ev.dirty = 1;
  await db.putEvents([ev, ...changed]); // committed to disk before we move on
  replaceEvents(changed);
  S.current.events.push(ev);
  S.current.state = replay(game, S.current.events);
  pushLive();
  return ev;
}

// A copy of a pitch event with its sheet row changed, queued for upload again.
function withRow(ev, patch) {
  return { ...ev, row: { ...ev.row, ...patch }, rev: ev.rev + 1, dirty: 1 };
}

function replaceEvents(updated) {
  const byId = new Map(updated.map((e) => [e.id, e]));
  S.current.events = S.current.events.map((e) => byId.get(e.id) || e);
}

function dots(n, max, cls) {
  return Array.from({ length: max }, (_, i) => `<i class="dot ${i < n ? cls : ''}"></i>`).join('');
}

function padGroup(title, group, options, cols) {
  return `<section class="group group-${group}">
    <h3>${title}</h3>
    <div class="pads cols-${cols}">
      ${Object.entries(options).map(([value, label]) => `
        <button class="pad ${sel[group] === value ? 'selected' : ''}" data-act="pad" data-group="${group}" data-value="${value}">${label}</button>`).join('')}
    </div></section>`;
}

export const teamLabel = (state, i) => esc(state.teams[i].name || (i ? 'Home' : 'Away'));

// What the outcome so far reads as, for the tree's title: "Single", "Single · Line drive".
const treeSoFar = () => [PA_RESULTS[tree.result].label, BATTED_BALLS[tree.battedBall]].filter(Boolean).join(' · ');
const needsBattedBall = () => !!(OUTCOME_TREE[tree.category]?.askBattedBall && !tree.battedBall);

// The ball-in-play decision tree: category → detail → (for hits) how it was hit → fielder.
// The pitch is already saved; the outcome is saved as its own event once the last choice is made.
function treeHTML() {
  const { state } = S.current;
  const batter = playerLabel(currentBatter(state));
  let title; let pads; let cols;
  if (!tree.category) {
    title = `Ball in play: ${batter}`;
    cols = 'tree-5';
    pads = Object.entries(OUTCOME_TREE).map(([k, c]) => [k, c.label, 'tree-cat']);
  } else if (!tree.result) {
    const c = OUTCOME_TREE[tree.category];
    title = c.label;
    const opts = Object.entries(c.options);
    cols = `tree-${opts.length}`;
    pads = opts.map(([k, o]) => [k, o.short || o.label, 'tree-result']);
  } else if (needsBattedBall()) {
    title = `${treeSoFar()}: how was it hit?`;
    cols = 'tree-3';
    pads = Object.entries(BATTED_BALLS).map(([k, label]) => [k, label, 'tree-batted']);
  } else {
    title = `${treeSoFar()}: where did the ball go?`;
    cols = 'tree-fielder';
    // Laid out roughly like the field, outfield at the top.
    pads = ['LF', 'CF', 'RF', '3B', 'SS', '2B', 'P', 'C', '1B'].map((f) => [f, f, 'tree-fielder']);
    pads.push(['', 'Skip', 'tree-fielder skip']);
  }
  return `<section class="group group-outcome">
    <div class="tree-head">
      ${tree.category ? '<button data-act="tree-back" class="tree-back" aria-label="Back">‹ Back</button>' : ''}
      <h3>${title}</h3>
    </div>
    <div class="pads tree-pads ${cols}">
      ${pads.map(([value, label, act]) => `<button class="pad ${act.includes('skip') ? 'skip' : ''}" data-act="${act.split(' ')[0]}" data-value="${value}">${label}</button>`).join('')}
    </div></section>`;
}

// Live BP: finished plate appearances per batter in this session, for the "who's up" buttons.
function bpAtBats() {
  const n = new Map();
  for (const e of activeEvents(S.current.events)) if (e.paRow) n.set(e.paRow.batter, (n.get(e.paRow.batter) || 0) + 1);
  return n;
}
const bpRoster = () => gameTeams(S.current.game)[0]?.roster?.players || [];

// Live BP: who's up? Shown in place of the pads after every at-bat.
function whoUpHTML() {
  const { state } = S.current;
  const last = state.batter;
  const pitcher = findByName(bpRoster(), state.teams[0].pitcher);
  const abs = bpAtBats();
  const players = bpRoster().map((p, i) => ({ p, i })).filter(({ p }) => p !== pitcher);
  return `<section class="group group-whoup">
    <div class="tree-head">
      ${picking ? '<button data-act="bp-cancel" class="tree-back">‹ Cancel</button>' : ''}
      <h3>${picking ? `Change batter <span class="muted">(${playerLabel(last)}'s at-bat is left unfinished)</span>` : "Who's up?"}</h3>
    </div>
    ${last && !picking ? `<button class="pad same" data-act="bp-same">Same batter again: ${playerLabel(last)}</button>` : ''}
    <div class="bench whoup">
      ${players.map(({ p, i }) => `<button type="button" data-act="bp-pick" data-i="${i}" class="${last && p.name === last.name ? 'last-up' : ''}">
        <span>${rosterPlayerLabel(p)}</span>${abs.get(p.name) ? `<span class="note">${abs.get(p.name)} PA</span>` : ''}</button>`).join('')}
    </div>
    <div class="whoup-other">
      <input id="bp-name" placeholder="${players.length ? 'Someone else: name or #' : 'Batter name or #'}" autocomplete="off" autocapitalize="words"${players.length ? ' list="bp-list"' : ''}>
      <button data-act="bp-other" class="primary">Up</button>
      ${rosterDatalist('bp-list', bpRoster())}
    </div>
  </section>`;
}

function renderBpTracker() {
  const { state } = S.current;
  const t = state.teams[0];
  const batter = currentBatter(state);
  const pending = !!state.pending;
  const asking = state.awaitingBatter || picking;
  if (!pending) tree = NO_TREE;
  const abs = bpAtBats().get(batter.name) || 0;
  app.classList.add('tracker-mode');
  app.innerHTML = `
    <header class="scorebar">
      <button class="icon" data-act="menu" aria-label="Menu">☰</button>
      <div class="count" aria-label="Count ${state.balls} balls ${state.strikes} strikes">
        <div class="count-num">${state.balls}<span>-</span>${state.strikes}</div>
        <div class="count-dots"><span>B ${dots(state.balls, 3, 'ball')}</span><span>S ${dots(state.strikes, 2, 'strike')}</span></div>
      </div>
      ${badgeHTML(getSyncStatus(), true)}
    </header>
    <div class="batter-bar bp">
      <div class="batter-name"><span class="label">Live BP${t.name ? ` · ${esc(t.name)}` : ''}${S.current.game.live
        ? ` <button class="live-dot bp-live" data-act="live-status" aria-label="Live graphic status">${liveDotHTML()}</button>` : ''}</span>
        <strong>${state.awaitingBatter ? '<span class="muted">Pick the batter</span>' : playerLabel(batter)}</strong><span class="muted"> · PA ${state.paNumber}</span></div>
      <div class="last ${S.current.last?.paEnd ? 'pa-end' : ''}">${S.current.last?.html || '&nbsp;'}</div>
      <div class="muted small deck">${t.pitcher ? `P: ${esc(t.pitcher)} (${t.pitcherPitches})` : 'P: not entered'} · ${state.pitchNumber} pitches${!state.awaitingBatter && abs ? ` · ${esc(batter.name)} ${abs} PA today` : ''}</div>
    </div>
    <main class="tracker ${pending ? 'tree' : ''} ${asking && !pending ? 'whoup-mode' : ''}">
      ${pending ? treeHTML() : asking ? whoUpHTML() : `
      ${padGroup('Pitch', 'pitchType', { FB: 'Fastball', CB: 'Curveball' }, 2)}
      ${padGroup('Zone', 'zone', { IN: 'In', OUT: 'Out' }, 2)}
      ${padGroup('Batter', 'action', { TAKE: 'Take', SWING: 'Swing', FOUL: 'Foul', IN_PLAY: 'In play' }, 4)}`}
    </main>
    <footer class="actions bp">
      <button data-act="undo" ${activeEvents(S.current.events).length ? '' : 'disabled'}>↶ Undo</button>
      <button data-act="next" ${pending || state.awaitingBatter ? 'disabled' : ''}>End AB</button>
      <button data-act="bp-batter" ${pending || asking ? 'disabled' : ''}>Batter</button>
      <button data-act="bp-pitcher">Pitcher</button>
      <button data-act="log">Log</button>
    </footer>`;
  app.onclick = (e) => { queue = queue.then(() => handleTrackerClick(e)).catch((err) => toast(`Error: ${esc(err.message)}`, 'error')); };
  const input = document.getElementById('bp-name');
  if (input) input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); document.querySelector('[data-act=bp-other]')?.click(); } };
}

async function pickBatter(p) {
  if (!p?.name) { toast('Type the batter\'s name', 'error'); return; }
  const wasMid = picking;
  await addEvent('batterUp', { name: p.name, number: p.number || '' });
  picking = false;
  S.current.last = { html: `${wasMid ? 'Batter changed: ' : 'Up: '}<b>${playerLabel(p)}</b>`, paEnd: false };
  renderTracker();
}

function showBpPitcherDialog() {
  const t = S.current.state.teams[0];
  const players = bpRoster();
  const dlg = openDialog(`
    <form method="dialog">
      <h2>Pitcher</h2>
      <p class="muted small">Now: ${t.pitcher ? `<b>${esc(t.pitcher)}</b> · ${t.pitcherPitches} pitches` : 'not entered'}. A new pitcher starts a new pitch count.</p>
      ${players.length ? `<div class="bench">${players.map((p, i) => `<button type="button" data-act="bp-p" data-i="${i}" ${p.name === t.pitcher ? 'disabled' : ''}>${rosterPlayerLabel(p)}</button>`).join('')}</div>` : ''}
      <label>Or type a name<input name="pitcher" autocapitalize="words" autocomplete="off"></label>
      <div class="row-buttons">
        <button type="button" data-act="close">Cancel</button>
        <button type="button" class="primary" data-act="bp-p-save">Save</button>
      </div>
    </form>`, (act, btn, d) => {
    let name = null;
    if (act === 'bp-p') name = players[Number(btn.dataset.i)]?.name;
    else if (act === 'bp-p-save') {
      const typed = d.querySelector('[name=pitcher]').value.trim();
      name = findByName(players, typed)?.name || typed;
    } else return;
    if (!name || name === t.pitcher) { d.close(); return; }
    d.close();
    queue = queue.then(async () => {
      await addEvent('pitcher', { team: 0, name });
      S.current.last = { html: `New pitcher: <b>${esc(name)}</b>`, paEnd: false };
      renderTracker();
    }).catch((err) => toast(`Error: ${esc(err.message)}`, 'error'));
  });
  dlg.querySelector('form').onsubmit = (e) => e.preventDefault();
}

export function renderTracker() {
  if (S.current.state.bp) { renderBpTracker(); return; }
  if (S.current.game.live && S.current.state.teams.length > 1) { renderLiveTracker(); return; }
  const { state } = S.current;
  const bi = battingIndex(state);
  const bt = battingTeam(state);
  const two = state.teams.length > 1;
  const batter = currentBatter(state);
  const onDeck = bt.lineup[(bt.slot + 1) % bt.lineup.length];
  const pitcher = fieldingTeam(state).pitcher;
  const pending = !!state.pending;
  if (!pending) tree = NO_TREE;
  app.classList.add('tracker-mode');
  app.innerHTML = `
    <header class="scorebar">
      <button class="icon" data-act="menu" aria-label="Menu">☰</button>
      <div class="count" aria-label="Count ${state.balls} balls ${state.strikes} strikes, ${state.outs} out">
        <div class="count-num">${state.balls}<span>-</span>${state.strikes}</div>
        <div class="count-dots"><span>B ${dots(state.balls, 3, 'ball')}</span><span>S ${dots(state.strikes, 2, 'strike')}</span><span>O ${dots(state.outs, 2, 'out')}</span></div>
      </div>
      ${badgeHTML(getSyncStatus(), true)}
    </header>
    <div class="batter-bar">
      <div class="batter-name"><span class="label">${two ? `${halfLabel(state)} ${teamLabel(state, bi)} · ` : ''}Batting ${bt.slot + 1}</span>
        <strong>${playerLabel(batter)}</strong><span class="muted"> · PA ${state.paNumber}</span></div>
      <div class="stepper inning" aria-label="Inning ${two ? halfLabel(state) : state.inning}">
        <button data-act="half" data-delta="-1" aria-label="Previous ${two ? 'half-inning' : 'inning'}" ${pending ? 'disabled' : ''}>−</button>
        <span><small>INN</small>${two ? halfLabel(state) : state.inning}</span>
        <button data-act="half" data-delta="1" aria-label="Next ${two ? 'half-inning' : 'inning'}" ${pending ? 'disabled' : ''}>+</button>
      </div>
      <div class="last ${S.current.last?.paEnd ? 'pa-end' : ''}">${S.current.last?.html || '&nbsp;'}</div>
      <div class="muted small deck">On deck: ${playerLabel(onDeck)}${pitcher ? ` · P: ${esc(pitcher)} (${fieldingTeam(state).pitcherPitches})` : ` · ${state.pitchNumber} pitches`}</div>
      <div class="stepper outs" aria-label="${state.outs} out">
        <button data-act="outs" data-delta="-1" aria-label="One out fewer" ${pending || !state.outs ? 'disabled' : ''}>−</button>
        <span><small>OUTS</small>${state.outs}</span>
        <button data-act="outs" data-delta="1" aria-label="One more out" ${pending ? 'disabled' : ''}>+</button>
      </div>
    </div>
    <main class="tracker ${pending ? 'tree' : ''}">
      ${pending ? treeHTML() : `
      ${padGroup('Pitch', 'pitchType', { FB: 'Fastball', CB: 'Curveball' }, 2)}
      ${padGroup('Zone', 'zone', { IN: 'In', OUT: 'Out' }, 2)}
      ${padGroup('Batter', 'action', { TAKE: 'Take', SWING: 'Swing', FOUL: 'Foul', IN_PLAY: 'In play' }, 4)}`}
    </main>
    <footer class="actions">
      <button data-act="undo" ${activeEvents(S.current.events).length ? '' : 'disabled'}>↶ Undo</button>
      <button data-act="next" ${pending ? 'disabled' : ''}>Next batter ›</button>
      <button data-act="lineup">Lineup / Subs</button>
      <button data-act="log">Log</button>
    </footer>`;

  app.onclick = (e) => { queue = queue.then(() => handleTrackerClick(e)).catch((err) => toast(`Error: ${esc(err.message)}`, 'error')); };
}

// Live games: the same pads, with the batter in a tidier block, the inning as a chip (it and the
// count open the inning & outs sheet), and runs and runners in a row above the bottom buttons.
// A run is one tap on +; tapping a score opens the score sheet, which can also take runs away.
function renderLiveTracker() {
  const { state } = S.current;
  const bi = battingIndex(state);
  const bt = battingTeam(state);
  const ft = fieldingTeam(state);
  const batter = currentBatter(state);
  const onDeck = bt.lineup[(bt.slot + 1) % bt.lineup.length];
  const pending = !!state.pending;
  if (!pending) tree = NO_TREE;
  const line = batterLine(state);
  const chip = (ti) => `
    <div class="chip ${ti === bi ? 'batting' : ''}">
      <button class="chip-score" data-act="score-sheet" aria-label="${esc(state.teams[ti].name)} ${state.score[ti]} runs: change the score">
        <span>${esc(teamShort(state.teams[ti].name))}</span><b>${state.score[ti]}</b></button>
      <button class="chip-plus" data-act="run" data-team="${ti}" data-delta="1" aria-label="One more run for ${esc(state.teams[ti].name)}">+</button>
    </div>`;
  const base = (i, name) => `<button class="base b${i + 1} ${state.bases[i] ? 'on' : ''}" data-act="base" data-base="${i}"
    aria-label="${name} base: ${state.bases[i] ? 'runner' : 'empty'}" aria-pressed="${state.bases[i]}"><i></i></button>`;
  app.classList.add('tracker-mode');
  app.innerHTML = `
    <header class="scorebar">
      <button class="icon" data-act="menu" aria-label="Menu">☰</button>
      <button class="count count-btn" data-act="fix" aria-label="Count ${state.balls} balls ${state.strikes} strikes, ${state.outs} out: change inning or outs">
        <div class="count-num">${state.balls}<span>-</span>${state.strikes}</div>
        <div class="count-dots"><span>B ${dots(state.balls, 3, 'ball')}</span><span>S ${dots(state.strikes, 2, 'strike')}</span><span>O ${dots(state.outs, 2, 'out')}</span></div>
      </button>
      <button class="inn-chip" data-act="fix" aria-label="Inning ${halfLabel(state)}: change inning or outs">${halfLabel(state)}</button>
      ${badgeHTML(getSyncStatus(), true)}
    </header>
    <div class="who">
      <div class="label">${esc(bt.name)} · batting ${bt.slot + 1}</div>
      <div class="line1"><strong>${playerLabel(batter)}</strong>${line ? `<span class="muted"> · ${esc(line)}</span>` : ''}</div>
      <div class="line2 muted">${ft.pitcher ? `P ${esc(ft.pitcher)} (${ft.pitcherPitches})` : `${state.pitchNumber} pitches`} · next ${playerLabel(onDeck)}</div>
      <div class="last ${S.current.last?.paEnd ? 'pa-end' : ''}">${S.current.last?.html || '&nbsp;'}</div>
    </div>
    <main class="tracker live-pads ${pending ? 'tree' : ''}">
      ${pending ? treeHTML() : `
      ${padGroup('Pitch', 'pitchType', { FB: 'Fastball', CB: 'Curveball' }, 2)}
      ${padGroup('Zone', 'zone', { IN: 'In', OUT: 'Out' }, 2)}
      ${padGroup('Batter', 'action', { TAKE: 'Take', SWING: 'Swing', FOUL: 'Foul', IN_PLAY: 'In play' }, 4)}`}
    </main>
    <div class="liverow">
      ${chip(0)}
      <div class="diamond">${base(1, 'Second')}${base(2, 'Third')}${base(0, 'First')}
        <button class="live-dot" data-act="live-status" aria-label="Live score status">${liveDotHTML()}</button></div>
      ${chip(1)}
    </div>
    <footer class="actions">
      <button data-act="undo" ${activeEvents(S.current.events).length ? '' : 'disabled'}>↶ Undo</button>
      <button data-act="next" ${pending ? 'disabled' : ''}>Next batter ›</button>
      <button data-act="lineup">Lineup / Subs</button>
      <button data-act="log">Log</button>
    </footer>`;
  app.onclick = (e) => { queue = queue.then(() => handleTrackerClick(e)).catch((err) => toast(`Error: ${esc(err.message)}`, 'error')); };
}

// Score sheet (tap a score): runs up or down for both teams.
function showScoreSheet() {
  const html = () => {
    const s = S.current.state;
    const bi = battingIndex(s);
    return `
      <h2>Score</h2>
      <div class="runs2">${[0, 1].map((ti) => `
        <div class="rt ${ti === bi ? 'batting' : ''}"><span>${esc(s.teams[ti].name)}</span>
          <div class="st">
            <button data-act="run" data-team="${ti}" data-delta="-1" aria-label="One run fewer for ${esc(s.teams[ti].name)}" ${s.score[ti] ? '' : 'disabled'}>−</button>
            <b>${s.score[ti]}</b>
            <button class="primary" data-act="run" data-team="${ti}" data-delta="1" aria-label="One more run for ${esc(s.teams[ti].name)}">+</button>
          </div></div>`).join('')}
      </div>
      <p class="muted small">Walks with the bases loaded and home runs add runs by themselves.</p>
      <div class="menu"><button data-act="close" class="primary">Done</button></div>`;
  };
  openDialog(html(), (act, btn, dlg) => {
    if (act !== 'run') return;
    queue = queue.then(async () => {
      await changeRuns(Number(btn.dataset.team), Number(btn.dataset.delta));
      dlg.innerHTML = html();
      renderTracker();
    }).catch((err) => toast(`Error: ${esc(err.message)}`, 'error'));
  });
}

// Inning & outs sheet (tap the count or the inning).
function showFixSheet() {
  const html = () => {
    const s = S.current.state;
    const pending = !!s.pending;
    return `
      <h2>Inning & outs</h2>
      ${pending ? '<p class="muted small">Choose the result of the ball in play first.</p>' : ''}
      <div class="fixrow">
        <div class="stepper" aria-label="Inning ${halfLabel(s)}">
          <button data-act="half" data-delta="-1" aria-label="Previous half-inning" ${pending ? 'disabled' : ''}>−</button>
          <span><small>INN</small>${halfLabel(s)}</span>
          <button data-act="half" data-delta="1" aria-label="Next half-inning" ${pending ? 'disabled' : ''}>+</button>
        </div>
        <div class="stepper" aria-label="${s.outs} out">
          <button data-act="outs" data-delta="-1" aria-label="One out fewer" ${pending || !s.outs ? 'disabled' : ''}>−</button>
          <span><small>OUTS</small>${s.outs}</span>
          <button data-act="outs" data-delta="1" aria-label="One more out" ${pending ? 'disabled' : ''}>+</button>
        </div>
      </div>
      <p class="muted small">Outs, the next half-inning and the batter change by themselves after each play. Use these for anything else (caught stealing, pickoff, a correction).</p>
      <div class="menu"><button data-act="close" class="primary">Done</button></div>`;
  };
  openDialog(html(), (act, btn, dlg) => {
    if (act !== 'half' && act !== 'outs') return;
    queue = queue.then(async () => {
      const delta = Number(btn.dataset.delta);
      if (act === 'half') await changeHalf(delta); else await changeOuts(delta);
      dlg.innerHTML = html();
      renderTracker();
    }).catch((err) => toast(`Error: ${esc(err.message)}`, 'error'));
  });
}

async function changeRuns(team, delta) {
  await addEvent('score', { team, delta });
  S.current.last = { html: `${delta > 0 ? 'Run for' : 'Took a run from'} ${esc(S.current.state.teams[team].name)} · ${scoreLine()}`, paEnd: false };
}

async function changeHalf(delta) {
  await addEvent('half', { delta });
  S.current.last = { html: `Now ${describeHalf()}`, paEnd: false };
}

async function changeOuts(delta) {
  await addEvent('outs', { delta });
  S.current.last = { html: `${delta > 0 ? 'Added' : 'Removed'} an out${halfEndNote()}`, paEnd: false };
}

function liveDotHTML(s = getLiveStatus()) {
  if (s.ok === false) return '<span class="warn">LIVE ⚠</span>';
  return `<span class="${s.ok ? 'ok' : ''}">● LIVE</span>`;
}

onLiveStatus((s) => {
  const dot = document.querySelector('.live-dot');
  if (dot) dot.innerHTML = liveDotHTML(s);
});

// Taps are handled strictly one after another so fast double-taps can't race.
let queue = Promise.resolve();

async function handleTrackerClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn || btn.disabled) return;
  const act = btn.dataset.act;
  if (act === 'pad') {
    const { group, value } = btn.dataset;
    sel[group] = sel[group] === value ? null : value;
    if (sel.pitchType && sel.zone && sel.action) {
      const input = { ...sel };
      // Show all three lit for a moment so the last tap is visibly confirmed. The
      // pitch is saved during the flash, not after it.
      renderTracker();
      await Promise.all([recordPitch(input), new Promise((r) => setTimeout(r, 140))]);
      sel = { pitchType: null, zone: null, action: null };
    }
    renderTracker();
  } else if (act === 'tree-cat') {
    if (!S.current.state.pending) return; // a stale double-tap
    tree = { ...NO_TREE, category: btn.dataset.value };
    const opts = Object.keys(OUTCOME_TREE[tree.category].options);
    if (opts.length === 1) tree.result = opts[0]; // fielder's choice: nothing more to ask
    renderTracker();
  } else if (act === 'tree-result') {
    if (!S.current.state.pending || !tree.category) return;
    tree = { ...tree, result: btn.dataset.value, battedBall: null };
    renderTracker();
  } else if (act === 'tree-batted') {
    if (!S.current.state.pending || !tree.result) return;
    tree = { ...tree, battedBall: btn.dataset.value };
    renderTracker();
  } else if (act === 'tree-fielder') {
    if (!S.current.state.pending || !tree.result || needsBattedBall()) return;
    await recordOutcome({ ...tree, fielder: btn.dataset.value });
    renderTracker();
  } else if (act === 'tree-back') {
    // One step back: how it was hit → hit type → category.
    if (tree.battedBall) tree = { ...tree, battedBall: null };
    else if (tree.result && Object.keys(OUTCOME_TREE[tree.category].options).length > 1) tree = { ...tree, result: null };
    else tree = NO_TREE;
    renderTracker();
  } else if (act === 'undo') {
    await undo();
  } else if (act === 'next') {
    showNextBatterDialog();
  } else if (act === 'half') {
    await changeHalf(Number(btn.dataset.delta));
    renderTracker();
  } else if (act === 'outs') {
    await changeOuts(Number(btn.dataset.delta));
    renderTracker();
  } else if (act === 'score-sheet') {
    showScoreSheet();
  } else if (act === 'fix') {
    showFixSheet();
  } else if (act === 'run') {
    await changeRuns(Number(btn.dataset.team), Number(btn.dataset.delta));
    renderTracker();
  } else if (act === 'base') {
    const base = Number(btn.dataset.base);
    await addEvent('base', { base });
    S.current.last = { html: `${S.current.state.bases[base] ? 'Runner on' : 'Nobody on'} ${['first', 'second', 'third'][base]}`, paEnd: false };
    renderTracker();
  } else if (act === 'live-status') {
    const ls = getLiveStatus();
    toast(ls.ok === false ? `Live score not sent: ${esc(ls.error)}. Pitches are safe and upload as usual`
      : ls.ok ? `Live score sent ${new Date(ls.lastOk).toLocaleTimeString()}` : 'Live score: sending…', ls.ok === false ? 'error' : '');
  } else if (act === 'bp-same') {
    if (S.current.state.awaitingBatter && S.current.state.batter) await pickBatter(S.current.state.batter);
  } else if (act === 'bp-pick') {
    const p = bpRoster()[Number(btn.dataset.i)];
    if (p) await pickBatter(p);
  } else if (act === 'bp-other') {
    const typed = document.getElementById('bp-name')?.value.trim() || '';
    const roster = bpRoster();
    const p = findByName(roster, typed) || findByNumber(roster, typed.replace(/^#/, ''))
      || (typed ? { name: typed, number: '' } : null);
    await pickBatter(p);
  } else if (act === 'bp-batter') {
    picking = true;
    renderTracker();
  } else if (act === 'bp-cancel') {
    picking = false;
    renderTracker();
  } else if (act === 'bp-pitcher') {
    showBpPitcherDialog();
  } else if (act === 'lineup') {
    showLineupDialog();
  } else if (act === 'log') {
    showLogDialog();
  } else if (act === 'menu') {
    showMenu();
  } else if (act === 'sync') {
    showSyncDialog();
  }
}

function scoreLine(state = S.current.state) {
  return state.teams.map((t, i) => `${esc(teamShort(t.name))} ${state.score[i]}`).join(' – ');
}

function describeHalf(state = S.current.state) {
  if (state.teams.length < 2) return `inning ${state.inning}`;
  return `${state.half === 'bottom' ? 'bottom' : 'top'} ${state.inning}, ${teamLabel(state, battingIndex(state))} batting`;
}

// After an event: if it made the third out, say so (and pop a toast: the batting team changed).
function halfEndNote() {
  if (!S.current.state.lastHalfEnd) return '';
  toast(`3 outs · ${describeHalf()}`, 'pa-end');
  return ` · <b>3 outs</b> → ${describeHalf()}`;
}

async function recordPitch(input) {
  const ev = await addEvent('pitch', input);
  const r = ev.row;
  let msg = `Last: ${PITCH_TYPES[input.pitchType]} · ${input.zone === 'IN' ? 'In' : 'Out'} · ${ACTIONS[input.action]} → <b>${RESULT_LABELS[r.result]}</b>`;
  if (r.pa_end && r.pa_end !== 'in_play') {
    msg += ` · <b>${PA_END_LABELS[r.pa_end]}</b>${halfEndNote()}`;
  }
  S.current.last = { html: msg, paEnd: !!r.pa_end };
  await refreshPending();
  syncSoon();
}

async function recordOutcome({ category, result, battedBall, fielder }) {
  const data = { pitchId: S.current.state.pending.pitchId, category, result, fielder };
  if (battedBall) data.battedBall = battedBall;
  const ev = await addEvent('outcome', data);
  const p = ev.paRow;
  S.current.last = {
    html: `<b>${esc(p.batter)}: ${paTag(p)}</b>${halfEndNote()}`,
    paEnd: true,
  };
  tree = NO_TREE;
  await refreshPending();
  syncSoon();
}

function showNextBatterDialog() {
  const batter = playerLabel(currentBatter(S.current.state));
  const bp = !!S.current.state.bp;
  const reasons = Object.entries(NEXT_BATTER_REASONS).filter(([k]) => !bp || BP_NEXT_REASONS.includes(k));
  openDialog(`
    <h2>${bp ? 'End the at-bat: why?' : 'Next batter: why?'}</h2>
    <p class="muted small">${batter}'s plate appearance ends without a pitch result.</p>
    <div class="menu reasons">
      ${reasons.map(([k, r]) => `<button data-act="reason" data-reason="${k}" class="${k === 'other' ? '' : 'primary'}">${r.label}${r.outs ? ' <span class="muted-on">· 1 out</span>' : ''}</button>`).join('')}
      <button data-act="close">Cancel</button>
    </div>
    <p class="muted small">“Other / correction” only ${bp ? 'ends the at-bat' : 'moves to the next batter'} and records no result.</p>`, (act, btn, dlg) => {
    if (act !== 'reason') return;
    dlg.close();
    queue = queue.then(async () => {
      const reason = btn.dataset.reason;
      const ev = await addEvent('nextBatter', { reason });
      S.current.last = ev.paRow
        ? { html: `<b>${esc(ev.paRow.batter)}: ${PA_RESULTS[reason].label}</b>${halfEndNote()}`, paEnd: true }
        : { html: bp ? 'At-bat ended' : 'Moved to next batter', paEnd: false };
      renderTracker();
      if (ev.paRow) { await refreshPending(); syncSoon(); }
    }).catch((err) => toast(`Error: ${esc(err.message)}`, 'error'));
  });
}

// "Single · Line drive (CF)": a PA row's result as the app shows it. Outs and errors already
// name the batted ball in their label, so it's only added for hits.
export function paTag(p) {
  const how = p.category === 'hit' && BATTED_BALLS[p.batted_ball] ? ` · ${BATTED_BALLS[p.batted_ball]}` : '';
  return `${esc(p.result_label)}${how}${p.fielder ? ` (${esc(p.fielder)})` : ''}`;
}

function describeEvent(ev) {
  switch (ev.type) {
    case 'pitch': return `pitch (${PITCH_TYPES[ev.data.pitchType]}, ${ACTIONS[ev.data.action]})`;
    case 'outcome': return `result (${PA_RESULTS[ev.data.result]?.label || ev.data.result})`;
    case 'nextBatter': return ev.data.reason && ev.data.reason !== 'other'
      ? `next batter (${NEXT_BATTER_REASONS[ev.data.reason].label})` : 'next batter';
    case 'setBatter': return 'batter change';
    case 'batterUp': return `batter pick (${esc(ev.data.name)})`;
    case 'sub': return `substitution (${esc(ev.data.name)})`;
    case 'pitcher': return `pitcher change (${esc(ev.data.name)})`;
    case 'inning': case 'half': return 'inning change';
    case 'outs': return 'out change';
    case 'score': return ev.data.delta > 0 ? 'run' : 'run removed';
    case 'base': return 'runner change';
    default: return ev.type;
  }
}

async function undo() {
  const last = activeEvents(S.current.events).at(-1);
  if (!last) return;
  if (last.row || last.paRow) {
    // Keep a tombstone so the rows are marked deleted in the sheet too.
    const t = { ...last, deleted: 1, dirty: 1, rev: last.rev + 1 };
    if (t.row) t.row = { ...t.row, deleted: true };
    if (t.paRow) t.paRow = { ...t.paRow, deleted: true };
    const writes = [t];
    if (last.type === 'outcome') {
      const pitch = S.current.events.find((e) => e.id === last.data.pitchId);
      if (pitch?.row) writes.push(withRow(pitch, { pa_result: '' }));
    }
    await db.putEvents(writes);
    replaceEvents(writes);
  } else {
    await db.deleteEvent(last.id);
    S.current.events = S.current.events.filter((e) => e !== last);
  }
  S.current.state = replay(S.current.game, S.current.events);
  pushLive();
  sel = { pitchType: null, zone: null, action: null };
  tree = NO_TREE;
  picking = false;
  S.current.last = { html: `Undid ${describeEvent(last)}`, paEnd: false };
  renderTracker();
  await refreshPending();
  syncSoon();
}
