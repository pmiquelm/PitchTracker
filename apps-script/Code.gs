/**
 * PitchTracker – Google Sheets receiver.
 *
 * The script is the files in apps-script/, which Apps Script runs as one program: this one (setup,
 * uploads, keys and the list of requests), Dashboard.gs, Video.gs (+ the page VideoTool.html),
 * Camera.gs and Scoresheet.gs. Merging to main deploys them all (see README).
 *
 * Setup (once):
 *  1. In your Google Sheet: Extensions → Apps Script. Replace the code in Code.gs with this file,
 *     then add each other file with + → Script (or HTML for VideoTool), named as here.
 *  2. Select the `setup` function in the toolbar and click Run. Approve permissions.
 *     It creates the "Pitches", "PlateAppearances" and "Rosters" sheets and logs a TOKEN (View → Logs).
 *  3. Deploy → New deployment → type "Web app".
 *     Execute as: Me.  Who has access: Anyone.  → Deploy, copy the /exec URL.
 *  4. In the app: Settings → paste the URL and the token → Save → Test connection.
 *  5. Optional: in the app, Settings → Team dashboard shares a read-only link to the
 *     dashboard (dashboard/ next to the app). It carries a separate VIEW_KEY, made on first use.
 *
 * Updating: deploy the new version of these files (by hand: Deploy → Manage deployments →
 * Edit → Version: New version; or automatically from GitHub, see README). There's no need
 * to run `setup` again: if the columns changed, the first upload after the deploy moves the
 * existing rows into the new layout, after keeping a copy of the old sheet.
 *
 * Rows are upserted by `id`, so the app can safely resend the same pitch.
 */

// The app refuses to sync with a script older than its minimum. Bump this on every change to any
// file in apps-script/:
// the deploy workflow checks the live script reports it, to confirm the deploy went live.
const VERSION = 24;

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

// Kept as text (stops "2026-05-01" turning into a date, or "1B" into something else). Every column
// a recorder types into (names, teams) is here too, so a name can never become a formula.
const TEXT_COLUMNS = ['id', 'game_id', 'batter_number', 'recorded_by', 'batting_team', 'pitching_team',
  'result', 'fielder', 'pa_result', 'session_type', 'batter', 'pitcher', 'result_label'];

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
// have to move). Safe to repeat.
function updateLayout(ss) {
  prepareSheet(ss, SHEET_NAME, HEADERS);
  prepareSheet(ss, PA_SHEET_NAME, PA_HEADERS);
  ensureRosters(ss);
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

// Every request the web app answers, by its `action`, and the key it needs.
//
// These check their own key and never wait for the lock unless they write to the sheet, so
// reading (the dashboard, the camera's live score) never gets in the way of an upload:
//   dashboard   VIEW_KEY     the team dashboard reads everything it shows (read only)
//   live        TOKEN        the live score for the camera's stream graphic (script cache, not the sheet)
//   liveState   VIEW_KEY or CAMERA_KEY   reads the live score
//   camera      CAMERA_KEY   BaseballCam writes pitch speeds and its stream's video link
//   scoresheet  SCORESHEET_KEY   Claude's scoresheet skill writes a checked game
const OWN_KEY_ACTIONS = {
  dashboard: (body) => dashboard_(body),
  live: (body) => liveWrite_(body),
  liveState: (body) => liveRead_(body),
  camera: (body) => cameraWrite_(body),
  scoresheet: (body) => scoresheetWrite_(body),
};
// These need the recorders' TOKEN and run under the lock. Their answer is merged into
// {ok: true, version}. A request with no action (or one this script doesn't know) is an upload:
// an older script answers a newer action with "No rows", which the app reads as "out of date".
const TOKEN_ACTIONS = {
  viewerKey: (body) => ({ key: viewerKey_(body.renew === true) }),
  cameraKey: (body) => ({ key: cameraKey_(body.renew === true) }),
  rosters: () => ({ rosters: readRosters(SpreadsheetApp.getActiveSpreadsheet()) }),
  games: () => ({ games: readExistingGames_(SpreadsheetApp.getActiveSpreadsheet()) }),
};

function doPost(e) {
  const body = parseBody_(e);
  if (body && Object.prototype.hasOwnProperty.call(OWN_KEY_ACTIONS, body.action)) return OWN_KEY_ACTIONS[body.action](body);
  const lock = LockService.getScriptLock();
  // Wait less than the app's request timeout (30 s) so a busy sheet gets a clear
  // answer, and stay inside try: an uncaught error returns Google's HTML error
  // page, which the app can only see as a failed request.
  if (!lock.tryLock(15000)) return json({ ok: false, error: 'Sheet busy (another upload is running). Try again' });
  try {
    if (!body) JSON.parse(e.postData.contents); // throws the reason, answered below
    if (!isKey_(TOKEN_PROPERTY, body.token)) return json({ ok: false, error: 'Wrong token' });
    if (Object.prototype.hasOwnProperty.call(TOKEN_ACTIONS, body.action)) {
      return json(Object.assign({ ok: true, version: VERSION }, TOKEN_ACTIONS[body.action](body)));
    }
    return upload_(body);
  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// Pitches and plate appearances from the app, upserted by id. Runs under the lock.
function upload_(body) {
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
  const r1 = upsert(ss.getSheetByName(SHEET_NAME), HEADERS, body.rows);
  const r2 = upsert(ss.getSheetByName(PA_SHEET_NAME), PA_HEADERS, pas);
  return json({ ok: true, version: VERSION, received: r1.received, appended: r1.appended, pas: r2.received });
}

// ---- Keys ----
// Each kind of access has its own secret in the script properties: TOKEN (recorders: uploads and
// everything else; made by setup), VIEW_KEY (dashboard links, read only), CAMERA_KEY (BaseballCam)
// and SCORESHEET_KEY (the scoresheet skill). The others are made on first use, and renewing one
// stops every link that carries the old one without touching the rest.
const TOKEN_PROPERTY = 'TOKEN';

function secretKey_(property, renew) {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty(property);
  if (!key || renew) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty(property, key);
  }
  return key;
}

function isKey_(property, key) {
  const k = PropertiesService.getScriptProperties().getProperty(property);
  return !!k && typeof key === 'string' && key === k;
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
      if (v === undefined || v === null || v === '') return DEFAULTS[h] || '';
      return TEXT_COLUMNS.indexOf(h) >= 0 ? v : plainCell_(v);
    });
    const rowNum = existing.get(id);
    if (rowNum) sheet.getRange(rowNum, 1, 1, headers.length).setValues([values]);
    else appends.push(values);
  });
  if (appends.length) appendRows_(sheet, headers, appends);
  return { received: rows.size, appended: appends.length };
}

// Adds rows at the end. The sheet's grid grows first when it is full (writing past its last row
// fails), and the text columns of the new rows are made text before anything is written to them.
function appendRows_(sheet, headers, values) {
  const first = sheet.getLastRow() + 1;
  const last = first + values.length - 1;
  if (last > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), last - sheet.getMaxRows());
  const text = TEXT_COLUMNS.map((h) => headers.indexOf(h) + 1).filter((c) => c > 0)
    .map((c) => columnLetter(c) + first + ':' + columnLetter(c) + last);
  if (text.length) sheet.getRangeList(text).setNumberFormat('@');
  sheet.getRange(first, 1, values.length, headers.length).setValues(values);
}

// A value a cell would read as a formula ("=…", "+…", "-…", "@…") gets a leading apostrophe, which
// Sheets keeps as plain text. Numbers ("-3") are left alone. Text columns don't need it.
function plainCell_(v) {
  return typeof v === 'string' && /^[=+\-@]/.test(v) && !isFinite(Number(v)) ? "'" + v : v;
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

// Runs whenever the sheet is opened (a simple trigger): adds the menu.
function onOpen() {
  SpreadsheetApp.getUi().createMenu('PitchTracker')
    .addItem('Video timestamps…', 'showVideoTool')
    .addSeparator()
    .addItem('Scoresheet upload key…', 'showScoresheetKey')
    .addItem('Replace scoresheet upload key', 'replaceScoresheetKey')
    .addToUi();
}
