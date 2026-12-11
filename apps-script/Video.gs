// PitchTracker sheet script: video timestamps for the play-by-play (the PitchTracker menu's
// "Video timestamps…" window, whose page is VideoTool.html). See Code.gs for setup.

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

function showVideoTool() {
  const html = HtmlService.createHtmlOutputFromFile('VideoTool').setWidth(1100).setHeight(680);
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
