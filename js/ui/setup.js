// Starting a game or a live BP session: teams, lineups (picked from the sheet's rosters) and pitchers.

import * as db from '../db.js';
import { gameDate, localDate } from '../game.js';
import { fetchRosters, fetchSheetGames } from '../sync.js';
import { findByName, findByNumber, rosterForTeam } from '../roster.js';
import { matchPlayers } from '../handoff.js';
import { esc } from '../dom.js';
import { S } from './state.js';
import { LINEUP_SIZE, app, openDialog, toast, uuid } from './common.js';
import { showHome } from './home.js';
import { showTracker } from './tracker.js';

// ---------- rosters ----------
const rosterOption = (p) => `<option value="${esc(p.name)}">${p.number ? `#${esc(p.number)}` : ''}</option>`;
export const rosterDatalist = (id, players) => (players?.length ? `<datalist id="${id}">${players.map(rosterOption).join('')}</datalist>` : '');
export const rosterPlayerLabel = (p) => `${p.number ? `<b>#${esc(p.number)}</b> ` : ''}${esc(p.name)}`;

// Lineup boxes (t<team>_num<i>, t<team>_name<i>, t<team>_pitcher): picking or typing a
// roster name fixes its spelling and fills the number; a roster number fills the name,
// unless a different name was already typed there. `playersFor(team)` gives the roster.
export function wireRosterInputs(root, playersFor) {
  root.addEventListener('change', (e) => {
    const m = /^t(\d+)_(num|name|pitcher)(\d*)$/.exec(e.target.name || '');
    if (!m) return;
    const players = playersFor(Number(m[1]));
    if (!players?.length) return;
    const field = (kind) => root.querySelector(`[name="t${m[1]}_${kind}${m[3]}"]`);
    if (m[2] === 'num') {
      const p = findByNumber(players, e.target.value);
      const name = field('name');
      if (p && name && (!name.value.trim() || name.value === name.defaultValue)) name.value = p.name;
      return;
    }
    const p = findByName(players, e.target.value);
    if (!p) return;
    e.target.value = p.name;
    const num = m[2] === 'name' && field('num');
    if (num) num.value = p.number;
  });
}

// Tap players into the batting order; the result is written into the setup form.
function showRosterPicker(form, t, roster) {
  const players = roster.players;
  const nameOf = (i) => form.querySelector(`[name="t${t}_name${i}"]`);
  const numOf = (i) => form.querySelector(`[name="t${t}_num${i}"]`);
  const pitcherInput = form.querySelector(`[name="t${t}_pitcher"]`);
  // Start from what's in the form already, so reopening the picker keeps the order.
  const order = Array.from({ length: LINEUP_SIZE }, (_, i) => {
    const p = findByName(players, nameOf(i).value);
    return p ? players.indexOf(p) : null;
  }).map((v, i, a) => (v !== null && a.indexOf(v) === i ? v : null));
  let pitcher = findByName(players, pitcherInput.value)?.name || '';

  const render = () => {
    const used = new Set(order.filter((v) => v !== null));
    const filled = used.size;
    return `
      <h2>${esc(roster.name)} · starting ${LINEUP_SIZE}</h2>
      <p class="muted small">Tap players in batting order. ${filled}/${LINEUP_SIZE} picked.</p>
      <ol class="order">
        ${order.map((v, i) => `<li class="${v === null ? 'empty' : ''}">
          <span class="slot">${i + 1}</span>
          <span class="who">${v === null ? '<span class="muted">tap a player below</span>' : rosterPlayerLabel(players[v])}</span>
          ${v === null ? '' : `<span class="moves">
            <button type="button" data-act="up" data-slot="${i}" aria-label="Move up" ${i ? '' : 'disabled'}>↑</button>
            <button type="button" data-act="down" data-slot="${i}" aria-label="Move down" ${i < LINEUP_SIZE - 1 ? '' : 'disabled'}>↓</button>
            <button type="button" data-act="remove" data-slot="${i}" aria-label="Remove">✕</button></span>`}
        </li>`).join('')}
      </ol>
      <h3 class="sub">Bench <span class="muted">(${players.length - filled})</span></h3>
      <div class="bench">
        ${players.map((p, i) => (used.has(i) ? '' : `<button type="button" data-act="add" data-i="${i}">${rosterPlayerLabel(p)}</button>`)).join('')
          || '<p class="muted small">Everyone is in the lineup.</p>'}
      </div>
      <label>Starting pitcher
        <select name="picker-pitcher">
          <option value="">${pitcherInput.value && !pitcher ? esc(pitcherInput.value) : '— none —'}</option>
          ${players.map((p) => `<option value="${esc(p.name)}" ${p.name === pitcher ? 'selected' : ''}>${p.number ? `#${esc(p.number)} ` : ''}${esc(p.name)}</option>`).join('')}
        </select></label>
      <div class="row-buttons">
        <button type="button" data-act="clear">Clear</button>
        <button type="button" data-act="close">Cancel</button>
        <button type="button" class="primary" data-act="use">Use lineup</button>
      </div>`;
  };
  const dlg = openDialog('<div class="picker"></div>', (act, btn, d) => {
    const slot = Number(btn.dataset.slot);
    if (act === 'add') {
      const free = order.indexOf(null);
      if (free < 0) { toast(`The batting order is full. Remove someone first`); return; }
      order[free] = Number(btn.dataset.i);
    } else if (act === 'remove') {
      order[slot] = null;
    } else if (act === 'up' || act === 'down') {
      const to = act === 'up' ? slot - 1 : slot + 1;
      [order[slot], order[to]] = [order[to], order[slot]];
    } else if (act === 'clear') {
      order.fill(null);
    } else if (act === 'use') {
      order.forEach((v, i) => {
        nameOf(i).value = v === null ? '' : players[v].name;
        numOf(i).value = v === null ? '' : players[v].number;
      });
      // "— none —" keeps a pitcher typed by hand who isn't on the roster.
      if (pitcher || findByName(players, pitcherInput.value)) pitcherInput.value = pitcher;
      d.close();
      return;
    } else return;
    draw();
  });
  const box = dlg.querySelector('.picker');
  const draw = () => { const y = dlg.scrollTop; box.innerHTML = render(); dlg.scrollTop = y; };
  dlg.addEventListener('change', (e) => { if (e.target.name === 'picker-pitcher') pitcher = e.target.value; });
  draw();
}

// ---------- setup ----------
export async function showSetup() {
  app.classList.remove('tracker-mode');
  const today = localDate();
  let { rosters, fetchedAt } = await db.getRosters();
  let { games: sheetGames, fetchedAt: gamesFetchedAt } = await db.getSheetGames();
  const localIds = new Set((await db.listGames()).map((g) => g.gameId.trim()));
  const connected = !!S.settingsCache.url;
  // Team 0 is the away team (bats in the top of each inning), team 1 the home team.
  const teamForm = (t, title) => `
    <fieldset class="team">
      <legend>${title}</legend>
      <div class="roster-choice" id="roster-choice-${t}"></div>
      <label>Team name<input name="t${t}_team" value="${t ? 'Home' : 'Away'}" autocapitalize="words"></label>
      <label>Starting pitcher <span class="muted">(optional)</span><input name="t${t}_pitcher" autocapitalize="words" autocomplete="off" list="roster-list-${t}"></label>
      <h3>Batting order <span class="muted">(blank = Batter 1–9)</span></h3>
      ${Array.from({ length: LINEUP_SIZE }, (_, i) => `
        <div class="lineup-row">
          <span class="slot">${i + 1}</span>
          <input name="t${t}_num${i}" inputmode="numeric" placeholder="#" class="num" autocomplete="off">
          <input name="t${t}_name${i}" placeholder="Batter ${i + 1}" autocomplete="off" autocapitalize="words" list="roster-list-${t}">
        </div>`).join('')}
      <div id="roster-lists-${t}"></div>
    </fieldset>`;

  app.innerHTML = `
    <header class="bar">
      <button class="icon" data-act="back" aria-label="Back">‹</button>
      <h1>New game</h1>
      <span></span>
    </header>
    <main class="page">
      <form id="setup" autocomplete="off">
        ${connected || sheetGames.length ? '<div class="existing-game" id="existing-game"></div>' : ''}
        <label>Game ID<input name="gameId" required value="${today}-" autocapitalize="characters" pattern="\\s*\\d{4}-\\d{2}-\\d{2}.*" title="Start with the date, like ${today}-OPPONENT GAME 1"></label>
        <p class="muted small">Starts with the game's date (YYYY-MM-DD). For a doubleheader add GAME 1 or GAME 2.</p>
        ${connected ? '<div class="roster-status" id="roster-status"></div>' : ''}
        <label class="check live-toggle"><input type="checkbox" name="live" ${connected ? '' : 'disabled'}>
          <span>Live score on the stream<br><span class="muted small">${connected
    ? 'Adds the score and runners to the tracker, and sends the game to BaseballCam’s score graphic after every tap.'
    : 'Connect a sheet first (Settings): the live score goes through it.'}</span></span></label>
        <div class="teams">
          ${teamForm(0, 'Away team <span class="muted">· bats first</span>')}
          ${teamForm(1, 'Home team')}
        </div>
        <button class="big primary" type="submit">Start game</button>
      </form>
    </main>`;

  const form = document.getElementById('setup');
  const chosen = [null, null]; // roster picked for each team
  let rosterError = connected ? null : '';
  let loading = connected;
  const drawRosters = () => {
    const status = document.getElementById('roster-status');
    if (status) {
      const saved = rosters.length
        ? `${rosters.length} roster${rosters.length > 1 ? 's' : ''} from the sheet${fetchedAt ? ` · ${new Date(fetchedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : ''}`
        : 'No rosters yet. Fill in the <b>Rosters</b> tab of the sheet, then refresh.';
      // Say why a download failed: otherwise an old script or a bad connection looks like an empty tab.
      status.innerHTML = `<span class="small ${rosterError ? 'roster-error' : 'muted'}">${loading ? 'Loading rosters…'
        : rosterError ? `Rosters not loaded: ${esc(rosterError)}${rosters.length ? ` <span class="muted">(using the saved copy: ${saved})</span>` : ''}`
        : saved}</span>
        <button type="button" data-act="refresh-rosters" ${loading ? 'disabled' : ''}>↻ Rosters</button>`;
    }
    for (const t of [0, 1]) {
      // Keep the choice when the list is refreshed, if that roster is still there.
      if (chosen[t]) chosen[t] = rosters.find((r) => r.name === chosen[t].name) || null;
      document.getElementById(`roster-choice-${t}`).innerHTML = rosters.length ? `
        <label>Roster
          <select name="t${t}_roster">
            <option value="">— type the lineup —</option>
            ${rosters.map((r, i) => `<option value="${i}" ${r === chosen[t] ? 'selected' : ''}>${esc(r.name)} (${r.players.length})</option>`).join('')}
          </select></label>
        ${chosen[t] ? `<button type="button" class="primary pick" data-act="pick" data-team="${t}">Pick starting ${LINEUP_SIZE} from ${esc(chosen[t].name)}</button>` : ''}` : '';
      document.getElementById(`roster-lists-${t}`).innerHTML = rosterDatalist(`roster-list-${t}`, chosen[t]?.players);
    }
  };
  const refreshRosters = async (quiet) => {
    loading = true;
    drawRosters();
    try {
      ({ rosters, fetchedAt } = await fetchRosters());
      rosterError = null;
      if (!quiet) toast(rosters.length ? `${rosters.length} roster${rosters.length > 1 ? 's' : ''} loaded` : 'The Rosters tab is empty');
    } catch (err) {
      rosterError = err.message;
    }
    loading = false;
    if (document.body.contains(form)) drawRosters();
  };
  if (connected) refreshRosters(true); else drawRosters(); // the saved copy is shown meanwhile, and used offline
  wireRosterInputs(form, (t) => chosen[t]?.players);

  // A game already in the sheet (scored from its scoresheet): pick it to track its pitches under
  // the same game ID, with its teams, starting lineups and pitchers filled in.
  let gamesError = connected ? null : '';
  let gamesLoading = connected;
  let picked = '';
  const drawGames = () => {
    const box = document.getElementById('existing-game');
    if (!box) return;
    const when = gamesFetchedAt ? ` · ${new Date(gamesFetchedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : '';
    const status = gamesLoading ? 'Loading games…'
      : gamesError ? `Games not loaded: ${esc(gamesError)}${sheetGames.length ? ' <span class="muted">(using the saved list)</span>' : ''}`
      : sheetGames.length ? `${sheetGames.length} game${sheetGames.length > 1 ? 's' : ''} in the sheet${when}`
      : 'No games in the sheet’s PlayByPlay tab yet.';
    box.innerHTML = `
      <label>Game already in the sheet <span class="muted">(optional)</span>
        <select name="sheet_game" ${sheetGames.length ? '' : 'disabled'}>
          <option value="">— a new game —</option>
          ${sheetGames.map((g, i) => `<option value="${i}" ${g.id === picked ? 'selected' : ''}>${esc(g.id)}${
            g.teams[0].name && g.teams[1].name ? ` (${esc(g.teams[0].name)} @ ${esc(g.teams[1].name)})` : ''}${
            localIds.has(g.id) ? ' · on this phone' : ''}</option>`).join('')}
        </select></label>
      <div class="roster-status"><span class="small ${gamesError ? 'roster-error' : 'muted'}">${status}</span>
        ${connected ? `<button type="button" data-act="refresh-games" ${gamesLoading ? 'disabled' : ''}>↻ Games</button>` : ''}</div>`;
  };
  const refreshGames = async (quiet) => {
    gamesLoading = true;
    drawGames();
    try {
      ({ games: sheetGames, fetchedAt: gamesFetchedAt } = await fetchSheetGames());
      gamesError = null;
      if (!quiet) toast(sheetGames.length ? `${sheetGames.length} game${sheetGames.length > 1 ? 's' : ''} loaded` : 'No games in the sheet yet');
    } catch (err) {
      gamesError = err.message;
    }
    gamesLoading = false;
    if (document.body.contains(form)) drawGames();
  };
  // Fills the form from a sheet game. A roster named like the team gives the numbers.
  const useSheetGame = (g) => {
    picked = g.id;
    form.querySelector('[name="gameId"]').value = g.id;
    g.teams.forEach((team, t) => {
      const roster = rosterForTeam(rosters, team.name);
      chosen[t] = roster;
      const players = roster?.players;
      form.querySelector(`[name="t${t}_team"]`).value = team.name || (t ? 'Home' : 'Away');
      form.querySelector(`[name="t${t}_pitcher"]`).value = findByName(players, team.pitcher)?.name || team.pitcher;
      team.lineup.forEach((name, i) => {
        const p = findByName(players, name);
        form.querySelector(`[name="t${t}_name${i}"]`).value = p?.name || name;
        form.querySelector(`[name="t${t}_num${i}"]`).value = p?.number || '';
      });
    });
    drawRosters();
    if (localIds.has(g.id)) toast('This game is on this phone already. To keep tracking it, open it from the Games list instead');
    else toast(`Filled in from the sheet: ${esc(g.id)}`);
  };
  if (connected) refreshGames(true); else drawGames();
  form.addEventListener('change', (e) => {
    if (e.target.name !== 'sheet_game') return;
    const g = sheetGames[e.target.value];
    if (g) useSheetGame(g); else picked = '';
  });
  form.addEventListener('change', (e) => {
    const m = /^t(\d)_roster$/.exec(e.target.name || '');
    if (!m) return;
    const t = Number(m[1]);
    const before = chosen[t];
    chosen[t] = rosters[e.target.value] || null;
    // Name the team after its roster, unless a name was typed by hand.
    const team = form.querySelector(`[name="t${t}_team"]`);
    if (chosen[t] && [team.defaultValue, before?.name, ''].includes(team.value.trim())) team.value = chosen[t].name;
    drawRosters();
    if (chosen[t]) showRosterPicker(form, t, chosen[t]);
  });

  app.onclick = (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'back') showHome();
    else if (btn.dataset.act === 'refresh-rosters') refreshRosters(false);
    else if (btn.dataset.act === 'refresh-games') refreshGames(false);
    else if (btn.dataset.act === 'pick') {
      const t = Number(btn.dataset.team);
      if (chosen[t]) showRosterPicker(form, t, chosen[t]);
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const gameId = String(f.get('gameId')).trim();
    const teams = [0, 1].map((t) => {
      const lineup = [];
      for (let i = 0; i < LINEUP_SIZE; i++) {
        const name = String(f.get(`t${t}_name${i}`)).trim();
        const number = String(f.get(`t${t}_num${i}`)).trim();
        if (name || number) lineup.push({ name: name || `Batter ${i + 1}`, number });
      }
      // Opponent's lineup unknown? Track them by batting-order spot.
      if (!lineup.length) for (let i = 0; i < LINEUP_SIZE; i++) lineup.push({ name: `Batter ${i + 1}`, number: '' });
      return {
        name: String(f.get(`t${t}_team`)).trim() || (t ? 'Home' : 'Away'),
        pitcher: String(f.get(`t${t}_pitcher`)).trim(),
        lineup,
        // A copy of the roster, for substitutions later (works offline, unaffected by sheet edits).
        ...(chosen[t] ? { roster: chosen[t] } : {}),
      };
    });
    if (!gameId) { toast('Enter a game ID', 'error'); return; }
    if (!gameDate(gameId)) { toast(`Start the game ID with its date, like ${localDate()}-OPPONENT GAME 1`, 'error'); return; }
    const game = { key: uuid(), gameId, teams, createdAt: Date.now(), ...(f.get('live') ? { live: true } : {}) };
    await db.putGame(game);
    showTracker(game.key);
  };
}

// Live BP: one team, its own pitchers against its own hitters, batters picked as they come up.
// `plan` comes from the practice planner (js/handoff.js): its players become the session's roster,
// matched to the sheet's rosters where they can be, and the form is filled in for the coach to check.
export async function showBpSetup(plan = null) {
  app.classList.remove('tracker-mode');
  const today = plan?.date || localDate();
  let { rosters, fetchedAt } = await db.getRosters();
  const connected = !!S.settingsCache.url;
  app.innerHTML = `
    <header class="bar">
      <button class="icon" data-act="back" aria-label="Back">‹</button>
      <h1>Live BP</h1>
      <button class="plan-link" data-act="plan-practice">Plan practice ↗</button>
    </header>
    <main class="page">
      <form id="bp-setup" autocomplete="off">
        <p class="muted small">Your own pitchers against your own hitters. No batting order, innings or outs:
          after every at-bat the app asks who's up.</p>
        <label>Session ID<input name="gameId" required value="${today}-BP" autocapitalize="characters" pattern="\\s*\\d{4}-\\d{2}-\\d{2}.*" title="Start with the date, like ${today}-BP"></label>
        ${connected ? '<div class="roster-status" id="roster-status"></div>' : ''}
        <fieldset class="team">
          <legend>Team</legend>
          <div class="roster-choice" id="roster-choice-0"></div>
          <label>Team name<input name="t0_team" value="" autocapitalize="words" placeholder="Team"></label>
          <h3>Pitcher <span class="muted">(change any time)</span></h3>
          <div class="bench pitcher-pick" id="pitcher-pick"></div>
          <label><span id="pitcher-label">Pitcher</span><input name="t0_pitcher" autocapitalize="words" autocomplete="off" list="roster-list-0"></label>
          <div id="roster-lists-0"></div>
        </fieldset>
        <label class="check live-toggle"><input type="checkbox" name="live" ${connected ? '' : 'disabled'}>
          <span>Live on the stream<br><span class="muted small">${connected
    ? 'Sends the count, the pitcher and the batter with their line today to BaseballCam’s graphic after every tap.'
    : 'Connect a sheet first (Settings): the live graphic goes through it.'}</span></span></label>
        <button class="big primary" type="submit">Start live BP</button>
      </form>
    </main>`;
  const form = document.getElementById('bp-setup');
  let chosen = null;
  let rosterError = connected ? null : '';
  let loading = connected;
  // The planner's players, as the sheet's rosters have them where found.
  let practice = null, unmatched = [], usePractice = !!plan;
  const matchPractice = () => {
    if (!plan) return;
    const m = matchPlayers(plan.players, rosters);
    practice = { name: `Practice ${plan.date}`, players: m.players };
    unmatched = m.unmatched;
    const team = form.querySelector('[name="t0_team"]');
    const pitcher = form.querySelector('[name="t0_pitcher"]');
    if (!team.dataset.edited) team.value = m.roster?.name || plan.team || 'Team';
    if (!pitcher.dataset.edited) pitcher.value = plan.pitchers ? m.players[0].name : '';
    if (usePractice) chosen = practice;
  };
  if (plan) {
    for (const n of ['t0_team', 't0_pitcher']) form.querySelector(`[name="${n}"]`).addEventListener('input', (e) => { e.target.dataset.edited = '1'; });
  }
  const draw = () => {
    matchPractice();
    const status = document.getElementById('roster-status');
    if (status) {
      status.innerHTML = `<span class="small ${rosterError ? 'roster-error' : 'muted'}">${loading ? 'Loading rosters…'
        : rosterError ? `Rosters not loaded: ${esc(rosterError)}`
        : rosters.length ? `${rosters.length} roster${rosters.length > 1 ? 's' : ''} from the sheet${fetchedAt ? ` · ${new Date(fetchedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : ''}`
        : 'No rosters yet. Fill in the <b>Rosters</b> tab of the sheet, then refresh.'}</span>
        <button type="button" data-act="refresh-rosters" ${loading ? 'disabled' : ''}>↻ Rosters</button>`;
    }
    if (chosen && chosen !== practice) chosen = rosters.find((r) => r.name === chosen.name) || null;
    document.getElementById('roster-choice-0').innerHTML = rosters.length || practice ? `
      <label>Roster <span class="muted">(the batters to pick from)</span>
        <select name="t0_roster">
          <option value="">— type names as they come up —</option>
          ${practice ? `<option value="p" ${chosen === practice ? 'selected' : ''}>Today's practice (${practice.players.length} players)</option>` : ''}
          ${rosters.map((r, i) => `<option value="${i}" ${r === chosen ? 'selected' : ''}>${esc(r.name)} (${r.players.length})</option>`).join('')}
        </select></label>
      ${practice && chosen === practice && unmatched.length ? `<p class="muted small">Not on the sheet's rosters, so recorded under the club app's name: ${unmatched.map(esc).join(', ')}</p>` : ''}` : '';
    document.getElementById('roster-lists-0').innerHTML = rosterDatalist('roster-list-0', chosen?.players);
    drawPitchers();
  };
  // With a roster, the pitcher is a tap on a player; typing stays for anyone else.
  const drawPitchers = () => {
    const box = document.getElementById('pitcher-pick');
    const players = chosen?.players || [];
    const cur = form.querySelector('[name="t0_pitcher"]').value.trim();
    box.hidden = !players.length;
    box.innerHTML = players.map((p, i) => `<button type="button" data-act="pick-pitcher" data-i="${i}"
      class="${p.name === cur ? 'selected' : ''}" aria-pressed="${p.name === cur}">${rosterPlayerLabel(p)}</button>`).join('');
    document.getElementById('pitcher-label').textContent = players.length ? 'Or type a name' : 'Pitcher';
  };
  const refresh = async (quiet) => {
    loading = true;
    draw();
    try {
      ({ rosters, fetchedAt } = await fetchRosters());
      rosterError = null;
      if (!quiet) toast(rosters.length ? `${rosters.length} roster${rosters.length > 1 ? 's' : ''} loaded` : 'The Rosters tab is empty');
    } catch (err) {
      rosterError = err.message;
    }
    loading = false;
    if (document.body.contains(form)) draw();
  };
  if (connected) refresh(true); else draw();
  wireRosterInputs(form, () => chosen?.players);
  form.addEventListener('change', (e) => {
    if (e.target.name === 't0_pitcher') { drawPitchers(); return; }
    if (e.target.name !== 't0_roster') return;
    const before = chosen;
    usePractice = e.target.value === 'p';
    chosen = usePractice ? practice : rosters[e.target.value] || null;
    const team = form.querySelector('[name="t0_team"]');
    if (chosen && chosen !== practice && [before?.name, ''].includes(team.value.trim())) team.value = chosen.name;
    draw();
  });
  app.onclick = (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'back') showHome();
    else if (btn.dataset.act === 'plan-practice') location.href = 'practice/';
    else if (btn.dataset.act === 'refresh-rosters') refresh(false);
    else if (btn.dataset.act === 'pick-pitcher') {
      const p = chosen?.players[Number(btn.dataset.i)];
      const input = form.querySelector('[name="t0_pitcher"]');
      if (p) input.value = input.value === p.name ? '' : p.name; // tap again to clear
      drawPitchers();
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const gameId = String(f.get('gameId')).trim();
    if (!gameId) { toast('Enter a session ID', 'error'); return; }
    if (!gameDate(gameId)) { toast(`Start the session ID with its date, like ${localDate()}-BP`, 'error'); return; }
    const team = {
      name: String(f.get('t0_team')).trim() || chosen?.name || 'Team',
      pitcher: String(f.get('t0_pitcher')).trim(),
      lineup: [],
      ...(chosen ? { roster: chosen } : {}),
    };
    const game = { key: uuid(), gameId, mode: 'bp', teams: [team], createdAt: Date.now(), ...(f.get('live') ? { live: true } : {}) };
    await db.putGame(game);
    showTracker(game.key);
  };
}
