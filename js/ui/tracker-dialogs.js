// The tracker's dialogs that change or show the whole game: lineup and substitutions, the log, the menu.

import * as db from '../db.js';
import {
  ACTIONS, RESULT_LABELS, PA_END_LABELS, activeEvents, battingIndex, fieldingIndex, battingTeam,
  gameTeams,
} from '../game.js';
import { syncNow, getSyncStatus } from '../sync.js';
import { findByName } from '../roster.js';
import { backupJSON, exportCSV, exportPaCSV } from '../backup.js';
import { esc } from '../dom.js';
import { S } from './state.js';
import { openDialog, toast } from './common.js';
import { showHome } from './home.js';
import { rosterDatalist, rosterPlayerLabel, wireRosterInputs } from './setup.js';
import { addEvent, paTag, pushLive, renderTracker, teamLabel } from './tracker.js';

// Who has already played for a team in this game (starters, subs and pitchers),
// so the bench can mark players who were taken out.
function playedFor(ti) {
  const start = gameTeams(S.current.game)[ti];
  const batted = new Set(start.lineup.map((p) => p.name));
  const pitched = new Set(start.pitcher ? [start.pitcher] : []);
  for (const e of activeEvents(S.current.events)) {
    if ((e.data?.team ?? 0) !== ti) continue;
    if (e.type === 'sub') batted.add(e.data.name);
    else if (e.type === 'pitcher' && e.data.name) pitched.add(e.data.name);
  }
  return { batted, pitched };
}

export function showLineupDialog() {
  const { state } = S.current;
  const bi = battingIndex(state);
  const fi = fieldingIndex(state);
  const two = state.teams.length > 1;
  // Batting team first: that's where substitutions usually happen.
  const order = two ? [bi, 1 - bi] : [0];
  const rosterOf = (ti) => gameTeams(S.current.game)[ti]?.roster?.players;
  const subBtn = (ti, slot, what) => `<button type="button" class="sub-btn" data-act="sub-target" data-team="${ti}" data-slot="${slot}" aria-label="Sub ${what} from the bench">⇄</button>`;
  const sections = order.map((ti) => {
    const t = state.teams[ti];
    const players = rosterOf(ti);
    const has = !!players?.length;
    const list = has ? ` list="sub-list-${ti}" autocomplete="off"` : '';
    const rows = t.lineup.map((p, i) => `
      <div class="lineup-row${has ? ' with-sub' : ''}" data-row="${ti}-${i}">
        ${ti === bi
          ? `<label class="slot-radio"><input type="radio" name="current" value="${i}" ${i === t.slot ? 'checked' : ''}><span>${i + 1}</span></label>`
          : `<span class="slot">${i + 1}</span>`}
        <input name="t${ti}_num${i}" class="num" inputmode="numeric" value="${esc(p.number)}" placeholder="#">
        <input name="t${ti}_name${i}" value="${esc(p.name)}" autocapitalize="words"${list}>
        ${has ? subBtn(ti, i, `batter ${i + 1}`) : ''}
      </div>`).join('');
    return `<fieldset class="team">
      ${two ? `<legend>${teamLabel(state, ti)} <span class="muted">· ${ti === bi ? 'batting' : 'in the field'}</span></legend>` : ''}
      ${rows}
      <label>${two ? `${teamLabel(state, ti)} pitcher${ti === fi ? ' <span class="muted">(pitching now)</span>' : ''}` : 'Pitcher'}</label>
      <div class="pitcher-row${has ? ' with-sub' : ''}" data-row="${ti}-p">
        <input name="t${ti}_pitcher" value="${esc(t.pitcher)}" autocapitalize="words" aria-label="Pitcher"${list}>
        ${has ? subBtn(ti, 'p', 'the pitcher') : ''}
      </div>
      ${has ? `<div class="sub-bench" id="sub-bench-${ti}"></div>` : ''}
      ${rosterDatalist(`sub-list-${ti}`, players)}
    </fieldset>`;
  }).join('');
  const dlg = openDialog(`
    <form method="dialog" id="lineup-form">
      <h2>Lineup &amp; substitutions</h2>
      <p class="muted small">${order.some((ti) => rosterOf(ti)?.length) ? 'Tap ⇄ on a spot, then a player from the bench, or edit a name.' : 'Edit a name to substitute that spot.'} The selected circle is the current batter.</p>
      ${sections}
      <div class="row-buttons sticky-actions">
        <button type="button" data-act="close">Cancel</button>
        <button type="button" class="primary" data-act="save">Save</button>
      </div>
    </form>`, async (act, btn, d) => {
    if (act === 'sub-target') {
      const t = { team: Number(btn.dataset.team), slot: btn.dataset.slot };
      target = target && target.team === t.team && target.slot === t.slot ? null : t;
      drawBenches();
      if (target) d.querySelector(`#sub-bench-${target.team}`)?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (act === 'sub-in') {
      const ti = Number(btn.dataset.team);
      const p = rosterOf(ti)[Number(btn.dataset.i)];
      if (!target || target.team !== ti) { toast('Tap ⇄ next to the spot to fill first'); return; }
      if (!p) return;
      if (target.slot === 'p') input(ti, 'pitcher').value = p.name;
      else {
        input(ti, `name${target.slot}`).value = p.name;
        input(ti, `num${target.slot}`).value = p.number;
      }
      target = null;
      drawBenches();
      return;
    }
    if (act !== 'save') return;
    const f = new FormData(d.querySelector('form'));
    let changes = 0;
    for (const ti of order) {
      for (let i = 0; i < state.teams[ti].lineup.length; i++) {
        const name = String(f.get(`t${ti}_name${i}`)).trim();
        const number = String(f.get(`t${ti}_num${i}`)).trim();
        const p = S.current.state.teams[ti].lineup[i];
        if (name && (name !== p.name || number !== p.number)) {
          await addEvent('sub', { team: ti, slot: i, name, number, replaced: p.name });
          changes++;
        }
      }
      const pitcher = String(f.get(`t${ti}_pitcher`)).trim();
      if (pitcher !== S.current.state.teams[ti].pitcher) { await addEvent('pitcher', { team: ti, name: pitcher }); changes++; }
    }
    const slot = Number(f.get('current'));
    if (slot !== battingTeam(S.current.state).slot) { await addEvent('setBatter', { slot }); changes++; }
    d.close();
    if (changes) toast(`Saved ${changes} change${changes > 1 ? 's' : ''}`);
    renderTracker();
  });

  // The bench: roster players not in the lineup as edited so far. Batting spots
  // take anyone who isn't batting; the pitcher can be anyone but the current one.
  let target = null; // { team, slot: index | 'p' } waiting for a player
  const input = (ti, kind) => dlg.querySelector(`[name="t${ti}_${kind}"]`);
  const played = Object.fromEntries(order.map((ti) => [ti, playedFor(ti)]));
  const drawBenches = () => {
    dlg.querySelectorAll('[data-row]').forEach((r) => r.classList.toggle('targeted', !!target && r.dataset.row === `${target.team}-${target.slot}`));
    for (const ti of order) {
      const box = dlg.querySelector(`#sub-bench-${ti}`);
      if (!box) continue;
      // Show the bench right under the spot being filled, or at the end of the team.
      const row = target?.team === ti && dlg.querySelector(`[data-row="${ti}-${target.slot}"]`);
      if (row) row.after(box); else box.closest('fieldset').querySelector(`#sub-list-${ti}`).before(box);
      const players = rosterOf(ti);
      const n = state.teams[ti].lineup.length;
      const batting = new Set(Array.from({ length: n }, (_, i) => findByName(players, input(ti, `name${i}`).value)).filter(Boolean));
      const pitcher = findByName(players, input(ti, 'pitcher').value);
      const mine = target?.team === ti ? target : null;
      const forPitcher = mine?.slot === 'p';
      const out = forPitcher ? played[ti].pitched : played[ti].batted;
      const options = players.map((p, i) => ({ p, i }))
        .filter(({ p }) => (forPitcher ? p !== pitcher : !batting.has(p)))
        .map((o) => ({ ...o, out: out.has(o.p.name) }))
        .sort((a, b) => a.out - b.out); // fresh legs first
      const heading = !mine ? `Bench <span class="muted">(${players.length - batting.size})</span>`
        : forPitcher ? 'New pitcher: tap a player'
        : `Sub in at ${Number(mine.slot) + 1}: tap a player`;
      box.innerHTML = `<h3 class="sub">${heading}</h3>
        <div class="bench">
          ${options.map(({ p, i, out: o }) => `<button type="button" data-act="sub-in" data-team="${ti}" data-i="${i}"
            class="${o ? 'played' : ''}"><span>${rosterPlayerLabel(p)}</span>${o ? `<span class="note">${forPitcher ? 'pitched' : 'out'}</span>` : ''}${forPitcher && batting.has(p) && !o ? '<span class="note">batting</span>' : ''}</button>`).join('')
            || '<p class="muted small">Nobody left on the bench.</p>'}
        </div>`;
    }
  };
  dlg.querySelector('form').onsubmit = (e) => e.preventDefault();
  wireRosterInputs(dlg, rosterOf);
  dlg.addEventListener('change', drawBenches); // after the roster fix-ups above
  drawBenches();
}

export function showLogDialog() {
  const active = activeEvents(S.current.events);
  const pitches = active.filter((e) => e.type === 'pitch').map((e) => e.row);
  // One entry per plate appearance: its pitches and, once it's over, its result.
  const byPa = new Map();
  const entry = (r) => {
    if (!byPa.has(r.pa_number)) byPa.set(r.pa_number, { head: r, rows: [], pa: null });
    return byPa.get(r.pa_number);
  };
  for (const e of active) {
    if (e.row) entry(e.row).rows.push(e.row);
    if (e.paRow) entry(e.paRow).pa = e.paRow;
  }
  const where = (r) => (r.session_type === 'bp' ? `P: ${esc(r.pitcher || '?')}`
    : r.half ? `${r.half === 'bottom' ? '▼' : '▲'}${r.inning} ${esc(r.batting_team)}` : `Inn ${r.inning}`);
  const items = [...byPa.entries()].reverse().map(([pa, { head, rows, pa: p }]) => {
    const end = rows.at(-1)?.pa_end;
    const tag = p ? paTag(p) : (end ? PA_END_LABELS[end] : '');
    return `<li><div class="log-head"><strong>PA ${pa}</strong> · ${where(head)} · ${head.batter_number ? `#${esc(head.batter_number)} ` : ''}${esc(head.batter)}
        ${tag ? `<span class="tag">${tag}</span>` : ''}</div>
      <ol>${rows.map((r) => `<li>${r.balls_before}-${r.strikes_before} · ${r.pitch_type} · ${r.zone === 'IN' ? 'In' : 'Out'} · ${ACTIONS[r.action]} → ${RESULT_LABELS[r.result]}</li>`).join('')}</ol></li>`;
  }).join('');
  openDialog(`
    <h2>Pitch log · ${pitches.length} pitches</h2>
    <ul class="log">${items || '<li class="muted">No pitches yet.</li>'}</ul>
    <div class="row-buttons"><button data-act="close" class="primary">Close</button></div>`);
}

export function showMenu() {
  const s = getSyncStatus();
  openDialog(`
    <h2>${esc(S.current.game.gameId)}</h2>
    <p>${s.pending ? `<strong>${s.pending} change${s.pending > 1 ? 's' : ''} not uploaded yet.</strong> Back up if you have no signal.` : 'Everything is uploaded.'}</p>
    <div class="menu">
      <button data-act="backup" class="primary">Back up game (file)</button>
      <button data-act="csv">Export pitches (CSV)</button>
      <button data-act="pa-csv">Export plate appearances (CSV)</button>
      <button data-act="sync">Sync now</button>
      ${!S.current.state.bp && S.current.state.teams.length < 2 ? '' : `<button data-act="live-toggle">${S.current.game.live
        ? `Turn off live ${S.current.state.bp ? 'graphic' : 'score'}` : `Turn on live ${S.current.state.bp ? 'graphic' : 'score'} (stream graphic)`}</button>`}
      <button data-act="exit">Exit to games list</button>
      <button data-act="close">Close</button>
    </div>`, async (act, btn, dlg) => {
    if (act === 'backup') {
      const r = await backupJSON(S.current.game, S.current.events);
      if (r !== 'cancelled') toast('Backup created');
    } else if (act === 'csv') {
      await exportCSV(S.current.game, S.current.events);
    } else if (act === 'pa-csv') {
      await exportPaCSV(S.current.game, S.current.events);
    } else if (act === 'sync') {
      dlg.close();
      await syncNow();
      const after = getSyncStatus();
      toast(after.pending ? `Not synced: ${esc(after.error || 'still pending')}` : 'All synced', after.pending ? 'error' : '');
    } else if (act === 'live-toggle') {
      dlg.close();
      if (!S.current.game.live && !S.settingsCache.url) { toast('Connect a sheet first: the live graphic goes through it', 'error'); return; }
      S.current.game = { ...S.current.game, live: !S.current.game.live };
      await db.putGame(S.current.game);
      renderTracker();
      pushLive();
      toast(`Live ${S.current.state.bp ? 'graphic' : 'score'} ${S.current.game.live ? 'on' : 'off'}`);
    } else if (act === 'exit') {
      if (getSyncStatus().pending && !confirm('Some pitches are not uploaded yet. They stay safe on this device. Exit anyway?')) return;
      dlg.close();
      showHome();
    }
  });
}
