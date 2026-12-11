// PitchTracker sheet script: the team dashboard's read-only request. See Code.gs for setup;
// every .gs file in this project shares one global scope.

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
  return secretKey_(VIEW_KEY_PROPERTY, renew);
}

function dashboard_(body) {
  if (!isKey_(VIEW_KEY_PROPERTY, body.key)) {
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
