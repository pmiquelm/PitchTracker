// PitchTracker sheet script: games written by Claude's scoresheet skill
// (skills/scoresheet/scripts/upload.py). See Code.gs for setup.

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
  return secretKey_(SCORESHEET_KEY_PROPERTY, renew);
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
  // Writing past the grid's last row fails: grow it first.
  const short = firstRow + rows.length - 1 - sheet.getMaxRows();
  if (short > 0) sheet.insertRowsAfter(sheet.getMaxRows(), short);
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
  if (!isKey_(SCORESHEET_KEY_PROPERTY, body.key)) {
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
    // One row past the block too, unless the block ends at the bottom of the grid.
    const to = Math.min(p.start + n, p.sheet.getMaxRows());
    const ids = p.sheet.getRange(from, gc, to - from + 1, 1).getValues().map((r) => cellText(r[0]));
    const seqs = p.sheet.getRange(from, sc, to - from + 1, 1).getValues().map((r) => cellText(r[0]));
    const off = p.start - from;
    const bad = p.rows.some((r, i) => ids[off + i] !== game || seqs[off + i] !== cellText(r[p.seqAt])) ||
      (off && ids[0] === game) || (to === p.start + n && ids[ids.length - 1] === game);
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
