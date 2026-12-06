/**
 * PitchTracker – Google Sheets receiver.
 *
 * Setup (once):
 *  1. In your Google Sheet: Extensions → Apps Script. Replace the code with this file.
 *  2. Select the `setup` function in the toolbar and click Run. Approve permissions.
 *     It creates the "Pitches", "PlateAppearances", "Summary" and "Rosters" sheets and logs a TOKEN (View → Logs).
 *  3. Deploy → New deployment → type "Web app".
 *     Execute as: Me.  Who has access: Anyone.  → Deploy, copy the /exec URL.
 *  4. In the app: Settings → paste the URL and the token → Save → Test connection.
 *  5. Optional: in the app, Settings → Team dashboard shares a read-only link to the
 *     dashboard (dashboard/ next to the app). It carries a separate VIEW_KEY, made on first use.
 *
 * Updating: deploy the new version of this file (by hand: Deploy → Manage deployments →
 * Edit → Version: New version; or automatically from GitHub, see README). There's no need
 * to run `setup` again: if the columns changed, the first upload after the deploy moves the
 * existing rows into the new layout, after keeping a copy of the old sheet.
 *
 * Rows are upserted by `id`, so the app can safely resend the same pitch.
 */

// The app refuses to sync with a script older than its minimum. Bump this on every change:
// the deploy workflow checks the live script reports it, to confirm the deploy went live.
const VERSION = 21;

const SHEET_NAME = 'Pitches';
// Keep in sync with PITCH_COLUMNS in js/game.js (+ synced_at at the end).
const HEADERS = [
  'id', 'game_id', 'recorded_at', 'inning', 'half', 'batting_team', 'pitching_team',
  'outs_before', 'pa_number', 'pitch_number', 'pitch_in_pa', 'lineup_slot',
  'batter_number', 'batter', 'pitcher', 'pitcher_pitch_count', 'balls_before',
  'strikes_before', 'pitch_type', 'zone', 'action', 'result', 'pa_end', 'pa_result',
  'deleted', 'recorded_by', 'session_type', 'synced_at',
];

const PA_SHEET_NAME = 'PlateAppearances';
// Keep in sync with PA_COLUMNS in js/game.js (+ synced_at at the end).
const PA_HEADERS = [
  'id', 'game_id', 'recorded_at', 'inning', 'half', 'batting_team', 'pitching_team',
  'outs_before', 'pa_number', 'lineup_slot', 'batter_number', 'batter', 'pitcher',
  'pitches', 'balls', 'strikes', 'result', 'result_label', 'category', 'batted_ball',
  'fielder', 'outs_on_play', 'deleted', 'recorded_by', 'session_type', 'synced_at',
];

// session_type is "game" or "bp" (live batting practice). Rows from before it existed,
// or sent by an older app, are games.
const DEFAULTS = { session_type: 'game' };

// Kept as text (stops "2026-05-01" turning into a date, or "1B" into something else).
const TEXT_COLUMNS = ['id', 'game_id', 'batter_number', 'recorded_by', 'batting_team', 'pitching_team',
  'result', 'fielder', 'pa_result', 'session_type'];

// Rosters tab: blocks of 3 columns side by side (#, Name, a gap), one per team, edited by hand.
//   row 1: "Team" | <team name>      row 2: # | Name      rows 3+: players
// The app downloads them to fill lineups. Any block whose first cell says "Team"
// counts, so a sixth roster can be added by copying a block to the right.
const ROSTER_SHEET_NAME = 'Rosters';
const ROSTER_BLOCKS = 5;
const ROSTER_ROWS = 30; // player rows in the template; reading goes to the last filled row
const ROSTER_MAX_PLAYERS = 40;

// Run once by hand in a new sheet: creates the tabs and the token.
function setup() {
  updateLayout(SpreadsheetApp.getActiveSpreadsheet());
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) {
    token = Utilities.getUuid();
    props.setProperty('TOKEN', token);
  }
  Logger.log('TOKEN (paste into the app settings): ' + token);
}

// Brings both data tabs to the current columns (keeping a copy of any tab whose rows
// have to move) and rebuilds Summary, whose formulas use column letters. Safe to repeat.
function updateLayout(ss) {
  prepareSheet(ss, SHEET_NAME, HEADERS);
  prepareSheet(ss, PA_SHEET_NAME, PA_HEADERS);
  ensureRosters(ss);

  let summary = ss.getSheetByName('Summary');
  if (!summary) summary = ss.insertSheet('Summary');
  summary.clear();
  // Pitches column letters: O pitcher, S pitch_type, T zone, U action, X pa_result, Y deleted, AA session_type
  // PlateAppearances letters: F batting_team, L batter, M pitcher, R result_label, S category, W deleted, Y session_type
  // Game tables leave out live BP; the BP tables show only it (IFERROR: empty until the first session).
  const P = 'Pitches!A:AB';
  const PA = 'PlateAppearances!A:Z';
  const bp = (q) => '=IFERROR(' + q.slice(1) + ', "No live BP recorded yet")';
  const blocks = [
    ['Pitches by pitcher and type', '=QUERY(' + P + ', "select O, count(A) where Y = false and AA <> \'bp\' group by O pivot S", 1)'],
    ['Batter action by pitch type', '=QUERY(' + P + ', "select S, count(A) where Y = false and AA <> \'bp\' group by S pivot U", 1)'],
    ['Zone by pitch type', '=QUERY(' + P + ', "select S, count(A) where Y = false and AA <> \'bp\' group by S pivot T", 1)'],
    ['Ball-in-play results by pitch type', '=QUERY(' + P + ', "select S, count(A) where Y = false and AA <> \'bp\' and U = \'IN_PLAY\' group by S pivot X", 1)'],
    ['Results by batter', '=QUERY(' + PA + ', "select F, L, count(A) where W = false and Y <> \'bp\' group by F, L pivot R", 1)'],
    ['Results against each pitcher', '=QUERY(' + PA + ', "select M, count(A) where W = false and Y <> \'bp\' group by M pivot S", 1)'],
    ['Live BP: pitches by pitcher and type', bp('=QUERY(' + P + ', "select O, count(A) where Y = false and AA = \'bp\' group by O pivot S", 1)')],
    ['Live BP: batter action by pitch type', bp('=QUERY(' + P + ', "select S, count(A) where Y = false and AA = \'bp\' group by S pivot U", 1)')],
    ['Live BP: results by batter', bp('=QUERY(' + PA + ', "select L, count(A) where W = false and Y = \'bp\' group by L pivot R", 1)')],
    ['Live BP: batter vs pitcher (plate appearances)', bp('=QUERY(' + PA + ', "select M, count(A) where W = false and Y = \'bp\' group by M pivot L", 1)')],
  ];
  blocks.forEach(([title, formula], i) => {
    const row = 1 + i * 30;
    summary.getRange(row, 1).setValue(title).setFontWeight('bold');
    summary.getRange(row + 1, 1).setFormula(formula);
  });
}

// Creates the sheet, or brings an existing one up to the current columns.
// Existing rows are moved by column name, after saving a copy of the sheet as it was.
function prepareSheet(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  let moved = null;
  if (lastRow > 0 && lastCol > 0) {
    const old = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
    if (!sameHeaders(old, headers) && lastRow > 1) {
      const lost = old.filter((h) => h && headers.indexOf(h) < 0);
      if (lost.length) throw new Error(name + ': unknown columns ' + lost.join(', ') + '. Move them to another sheet first.');
      const copy = sheet.copyTo(ss);
      copy.setName(name + ' (before update ' + Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd HH-mm') + ')');
      const data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
      const from = headers.map((h) => old.indexOf(h));
      moved = data.map((r) => from.map((i, j) => (i < 0 ? (DEFAULTS[headers[j]] || '') : r[i])));
      sheet.clear();
    }
  }
  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  // Text formats first, so the values written next keep their exact text.
  TEXT_COLUMNS.forEach((h) => {
    const col = headers.indexOf(h) + 1;
    if (col) sheet.getRange(1, col, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  if (moved && moved.length) sheet.getRange(2, 1, moved.length, headers.length).setValues(moved);
}

function sameHeaders(a, b) {
  const trimmed = a.slice();
  while (trimmed.length && trimmed[trimmed.length - 1] === '') trimmed.pop();
  return trimmed.length === b.length && b.every((h, i) => trimmed[i] === h);
}

// Creates the Rosters template if the tab doesn't exist. Never touches an existing one.
// The one exception: an empty template from version 4, which had a Pos column, is
// replaced by the current one (nobody has typed anything into it yet).
function ensureRosters(ss) {
  let sheet = ss.getSheetByName(ROSTER_SHEET_NAME);
  if (sheet && !isEmptyPosTemplate(sheet)) return sheet;
  if (sheet) sheet.clear();
  else sheet = ss.insertSheet(ROSTER_SHEET_NAME);
  if (sheet.getMaxColumns() < ROSTER_BLOCKS * 3) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), ROSTER_BLOCKS * 3 - sheet.getMaxColumns());
  }
  for (let b = 0; b < ROSTER_BLOCKS; b++) {
    const col = 1 + b * 3;
    // Numbers as text, so "07" stays "07".
    sheet.getRange(1, col, ROSTER_ROWS + 2, 1).setNumberFormat('@');
    sheet.getRange(1, col, 2, 2).setValues([['Team', ''], ['#', 'Name']]).setFontWeight('bold');
  }
  sheet.setFrozenRows(2);
  return sheet;
}

function isEmptyPosTemplate(sheet) {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (!lastRow || !lastCol || lastRow > 2) return false;
  const cells = [].concat.apply([], sheet.getRange(1, 1, lastRow, lastCol).getValues()).map(String);
  return cells.indexOf('Pos') >= 0 && cells.every((v) => ['', 'Team', '#', 'Name', 'Pos'].indexOf(v) >= 0);
}

// Reads every roster block that has at least one player.
function readRosters(ss) {
  const sheet = ensureRosters(ss);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 3 || lastCol < 2) return [];
  // One extra column, so the last block's Name is read even if it's the sheet's last filled column.
  const cells = sheet.getRange(1, 1, lastRow, Math.min(sheet.getMaxColumns(), lastCol + 1)).getValues();
  const text = (v) => String(v === null || v === undefined ? '' : v).trim();
  const rosters = [];
  for (let c = 0; c < lastCol; c++) {
    if (text(cells[0][c]).toLowerCase() !== 'team') continue;
    const players = [];
    for (let r = 2; r < cells.length && players.length < ROSTER_MAX_PLAYERS; r++) {
      const name = text(cells[r][c + 1]);
      if (name) players.push({ number: text(cells[r][c]), name: name });
    }
    if (players.length) rosters.push({ name: text(cells[0][c + 1]) || 'Roster ' + (rosters.length + 1), players: players });
  }
  return rosters;
}

function doGet() {
  return json({ ok: true, app: 'PitchTracker', version: VERSION });
}

function doPost(e) {
  // The team dashboard only reads, with its own key (never the token), and doesn't wait for
  // the lock: reading never gets in the way of an upload.
  const body = parseBody_(e);
  if (body && body.action === 'dashboard') return dashboard_(body);
  // The live score for the camera's stream graphic: kept in the script's cache, never in the
  // sheet, so it's fast and never waits for (or holds up) an upload.
  if (body && body.action === 'live') return liveWrite_(body);
  if (body && body.action === 'liveState') return liveRead_(body);
  // The camera (BaseballCam) writes pitch speeds and its stream's video link, with its own key.
  if (body && body.action === 'camera') return cameraWrite_(body);
  // Claude's scoresheet skill writes a checked game here, with its own key (see below).
  if (body && body.action === 'scoresheet') return scoresheetWrite_(body);
  const lock = LockService.getScriptLock();
  // Wait less than the app's request timeout (30 s) so a busy sheet gets a clear
  // answer, and stay inside try: an uncaught error returns Google's HTML error
  // page, which the app can only see as a failed request.
  if (!lock.tryLock(15000)) return json({ ok: false, error: 'Sheet busy (another upload is running). Try again' });
  try {
    if (!body) JSON.parse(e.postData.contents); // throws the reason, answered below
    const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || body.token !== token) return json({ ok: false, error: 'Wrong token' });
    if (body.action === 'viewerKey') {
      return json({ ok: true, version: VERSION, key: viewerKey_(body.renew === true) });
    }
    if (body.action === 'cameraKey') {
      return json({ ok: true, version: VERSION, key: cameraKey_(body.renew === true) });
    }
    if (body.action === 'rosters') {
      return json({ ok: true, version: VERSION, rosters: readRosters(SpreadsheetApp.getActiveSpreadsheet()) });
    }
    if (body.action === 'games') {
      return json({ ok: true, version: VERSION, games: readExistingGames_(SpreadsheetApp.getActiveSpreadsheet()) });
    }
    if (!Array.isArray(body.rows)) return json({ ok: false, error: 'No rows' });
    const pas = Array.isArray(body.pas) ? body.pas : [];

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    // First request after a deploy that changed the columns (or a tab was deleted):
    // update the layout now, under the lock, before writing anything.
    if (!layoutCurrent(ss)) updateLayout(ss);
    // Writing in the wrong layout would mix up columns, so never write unless it matches.
    if (!layoutCurrent(ss)) {
      return json({ ok: false, error: 'The sheet columns could not be updated: run setup() in the sheet script' });
    }
    const sheet = ss.getSheetByName(SHEET_NAME);
    const paSheet = ss.getSheetByName(PA_SHEET_NAME);

    const r1 = upsert(sheet, HEADERS, body.rows);
    const r2 = upsert(paSheet, PA_HEADERS, pas);
    return json({ ok: true, version: VERSION, received: r1.received, appended: r1.appended, pas: r2.received });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function layoutCurrent(ss) {
  const sheet = ss.getSheetByName(SHEET_NAME);
  const paSheet = ss.getSheetByName(PA_SHEET_NAME);
  return !!(sheet && paSheet && headersMatch(sheet, HEADERS) && headersMatch(paSheet, PA_HEADERS));
}

function headersMatch(sheet, headers) {
  if (sheet.getLastColumn() < headers.length) return false;
  return sameHeaders(sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String), headers);
}

// Writes rows into the sheet, replacing any row with the same id.
function upsert(sheet, headers, input) {
  // Last copy of each id in this request wins.
  const rows = new Map();
  input.forEach((r) => { if (r && r.id) rows.set(String(r.id), r); });
  if (!rows.size) return { received: 0, appended: 0 };

  const lastRow = sheet.getLastRow();
  const existing = new Map();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, 1).getValues()
      .forEach((v, i) => existing.set(String(v[0]), i + 2));
  }

  const now = new Date();
  const appends = [];
  rows.forEach((r, id) => {
    const values = headers.map((h) => {
      if (h === 'synced_at') return now;
      if (h === 'recorded_at') return r.recorded_at ? new Date(r.recorded_at) : '';
      if (h === 'deleted') return r.deleted === true;
      const v = r[h];
      return v === undefined || v === null || v === '' ? (DEFAULTS[h] || '') : v;
    });
    const rowNum = existing.get(id);
    if (rowNum) sheet.getRange(rowNum, 1, 1, headers.length).setValues([values]);
    else appends.push(values);
  });
  if (appends.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, appends.length, headers.length).setValues(appends);
  }
  return { received: rows.size, appended: appends.length };
}

function parseBody_(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    return body && typeof body === 'object' ? body : null;
  } catch (err) {
    return null;
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---- Team dashboard (read-only) ----
// dashboard/ next to the app reads everything it shows with one request: {action: 'dashboard',
// key}. The key is VIEW_KEY, not the upload TOKEN: it can only read, and replacing it (from the
// app's Settings, which needs the TOKEN) stops every old dashboard link without touching uploads.

const VIEW_KEY_PROPERTY = 'VIEW_KEY';
const DASH_PITCH_COLUMNS = ['game_id', 'inning', 'half', 'batting_team', 'pitching_team', 'pa_number',
  'pitch_number', 'pitch_in_pa', 'batter', 'pitcher', 'balls_before', 'strikes_before', 'pitch_type',
  'zone', 'action', 'result', 'pa_end', 'session_type', 'recorded_at', 'pitcher_pitch_count', 'speed_mph'];
// speed_mph isn't a Pitches column: it comes from the PitchSpeeds tab, joined by the pitch's id.
const DASH_JOINED_COLUMNS = ['speed_mph'];
const DASH_PA_COLUMNS = ['game_id', 'inning', 'half', 'batting_team', 'pitching_team', 'pa_number',
  'batter', 'pitcher', 'pitches', 'result', 'result_label', 'category', 'batted_ball', 'fielder', 'session_type', 'recorded_at'];
const DASH_VIDEO_TIME_COLUMNS = ['game_id', 'event_seq', 'event_code', 'batter', 'seconds'];
// The PlayByPlay columns the dashboard reads (dashboard/model.js and winprob.js): not the video
// formula, which works out every row's time from VideoTimes and takes seconds to read.
const DASH_PBP_COLUMNS = ['game_id', 'event_seq', 'inning', 'half', 'batting_team', 'fielding_team',
  'batter', 'pitcher', 'event_code', 'event_desc', 'is_pa', 'is_ab', 'is_hit', 'bases', 'outs_before',
  'runner_1b_before', 'runner_2b_before', 'runner_3b_before', 'base_state_before', 'outs_on_play', 'outs_after',
  'runner_1b_after', 'runner_2b_after', 'runner_3b_after', 'runs_on_play', 'rbi', 'away_score_before',
  'home_score_before', 'error_fielder', 'error_position', 'outs_after_no_error', 'bases_after_no_error',
  'runs_no_error', 'fielders', 'runner'];

// The current viewer key, made the first time it's asked for. `renew` replaces it.
function viewerKey_(renew) {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty(VIEW_KEY_PROPERTY);
  if (!key || renew) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty(VIEW_KEY_PROPERTY, key);
  }
  return key;
}

function dashboard_(body) {
  const key = PropertiesService.getScriptProperties().getProperty(VIEW_KEY_PROPERTY);
  if (!key || typeof body.key !== 'string' || body.key !== key) {
    return json({ ok: false, code: 'bad_key', error: 'This dashboard link has been replaced. Ask for the new one' });
  }
  try {
    const start = Date.now();
    const ms = {};
    const timed = (name, fn) => { const t = Date.now(); const v = fn(); ms[name] = Date.now() - t; return v; };
    const ss = timed('open', () => SpreadsheetApp.getActiveSpreadsheet());
    let data = null;
    // The fast way: every tab in two calls to the Sheets API. Without the API turned on (or if it
    // fails), each tab is read on its own, which takes a few seconds longer.
    if (typeof Sheets !== 'undefined') {
      try {
        data = readDashboard_(sheetsApiReader_(ss), ms);
        ms.via = 'Sheets API';
      } catch (err) {
        ms.fallback = String(err).slice(0, 200);
      }
    }
    if (!data) {
      data = readDashboard_(tabReader_(ss), ms);
      ms.via = 'tab by tab';
    }
    // A fingerprint of the data: a dashboard that already has this copy (it sends `have`) gets
    // "unchanged" instead of everything again. Every way the sheet can change (uploads, the
    // video tool, hand edits, the Sheets API) shows up here, because it's worked out from what
    // was just read.
    const t = Date.now();
    const text = JSON.stringify(data);
    const hash = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
    ms.hash = Date.now() - t;
    ms.total = Date.now() - start;
    const head = { ok: true, version: VERSION, at: new Date().toISOString(), hash: hash, ms: ms };
    if (body.have === hash) { head.unchanged = true; return json(head); }
    // The data is already text: put it next to the head without stringifying it again.
    return ContentService.createTextOutput(JSON.stringify(head).slice(0, -1) + ',' + text.slice(1))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

// Everything the dashboard gets from the sheet, read through `reader` in two steps: the header
// row of every tab, then only the columns needed (found by header name, so a moved column never
// mixes data up). Columns after the last one needed, such as PlayByPlay's video formula (the
// slowest thing in the sheet to read), are never touched below the header.
function readDashboard_(reader, ms) {
  const timed = (name, fn) => { const t = Date.now(); const v = fn(); ms[name] = Date.now() - t; return v; };
  const tabs = [
    { key: 'pitches', name: SHEET_NAME, wanted: DASH_PITCH_COLUMNS, dropDeleted: true },
    { key: 'pas', name: PA_SHEET_NAME, wanted: DASH_PA_COLUMNS, dropDeleted: true },
    { key: 'pbp', name: PBP_SHEET_NAME, wanted: DASH_PBP_COLUMNS },
    { key: 'videoTimes', name: VIDEO_TIMES_SHEET_NAME, wanted: DASH_VIDEO_TIME_COLUMNS },
    { key: 'videos', name: VIDEO_LINKS_SHEET_NAME },
    { key: 'scoresheets', name: SCORESHEETS_SHEET_NAME },
    { key: 'speeds', name: SPEEDS_SHEET_NAME },
  ];
  const headers = timed('headers', () => reader.headers(tabs.map((t) => t.name)));
  tabs.forEach((t, k) => {
    // null: no such tab (or nothing in it), so nothing to read.
    if (!headers[k]) { t.use = []; return; }
    const header = headers[k].map(cellText);
    if (t.key === 'videos') {
      t.col = videoColumnsOf_(header);
      t.use = 'game_id' in t.col && 'youtube_link' in t.col ? Object.keys(t.col).map((c) => t.col[c]) : [];
      return;
    }
    if (t.key === 'speeds') {
      t.id = header.indexOf('pitch_id');
      t.mph = header.indexOf('speed_mph');
      t.use = t.id >= 0 && t.mph >= 0 ? [t.id, t.mph] : [];
      return;
    }
    t.game = header.indexOf('game_id');
    if (t.key === 'scoresheets') {
      t.url = header.indexOf('scoresheet_url');
      t.use = t.game >= 0 && t.url >= 0 ? [t.game, t.url] : [];
      return;
    }
    t.deleted = t.dropDeleted ? header.indexOf('deleted') : -1;
    t.at = t.wanted.map((h) => (DASH_JOINED_COLUMNS.indexOf(h) >= 0 ? -1 : header.indexOf(h)));
    t.id = t.key === 'pitches' ? header.indexOf('id') : -1;
    t.use = t.game < 0 ? [] : t.at.concat([t.game, t.deleted, t.id]).filter((i) => i >= 0);
  });
  // Each tab's block: from its first column needed to its last, from row 2 down.
  const wanted = tabs.filter((t) => t.use.length);
  wanted.forEach((t) => { t.first = Math.min.apply(null, t.use); t.last = Math.max.apply(null, t.use); });
  const blocks = timed('rows', () => reader.rows(wanted.map((t) => ({ name: t.name, first: t.first, last: t.last }))));
  wanted.forEach((t, k) => { t.values = blocks[k] || []; });
  // Pitch id → speed (mph), from the PitchSpeeds tab.
  const sp = tabs[6];
  const speeds = {};
  (sp.values || []).forEach((row) => {
    const id = cellText(row[sp.id - sp.first]);
    const mph = Number(row[sp.mph - sp.first]);
    if (id && cellText(row[sp.mph - sp.first]) !== '' && mph >= MIN_PITCH_MPH && mph <= MAX_PITCH_MPH) speeds[id] = mph;
  });
  const out = {};
  const tz = reader.timeZone;
  tabs.slice(0, 4).forEach((t) => {
    const rows = [];
    const speedAt = t.wanted.indexOf('speed_mph');
    (t.values || []).forEach((row) => {
      const cell = (i) => row[i - t.first];
      if (!cellText(cell(t.game))) return;
      if (t.deleted >= 0 && (cell(t.deleted) === true || cellText(cell(t.deleted)).toUpperCase() === 'TRUE')) return;
      const r = t.at.map((i, j) => (i < 0 ? '' : t.wanted[j] === 'recorded_at' ? reader.seconds(cell(i)) : dashValue_(cell(i), tz)));
      if (speedAt >= 0 && t.id >= 0) {
        const mph = speeds[cellText(cell(t.id))];
        if (mph !== undefined) r[speedAt] = mph;
      }
      rows.push(r);
    });
    out[t.key] = { cols: t.wanted, rows: rows };
  });
  const v = tabs[4];
  const videos = videoRowsOf_(v.col || {}, v.values || [], reader.seconds, v.first || 0);
  const sc = tabs[5];
  const scoresheets = {};
  (sc.values || []).forEach((row) => {
    const link = scoresheetUrl(row[sc.url - sc.first]);
    const game = cellText(row[sc.game - sc.first]);
    if (game && link) scoresheets[game] = link;
  });
  return {
    pitches: out.pitches,
    pas: out.pas,
    pbp: out.pbp,
    videoTimes: out.videoTimes,
    videos: videoLinksOf_(videos),
    // When each streamed game's video starts, so the dashboard can work out its plays' times.
    videoStarts: videoStartsOf_(videos),
    scoresheets: scoresheets,
  };
}

// Reads a tab at a time through SpreadsheetApp: a few calls to Google for every tab.
function tabReader_(ss) {
  const sheets = {};
  return {
    timeZone: ss.getSpreadsheetTimeZone ? ss.getSpreadsheetTimeZone() : 'UTC',
    seconds: epochSeconds_,
    headers: (names) => names.map((name) => {
      const sheet = ss.getSheetByName(name);
      const lastCol = sheet ? sheet.getLastColumn() : 0;
      const lastRow = sheet ? sheet.getLastRow() : 0;
      sheets[name] = { sheet: sheet, lastRow: lastRow };
      return lastRow >= 1 && lastCol >= 1 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : null;
    }),
    rows: (blocks) => blocks.map((b) => {
      const s = sheets[b.name];
      return s && s.lastRow >= 2 ? s.sheet.getRange(2, b.first + 1, s.lastRow - 1, b.last - b.first + 1).getValues() : [];
    }),
  };
}

// Reads every tab at once through the Sheets API (the advanced service "Google Sheets API", added
// under Services in the script editor): one call for all the header rows, one for all the data.
// Values come unformatted: dates as serial numbers in the spreadsheet's time zone.
function sheetsApiReader_(ss) {
  const id = ss.getId();
  const tz = ss.getSpreadsheetTimeZone();
  const present = {};
  ss.getSheets().forEach((sh) => { present[sh.getName()] = true; });
  const quote = (name) => "'" + name.replace(/'/g, "''") + "'";
  const get = (ranges) => {
    if (!ranges.length) return [];
    const res = Sheets.Spreadsheets.Values.batchGet(id, { ranges: ranges, valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' });
    const got = (res && res.valueRanges) || [];
    if (got.length !== ranges.length) throw new Error('The Sheets API sent ' + got.length + ' ranges for ' + ranges.length);
    return got.map((r) => r.values || []);
  };
  const offsets = {};
  // The time zone's offset from UTC (ms) at a moment, worked out once per hour of time.
  const offset = (ms) => {
    const hour = Math.floor(ms / 3600000);
    if (!(hour in offsets)) {
      const z = Utilities.formatDate(new Date(hour * 3600000), tz, 'Z');
      offsets[hour] = (z[0] === '-' ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3, 5))) * 60000;
    }
    return offsets[hour];
  };
  return {
    timeZone: tz,
    seconds: (v) => {
      if (typeof v !== 'number') return epochSeconds_(v);
      if (!Number.isFinite(v)) return '';
      const local = (v - 25569) * 86400000; // the clock time it shows, as if it were UTC
      return Math.round((local - offset(local - offset(local))) / 1000);
    },
    headers: (names) => {
      const there = names.filter((n) => present[n]);
      const got = get(there.map((n) => quote(n) + '!1:1'));
      return names.map((n) => (present[n] ? got[there.indexOf(n)][0] || [] : null));
    },
    rows: (blocks) => get(blocks.map((b) => quote(b.name) + '!' + columnLetter(b.first + 1) + '2:' + columnLetter(b.last + 1))),
  };
}

// A date cell (or text a date can be read from) as whole seconds since 1970; '' if it isn't one.
function epochSeconds_(v) {
  const ms = v && typeof v.getTime === 'function' ? v.getTime() : typeof v === 'number' ? NaN : Date.parse(cellText(v));
  return Number.isFinite(ms) ? Math.round(ms / 1000) : '';
}

function dashValue_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  return cellText(v);
}

// ---- Video timestamps (play-by-play) ----
// PitchTracker → Video timestamps opens a window over the sheet with a game's YouTube video
// and its PlayByPlay events (plate appearances and plays between pitches). Enter stamps the
// highlighted event with the video's current time and moves to the next.
//
// PlayByPlay is regenerated from the Scoresheets tab, so times are never written into it.
// They live in VideoTimes, one row per event: game_id + event_seq, plus the event_code and
// batter it had when stamped, as a check. PlayByPlay's `video` column is ONE formula in its
// header cell that looks every row up in VideoTimes: regenerating the rows can't wipe or move
// a time, and if a correction changed which play has that number, the cell says "⚠ check"
// instead of linking the wrong play. Uploads from the app never touch any of this.

const PBP_SHEET_NAME = 'PlayByPlay';
const VIDEO_TIMES_SHEET_NAME = 'VideoTimes';
const VIDEO_TIMES_HEADERS = ['game_id', 'event_seq', 'event_code', 'batter', 'seconds', 'link', 'label', 'updated_at'];
const VIDEO_LINKS_SHEET_NAME = 'Videos';
// started_at: the moment second 0 of the video shows, written by the camera (see "The camera
// (BaseballCam)" below). adjust_seconds is typed by hand: it moves every time worked out
// from started_at (positive: later in the video).
const VIDEO_LINKS_HEADERS = ['game_id', 'youtube_link', 'started_at', 'adjust_seconds'];
const MAX_ADJUST_SECONDS = 3600;
// The Scoresheets tab (one row per transcribed game) may have a `scoresheet_url` column: the
// game's scoresheet PDF on the federation's site, shown on the dashboard's game page.
const SCORESHEETS_SHEET_NAME = 'Scoresheets';
const PBP_NEEDED = ['game_id', 'event_seq', 'event_code', 'batter'];
const MAX_VIDEO_SECONDS = 48 * 3600;

// Runs whenever the sheet is opened (a simple trigger): adds the menu.
function onOpen() {
  SpreadsheetApp.getUi().createMenu('PitchTracker')
    .addItem('Video timestamps…', 'showVideoTool')
    .addSeparator()
    .addItem('Scoresheet upload key…', 'showScoresheetKey')
    .addItem('Replace scoresheet upload key', 'replaceScoresheetKey')
    .addToUi();
}

function showVideoTool() {
  const html = HtmlService.createHtmlOutput(VIDEO_TOOL_HTML).setWidth(1100).setHeight(680);
  SpreadsheetApp.getUi().showModelessDialog(html, 'Video timestamps');
}

// Plays in at-bat order. The scoresheet numbers plays as they happen, so a steal during Bob's
// at-bat comes before Bob's plate appearance. Times mark when an at-bat starts, so here each plate
// appearance comes first, then the plays that happened during it. Plays after the last plate
// appearance of a half-inning (a pickoff for the third out) stay at its end. `events` must be in
// play order; each has isPa, inning and half.
function atBatOrder(events) {
  const out = [];
  let during = [];
  let half = null;
  events.forEach((e) => {
    const h = e.inning + '|' + e.half;
    if (h !== half) { out.push.apply(out, during); during = []; half = h; }
    if (e.isPa) { out.push(e); out.push.apply(out, during); during = []; } else during.push(e);
  });
  out.push.apply(out, during);
  return out;
}

// The 11-character video id from a YouTube link (watch, youtu.be, live, shorts, embed)
// or a bare id; '' if it isn't one. Strict: the id ends up inside a link.
function youtubeId(text) {
  const s = String(text == null ? '' : text).trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/^(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|live\/|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
  return m ? m[1] : '';
}

function formatVideoTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => (n < 10 ? '0' : '') + n;
  return h ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
}

function columnLetter(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const cellText = (v) => String(v == null ? '' : v).trim();
const eventKey = (game, seq) => cellText(game) + '|' + cellText(seq);
const eventCheck = (code, batter) => cellText(code) + '|' + cellText(batter);

function withVideoLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('The sheet is busy (an upload is running). Try again');
  try {
    return fn(SpreadsheetApp.getActiveSpreadsheet());
  } finally {
    lock.releaseLock();
  }
}

function ensureTab_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, sheet.getMaxRows(), 1).setNumberFormat('@'); // game IDs stay text
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// PlayByPlay's header positions (by name, so new columns there don't matter).
function pbpColumns_(sheet) {
  if (!sheet || sheet.getLastRow() < 1) throw new Error('There is no PlayByPlay tab yet');
  const range = sheet.getRange(1, 1, 1, sheet.getLastColumn());
  const header = range.getValues()[0].map(cellText);
  // The video header is our formula: recognise it by the formula too, not only by what it shows.
  range.getFormulas()[0].forEach((f, i) => { if (/^=\{"video"/.test(f)) header[i] = 'video'; });
  const col = {};
  header.forEach((h, i) => { if (h && !(h in col)) col[h] = i; });
  const missing = PBP_NEEDED.filter((h) => !(h in col));
  if (missing.length) throw new Error('PlayByPlay has no ' + missing.join(', ') + ' column');
  return { col: col, width: header.length };
}

function readPbp_(ss) {
  const sheet = ss.getSheetByName(PBP_SHEET_NAME);
  const c = pbpColumns_(sheet).col;
  const n = sheet.getLastRow() - 1;
  if (n < 1) return [];
  const width = Math.max.apply(null, Object.keys(c).map((k) => c[k])) + 1;
  const get = (r, name) => (name in c ? r[c[name]] : '');
  return sheet.getRange(2, 1, n, width).getValues().map((r) => ({
    game: cellText(get(r, 'game_id')),
    seq: cellText(get(r, 'event_seq')),
    date: get(r, 'date') instanceof Date ? Utilities.formatDate(get(r, 'date'), 'UTC', 'yyyy-MM-dd') : cellText(get(r, 'date')),
    inning: cellText(get(r, 'inning')),
    half: cellText(get(r, 'half')),
    team: cellText(get(r, 'batting_team')),
    batter: cellText(get(r, 'batter')),
    code: cellText(get(r, 'event_code')),
    desc: cellText(get(r, 'event_desc')),
    isPa: cellText(get(r, 'is_pa')) !== '0' && cellText(get(r, 'is_pa')).toUpperCase() !== 'FALSE',
  })).filter((e) => e.game && e.seq);
}

// The games already in PlayByPlay (from the scoresheet skill), newest first, so the app can
// track pitches for one of them under the same game ID: its teams (away first), each team's
// starting batting order (the first batter seen in every lineup spot) and starting pitcher.
// No PlayByPlay tab (or one without the needed columns) is simply no games.
const EXISTING_GAMES_MAX = 60;
function readExistingGames_(ss) {
  const sheet = ss.getSheetByName(PBP_SHEET_NAME);
  let c;
  try { c = pbpColumns_(sheet).col; } catch (err) { return []; }
  const n = sheet.getLastRow() - 1;
  if (n < 1) return [];
  const width = Math.max.apply(null, Object.keys(c).map((k) => c[k])) + 1;
  const get = (r, name) => (name in c ? r[c[name]] : '');
  const rows = sheet.getRange(2, 1, n, width).getValues().map((r) => ({
    game: cellText(get(r, 'game_id')),
    seq: Number(cellText(get(r, 'event_seq'))) || 0,
    date: get(r, 'date') instanceof Date ? Utilities.formatDate(get(r, 'date'), 'UTC', 'yyyy-MM-dd') : cellText(get(r, 'date')),
    half: cellText(get(r, 'half')).toLowerCase(),
    batting: cellText(get(r, 'batting_team')),
    fielding: cellText(get(r, 'fielding_team')),
    slot: Number(cellText(get(r, 'lineup_slot'))) || 0,
    batter: cellText(get(r, 'batter')),
    pitcher: cellText(get(r, 'pitcher')),
  })).filter((e) => e.game);
  rows.sort((a, b) => a.seq - b.seq);
  const games = {};
  const list = [];
  rows.forEach((e) => {
    let g = games[e.game];
    if (!g) {
      g = games[e.game] = { id: e.game, date: e.date, teams: [{ name: '', pitcher: '', lineup: [] }, { name: '', pitcher: '', lineup: [] }] };
      list.push(g);
    }
    if (e.half !== 'top' && e.half !== 'bottom') return;
    const bat = g.teams[e.half === 'top' ? 0 : 1];
    const field = g.teams[e.half === 'top' ? 1 : 0];
    if (!bat.name && e.batting) bat.name = e.batting;
    if (!field.name && e.fielding) field.name = e.fielding;
    if (!field.pitcher && e.pitcher) field.pitcher = e.pitcher;
    if (e.slot >= 1 && e.slot <= 9 && e.batter && !bat.lineup[e.slot - 1]) bat.lineup[e.slot - 1] = e.batter;
  });
  list.forEach((g) => g.teams.forEach((t) => {
    for (let i = 0; i < 9; i++) if (!t.lineup[i]) t.lineup[i] = '';
  }));
  list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
  return list.slice(0, EXISTING_GAMES_MAX);
}

// key → { row, check, seconds }
function readVideoTimes_(ss) {
  const sheet = ss.getSheetByName(VIDEO_TIMES_SHEET_NAME);
  const times = {};
  if (!sheet || sheet.getLastRow() < 2) return times;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues().forEach((r, i) => {
    const sec = Number(r[4]);
    if (cellText(r[0]) && cellText(r[1]) && cellText(r[4]) !== '' && sec >= 0) {
      times[eventKey(r[0], r[1])] = { row: i + 2, check: eventCheck(r[2], r[3]), seconds: sec };
    }
  });
  return times;
}

// The Videos tab's columns by header name. A tab from before started_at existed has only the
// first two; with `add`, the missing headers are added after the last column.
function videoColumns_(sheet, add) {
  const width = Math.max(sheet.getLastColumn(), 1);
  const header = sheet.getLastRow() ? sheet.getRange(1, 1, 1, width).getValues()[0].map(cellText) : [];
  const col = {};
  VIDEO_LINKS_HEADERS.forEach((h, i) => {
    let at = header.indexOf(h);
    if (at < 0 && i < 2 && !header.some((x) => VIDEO_LINKS_HEADERS.indexOf(x) >= 0)) at = i; // no header row
    if (at < 0 && add) {
      at = Math.max(header.length, i);
      header[at] = h;
      if (sheet.getMaxColumns() < at + 1) sheet.insertColumnsAfter(sheet.getMaxColumns(), at + 1 - sheet.getMaxColumns());
      sheet.getRange(1, at + 1).setValue(h).setFontWeight('bold');
    }
    if (at >= 0) col[h] = at;
  });
  return col;
}

// Every row of the Videos tab with a game and a YouTube link: {row, game, id, startedAt (ms or
// null), adjust (seconds)}.
function readVideoRows_(ss) {
  const sheet = ss.getSheetByName(VIDEO_LINKS_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const col = videoColumns_(sheet, false);
  if (!('game_id' in col) || !('youtube_link' in col)) return [];
  const width = Math.max.apply(null, Object.keys(col).map((k) => col[k])) + 1;
  return videoRowsOf_(col, sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues(), epochSeconds_, 0);
}

// The Videos tab's columns from its header row, as videoColumns_ finds them (without adding any).
function videoColumnsOf_(header) {
  const col = {};
  const named = header.some((x) => VIDEO_LINKS_HEADERS.indexOf(x) >= 0);
  VIDEO_LINKS_HEADERS.forEach((h, i) => {
    let at = header.indexOf(h);
    if (at < 0 && i < 2 && !named) at = i; // no header row
    if (at >= 0) col[h] = at;
  });
  return col;
}

// Rows of the Videos tab from row 2, whose first cell is column `first` (0-based); `seconds` reads
// a started_at cell.
function videoRowsOf_(col, values, seconds, first) {
  if (!('game_id' in col) || !('youtube_link' in col)) return [];
  const get = (r, name) => (name in col ? r[col[name] - first] : '');
  const out = [];
  values.forEach((r, i) => {
    const game = cellText(get(r, 'game_id'));
    const id = youtubeId(get(r, 'youtube_link'));
    if (!game || !id) return;
    const started = seconds(get(r, 'started_at'));
    const adjust = Number(get(r, 'adjust_seconds'));
    out.push({ row: i + 2, game: game, id: id, startedAt: started === '' ? null : started * 1000,
      adjust: Number.isFinite(adjust) && Math.abs(adjust) <= MAX_ADJUST_SECONDS ? adjust : 0 });
  });
  return out;
}

// game_id → link (a game listed twice: the last row).
function videoLinksOf_(rows) {
  const links = {};
  rows.forEach((v) => { links[v.game] = 'https://www.youtube.com/watch?v=' + v.id; });
  return links;
}

// game_id → {at: ms, adjust: seconds}, for the games whose link has a start time.
function videoStartsOf_(rows) {
  const starts = {};
  const links = videoLinksOf_(rows);
  rows.forEach((v) => {
    if (v.startedAt !== null && links[v.game] === 'https://www.youtube.com/watch?v=' + v.id) {
      starts[v.game] = { at: v.startedAt, adjust: v.adjust };
    }
  });
  return starts;
}

function readVideoLinks_(ss) {
  return videoLinksOf_(readVideoRows_(ss));
}

// A link to a scoresheet PDF on the federation's match system, rebuilt from its parts; '' if it
// isn't one. Strict, like youtubeId: the text ends up as a link on the dashboard.
function scoresheetUrl(text) {
  const m = String(text == null ? '' : text).trim()
    .match(/^https:\/\/bsm\.baseball-softball\.de\/matches\/(\d{1,9})\/combined_scoresheets\/(Spiel-[0-9]{1,12}-[0-9]{1,2})$/);
  return m ? 'https://bsm.baseball-softball.de/matches/' + m[1] + '/combined_scoresheets/' + m[2] : '';
}

// The video column's formula, built from where PlayByPlay's columns are now.
function pbpVideoFormula(col) {
  const r = (name) => columnLetter(col[name] + 1) + '2:' + columnLetter(col[name] + 1);
  const vt = (letter) => VIDEO_TIMES_SHEET_NAME + '!' + letter + '2:' + letter;
  const key = r('game_id') + '&"|"&' + r('event_seq');
  const keys = vt('A') + '&"|"&' + vt('B');
  const check = r('event_code') + '&"|"&' + r('batter');
  const look = (what) => 'XLOOKUP(' + key + ', ' + keys + ', ' + what + ')';
  // The label is worked out from the seconds (41:12, 1:02:05), not read from the label column:
  // Sheets turns a typed "26:19" into a time of day, which would show as 1.0965.
  const sec = look(vt('E'));
  const label = 'TEXT(' + sec + '/86400, IF(' + sec + '>=3600, "[h]:mm:ss", "[m]:ss"))';
  return '={"video"; ARRAYFORMULA(IF(' + r('game_id') + '="",, IFERROR(IF(' +
    look(vt('C') + '&"|"&' + vt('D')) + '=' + check + ', HYPERLINK(' + look(vt('F')) + ', ' + label +
    '), "⚠ check"))))}';
}

// Puts (or refreshes) the formula in PlayByPlay's `video` header cell: an existing `video`
// column, or a new one after the last. Safe to repeat; the generated columns aren't touched.
function ensurePbpVideoColumn_(ss) {
  ensureTab_(ss, VIDEO_TIMES_SHEET_NAME, VIDEO_TIMES_HEADERS);
  const sheet = ss.getSheetByName(PBP_SHEET_NAME);
  const info = pbpColumns_(sheet);
  const at = 'video' in info.col ? info.col.video + 1 : info.width + 1;
  if (sheet.getMaxColumns() < at) sheet.insertColumnsAfter(sheet.getMaxColumns(), at - sheet.getMaxColumns());
  sheet.getRange(1, at).setFormula(pbpVideoFormula(info.col)).setFontWeight('bold');
}

// Every game in PlayByPlay, newest first, with how many events have a time.
function videoToolGames() {
  return withVideoLock_((ss) => {
    ensurePbpVideoColumn_(ss);
    const times = readVideoTimes_(ss);
    const links = readVideoLinks_(ss);
    const games = {};
    const list = [];
    readPbp_(ss).forEach((e) => {
      let g = games[e.game];
      if (!g) {
        g = games[e.game] = { id: e.game, date: e.date, teams: [], events: 0, stamped: 0, link: links[e.game] || '' };
        list.push(g);
      }
      g.events++;
      const t = times[eventKey(e.game, e.seq)];
      if (t && t.check === eventCheck(e.code, e.batter)) g.stamped++;
      if (e.team && g.teams.indexOf(e.team) < 0) g.teams.push(e.team);
    });
    return list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
  });
}

// One game's events in order, each with its time. `stale`: a time was set for this event
// number, but the play there has changed since (a corrected game file); re-stamp it.
function videoToolEvents(gameId) {
  return withVideoLock_((ss) => {
    const game = cellText(gameId);
    const times = readVideoTimes_(ss);
    const events = readPbp_(ss).filter((e) => e.game === game);
    events.sort((a, b) => Number(a.seq) - Number(b.seq));
    // At-bat order: each plate appearance, then the plays during it (times mark when an at-bat starts).
    return {
      link: readVideoLinks_(ss)[game] || '',
      events: atBatOrder(events).map((e) => {
        const t = times[eventKey(e.game, e.seq)];
        const ok = !!t && t.check === eventCheck(e.code, e.batter);
        return { seq: e.seq, inning: e.inning, half: e.half, team: e.team, batter: e.batter, code: e.code,
          desc: e.desc, isPa: e.isPa, video: ok ? t.seconds : null, stale: t && !ok ? t.seconds : null };
      }),
    };
  });
}

// Saves the game's YouTube link in the Videos tab. Returns it in a standard form.
function saveVideoLink(gameId, link) {
  const game = cellText(gameId);
  const id = youtubeId(link);
  if (!game) throw new Error('Pick a game first');
  if (!id) throw new Error("That isn't a YouTube video link");
  const url = 'https://www.youtube.com/watch?v=' + id;
  return withVideoLock_((ss) => {
    const sheet = ensureTab_(ss, VIDEO_LINKS_SHEET_NAME, VIDEO_LINKS_HEADERS);
    const col = videoColumns_(sheet, true);
    const old = readVideoRows_(ss).filter((v) => v.game === game).pop();
    const row = old ? old.row : videoRowFor_(sheet, col, game);
    sheet.getRange(row, col.game_id + 1).setValue(game);
    sheet.getRange(row, col.youtube_link + 1).setValue(url);
    // A start time belongs to the video it was measured on.
    if (old && old.id !== id) sheet.getRange(row, col.started_at + 1).setValue('');
    return url;
  });
}

// The game's row in the Videos tab (also one whose link isn't a YouTube link), or a new row.
function videoRowFor_(sheet, col, game) {
  const last = sheet.getLastRow();
  const ids = last > 1 ? sheet.getRange(2, col.game_id + 1, last - 1, 1).getValues().map((r) => cellText(r[0])) : [];
  const i = ids.lastIndexOf(game);
  return i < 0 ? Math.max(last, 1) + 1 : i + 2;
}

// Sets (or with seconds = null, clears) one event's video time. Returns the seconds.
function setVideoTime(gameId, eventSeq, seconds, link) {
  const clear = seconds === null || seconds === undefined || seconds === '';
  const sec = Math.floor(Number(seconds));
  const id = youtubeId(link);
  if (!clear && !(sec >= 0 && sec <= MAX_VIDEO_SECONDS)) throw new Error('Not a video time');
  if (!clear && !id) throw new Error('Load the YouTube video first');
  return withVideoLock_((ss) => {
    const game = cellText(gameId);
    const seq = cellText(eventSeq);
    const event = readPbp_(ss).filter((e) => e.game === game && e.seq === seq)[0];
    if (!event) throw new Error('That play is no longer in PlayByPlay');
    const sheet = ensureTab_(ss, VIDEO_TIMES_SHEET_NAME, VIDEO_TIMES_HEADERS);
    const existing = readVideoTimes_(ss)[eventKey(game, seq)];
    if (clear) {
      if (existing) sheet.deleteRow(existing.row);
      return null;
    }
    const row = [game, Number(seq), event.code, event.batter, sec,
      'https://www.youtube.com/watch?v=' + id + '&t=' + sec + 's', formatVideoTime(sec), new Date()];
    const at = existing ? existing.row : Math.max(sheet.getLastRow(), 1) + 1;
    sheet.getRange(at, 7).setNumberFormat('@'); // the label stays text ("26:19", not a time of day)
    sheet.getRange(at, 1, 1, row.length).setValues([row]);
    ensurePbpVideoColumn_(ss);
    return sec;
  });
}

// The window's page. Inside String.raw so its regular expressions keep their backslashes.
const VIDEO_TOOL_HTML = String.raw`<!doctype html>
<html><head><meta charset="utf-8"><base target="_blank">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #202124; background: #fff; }
  button, input, select { font: inherit; }
  button { cursor: pointer; border: 1px solid #dadce0; background: #fff; border-radius: 4px; padding: 5px 10px; }
  .top { display: flex; gap: 8px; align-items: center; padding: 8px 10px; border-bottom: 1px solid #dadce0; }
  #game { max-width: 380px; }
  #link { flex: 1; min-width: 160px; padding: 5px 8px; }
  .main { display: flex; height: calc(100vh - 48px); }
  .left { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; padding: 10px; }
  #playerBox { position: relative; flex: 1; min-height: 200px; background: #000; border-radius: 4px; overflow: hidden; }
  #playerBox iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
  #msg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; padding: 24px; color: #e8eaed; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  #stamp { background: #1a73e8; border-color: #1a73e8; color: #fff; font-weight: 600; padding: 8px 16px; }
  #now { font-weight: 600; }
  #manual { width: 300px; padding: 5px 8px; }
  .keys { color: #5f6368; font-size: 12px; }
  kbd { border: 1px solid #ccc; border-bottom-width: 2px; border-radius: 3px; padding: 0 4px; font: 11px ui-monospace, monospace; background: #f8f9fa; }
  .right { width: 340px; border-left: 1px solid #dadce0; display: flex; flex-direction: column; }
  #list { flex: 1; overflow: auto; outline: none; }
  .half { position: sticky; top: 0; background: #f1f3f4; font-size: 12px; font-weight: 600; padding: 4px 10px; }
  .pa { display: flex; gap: 8px; padding: 6px 10px; border-bottom: 1px solid #f1f3f4; cursor: pointer; }
  .pa:hover { background: #f8f9fa; }
  .pa.cur { background: #e8f0fe; box-shadow: inset 3px 0 #1a73e8; }
  .who { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .res { color: #5f6368; white-space: nowrap; }
  .t { min-width: 58px; text-align: right; font-variant-numeric: tabular-nums; color: #1a73e8; }
  .t.none { color: #bdc1c6; }
  .t.saving { color: #9aa0a6; }
  .t.stale { color: #b06000; }
  .pa.between .who { color: #5f6368; font-style: italic; }
  #status { min-height: 30px; padding: 6px 10px; border-top: 1px solid #dadce0; font-size: 12px; color: #5f6368; }
  #status.err { color: #c5221f; }
</style></head>
<body>
<div class="top">
  <select id="game" title="Game"><option>Loading games…</option></select>
  <input id="link" placeholder="This game's YouTube link: paste it, then Enter" autocomplete="off">
  <button id="load">Load video</button>
</div>
<div class="main">
  <div class="left">
    <div id="playerBox"><div id="player"></div><div id="msg">Loading…</div></div>
    <div class="row"><button id="stamp">Stamp play (Enter)</button><span id="now"></span></div>
    <div class="row">
      <input id="manual" placeholder="Or type a time (41:12) or paste a timed link" autocomplete="off">
      <button id="useManual">Use this time</button>
    </div>
    <div class="keys">
      <kbd>Enter</kbd> stamp and go to the next play &nbsp; <kbd>Space</kbd> play / pause &nbsp;
      <kbd>←</kbd> <kbd>→</kbd> 5 s &nbsp; <kbd>J</kbd> <kbd>L</kbd> 10 s &nbsp; <kbd>,</kbd> <kbd>.</kbd> 1 s &nbsp;
      <kbd>↑</kbd> <kbd>↓</kbd> choose a play &nbsp; <kbd>Backspace</kbd> clear its time.
      If the keys stop working, click the list.
    </div>
  </div>
  <div class="right"><div id="list" tabindex="-1"></div><div id="status"></div></div>
</div>
<script>
var S = { games: [], game: null, link: '', vid: '', ev: [], cur: 0, player: null, ready: false, api: 'loading', req: 0 };
function $(id) { return document.getElementById(id); }

function youtubeId(text) {
  var s = String(text == null ? '' : text).trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  var m = s.match(/^(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|live\/|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
  return m ? m[1] : '';
}
// 41:12, 1:02:03, 2472, or a link with ?t=2472 / &t=2472s.
function parseTime(text) {
  var s = String(text).trim();
  var m = s.match(/[?&#]t=(\d+)s?(?![\w])/);
  if (m) return Number(m[1]);
  m = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (m) return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return /^\d+$/.test(s) ? Number(s) : null;
}
function fmt(sec) {
  var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return h ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
}
// A plate appearance shows the batter; a play between pitches (steal, wild pitch…) its description.
function who(p) { return p.isPa ? (p.batter || 'Batter') : (p.desc || p.code); }
function what(p) { return p.isPa ? (p.desc || p.code) : p.code; }
function halfName(p) {
  return (p.half === 'bottom' ? 'Bottom ' : p.half === 'top' ? 'Top ' : 'Inning ') + p.inning + (p.team ? ' · ' + p.team : '');
}
function status(text, err) { $('status').textContent = text || ''; $('status').className = err ? 'err' : ''; }
function msg(text) { $('msg').textContent = text || ''; $('msg').style.display = text ? 'flex' : 'none'; }
function focusList() { $('list').focus(); }
// Signed in to several Google accounts, the window's calls can go out as the browser's first
// account instead of the one using the sheet, and Google refuses them ("Authorization is
// required…", in the browser's language). Nothing in the script can fix that; say what to do.
var ACCOUNTS_HINT = 'Signed in to several Google accounts? Open the sheet in a private (incognito) window, sign in with only the account that can edit it, and try again.';
function isAuthError(e) {
  return /authori[sz]ation|permission|berechtigung|autori[sz]a|permiso|autoris/i.test((e && e.message) || String(e));
}
function errorText(e) {
  var text = (e && e.message) || String(e);
  return isAuthError(e) ? text + ' ' + ACCOUNTS_HINT : text;
}
function run(fn, args, ok, fail) {
  var r = google.script.run
    .withSuccessHandler(ok)
    .withFailureHandler(function (e) { status(errorText(e), true); if (fail) fail(e); });
  r[fn].apply(r, args);
}

// ---- games ----
function gameLabel(g) {
  return g.id + (g.teams.length ? ' · ' + g.teams.join(' vs ') : '') + ' · ' + g.stamped + '/' + g.events + ' timed';
}
function loadGames() {
  run('videoToolGames', [], function (games) {
    S.games = games;
    var sel = $('game');
    sel.textContent = '';
    if (!games.length) {
      sel.add(new Option('No games in PlayByPlay yet'));
      msg('PlayByPlay has no games yet.');
      return;
    }
    games.forEach(function (g) { sel.add(new Option(gameLabel(g), g.id)); });
    var first = games.filter(function (g) { return g.stamped < g.events; })[0] || games[0];
    sel.value = first.id;
    openGame(first.id);
  }, function (e) { msg("Couldn't read the sheet." + (isAuthError(e) ? ' ' + ACCOUNTS_HINT : '')); });
}
function currentGame() { return S.games.filter(function (g) { return g.id === S.game; })[0]; }
function updateCount() {
  var g = currentGame();
  if (!g) return;
  g.stamped = S.ev.filter(function (p) { return p.video !== null; }).length;
  var opt = $('game').options[$('game').selectedIndex];
  if (opt && opt.value === g.id) opt.text = gameLabel(g);
}
function openGame(id) {
  var req = ++S.req;
  S.game = id;
  S.ev = [];
  render();
  status('Loading plays…');
  run('videoToolEvents', [id], function (d) {
    if (req !== S.req) return;
    S.ev = d.events;
    S.link = d.link;
    $('link').value = d.link;
    var next = -1;
    S.ev.forEach(function (p, i) { if (next < 0 && p.video === null) next = i; });
    S.cur = next < 0 ? 0 : next;
    render();
    var stale = S.ev.filter(function (p) { return p.stale !== null; }).length;
    status(S.ev.length + ' plays' + (stale ? ' · ' + stale + ' marked ⚠: the play changed since its time was set, stamp it again' : ''));
    if (d.link) cue(youtubeId(d.link));
    else { S.vid = ''; msg("Paste this game's YouTube link at the top."); }
    focusList();
  });
}

// ---- player ----
function cue(id) {
  S.vid = id;
  if (S.api === 'failed') { msg("YouTube's player couldn't load here. Keep the video open on YouTube and paste timed links into the box below (right-click the video → Copy video URL at current time)."); return; }
  if (S.api !== 'ready') { msg('Loading the YouTube player…'); return; }
  if (!S.player) { makePlayer(); return; }
  S.player.cueVideoById(id);
  msg('');
}
function makePlayer() {
  msg('Loading the video…');
  S.player = new YT.Player('player', {
    videoId: S.vid,
    playerVars: { rel: 0, playsinline: 1 },
    events: {
      onReady: function () { S.ready = true; msg(''); },
      onStateChange: function () { setTimeout(focusBack, 0); },
      onError: function (e) {
        msg(e.data === 101 || e.data === 150
          ? "This video's owner doesn't allow it to play here. Keep it open on YouTube and paste timed links into the box below (right-click the video → Copy video URL at current time)."
          : "YouTube couldn't play this video (error " + e.data + '). Check the link.');
      },
    },
  });
}
// Clicking inside the video gives it the keyboard; take it back so the keys keep working.
function focusBack() {
  if (document.activeElement && document.activeElement.tagName === 'IFRAME') focusList();
}
window.addEventListener('blur', function () { setTimeout(focusBack, 200); });
function onYouTubeIframeAPIReady() {
  S.api = 'ready';
  if (S.vid) cue(S.vid);
}
function apiFailed() {
  if (S.api === 'ready') return;
  S.api = 'failed';
  if (S.vid) cue(S.vid);
}
setTimeout(function () { if (S.api !== 'ready') apiFailed(); }, 15000);
function playing() { return S.ready && S.player.getPlayerState() === 1; }
function toggle() { if (S.ready) { if (playing()) S.player.pauseVideo(); else S.player.playVideo(); } }
function seek(d) { if (S.ready) S.player.seekTo(Math.max(0, S.player.getCurrentTime() + d), true); }

// ---- the list of plays ----
function render() {
  var list = $('list');
  list.textContent = '';
  var last = null;
  S.ev.forEach(function (p, i) {
    var group = halfName(p);
    if (group !== last) {
      var h = document.createElement('div');
      h.className = 'half';
      h.textContent = group;
      list.appendChild(h);
      last = group;
    }
    var row = document.createElement('div');
    row.className = 'pa' + (p.isPa ? '' : ' between') + (i === S.cur ? ' cur' : '');
    row.dataset.i = i;
    var a = document.createElement('span'); a.className = 'who'; a.textContent = who(p);
    a.title = p.desc;
    var b = document.createElement('span'); b.className = 'res'; b.textContent = what(p);
    var t = document.createElement('span');
    var stale = p.video === null && p.stale !== null && !p.saving;
    t.className = 't' + (p.saving ? ' saving' : stale ? ' stale' : p.video === null ? ' none' : '');
    t.textContent = p.saving ? 'saving…' : stale ? '⚠ ' + fmt(p.stale) : p.video === null ? '–' : fmt(p.video);
    if (stale) t.title = 'This play changed since its time was set. Stamp it again.';
    row.appendChild(a); row.appendChild(b); row.appendChild(t);
    list.appendChild(row);
  });
  var cur = list.querySelector('.pa.cur');
  if (cur) cur.scrollIntoView({ block: 'nearest' });
  var p = S.ev[S.cur];
  $('now').textContent = !p ? '' : 'Next: ' + who(p) + ' · ' + halfName(p) +
    (p.video !== null && !p.saving ? ' (has ' + fmt(p.video) + ': Enter replaces it)' : '');
}
function move(d) {
  if (!S.ev.length) return;
  S.cur = Math.max(0, Math.min(S.ev.length - 1, S.cur + d));
  render();
}
$('list').addEventListener('click', function (e) {
  var row = e.target.closest('.pa');
  if (!row) return;
  S.cur = Number(row.dataset.i);
  render();
  var p = S.ev[S.cur];
  if (p.video !== null && S.ready) S.player.seekTo(p.video, true);
  focusList();
});

// ---- stamping ----
function save(p, sec, onFail) {
  var before = p.video;
  p.video = sec;
  p.saving = true;
  render();
  run('setVideoTime', [S.game, p.seq, sec, S.link], function (v) {
    p.saving = false;
    p.video = v;
    p.stale = null;
    render();
    updateCount();
    status(v === null ? 'Cleared ' + who(p) : 'Saved ' + fmt(v) + ' for ' + who(p));
  }, function () {
    p.saving = false;
    p.video = before;
    if (onFail) onFail();
    render();
  });
}
function stamp(sec) {
  var p = S.ev[S.cur];
  if (!p) return;
  if (!S.link) { status("Paste this game's YouTube link at the top first", true); return; }
  if (sec === null) {
    if (!S.ready) { status("The video isn't playing here: type a time or paste a timed link in the box", true); return; }
    sec = Math.floor(S.player.getCurrentTime());
  }
  var at = S.cur;
  if (S.cur < S.ev.length - 1) S.cur++;
  save(p, sec, function () { S.cur = at; }); // not saved: back to that play
}
function clearCurrent() {
  var p = S.ev[S.cur];
  if (p && (p.video !== null || p.stale !== null) && !p.saving) save(p, null);
}
function loadLink() {
  var text = $('link').value;
  var id = youtubeId(text);
  if (!S.game) return;
  if (!id) { status("That isn't a YouTube video link", true); return; }
  run('saveVideoLink', [S.game, text], function (url) {
    S.link = url;
    $('link').value = url;
    cue(id);
    status('Video saved for this game');
    focusList();
  });
}
function useManual() {
  var text = $('manual').value.trim();
  if (!text) return;
  var sec = parseTime(text);
  if (sec === null) { status('Type a time like 41:12 or 1:02:03, or paste a YouTube link that has ?t= in it', true); return; }
  var id = youtubeId(text);
  var go = function () { $('manual').value = ''; stamp(sec); };
  // A timed link to another video (say part 2 of the game) becomes the game's link.
  if (id && id !== youtubeId(S.link)) {
    run('saveVideoLink', [S.game, text], function (url) {
      S.link = url;
      $('link').value = url;
      if (S.api === 'ready') cue(id);
      go();
    });
  } else go();
}

// Buttons never keep the keyboard, so Enter can't press one by accident.
Array.prototype.forEach.call(document.querySelectorAll('button'), function (b) {
  b.addEventListener('mousedown', function (e) { e.preventDefault(); });
});
$('stamp').addEventListener('click', function () { stamp(null); });
$('load').addEventListener('click', loadLink);
$('useManual').addEventListener('click', useManual);
$('game').addEventListener('change', function () { openGame($('game').value); });
document.addEventListener('keydown', function (e) {
  var tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'SELECT') {
    if (e.key === 'Enter' && tag === 'INPUT') {
      e.preventDefault();
      if (e.target.id === 'link') loadLink(); else useManual();
    }
    if (e.key === 'Escape') { e.target.blur(); focusList(); }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  var k = e.key.toLowerCase();
  var keys = {
    enter: function () { stamp(null); }, ' ': toggle, k: toggle,
    arrowleft: function () { seek(-5); }, arrowright: function () { seek(5); },
    j: function () { seek(-10); }, l: function () { seek(10); },
    ',': function () { seek(-1); }, '.': function () { seek(1); },
    arrowup: function () { move(-1); }, arrowdown: function () { move(1); },
    backspace: clearCurrent, delete: clearCurrent,
  };
  if (keys[k]) { e.preventDefault(); keys[k](); }
});

loadGames();
</script>
<script src="https://www.youtube.com/iframe_api" onerror="apiFailed()"></script>
</body></html>`;

// ---- Live score (the camera's stream graphic) ----
// The scorer's phone sends the whole live state after every tap ({action: 'live', token, state});
// the camera reads it with {action: 'liveState', key, since, wait} and the viewer key. With `since`
// (the receivedAt of the state the camera already has) and `wait` (seconds, at most 25), the request is
// held until a newer state arrives, so the camera hears about a tap a fraction of a second after the
// script does instead of at its next poll.
// It lives only in the script cache (up to 6 hours), not in the sheet: the pitches themselves
// still arrive through the normal upload. No lock, so it's never held up by an upload.

const LIVE_CACHE_KEY = 'live';
const LIVE_MAX_CHARS = 8000;
const LIVE_TTL_SECONDS = 21600; // the cache's maximum
const LIVE_MAX_WAIT_SECONDS = 25;
const LIVE_CHECK_MS = 200;

function liveWrite_(body) {
  const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!token || body.token !== token) return json({ ok: false, error: 'Wrong token' });
  const state = body.state;
  if (!state || typeof state !== 'object' || Array.isArray(state)) return json({ ok: false, error: 'No live state' });
  const text = JSON.stringify(state);
  if (text.length > LIVE_MAX_CHARS) return json({ ok: false, error: 'Live state too large' });
  const cache = CacheService.getScriptCache();
  // Requests can arrive out of order: never replace a newer state of the same game.
  const old = parseJson_(cache.get(LIVE_CACHE_KEY));
  if (old && old.gameKey === state.gameKey && Number(old.sentAt) > Number(state.sentAt)) {
    return json({ ok: true, version: VERSION, kept: 'newer' });
  }
  // Always later than the state it replaces: the camera waits for receivedAt to go up.
  state.receivedAt = Math.max(Date.now(), (old && Number(old.receivedAt) + 1) || 0);
  cache.put(LIVE_CACHE_KEY, JSON.stringify(state), LIVE_TTL_SECONDS);
  return json({ ok: true, version: VERSION });
}

// Read with the viewer key (a dashboard link) or the camera key (a camera link).
function liveRead_(body) {
  const key = PropertiesService.getScriptProperties().getProperty(VIEW_KEY_PROPERTY);
  if (!isCameraKey_(body.key) && (!key || typeof body.key !== 'string' || body.key !== key)) {
    return json({ ok: false, code: 'bad_key', error: 'This link has been replaced. Ask for the new one' });
  }
  const cache = CacheService.getScriptCache();
  const since = Number(body.since) || 0;
  const rounds = Math.round(Math.min(Math.max(Number(body.wait) || 0, 0), LIVE_MAX_WAIT_SECONDS) * 1000 / LIVE_CHECK_MS);
  let live = parseJson_(cache.get(LIVE_CACHE_KEY));
  for (let i = 0; i < rounds && !(live && Number(live.receivedAt) > since); i++) {
    Utilities.sleep(LIVE_CHECK_MS);
    live = parseJson_(cache.get(LIVE_CACHE_KEY));
  }
  return json({ ok: true, version: VERSION, now: Date.now(), live: live });
}

// ---- The camera (BaseballCam) ----
// The camera phone writes with its own key, CAMERA_KEY: {action: 'camera', key, speeds, video}.
// It can only write pitch speeds (the PitchSpeeds tab) and its stream's video link (the Videos tab),
// never the app's tabs, and the same key reads the live score (liveState). The app makes and
// replaces it with the token (Settings → Camera link); replacing it stops the old one.
//
//   speeds: [{pitchId, gameId, mph, measuredAt (ms)}]: the radar reading the camera matched to a
//     pitch of the live score. One row per pitch, by pitch_id (the Pitches row's id), so the camera
//     can safely send a speed again. Pitch rows may arrive later than their speed (the scorer
//     uploads when it can): the dashboard joins them by id.
//   video: {id, startedAt (ms), gameId}: the YouTube video the camera streams the game to, and when
//     its second 0 was filmed. A game that already has a different video keeps it (a link typed in
//     the video tool wins, and a game that moved to a second video keeps its first). The dashboard
//     works out each play's time in the video from started_at and its pitches' times.
//
// Anything that doesn't pass the checks is skipped (and counted), so one bad item can't hold up the
// camera's outbox; everything is checked before anything is written.

const CAMERA_KEY_PROPERTY = 'CAMERA_KEY';
const SPEEDS_SHEET_NAME = 'PitchSpeeds';
const SPEEDS_HEADERS = ['pitch_id', 'game_id', 'speed_mph', 'measured_at', 'source', 'updated_at'];
const SPEEDS_TEXT_COLUMNS = ['pitch_id', 'game_id', 'source'];
const CAMERA_MAX_SPEEDS = 500;
const MIN_PITCH_MPH = 10;
const MAX_PITCH_MPH = 125;
const MAX_CAMERA_AGE_MS = 400 * 86400000;

function cameraKey_(renew) {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty(CAMERA_KEY_PROPERTY);
  if (!key || renew) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty(CAMERA_KEY_PROPERTY, key);
  }
  return key;
}

function isCameraKey_(key) {
  const k = PropertiesService.getScriptProperties().getProperty(CAMERA_KEY_PROPERTY);
  return !!k && typeof key === 'string' && key === k;
}

// A game ID as the app makes them: text, no control characters, nothing a cell would read as a
// formula, at most 200 characters.
const isGameId_ = (g) => typeof g === 'string' && g.length <= 200 && /^[^=+\-@\s]/.test(g) && !/[\u0000-\u001f]/.test(g);
const isPitchId_ = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
// A moment (ms since 1970) from the last 400 days, or up to 10 minutes ahead (clocks differ).
const isRecentMs_ = (ms, now) => typeof ms === 'number' && Number.isFinite(ms) && ms > now - MAX_CAMERA_AGE_MS && ms < now + 600000;

function cameraSpeed_(s, now) {
  if (!s || typeof s !== 'object') return null;
  const mph = s.mph;
  if (!isPitchId_(s.pitchId) || !isGameId_(s.gameId) || typeof mph !== 'number' || !(mph >= MIN_PITCH_MPH && mph <= MAX_PITCH_MPH)) return null;
  if (!isRecentMs_(s.measuredAt, now)) return null;
  return { pitchId: s.pitchId, gameId: s.gameId, mph: Math.round(mph * 10) / 10, measuredAt: Math.round(s.measuredAt) };
}

function cameraVideo_(v, now) {
  if (!v || typeof v !== 'object') return null;
  if (typeof v.id !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(v.id) || !isGameId_(v.gameId) || !isRecentMs_(v.startedAt, now)) return null;
  return { gameId: v.gameId, id: v.id, startedAt: Math.round(v.startedAt) };
}

function cameraWrite_(body) {
  if (!isCameraKey_(body.key)) {
    return json({ ok: false, code: 'bad_key', error: 'This camera link has been replaced. Copy the new one from the app (Settings → Camera link)' });
  }
  const now = Date.now();
  const sent = Array.isArray(body.speeds) ? body.speeds : [];
  if (sent.length > CAMERA_MAX_SPEEDS) return json({ ok: false, error: 'Too many speeds in one request (at most ' + CAMERA_MAX_SPEEDS + ')' });
  const speeds = sent.map((s) => cameraSpeed_(s, now)).filter((s) => s);
  const video = body.video ? cameraVideo_(body.video, now) : null;
  const skipped = sent.length - speeds.length + (body.video && !video ? 1 : 0);
  const res = { ok: true, version: VERSION, speeds: 0, skipped: skipped };
  if (!speeds.length && !video) return json(res);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return json({ ok: false, error: 'Sheet busy (an upload is running). Try again' });
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (speeds.length) res.speeds = writeSpeeds_(ss, speeds, 'camera');
    if (video) res.video = writeStreamVideo_(ss, video);
    return json(res);
  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// The PitchSpeeds tab's columns by header name, made (with the text columns as text) if it isn't there.
function speedsTab_(ss) {
  let sheet = ss.getSheetByName(SPEEDS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SPEEDS_SHEET_NAME);
    SPEEDS_TEXT_COLUMNS.forEach((h) => sheet.getRange(1, SPEEDS_HEADERS.indexOf(h) + 1, sheet.getMaxRows(), 1).setNumberFormat('@'));
    sheet.getRange(1, 1, 1, SPEEDS_HEADERS.length).setValues([SPEEDS_HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  const header = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0].map(cellText);
  const missing = SPEEDS_HEADERS.filter((h) => header.indexOf(h) < 0);
  if (missing.length) throw new Error(SPEEDS_SHEET_NAME + ' has no ' + missing.join(', ') + ' column');
  const col = {};
  SPEEDS_HEADERS.forEach((h) => { col[h] = header.indexOf(h); });
  return { sheet: sheet, col: col, width: header.length };
}

// One row per pitch: a speed sent again replaces the row it already has (only that row is
// written); new ones go after the last row. Returns how many were written.
function writeSpeeds_(ss, speeds, source) {
  const t = speedsTab_(ss);
  const last = t.sheet.getLastRow();
  const ids = last > 1 ? t.sheet.getRange(2, t.col.pitch_id + 1, last - 1, 1).getValues().map((r) => cellText(r[0])) : [];
  const now = new Date();
  const fresh = new Map(); // pitch id → row values, for pitches the tab doesn't have yet
  speeds.forEach((s) => {
    const row = Array(t.width).fill('');
    row[t.col.pitch_id] = s.pitchId;
    row[t.col.game_id] = s.gameId;
    row[t.col.speed_mph] = s.mph;
    row[t.col.measured_at] = s.measuredAt ? new Date(s.measuredAt) : '';
    row[t.col.source] = source;
    row[t.col.updated_at] = now;
    const i = ids.lastIndexOf(s.pitchId);
    if (i < 0) { fresh.set(s.pitchId, row); return; }
    // Columns of its own (a note typed by hand) are kept.
    const old = t.sheet.getRange(i + 2, 1, 1, t.width).getValues()[0];
    SPEEDS_HEADERS.forEach((h) => { old[t.col[h]] = row[t.col[h]]; });
    t.sheet.getRange(i + 2, 1, 1, t.width).setValues([old]);
  });
  const rows = [...fresh.values()];
  if (rows.length) {
    const first = Math.max(last, 1) + 1;
    if (t.sheet.getMaxRows() < first + rows.length - 1) t.sheet.insertRowsAfter(t.sheet.getMaxRows(), first + rows.length - 1 - t.sheet.getMaxRows());
    t.sheet.getRange(first, 1, rows.length, t.width).setValues(rows);
  }
  return speeds.length;
}

// The game's row: added if it has none; with the same video, started_at is filled in or moved
// earlier (a camera restarted mid-game measures a later start); another video is left alone.
function writeStreamVideo_(ss, v) {
  const sheet = ensureTab_(ss, VIDEO_LINKS_SHEET_NAME, VIDEO_LINKS_HEADERS);
  const col = videoColumns_(sheet, true);
  const old = readVideoRows_(ss).filter((r) => r.game === v.gameId).pop();
  if (old && old.id !== v.id) return 'kept';
  const row = old ? old.row : videoRowFor_(sheet, col, v.gameId);
  if (!old) {
    sheet.getRange(row, col.game_id + 1).setValue(v.gameId);
    sheet.getRange(row, col.youtube_link + 1).setValue('https://www.youtube.com/watch?v=' + v.id);
  }
  if (!old || old.startedAt === null || v.startedAt < old.startedAt) {
    sheet.getRange(row, col.started_at + 1).setValue(new Date(v.startedAt));
  }
  return 'linked';
}

function parseJson_(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (err) {
    return null;
  }
}

// ---- Scoresheet upload (Claude's scoresheet skill) ----
// The skill turns a scoresheet into a checked game file and its PlayByPlay rows, then sends them
// here in one request: {action: 'scoresheet', key, game_id, scoresheet: {column: value},
// pbp: {header: [...], rows: [[...]]}}. That way the rows go from a file to the sheet without
// being typed out through the Sheets connector. The key is SCORESHEET_KEY, not the upload TOKEN:
// it can only write a game's row in Scoresheets and its rows in PlayByPlay (never the app's tabs,
// never the video column), and replacing it (PitchTracker menu) stops the old one.
// Columns are found by header name. Everything is checked before anything is written.

const SCORESHEET_KEY_PROPERTY = 'SCORESHEET_KEY';
const SCORESHEET_MAX_ROWS = 1000;
// Sent as text even when they look like a date or a number ('1 2 3', '3-4').
const SCORESHEET_TEXT_COLUMNS = ['game_id', 'final', 'status'];
const PBP_TEXT_COLUMNS = ['game_id', 'base_state_before', 'base_state_after', 'bases_after_no_error'];

function scoresheetKey_(renew) {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty(SCORESHEET_KEY_PROPERTY);
  if (!key || renew) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty(SCORESHEET_KEY_PROPERTY, key);
  }
  return key;
}

function showScoresheetKey() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('Scoresheet upload key',
    'Claude\'s scoresheet skill uses this key to write games to the Scoresheets and PlayByPlay tabs ' +
    '(nothing else). Keep it private. "Replace scoresheet upload key" in this menu stops the old one.\n\n' +
    scoresheetKey_(false), ui.ButtonSet.OK);
}

function replaceScoresheetKey() {
  scoresheetKey_(true);
  showScoresheetKey();
}

// The last row (1-based) with something in column `col`; 1 when only the header is there.
function lastFilledRow_(sheet, col) {
  const n = sheet.getLastRow();
  if (n < 2) return 1;
  const values = sheet.getRange(1, col, n, 1).getValues();
  for (let i = values.length - 1; i > 0; i--) if (cellText(values[i][0]) !== '') return i + 1;
  return 1;
}

// Header names → 0-based column positions, refusing unknown, repeated or forbidden names.
function scoresheetPositions_(names, col, tab, forbidden) {
  const seen = {};
  return names.map((name) => {
    const h = cellText(name);
    if (!h || forbidden.indexOf(h) >= 0 || !(h in col)) throw new Error(tab + ' has no ' + (h || 'empty') + ' column to write');
    if (seen[h]) throw new Error(tab + ': ' + h + ' is sent twice');
    seen[h] = true;
    return col[h];
  });
}

// Writes rows (each in the order of `pos`) from `firstRow` on, one setValues per run of adjacent
// columns, so columns not sent (like the video formula) are never touched. Text columns are
// formatted as text first, and a leading ' (the Sheets way of saying "text") is dropped.
function writeByPosition_(sheet, firstRow, pos, rows, textPos) {
  const order = pos.map((p, i) => i).sort((a, b) => pos[a] - pos[b]);
  let run = [];
  const flush = () => {
    if (!run.length) return;
    run.forEach((i) => {
      if (textPos.indexOf(pos[i]) >= 0) sheet.getRange(firstRow, pos[i] + 1, rows.length, 1).setNumberFormat('@');
    });
    sheet.getRange(firstRow, pos[run[0]] + 1, rows.length, run.length).setValues(rows.map((r) => run.map((i) => {
      const v = r[i] === null || r[i] === undefined ? '' : r[i];
      return textPos.indexOf(pos[i]) >= 0 ? String(v).replace(/^'/, '') : v;
    })));
    run = [];
  };
  order.forEach((i) => {
    if (run.length && pos[i] !== pos[run[run.length - 1]] + 1) flush();
    run.push(i);
  });
  flush();
}

function scoresheetPbpPlan_(ss, game, pbp) {
  if (!pbp || !Array.isArray(pbp.header) || !Array.isArray(pbp.rows)) throw new Error('No play-by-play rows');
  const sheet = ss.getSheetByName(PBP_SHEET_NAME);
  const col = pbpColumns_(sheet).col;
  const pos = scoresheetPositions_(pbp.header, col, 'PlayByPlay', ['video']);
  const header = pbp.header.map(cellText);
  const gameAt = header.indexOf('game_id');
  const seqAt = header.indexOf('event_seq');
  if (seqAt < 0) throw new Error('The rows have no event_seq');
  const rows = pbp.rows;
  if (!rows.length || rows.length > SCORESHEET_MAX_ROWS) throw new Error('Between 1 and ' + SCORESHEET_MAX_ROWS + ' rows, please');
  rows.forEach((r, i) => {
    if (!Array.isArray(r) || r.length !== header.length) throw new Error('Row ' + (i + 1) + ' has ' + (Array.isArray(r) ? r.length : 0) + ' values, not ' + header.length);
    if (cellText(String(r[gameAt]).replace(/^'/, '')) !== game) throw new Error('Row ' + (i + 1) + ' is not from ' + game);
  });
  const last = lastFilledRow_(sheet, col.game_id + 1);
  const ids = last > 1 ? sheet.getRange(2, col.game_id + 1, last - 1, 1).getValues().map((r) => cellText(r[0])) : [];
  const found = [];
  ids.forEach((id, i) => { if (id === game) found.push(i + 2); });
  if (found.length && found[found.length - 1] - found[0] + 1 !== found.length) {
    throw new Error('The rows of ' + game + ' in PlayByPlay are not together: fix the tab first');
  }
  const textPos = PBP_TEXT_COLUMNS.filter((h) => h in col).map((h) => col[h]);
  return { sheet: sheet, col: col, pos: pos, rows: rows, gameAt: gameAt, seqAt: seqAt, textPos: textPos,
    start: found.length ? found[0] : last + 1, old: found.length };
}

function scoresheetCardPlan_(ss, game, fields) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('No Scoresheets row');
  const sheet = ss.getSheetByName(SCORESHEETS_SHEET_NAME);
  if (!sheet || sheet.getLastColumn() < 1) throw new Error('There is no Scoresheets tab');
  const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(cellText);
  const col = {};
  header.forEach((h, i) => { if (h && !(h in col)) col[h] = i; });
  if (!('game_id' in col)) throw new Error('Scoresheets has no game_id column');
  if ('game_id' in fields && cellText(String(fields.game_id).replace(/^'/, '')) !== game) throw new Error('The Scoresheets row is for another game');
  const last = lastFilledRow_(sheet, col.game_id + 1);
  const ids = last > 1 ? sheet.getRange(2, col.game_id + 1, last - 1, 1).getValues().map((r) => cellText(r[0])) : [];
  const at = ids.indexOf(game);
  const values = Object.assign({}, fields, { game_id: game });
  // A game keeps the day it was first added.
  if (at >= 0 && 'added_at' in col && 'added_at' in values) {
    const added = sheet.getRange(at + 2, col.added_at + 1).getValues()[0][0];
    if (cellText(added) !== '') delete values.added_at;
  }
  const names = Object.keys(values);
  const pos = scoresheetPositions_(names, col, 'Scoresheets', []);
  const textPos = SCORESHEET_TEXT_COLUMNS.filter((h) => h in col).map((h) => col[h]);
  return { sheet: sheet, pos: pos, row: [names.map((n) => values[n])], textPos: textPos,
    at: at >= 0 ? at + 2 : last + 1, added: at < 0 };
}

function scoresheetWrite_(body) {
  const key = PropertiesService.getScriptProperties().getProperty(SCORESHEET_KEY_PROPERTY);
  if (!key || typeof body.key !== 'string' || body.key !== key) {
    return json({ ok: false, code: 'bad_key', error: 'Wrong scoresheet key (PitchTracker menu → Scoresheet upload key)' });
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return json({ ok: false, error: 'Sheet busy (another upload is running). Try again' });
  try {
    const game = cellText(body.game_id);
    if (!game) throw new Error('No game_id');
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const p = scoresheetPbpPlan_(ss, game, body.pbp);
    const c = scoresheetCardPlan_(ss, game, body.scoresheet);

    // PlayByPlay: make the game's block the right size, then fill it.
    const n = p.rows.length;
    if (p.old > n) p.sheet.deleteRows(p.start + n, p.old - n);
    else if (p.old && n > p.old) p.sheet.insertRowsAfter(p.start + p.old - 1, n - p.old);
    const short = p.start + n - 1 - p.sheet.getMaxRows();
    if (short > 0) p.sheet.insertRowsAfter(p.sheet.getMaxRows(), short);
    writeByPosition_(p.sheet, p.start, p.pos, p.rows, p.textPos);
    writeByPosition_(c.sheet, c.at, c.pos, c.row, c.textPos);

    // Read the game back: same plays in the same rows, and nothing of it left around them.
    const gc = p.col.game_id + 1;
    const sc = p.col.event_seq + 1;
    const from = Math.max(2, p.start - 1);
    const to = p.start + n;
    const ids = p.sheet.getRange(from, gc, to - from + 1, 1).getValues().map((r) => cellText(r[0]));
    const seqs = p.sheet.getRange(from, sc, to - from + 1, 1).getValues().map((r) => cellText(r[0]));
    const off = p.start - from;
    const bad = p.rows.some((r, i) => ids[off + i] !== game || seqs[off + i] !== cellText(r[p.seqAt])) ||
      (off && ids[0] === game) || ids[ids.length - 1] === game;
    if (bad) throw new Error('PlayByPlay was written but reads back differently: check rows ' + p.start + '-' + (p.start + n - 1));

    // Video stamps of this game whose play changed or went away (they now show "⚠ check").
    const header = body.pbp.header.map(cellText);
    const codeAt = header.indexOf('event_code');
    const batterAt = header.indexOf('batter');
    const now = {};
    p.rows.forEach((r) => { now[cellText(r[p.seqAt])] = eventCheck(codeAt >= 0 ? r[codeAt] : '', batterAt >= 0 ? r[batterAt] : ''); });
    const times = readVideoTimes_(ss);
    const stale = [];
    Object.keys(times).forEach((k) => {
      const cut = k.lastIndexOf('|');
      if (k.slice(0, cut) !== game) return;
      const seq = k.slice(cut + 1);
      if (now[seq] !== times[k].check) stale.push({ event_seq: Number(seq), stamped: times[k].check, now: now[seq] || '' });
    });
    stale.sort((a, b) => a.event_seq - b.event_seq);

    return json({ ok: true, version: VERSION, game_id: game,
      pbp: { first: p.start, last: p.start + n - 1, rows: n, replaced: p.old },
      scoresheet: { row: c.at, added: c.added }, staleVideo: stale });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
