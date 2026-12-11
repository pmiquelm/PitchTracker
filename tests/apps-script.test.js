// Runs apps-script/Code.gs against a small in-memory imitation of Google Sheets,
// to check setup (including moving an old sheet to the new columns) and doPost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { DATA_KEYS, objects } from '../dashboard/model.js';

class FakeSheet {
  constructor(name) { this.name = name; this.cells = []; this.maxCols = 26; this.maxRows = 1000; this.textCells = new Set(); }
  getName() { return this.name; }
  getLastRow() { return this.cells.length; }
  getLastColumn() { return this.cells.reduce((m, r) => Math.max(m, r.length), 0); }
  getMaxColumns() { return this.maxCols; }
  getMaxRows() { return this.maxRows; }
  insertColumnsAfter(after, n) { this.maxCols += n; }
  setFrozenRows() {}
  deleteRow(r) { this.cells.splice(r - 1, 1); }
  deleteRows(r, n) { this.cells.splice(r - 1, n); this.maxRows -= n; }
  insertRowsAfter(after, n) {
    if (after < this.cells.length) this.cells.splice(after, 0, ...Array.from({ length: n }, () => []));
    this.maxRows += n;
  }
  clear() { this.cells = []; }
  copyTo(ss) { const c = ss.insertSheet(`Copy of ${this.name}`); c.cells = this.cells.map((r) => r.slice()); return c; }
  setName(n) { this.name = n; return this; }
  getRangeList(a1s) {
    const ranges = a1s.map((a1) => {
      const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(a1);
      const c0 = colNumber(m[1]);
      return this.getRange(Number(m[2]), c0, Number(m[4]) - Number(m[2]) + 1, colNumber(m[3]) - c0 + 1);
    });
    return { setNumberFormat: (f) => { ranges.forEach((r) => r.setNumberFormat(f)); } };
  }
  getRange(row, col, nRows = 1, nCols = 1) {
    if (col + nCols - 1 > this.maxCols) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    if (row + nRows - 1 > this.maxRows) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    const sheet = this;
    const range = {
      getValues: () => Array.from({ length: nRows }, (_, i) => Array.from({ length: nCols },
        (_, j) => sheet.cells[row - 1 + i]?.[col - 1 + j] ?? '')),
      setValues: (values) => {
        values.forEach((r, i) => r.forEach((v, j) => {
          while (sheet.cells.length < row + i) sheet.cells.push([]);
          sheet.cells[row - 1 + i][col - 1 + j] = v;
        }));
        return range;
      },
      getFormulas: () => range.getValues().map((r) => r.map((v) => (typeof v === 'string' && v.startsWith('=') ? v : ''))),
      setValue: (v) => range.setValues([[v]]),
      setFormula: (f) => range.setValues([[f]]),
      setFontWeight: () => range,
      setNumberFormat: (f) => { if (f === '@') for (let i = 0; i < nRows; i++) for (let j = 0; j < nCols; j++) sheet.textCells.add(`${row + i},${col + j}`); return range; },
    };
    return range;
  }
}

// The script's own VERSION, so these tests don't need editing on every bump.
const VERSION = Number(/^const VERSION = (\d+);/m.exec(readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'))[1]);

const TZ = 'Europe/Berlin';
// Utilities.formatDate(d, tz, 'Z'): the offset from UTC, like +0200.
function zone(d, tz) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(d).find((x) => x.type === 'timeZoneName').value;
  const m = /([+-])(\d\d):(\d\d)/.exec(name);
  return m ? `${m[1]}${m[2]}${m[3]}` : '+0000';
}
const offsetMs = (d) => { const z = zone(d, TZ); return (z[0] === '-' ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3))) * 60000; };
const colNumber = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
// What values.batchGet sends for "'Tab'!1:1" or "'Tab'!C2:S": unformatted values, dates as serial
// numbers in the sheet's time zone, formulas as what they show, trailing empty cells and rows left out.
function fakeBatchRange(ss, range) {
  const m = /^'((?:[^']|'')+)'!([A-Z]*)(\d+):([A-Z]*)(\d*)$/.exec(range);
  assert.ok(m, range);
  const sheet = ss.getSheetByName(m[1].replace(/''/g, "'"));
  assert.ok(sheet, `no tab ${m[1]}`);
  const c0 = m[2] ? colNumber(m[2]) : 1;
  const c1 = m[4] ? colNumber(m[4]) : Infinity;
  const r1 = m[5] ? Number(m[5]) : sheet.cells.length;
  const value = (v) => (v instanceof Date ? (v.getTime() + offsetMs(v)) / 86400000 + 25569
    : typeof v === 'string' && v.startsWith('=') ? (/^=\{"video"/.test(v) ? 'video' : '') : v ?? '');
  const rows = sheet.cells.slice(Number(m[3]) - 1, r1).map((r) => {
    const out = r.slice(c0 - 1, c1 === Infinity ? undefined : c1).map(value);
    while (out.length && out[out.length - 1] === '') out.pop();
    return out;
  });
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  return rows.length ? rows : undefined;
}

function load(sheets = {}) {
  const ss = {
    // A real sheet always has room for its data
    sheets: Object.entries(sheets).map(([name, cells]) => Object.assign(new FakeSheet(name),
      { cells, maxCols: Math.max(26, ...cells.map((r) => r.length)) })),
    getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; },
    insertSheet(n) { const s = new FakeSheet(n); this.sheets.push(s); return s; },
    getSheets() { return this.sheets; },
    getId: () => 'sheet-id',
    getSpreadsheetTimeZone: () => TZ,
  };
  const props = new Map([['TOKEN', 'tok']]);
  const cache = new Map();
  let uuids = 0;
  let sleeps = 0;
  let onSleep = null;
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k), setProperty: (k, v) => props.set(k, v) }) },
    Utilities: { sleep: () => { sleeps += 1; if (onSleep) onSleep(); }, getUuid: () => `0000000${++uuids}-1111-4222-8333-444455556666`, formatDate: (d, tz, f) => (f === 'Z' ? zone(d, tz) : '2026-11-17 10-00'),
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, text) => [...createHash(alg).update(text, 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes.map((b) => b & 255)).toString('base64url') },
    Logger: { log() {} },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v) }) },
    ContentService: { createTextOutput: (t) => ({ setMimeType: () => JSON.parse(t) }), MimeType: { JSON: 'json' } },
  };
  // The Sheets API (advanced service), off until a test turns it on: api.sheetsApi(true or 'fail').
  const apiCalls = [];
  let sheetsApiMode = false;
  const sheetsApi = { Spreadsheets: { Values: { batchGet: (id, opts) => {
    apiCalls.push(opts.ranges);
    if (sheetsApiMode === 'fail') throw new Error('API call to sheets.spreadsheets.values.batchGet failed');
    assert.equal(id, 'sheet-id');
    assert.deepEqual([opts.valueRenderOption, opts.dateTimeRenderOption], ['UNFORMATTED_VALUE', 'SERIAL_NUMBER']);
    return { valueRanges: opts.ranges.map((range) => ({ range, values: fakeBatchRange(ss, range) })) };
  } } } };
  vm.createContext(ctx);
  vm.runInContext(`${readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8')}
    this.api = { setup, doPost, doGet, HEADERS, PA_HEADERS, DASH_PBP_COLUMNS, youtubeId, scoresheetUrl, columnLetter, pbpVideoFormula,
      videoToolGames, videoToolEvents, saveVideoLink, setVideoTime };`, ctx);
  const { HEADERS, PA_HEADERS, DASH_PBP_COLUMNS, ...fns } = ctx.api;
  return { ss, props, ...fns, HEADERS: [...HEADERS], PA_HEADERS: [...PA_HEADERS], DASH_PBP_COLUMNS: [...DASH_PBP_COLUMNS], // copied out of the sandbox for deepEqual
    sleeps: () => sleeps, onSleep: (fn) => { onSleep = fn; },
    sheetsApi: (mode) => { sheetsApiMode = mode; ctx.Sheets = mode ? sheetsApi : undefined; }, apiCalls };
}

const post = (api, body) => api.doPost({ postData: { contents: JSON.stringify({ token: 'tok', ...body }) } });

test('fresh setup, then upserts into both sheets', () => {
  const api = load();
  api.setup();
  assert.deepEqual(api.ss.getSheetByName('Pitches').cells[0], api.HEADERS);
  assert.deepEqual(api.ss.getSheetByName('PlateAppearances').cells[0], api.PA_HEADERS);
  assert.equal(api.doGet().version, VERSION);
  const res = post(api, { rows: [{ id: 'p1', batter: 'A', half: 'top' }], pas: [{ id: 'p1', result: '2B', fielder: 'CF' }] });
  assert.deepEqual([res.ok, res.version, res.received, res.pas], [true, VERSION, 1, 1]);
  post(api, { rows: [{ id: 'p1', batter: 'A', deleted: true }], pas: [] });
  const pitches = api.ss.getSheetByName('Pitches').cells;
  assert.equal(pitches.length, 2, 'upsert, not append');
  assert.equal(pitches[1][api.HEADERS.indexOf('deleted')], true);
  const pa = api.ss.getSheetByName('PlateAppearances').cells[1];
  assert.equal(pa[api.PA_HEADERS.indexOf('fielder')], 'CF');
});

test('setup (by hand) moves an old Pitches sheet to the new columns and keeps a copy', () => {
  const OLD = ['id', 'game_id', 'recorded_at', 'inning', 'pa_number', 'pitch_number',
    'pitch_in_pa', 'lineup_slot', 'batter_number', 'batter', 'pitcher',
    'pitcher_pitch_count', 'balls_before', 'strikes_before', 'pitch_type',
    'zone', 'action', 'result', 'pa_end', 'deleted', 'recorded_by', 'synced_at'];
  const row = OLD.map((h) => `v-${h}`);
  const api = load({ Pitches: [OLD.slice(), row.slice()] });
  api.setup();
  const sheet = api.ss.getSheetByName('Pitches');
  assert.deepEqual(sheet.cells[0], api.HEADERS);
  for (const h of OLD) assert.equal(sheet.cells[1][api.HEADERS.indexOf(h)], `v-${h}`, h);
  assert.equal(sheet.cells[1][api.HEADERS.indexOf('half')], '');
  const copy = api.ss.sheets.find((s) => s.name.startsWith('Pitches (before update'));
  assert.deepEqual(copy.cells, [OLD, row]);
  // Running setup again changes nothing and makes no second copy
  api.setup();
  assert.deepEqual(sheet.cells[1], api.HEADERS.map((h) => (OLD.includes(h) ? `v-${h}` : h === 'session_type' ? 'game' : '')));
  assert.equal(api.ss.sheets.filter((s) => s.name.startsWith('Pitches (before')).length, 1);
  assert.equal(post(api, { rows: [{ id: 'y' }], pas: [] }).ok, true);
});

test('live BP rows keep session_type; rows without one are games', () => {
  const api = load();
  api.setup();
  post(api, {
    rows: [{ id: 'bp1', session_type: 'bp' }, { id: 'g1', session_type: 'game' }, { id: 'old' }],
    pas: [{ id: 'bp1', session_type: 'bp' }, { id: 'old-pa' }],
  });
  const col = (name, headers) => api.ss.getSheetByName(name).cells.slice(1).map((r) => r[headers.indexOf('session_type')]);
  assert.deepEqual(col('Pitches', api.HEADERS), ['bp', 'game', 'game']);
  assert.deepEqual(col('PlateAppearances', api.PA_HEADERS), ['bp', 'game']);
  assert.equal(api.ss.getSheetByName('Summary'), null, 'no Summary tab: the dashboard does that job');
});

test('wrong token is refused', () => {
  const api = load();
  api.setup();
  assert.equal(api.doPost({ postData: { contents: JSON.stringify({ token: 'no', rows: [] }) } }).ok, false);
});

const OLD_HEADERS = ['id', 'game_id', 'recorded_at', 'inning', 'pa_number', 'pitch_number',
  'pitch_in_pa', 'lineup_slot', 'batter_number', 'batter', 'pitcher',
  'pitcher_pitch_count', 'balls_before', 'strikes_before', 'pitch_type',
  'zone', 'action', 'result', 'pa_end', 'deleted', 'recorded_by', 'synced_at'];

test('after a deploy that changed the columns, the first upload updates the layout by itself', () => {
  const row = OLD_HEADERS.map((h) => `v-${h}`);
  // An old sheet as the previous script version left it: no PlateAppearances, an old Summary.
  const api = load({ Pitches: [OLD_HEADERS.slice(), row.slice()], Summary: [['old summary']] });
  const res = post(api, { rows: [{ id: 'new', half: 'top' }], pas: [{ id: 'pa1', result: '1B' }] });
  assert.equal(res.ok, true, res.error);
  const sheet = api.ss.getSheetByName('Pitches');
  assert.deepEqual(sheet.cells[0], api.HEADERS);
  for (const h of OLD_HEADERS) assert.equal(sheet.cells[1][api.HEADERS.indexOf(h)], `v-${h}`, h);
  assert.equal(sheet.cells[2][api.HEADERS.indexOf('half')], 'top', 'the upload itself landed in the new layout');
  assert.equal(api.ss.getSheetByName('PlateAppearances').cells[1][api.PA_HEADERS.indexOf('result')], '1B');
  assert.deepEqual(api.ss.sheets.find((s) => s.name.startsWith('Pitches (before update')).cells, [OLD_HEADERS, row]);
  assert.deepEqual(api.ss.getSheetByName('Summary').cells, [['old summary']], 'an old Summary tab is left alone');
  // Later uploads don't touch the layout again
  assert.equal(post(api, { rows: [{ id: 'later' }], pas: [] }).ok, true);
  assert.equal(api.ss.sheets.filter((s) => s.name.startsWith('Pitches (before')).length, 1);
});

test('an empty upload (Test connection) also updates the layout', () => {
  const api = load({ Pitches: [OLD_HEADERS.slice(), OLD_HEADERS.map(() => 'x')] });
  assert.equal(post(api, { rows: [], pas: [] }).ok, true);
  assert.deepEqual(api.ss.getSheetByName('Pitches').cells[0], api.HEADERS);
});

test('unknown columns: upload refused with the reason, sheet left as it was', () => {
  const cells = [[...OLD_HEADERS, 'my_notes'], [...OLD_HEADERS.map(() => 'x'), 'keep me']];
  const api = load({ Pitches: cells.map((r) => r.slice()) });
  const res = post(api, { rows: [{ id: 'y' }], pas: [] });
  assert.equal(res.ok, false);
  assert.match(res.error, /unknown columns my_notes/);
  assert.deepEqual(api.ss.getSheetByName('Pitches').cells, cells);
});

test('setup creates a Rosters template with 5 empty team blocks', () => {
  const api = load();
  api.setup();
  const cells = api.ss.getSheetByName('Rosters').cells;
  for (let b = 0; b < 5; b++) {
    assert.deepEqual(cells[0].slice(b * 3, b * 3 + 2), ['Team', ''], `block ${b + 1}`);
    assert.deepEqual(cells[1].slice(b * 3, b * 3 + 2), ['#', 'Name']);
  }
  assert.deepEqual(post(api, { action: 'rosters' }).rosters, [], 'empty blocks are not rosters');
});

test('rosters action reads filled blocks, needs the token, and never rewrites the tab', () => {
  const api = load();
  api.setup();
  const sheet = api.ss.getSheetByName('Rosters');
  const set = (r, c, v) => sheet.getRange(r, c).setValue(v);
  set(1, 2, 'Tigers');
  [['07', ' Lopez '], ['', ''], [12, 'Kim']].forEach((p, i) => p.forEach((v, j) => set(3 + i, 1 + j, v)));
  set(3, 11, 'Ann'); // 4th block (columns J–K), no team name, no number
  const before = JSON.stringify(sheet.cells);
  const res = post(api, { action: 'rosters' });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.version, VERSION);
  assert.deepEqual(JSON.parse(JSON.stringify(res.rosters)), [
    { name: 'Tigers', players: [{ number: '07', name: 'Lopez' }, { number: '12', name: 'Kim' }] },
    { name: 'Roster 2', players: [{ number: '', name: 'Ann' }] },
  ]);
  api.setup();
  assert.equal(JSON.stringify(sheet.cells), before, 'setup leaves an existing Rosters tab alone');
  const denied = api.doPost({ postData: { contents: JSON.stringify({ token: 'no', action: 'rosters' }) } });
  assert.deepEqual([denied.ok, denied.rosters], [false, undefined]);
});

test('rosters action on a sheet set up before rosters creates the template', () => {
  const api = load({ Pitches: [OLD_HEADERS.slice()] });
  const res = post(api, { action: 'rosters' });
  assert.deepEqual([res.ok, res.rosters.length], [true, 0]);
  assert.ok(api.ss.getSheetByName('Rosters'));
});

const POS_TEMPLATE = () => [
  ['Team', '', '', '', 'Team', '', '', ''],
  ['#', 'Name', 'Pos', '', '#', 'Name', 'Pos', ''],
];

test('an empty Rosters template with a Pos column (version 4) is replaced', () => {
  const api = load({ Rosters: POS_TEMPLATE() });
  assert.equal(post(api, { action: 'rosters' }).ok, true);
  const cells = api.ss.getSheetByName('Rosters').cells;
  assert.deepEqual(Array.from(cells[1].slice(0, 6), (v) => v ?? ''), ['#', 'Name', '', '#', 'Name', '']);
  assert.ok(!cells.flat().includes('Pos'));
});

test('a Pos-column Rosters tab with anything typed in is kept and still read', () => {
  const cells = POS_TEMPLATE();
  cells[0][1] = 'Tigers';
  cells.push(['7', 'Lopez', 'SS']);
  const api = load({ Rosters: cells.map((r) => r.slice()) });
  const res = post(api, { action: 'rosters' });
  assert.deepEqual(JSON.parse(JSON.stringify(res.rosters)), [{ name: 'Tigers', players: [{ number: '7', name: 'Lopez' }] }]);
  assert.deepEqual(api.ss.getSheetByName('Rosters').cells, cells, 'left as it was');
});

// ---- Video timestamps (PlayByPlay) ----
// The 40 columns scripts/scoresheet.py writes (the scoresheet skill), in its order.
const PBP_HEADERS = ['game_id', 'date', 'event_seq', 'inning', 'half', 'batting_team', 'fielding_team', 'pa_seq',
  'lineup_slot', 'batter', 'pitcher', 'event_code', 'event_desc', 'is_pa', 'is_ab', 'is_hit', 'bases', 'outs_before',
  'runner_1b_before', 'runner_2b_before', 'runner_3b_before', 'base_state_before', 'outs_on_play', 'outs_after',
  'runner_1b_after', 'runner_2b_after', 'runner_3b_after', 'base_state_after', 'runs_on_play', 'rbi',
  'away_score_before', 'home_score_before', 'bat_lead_before', 'error_fielder', 'error_position',
  'outs_after_no_error', 'bases_after_no_error', 'runs_no_error', 'fielders', 'runner'];
const G1 = '2026-04-11- @ FLAMINGOS GAME 2';
const pbpRow = (game, date, seq, half, batter, code, desc, isPa = 1) => PBP_HEADERS.map((h) => ({
  game_id: game, date, event_seq: seq, inning: 1, half, batting_team: half === 'top' ? 'Skylarks' : 'Flamingos',
  batter, event_code: code, event_desc: desc, is_pa: isPa,
})[h] ?? '');
const pbpGame1 = () => [
  pbpRow(G1, '2026-04-11', 1, 'top', 'Tournoux Syan', 'K', 'Strikeout'),
  pbpRow(G1, '2026-04-11', 2, 'top', 'Leidinger Max', '1B', 'Single'),
  pbpRow(G1, '2026-04-11', 3, 'top', 'Mannel Julius', 'SB', 'Leidinger M steals 2B', 0),
  pbpRow(G1, '2026-04-11', 4, 'bottom', 'Gimon Carlos', 'GO', 'Ground out 6-3'),
];
const LINK = 'https://youtu.be/abcDEF12345?si=x';
const withPbp = (rows) => load({ PlayByPlay: [PBP_HEADERS.slice(), ...rows] });

test('youtubeId accepts the usual YouTube links and nothing else', () => {
  const api = load();
  for (const ok of ['https://www.youtube.com/watch?v=abcDEF12345', 'youtube.com/watch?feature=x&v=abcDEF12345&t=5',
    'https://youtu.be/abcDEF12345?t=42', 'https://m.youtube.com/live/abcDEF12345', 'https://www.youtube.com/shorts/abcDEF12345',
    'abcDEF12345', ' https://www.youtube.com/embed/abcDEF12345 ']) assert.equal(api.youtubeId(ok), 'abcDEF12345', ok);
  for (const bad of ['', 'https://vimeo.com/abcDEF12345', 'https://evil.com/youtu.be/abcDEF12345',
    'https://youtu.be/abcDEF1234', 'https://youtu.be/abcDEF123456', 'abc"DEF1234', null]) assert.equal(api.youtubeId(bad), '', bad);
  assert.deepEqual([1, 26, 27, 40, 41, 52, 53].map(api.columnLetter), ['A', 'Z', 'AA', 'AN', 'AO', 'AZ', 'BA']);
});

test('stamping writes VideoTimes, and PlayByPlay gets one video formula after its 40 columns', () => {
  const api = withPbp(pbpGame1());
  assert.equal(api.setVideoTime(G1, 3, 2472.9, LINK), 2472);
  assert.equal(api.setVideoTime(G1, '1', 3725, LINK), 3725);
  const vt = api.ss.getSheetByName('VideoTimes').cells;
  assert.deepEqual(vt[0], ['game_id', 'event_seq', 'event_code', 'batter', 'seconds', 'link', 'label', 'updated_at']);
  assert.deepEqual(vt[1].slice(0, 7), [G1, 3, 'SB', 'Mannel Julius', 2472, 'https://www.youtube.com/watch?v=abcDEF12345&t=2472s', '41:12']);
  assert.deepEqual(vt[2].slice(4, 7), [3725, 'https://www.youtube.com/watch?v=abcDEF12345&t=3725s', '1:02:05']);
  // Re-stamping replaces; clearing removes the row
  api.setVideoTime(G1, 3, 100, LINK);
  assert.equal(api.ss.getSheetByName('VideoTimes').cells.length, 3);
  assert.equal(api.ss.getSheetByName('VideoTimes').cells[1][4], 100);
  assert.equal(api.setVideoTime(G1, 1, null, ''), null);
  assert.deepEqual(api.ss.getSheetByName('VideoTimes').cells.map((r) => r[1]), ['event_seq', 3]);

  const pbp = api.ss.getSheetByName('PlayByPlay').cells;
  assert.equal(pbp[0].length, 41, 'video is column 41 (AO); the 40 generated columns are untouched');
  assert.deepEqual(pbp[0].slice(0, 40), PBP_HEADERS);
  assert.equal(pbp[0][40], api.pbpVideoFormula(Object.fromEntries(PBP_HEADERS.map((h, i) => [h, i]))));
  assert.deepEqual(pbp.slice(1).map((r) => r.length), [40, 40, 40, 40], 'no row cells written');

  assert.throws(() => api.setVideoTime(G1, 99, 5, LINK), /no longer in PlayByPlay/);
  assert.throws(() => api.setVideoTime(G1, 2, 5, 'https://vimeo.com/1'), /Load the YouTube video/);
  assert.throws(() => api.setVideoTime(G1, 2, -1, LINK), /Not a video time/);
  assert.throws(() => api.setVideoTime(G1, 2, 'x', LINK), /Not a video time/);
});

test('the video formula looks rows up by game and event, and checks code and batter', () => {
  const api = load();
  const col = Object.fromEntries(PBP_HEADERS.map((h, i) => [h, i]));
  const f = api.pbpVideoFormula(col);
  assert.equal(f, '={"video"; ARRAYFORMULA(IF(A2:A="",, IFERROR(IF('
    + 'XLOOKUP(A2:A&"|"&C2:C, VideoTimes!A2:A&"|"&VideoTimes!B2:B, VideoTimes!C2:C&"|"&VideoTimes!D2:D)=L2:L&"|"&J2:J, '
    + 'HYPERLINK(XLOOKUP(A2:A&"|"&C2:C, VideoTimes!A2:A&"|"&VideoTimes!B2:B, VideoTimes!F2:F), '
    + 'TEXT(XLOOKUP(A2:A&"|"&C2:C, VideoTimes!A2:A&"|"&VideoTimes!B2:B, VideoTimes!E2:E)/86400, '
    + 'IF(XLOOKUP(A2:A&"|"&C2:C, VideoTimes!A2:A&"|"&VideoTimes!B2:B, VideoTimes!E2:E)>=3600, "[h]:mm:ss", "[m]:ss"))), '
    + '"⚠ check"))))}');
});

test('an existing video column is reused, and the formula follows the columns if they move', () => {
  const moved = ['note', ...PBP_HEADERS.slice(0, 20), 'video', ...PBP_HEADERS.slice(20)];
  const row = (seq) => moved.map((h) => ({ game_id: 'g', event_seq: seq, event_code: 'K', batter: 'A', is_pa: 1 })[h] ?? '');
  const api = load({ PlayByPlay: [moved.slice(), row(1)] });
  api.setVideoTime('g', 1, 10, LINK);
  const header = api.ss.getSheetByName('PlayByPlay').cells[0];
  assert.equal(header.length, moved.length);
  assert.match(header[21], /IF\(B2:B="",, .*XLOOKUP\(B2:B&"\|"&D2:D,/);
});

test('the tool lists games newest first and a game\'s plays in order, between-pitch plays included', () => {
  const api = withPbp([
    pbpRow('old', '2026-04-01', 2, 'top', 'B', '1B', 'Single'), pbpRow('old', '2026-04-01', 1, 'top', 'A', 'K', 'Strikeout'),
    ...pbpGame1(),
  ]);
  api.setVideoTime(G1, 3, 30, LINK);
  api.saveVideoLink(G1, LINK);
  const games = JSON.parse(JSON.stringify(api.videoToolGames()));
  assert.deepEqual(games.map((g) => [g.id, g.events, g.stamped, g.teams.length, g.link]),
    [[G1, 4, 1, 2, 'https://www.youtube.com/watch?v=abcDEF12345'], ['old', 2, 0, 1, '']]);
  const d = JSON.parse(JSON.stringify(api.videoToolEvents(G1)));
  assert.deepEqual(d.events.map((e) => [e.seq, e.code, e.isPa, e.video, e.stale]),
    [['1', 'K', true, null, null], ['2', '1B', true, null, null], ['3', 'SB', false, 30, null], ['4', 'GO', true, null, null]]);
  assert.deepEqual([d.events[2].desc, d.events[2].half, d.link], ['Leidinger M steals 2B', 'top', 'https://www.youtube.com/watch?v=abcDEF12345']);
  assert.deepEqual(JSON.parse(JSON.stringify(api.videoToolEvents('old'))).events.map((e) => e.seq), ['1', '2']);
});

test('regenerating PlayByPlay keeps times; a play that changed is flagged, not linked', () => {
  const api = withPbp(pbpGame1());
  api.setVideoTime(G1, 2, 50, LINK);
  api.setVideoTime(G1, 4, 90, LINK);
  // The skill rewrites the 40 columns: a corrected game file inserted a wild pitch as event 2
  const sheet = api.ss.getSheetByName('PlayByPlay');
  const fixed = pbpGame1();
  fixed.splice(1, 0, pbpRow(G1, '2026-04-11', 2, 'top', 'Leidinger Max', 'WP', 'Wild pitch', 0));
  fixed.forEach((r, i) => { r[2] = i + 1; });
  fixed.forEach((r, i) => { sheet.cells[i + 1] = r; });
  const d = JSON.parse(JSON.stringify(api.videoToolEvents(G1)));
  assert.deepEqual(d.events.map((e) => [e.code, e.video, e.stale]),
    [['K', null, null], ['1B', null, null], ['WP', null, 50], ['SB', null, 90], ['GO', null, null]], 'the wild pitch was during the single');
  assert.equal(api.videoToolGames()[0].stamped, 0);
  assert.match(sheet.cells[0][40], /^=\{"video"/, 'the header formula is still there');
  // Re-stamping the WP fixes its row
  api.setVideoTime(G1, 2, 52, LINK);
  assert.deepEqual(api.videoToolEvents(G1).events[2].video, 52);
});

test('the tool lists plays in at-bat order: an at-bat, then what happened during it', () => {
  // John steals while Bob is batting, then Bob flies out: the scoresheet numbers the steal first.
  const api = withPbp([
    pbpRow(G1, '2026-04-11', 1, 'top', 'John', '1B', 'Single'),
    pbpRow(G1, '2026-04-11', 2, 'top', 'Bob', 'SB', 'John steals 2B', 0),
    pbpRow(G1, '2026-04-11', 3, 'top', 'Bob', 'WP', 'Wild pitch; John to 3B', 0),
    pbpRow(G1, '2026-04-11', 4, 'top', 'Bob', 'FO', 'Fly out F8'),
    pbpRow(G1, '2026-04-11', 5, 'top', 'Cal', 'PK', 'John picked off 3B', 0), // the third out: stays at the end
    pbpRow(G1, '2026-04-11', 6, 'bottom', 'Dan', 'K', 'Strikeout'),
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(api.videoToolEvents(G1))).events.map((e) => e.code), ['1B', 'FO', 'SB', 'WP', 'PK', 'K']);
});

test('games action lists PlayByPlay games with teams, starting lineups and pitchers', () => {
  const G2 = '2026-05-02-TIGERS';
  const row = (game, date, seq, half, slot, batter, pitcher) => PBP_HEADERS.map((h) => ({
    game_id: game, date, event_seq: seq, inning: 1, half, lineup_slot: slot, batter, pitcher, is_pa: 1,
    batting_team: half === 'top' ? 'Skylarks' : 'Flamingos', fielding_team: half === 'top' ? 'Flamingos' : 'Skylarks',
  })[h] ?? '');
  const api = withPbp([
    row(G1, '2026-04-11', 3, 'bottom', 1, 'Gimon Carlos', 'Ace'),
    row(G1, '2026-04-11', 1, 'top', 1, 'Tournoux Syan', 'Lefty'),
    row(G1, '2026-04-11', 2, 'top', 2, 'Leidinger Max', 'Lefty'),
    row(G1, '2026-04-11', 4, 'top', 1, 'Pinch Hitter', 'Reliever'), // later: not the starter
    row(G2, '2026-05-02', 1, 'top', 1, 'Someone', 'Who'),
  ]);
  const res = post(api, { action: 'games' });
  assert.equal(res.ok, true);
  const games = JSON.parse(JSON.stringify(res.games));
  assert.deepEqual(games.map((g) => g.id), [G2, G1], 'newest first');
  const g = games[1];
  assert.deepEqual(g.teams.map((t) => [t.name, t.pitcher]), [['Skylarks', 'Ace'], ['Flamingos', 'Lefty']]);
  assert.deepEqual(g.teams[0].lineup, ['Tournoux Syan', 'Leidinger Max', '', '', '', '', '', '', '']);
  assert.deepEqual(g.teams[1].lineup.slice(0, 2), ['Gimon Carlos', '']);
  // Token only, and a sheet without PlayByPlay just has no games
  assert.equal(api.doPost({ postData: { contents: JSON.stringify({ token: 'no', action: 'games' }) } }).ok, false);
  const empty = load();
  empty.setup();
  assert.deepEqual(JSON.parse(JSON.stringify(post(empty, { action: 'games' }).games)), []);
});

test('the tool explains a missing PlayByPlay tab', () => {
  const api = load();
  assert.throws(() => api.videoToolGames(), /no PlayByPlay tab/);
  const bad = load({ PlayByPlay: [['game_id', 'date']] });
  assert.throws(() => bad.videoToolGames(), /no event_seq, event_code, batter column/);
});

test('saveVideoLink keeps one link per game in the Videos tab', () => {
  const api = withPbp(pbpGame1());
  assert.equal(api.saveVideoLink('g1', LINK), 'https://www.youtube.com/watch?v=abcDEF12345');
  api.saveVideoLink('g2', 'https://www.youtube.com/watch?v=zzzzzzzzzzz');
  api.saveVideoLink('g1', 'https://youtu.be/yyyyyyyyyyy');
  assert.deepEqual(api.ss.getSheetByName('Videos').cells, [
    ['game_id', 'youtube_link', 'started_at', 'adjust_seconds'],
    ['g1', 'https://www.youtube.com/watch?v=yyyyyyyyyyy', ''], // another video: its start time no longer holds
    ['g2', 'https://www.youtube.com/watch?v=zzzzzzzzzzz'],
  ]);
  assert.throws(() => api.saveVideoLink('g1', 'https://vimeo.com/1'), /isn't a YouTube/);
  assert.throws(() => api.saveVideoLink('', LINK), /Pick a game/);
});

test('uploads from the app leave the video tabs alone', () => {
  const api = withPbp(pbpGame1());
  api.setVideoTime(G1, 1, 5, LINK);
  const before = JSON.stringify([api.ss.getSheetByName('PlayByPlay').cells, api.ss.getSheetByName('VideoTimes').cells]);
  assert.equal(post(api, { rows: [{ id: 'p1' }], pas: [{ id: 'a1' }] }).ok, true);
  assert.equal(JSON.stringify([api.ss.getSheetByName('PlayByPlay').cells, api.ss.getSheetByName('VideoTimes').cells]), before);
});

test('the tool page has no template-literal holes and its script parses', () => {
  const gs = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
  const html = gs.slice(gs.indexOf('const VIDEO_TOOL_HTML = String.raw`'));
  assert.ok(!html.slice(36, html.lastIndexOf('`')).includes('${'));
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(html, ctx);
  const page = vm.runInContext('VIDEO_TOOL_HTML', ctx);
  const script = page.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script));
  assert.match(script, /var m = s.match\(\/\[\?&#\]t=\(\\d\+\)/, 'backslashes kept');
});

test('the tool page explains a refused call from a second signed-in account', () => {
  const gs = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
  const html = gs.slice(gs.indexOf('const VIDEO_TOOL_HTML = String.raw`'));
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(html, ctx);
  const script = vm.runInContext('VIDEO_TOOL_HTML', ctx).match(/<script>([\s\S]*?)<\/script>/)[1];
  const page = {};
  vm.createContext(page);
  vm.runInContext(script.slice(script.indexOf('var ACCOUNTS_HINT'), script.indexOf('function run(')), page);
  const hint = /private \(incognito\) window/;
  ['ScriptError: Authorization is required to perform that action.',
    'Für die Ausführung dieser Aktion ist eine Berechtigung erforderlich.',
    'You do not have permission to perform that action.'].forEach((m) => {
    assert.ok(page.isAuthError(new Error(m)), m);
    assert.match(page.errorText(new Error(m)), hint);
  });
  const busy = 'The sheet is busy (an upload is running). Try again';
  assert.equal(page.isAuthError(new Error(busy)), false);
  assert.equal(page.errorText(new Error(busy)), busy);
});

// ---- team dashboard ----
const dash = (api, key, have) => JSON.parse(JSON.stringify(api.doPost({ postData: { contents: JSON.stringify({ action: 'dashboard', key, have }) } })));

test('the viewer key needs the token, is made once, and renew replaces it', () => {
  const api = load();
  api.setup();
  const bad = api.doPost({ postData: { contents: JSON.stringify({ token: 'no', action: 'viewerKey' }) } });
  assert.equal(bad.ok, false);
  assert.equal(api.props.get('VIEW_KEY'), undefined, 'nothing made without the token');
  const a = post(api, { action: 'viewerKey' });
  assert.deepEqual([a.ok, a.version], [true, VERSION]);
  assert.match(a.key, /^[A-Za-z0-9_-]{20,}$/);
  assert.notEqual(a.key, 'tok');
  assert.equal(post(api, { action: 'viewerKey' }).key, a.key, 'asking again gives the same key');
  const b = post(api, { action: 'viewerKey', renew: true });
  assert.notEqual(b.key, a.key);
  assert.equal(dash(api, a.key).ok, false, 'the old key stops working');
  assert.equal(dash(api, b.key).ok, true);
});

test('the dashboard reads with the viewer key only, never the token', () => {
  const api = load();
  api.setup();
  assert.equal(dash(api, 'anything').code, 'bad_key', 'no key made yet: nothing is readable');
  const { key } = post(api, { action: 'viewerKey' });
  assert.equal(dash(api, 'tok').code, 'bad_key', 'the upload token is not a viewer key');
  assert.equal(dash(api, undefined).ok, false);
  assert.equal(dash(api, '').ok, false);
  // And the viewer key can't upload or read rosters
  for (const body of [{ token: key, rows: [{ id: 'x' }] }, { token: key, action: 'rosters' }, { key, rows: [{ id: 'x' }] }]) {
    assert.equal(api.doPost({ postData: { contents: JSON.stringify(body) } }).ok, false, JSON.stringify(body));
  }
  assert.equal(api.ss.getSheetByName('Pitches').cells.length, 1, 'nothing written');
});

test('the dashboard gets every tab by header name, without deleted rows or the video formula', () => {
  const api = withPbp(pbpGame1());
  api.setup();
  post(api, {
    rows: [{ id: 'p1', game_id: 'g', batter: 'A', pitch_type: 'FB', result: 'ball' },
      { id: 'p2', game_id: 'g', batter: 'A', deleted: true }, { id: 'p3', batter: 'no game' }],
    pas: [{ id: 'a1', game_id: 'g', batter: 'A', result: 'K', session_type: 'bp' },
      { id: 'a2', game_id: 'g', batter: 'B', result: '1B', batted_ball: 'line', fielder: 'CF' }],
  });
  api.setVideoTime(G1, 2, 75, LINK);
  api.saveVideoLink(G1, LINK);
  const { key } = post(api, { action: 'viewerKey' });
  // Every cell of PlayByPlay the dashboard reads below the header.
  const pbpSheet = api.ss.getSheetByName('PlayByPlay');
  const videoCol = pbpSheet.cells[0].findIndex((h) => /^=\{"video"/.test(h)) + 1;
  assert.ok(videoCol > PBP_HEADERS.length, 'the test sheet has the video formula after the columns');
  const pbpReads = [];
  const getRange = pbpSheet.getRange.bind(pbpSheet);
  pbpSheet.getRange = (row, col, nRows = 1, nCols = 1) => { pbpReads.push({ row, col, nCols }); return getRange(row, col, nRows, nCols); };
  const d = dash(api, key);
  assert.equal(d.ok, true);
  assert.ok(pbpReads.every((r) => r.row === 1 || r.col + r.nCols - 1 < videoCol), 'the video formula is never read, only its header');
  const objects = (t) => t.rows.map((r) => Object.fromEntries(t.cols.map((c, i) => [c, r[i]])));
  const pitches = objects(d.pitches);
  assert.deepEqual(pitches.map((p) => [p.game_id, p.batter, p.pitch_type, p.result]), [['g', 'A', 'FB', 'ball']]);
  assert.ok(!d.pitches.cols.includes('id') && !d.pitches.cols.includes('recorded_by'), 'only what the dashboard shows');
  assert.deepEqual(objects(d.pas).map((p) => [p.batter, p.result, p.session_type, p.batted_ball, p.fielder]),
    [['A', 'K', 'bp', '', ''], ['B', '1B', 'game', 'line', 'CF']], 'with how the ball was hit and who played it');
  assert.deepEqual(d.pbp.cols, api.DASH_PBP_COLUMNS, 'only the PlayByPlay columns the dashboard uses');
  assert.equal(d.pbp.rows.length, 4);
  assert.deepEqual(objects(d.pbp).map((e) => [e.event_seq, e.event_code, e.batter]),
    objects({ cols: PBP_HEADERS, rows: pbpGame1() }).map((e) => [e.event_seq, e.event_code, e.batter]), 'by header name');
  assert.deepEqual(objects(d.videoTimes).map((v) => [v.game_id, v.event_seq, v.seconds]), [[G1, 2, 75]]);
  assert.deepEqual(d.videos, { [G1]: 'https://www.youtube.com/watch?v=abcDEF12345' });
});

test('the dashboard is sent every PlayByPlay column its numbers read', () => {
  // A column left off DASH_PBP_COLUMNS would read as undefined in the page, silently.
  const code = ['model.js', 'winprob.js'].map((f) => readFileSync(new URL(`../dashboard/${f}`, import.meta.url), 'utf8')).join('\n');
  const read = new Set([...code.matchAll(/\be\.([a-z0-9_]+)/g)].map((m) => m[1]));
  const { DASH_PBP_COLUMNS: sent } = load();
  assert.deepEqual(PBP_HEADERS.filter((h) => read.has(h) && !sent.includes(h)), [], 'read by the page but not sent');
  assert.deepEqual(sent.filter((h) => !read.has(h)), [], 'sent but never read');
  assert.ok(sent.every((h) => PBP_HEADERS.includes(h)), 'all real PlayByPlay columns');
});

test("the dashboard page keeps every part of the script's answer", () => {
  const api = load();
  api.setup();
  const { key } = post(api, { action: 'viewerKey' });
  const parts = Object.keys(dash(api, key)).filter((k) => !['ok', 'version', 'at', 'hash', 'ms'].includes(k));
  assert.deepEqual(parts.sort(), [...DATA_KEYS].sort());
});

test('the dashboard works on a sheet with no PlayByPlay or video tabs', () => {
  const api = load();
  api.setup();
  const { key } = post(api, { action: 'viewerKey' });
  const d = dash(api, key);
  assert.equal(d.ok, true);
  assert.deepEqual([d.pbp.rows, d.videoTimes.rows, d.pitches.rows, d.videos, d.scoresheets], [[], [], [], {}, {}]);
});

test('the dashboard gets "unchanged" when it already has the same data, and timings either way', () => {
  const api = load();
  api.setup();
  post(api, { rows: [{ id: 'p1', game_id: 'g', batter: 'A', pitch_type: 'FB', result: 'ball' }] });
  const { key } = post(api, { action: 'viewerKey' });
  const first = dash(api, key);
  assert.equal(first.ok, true);
  assert.match(first.hash, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(first.unchanged, undefined);
  assert.equal(first.pitches.rows.length, 1);
  for (const k of ['open', 'headers', 'rows', 'hash', 'total']) assert.equal(typeof first.ms[k], 'number', k);
  assert.equal(first.ms.via, 'tab by tab', 'without the Sheets API');

  const again = dash(api, key, first.hash);
  assert.deepEqual([again.ok, again.unchanged, again.hash, again.version], [true, true, first.hash, VERSION]);
  assert.equal(again.pitches, undefined, 'no data sent again');
  assert.equal(typeof again.ms.total, 'number');

  assert.equal(dash(api, key, 'something else').pitches.rows.length, 1, 'another copy gets everything');
  // A change anywhere in what is sent (here a cell edited by hand) gives another fingerprint.
  api.ss.getSheetByName('Pitches').cells[1][api.HEADERS.indexOf('result')] = 'called_strike';
  const changed = dash(api, key, first.hash);
  assert.equal(changed.unchanged, undefined);
  assert.notEqual(changed.hash, first.hash);
  assert.equal(changed.pitches.rows.length, 1);
  assert.equal(dash(api, 'wrong', first.hash).code, 'bad_key', 'the key is still checked first');
});

const SHEET_URL = 'https://bsm.baseball-softball.de/matches/59813/combined_scoresheets/Spiel-10220503-1';

test('scoresheetUrl accepts scoresheet links from the federation site and nothing else', () => {
  const api = load();
  for (const ok of [SHEET_URL, ` ${SHEET_URL} `]) assert.equal(api.scoresheetUrl(ok), SHEET_URL, ok);
  for (const bad of ['', null, 'http://bsm.baseball-softball.de/matches/59813/combined_scoresheets/Spiel-10220503-1',
    'https://bsm.baseball-softball.de.evil.com/matches/59813/combined_scoresheets/Spiel-10220503-1',
    'https://evil.com/?https://bsm.baseball-softball.de/matches/59813/combined_scoresheets/Spiel-10220503-1',
    `${SHEET_URL}?x=1`, `${SHEET_URL}"><script>`, 'javascript:alert(1)',
    'https://bsm.baseball-softball.de/matches/59813/combined_scoresheets/../../users/sign_in',
    'https://bsm.baseball-softball.de/user/sign_in']) assert.equal(api.scoresheetUrl(bad), '', String(bad));
});

test('the dashboard gets scoresheet links from the Scoresheets tab, by header name', () => {
  const api = load({
    Scoresheets: [
      ['game_id', 'date', 'notation', 'scoresheet_url'],
      ['g1', '2026-05-09', 'game: g1', SHEET_URL],
      ['g2', '2026-05-09', 'game: g2', 'javascript:alert(1)'],
      ['g3', '2026-05-09', 'game: g3', ''],
      ['', '', '', SHEET_URL],
    ],
  });
  api.setup();
  const { key } = post(api, { action: 'viewerKey' });
  assert.deepEqual(dash(api, key).scoresheets, { g1: SHEET_URL }, 'only valid links, only rows with a game');
  // An older Scoresheets tab without the column: no links, no error
  api.ss.getSheetByName('Scoresheets').cells = [['game_id', 'notation'], ['g1', 'game: g1']];
  const d = dash(api, key);
  assert.deepEqual([d.ok, d.scoresheets], [true, {}]);
});

// A sheet with something in every tab the dashboard reads, dates in summer and winter time included.
function fullSheet() {
  const api = withPbp(pbpGame1());
  api.setup();
  post(api, {
    rows: [{ id: 'p1', game_id: G1, batter: 'A', pitch_type: 'FB', result: 'ball', recorded_at: '2026-04-11T13:02:07.600Z' },
      { id: 'p2', game_id: G1, batter: 'A', deleted: true },
      { id: 'p3', game_id: 'g2', batter: 'B', result: 'called_strike', recorded_at: '2026-11-17T22:59:59Z' },
      { id: 'p4', game_id: 'g2', batter: 'B', recorded_at: '2026-03-29T00:30:00Z' }],
    pas: [{ id: 'a1', game_id: G1, batter: 'A', result: 'K', session_type: 'bp' }],
  });
  api.setVideoTime(G1, 2, 75, LINK);
  api.saveVideoLink(G1, LINK);
  const videos = api.ss.getSheetByName('Videos').cells;
  videos[1][2] = new Date('2026-04-11T12:58:31Z');
  videos[1][3] = -4;
  api.ss.insertSheet("Score'sheets").cells = [['x']]; // a tab name that needs quoting, not read
  api.ss.insertSheet('Scoresheets').cells = [['game_id', 'notation', 'scoresheet_url'], [G1, 'game', SHEET_URL], ['g2', 'game', '']];
  const { key } = post(api, { action: 'viewerKey' });
  return { api, key };
}

test('with the Sheets API on, the dashboard reads everything in two calls and gets exactly the same', () => {
  const { api, key } = fullSheet();
  const slow = dash(api, key);
  assert.equal(slow.ms.via, 'tab by tab');
  api.sheetsApi(true);
  const fast = dash(api, key);
  assert.equal(fast.ms.via, 'Sheets API');
  assert.equal(fast.ms.fallback, undefined);
  assert.equal(api.apiCalls.length, 2, 'one call for the headers, one for the data');
  for (const k of DATA_KEYS) assert.deepEqual(fast[k], slow[k], k);
  assert.equal(fast.hash, slow.hash, 'the same fingerprint, so a saved copy stays "unchanged"');
  assert.equal(fast.pitches.rows.length, 3, 'deleted rows left out');
  assert.equal(fast.pitches.rows[0][fast.pitches.cols.indexOf('recorded_at')], Date.parse('2026-04-11T13:02:08Z') / 1000);
  assert.deepEqual(fast.pitches.rows.slice(1).map((r) => r[fast.pitches.cols.indexOf('recorded_at')]),
    [Date.parse('2026-11-17T22:59:59Z') / 1000, Date.parse('2026-03-29T00:30:00Z') / 1000], 'winter time, and the night the clocks change');
  assert.deepEqual(fast.videoStarts, { [G1]: { at: Date.parse('2026-04-11T12:58:31Z'), adjust: -4 } });
  assert.deepEqual(fast.scoresheets, { [G1]: SHEET_URL });
  // PlayByPlay below the header: only up to its last column needed, never the video formula after it.
  const [headers, data] = api.apiCalls;
  assert.ok(headers.every((r) => r.endsWith('!1:1')));
  const pbp = data.find((r) => r.startsWith("'PlayByPlay'!"));
  assert.equal(pbp, `'PlayByPlay'!A2:${api.columnLetter(PBP_HEADERS.indexOf('runner') + 1)}`);
  assert.equal(dash(api, key, fast.hash).unchanged, true);
});

test('if the Sheets API call fails, the dashboard reads tab by tab and says why', () => {
  const { api, key } = fullSheet();
  const slow = dash(api, key);
  api.sheetsApi('fail');
  const d = dash(api, key);
  assert.equal(d.ok, true);
  assert.equal(d.ms.via, 'tab by tab');
  assert.match(d.ms.fallback, /batchGet failed/);
  assert.equal(d.hash, slow.hash);
});

test('with the Sheets API on, a sheet without the optional tabs still works', () => {
  const api = load();
  api.setup();
  const { key } = post(api, { action: 'viewerKey' });
  api.sheetsApi(true);
  const d = dash(api, key);
  assert.equal(d.ms.via, 'Sheets API', d.ms.fallback);
  assert.deepEqual([d.pbp.rows, d.videoTimes.rows, d.pitches.rows, d.videos, d.scoresheets], [[], [], [], {}, {}]);
});

test('live score: written with the token to the cache, read with the viewer key, never the sheet', () => {
  const api = load();
  api.setup();
  const key = post(api, { action: 'viewerKey' }).key;
  const read = () => api.doPost({ postData: { contents: JSON.stringify({ action: 'liveState', key }) } });
  assert.deepEqual([read().ok, read().live], [true, null]);
  const state = { v: 1, gameKey: 'g', sentAt: 2, balls: 1, strikes: 2 };
  assert.equal(api.doPost({ postData: { contents: JSON.stringify({ action: 'live', token: 'nope', state }) } }).ok, false);
  assert.equal(post(api, { action: 'live', state }).ok, true);
  const got = read();
  assert.deepEqual([got.live.balls, got.live.strikes, typeof got.live.receivedAt, typeof got.now], [1, 2, 'number', 'number']);
  // An older state of the same game arriving late doesn't replace the newer one
  post(api, { action: 'live', state: { ...state, sentAt: 1, balls: 0 } });
  assert.equal(read().live.balls, 1);
  // The upload token isn't the viewer key, and a bad key reads nothing
  const bad = api.doPost({ postData: { contents: JSON.stringify({ action: 'liveState', key: 'tok' }) } });
  assert.deepEqual([bad.ok, bad.live], [false, undefined]);
  assert.equal(post(api, { action: 'live', state: { big: 'x'.repeat(9000) } }).ok, false);
  // Nothing was written to the sheet
  assert.equal(api.ss.getSheetByName('Pitches').cells.length, 1);
});

test('live score: the camera can wait for the next state instead of asking again', () => {
  const api = load();
  api.setup();
  const key = post(api, { action: 'viewerKey' }).key;
  const read = (extra) => api.doPost({ postData: { contents: JSON.stringify({ action: 'liveState', key, ...extra }) } });
  post(api, { action: 'live', state: { gameKey: 'g', sentAt: 1, balls: 0 } });
  const first = read({});
  assert.equal(api.sleeps(), 0, 'no wait without since/wait');
  // Nothing newer: held for the whole wait (25 s at most), then the same state again
  const same = read({ since: first.live.receivedAt, wait: 60 });
  assert.equal(same.live.balls, 0);
  assert.equal(api.sleeps(), 125);
  // A newer state arriving while it waits is answered at once
  let n = 0;
  api.onSleep(() => { if (++n === 3) post(api, { action: 'live', state: { gameKey: 'g', sentAt: 2, balls: 1 } }); });
  const before = api.sleeps();
  const next = read({ since: first.live.receivedAt, wait: 20 });
  assert.equal(next.live.balls, 1);
  assert.ok(api.sleeps() - before <= 4, `answered right after the new state (${api.sleeps() - before} checks)`);
  // A newer state already there: no wait at all
  const b2 = api.sleeps();
  assert.equal(read({ since: 0, wait: 20 }).live.balls, 1);
  assert.equal(api.sleeps(), b2);
});

// ---- The camera (BaseballCam): pitch speeds and its stream's video ----
const VID = 'abcDEF12345';
function cameraSetup(sheets) {
  const api = load(sheets);
  api.setup();
  const key = post(api, { action: 'cameraKey' }).key;
  const camera = (body, k = key) => api.doPost({ postData: { contents: JSON.stringify({ action: 'camera', key: k, ...body }) } });
  const tab = (name) => api.ss.getSheetByName(name)?.cells;
  return { api, key, camera, tab };
}
const speed = (pitchId, mph, extra = {}) => ({ pitchId, gameId: '2026-12-06-BP', mph, measuredAt: Date.now() - 60000, ...extra });

test('the camera key needs the token, is made once, and renew replaces it', () => {
  const api = load();
  api.setup();
  assert.equal(api.doPost({ postData: { contents: JSON.stringify({ token: 'no', action: 'cameraKey' }) } }).ok, false);
  assert.equal(api.props.get('CAMERA_KEY'), undefined, 'nothing made without the token');
  const a = post(api, { action: 'cameraKey' });
  assert.deepEqual([a.ok, a.version], [true, VERSION]);
  assert.match(a.key, /^[A-Za-z0-9_-]{20,}$/);
  assert.equal(post(api, { action: 'cameraKey' }).key, a.key, 'asking again gives the same key');
  assert.notEqual(a.key, post(api, { action: 'viewerKey' }).key, 'not the viewer key');
  const b = post(api, { action: 'cameraKey', renew: true });
  assert.notEqual(b.key, a.key);
  const write = (key) => api.doPost({ postData: { contents: JSON.stringify({ action: 'camera', key, speeds: [speed('p1', 60)] }) } });
  assert.equal(write(a.key).code, 'bad_key', 'the old key stops working');
  assert.equal(write(b.key).ok, true);
});

test('the camera key writes only speeds and the video: not pitches, not the dashboard; other keys cannot write speeds', () => {
  const { api, key, camera, tab } = cameraSetup();
  const viewer = post(api, { action: 'viewerKey' }).key;
  for (const k of ['tok', viewer, '', null]) assert.equal(camera({ speeds: [speed('p1', 60)] }, k).code, 'bad_key', String(k));
  assert.equal(tab('PitchSpeeds'), undefined, 'nothing written');
  for (const body of [{ token: key, rows: [{ id: 'x' }] }, { token: key, action: 'rosters' }, { token: key, action: 'cameraKey' }, { action: 'dashboard', key }]) {
    assert.equal(api.doPost({ postData: { contents: JSON.stringify(body) } }).ok, false, JSON.stringify(body));
  }
  assert.equal(tab('Pitches').length, 1, 'no pitch written');
  // It reads the live score, like a dashboard link
  post(api, { action: 'live', state: { gameKey: 'k', gameId: 'g1', sentAt: 1 } });
  const live = api.doPost({ postData: { contents: JSON.stringify({ action: 'liveState', key }) } });
  assert.deepEqual([live.ok, live.live.gameId], [true, 'g1']);
});

test('speeds: one row per pitch, sent again replaces it, and the dashboard gets them with their pitches', () => {
  const { api, camera, tab } = cameraSetup();
  post(api, { rows: [{ id: 'p1', game_id: '2026-12-06-BP', pitch_type: 'FB', pitcher_pitch_count: 1 },
    { id: 'p2', game_id: '2026-12-06-BP', pitch_type: 'CB' }, { id: 'p3', game_id: '2026-12-06-BP', deleted: true }], pas: [] });
  const res = camera({ speeds: [speed('p1', 61.04), speed('p3', 55), speed('later', 58)] });
  assert.deepEqual([res.ok, res.version, res.speeds, res.skipped], [true, VERSION, 3, 0]);
  const cells = tab('PitchSpeeds');
  assert.deepEqual(cells[0], ['pitch_id', 'game_id', 'speed_mph', 'measured_at', 'source', 'updated_at']);
  assert.deepEqual(cells.slice(1).map((r) => [r[0], r[1], r[2], r[4]]),
    [['p1', '2026-12-06-BP', 61, 'camera'], ['p3', '2026-12-06-BP', 55, 'camera'], ['later', '2026-12-06-BP', 58, 'camera']]);
  assert.equal(typeof cells[1][3].getTime(), 'number');
  const sheet = api.ss.getSheetByName('PitchSpeeds');
  assert.ok(sheet.textCells.has('2,2'), 'game IDs stay text, not dates');
  // Sent again (the camera didn't hear the answer): the same row, with a note typed by hand kept
  cells[1][6] = 'note';
  camera({ speeds: [speed('p1', 62)] });
  assert.equal(tab('PitchSpeeds').length, 4, 'no new row');
  assert.deepEqual([cells[1][2], cells[1][6]], [62, 'note']);
  // The dashboard: the pitch's speed by its id; none for a pitch without one; deleted pitches left out
  const viewer = post(api, { action: 'viewerKey' }).key;
  const d = dash(api, viewer);
  const rows = objects(d.pitches);
  assert.deepEqual(rows.map((r) => [r.pitch_type, r.speed_mph, r.pitcher_pitch_count]), [['FB', 62, 1], ['CB', '', '']]);
  // The pitch that arrives after its speed gets it too
  post(api, { rows: [{ id: 'later', game_id: '2026-12-06-BP', pitch_type: 'FB' }], pas: [] });
  assert.deepEqual(objects(dash(api, viewer).pitches).map((r) => r.speed_mph), [62, '', 58]);
  api.sheetsApi(true);
  assert.deepEqual(objects(dash(api, viewer).pitches).map((r) => r.speed_mph), [62, '', 58], 'the same through the Sheets API');
});

test('speeds: anything that fails the checks is skipped and counted; too many at once is refused', () => {
  const { camera, tab } = cameraSetup();
  const now = Date.now();
  const bad = [
    speed('a b', 60), speed('', 60), speed('x'.repeat(65), 60), speed('p', 5), speed('p', 130), speed('p', '60'),
    speed('p', 60, { gameId: '=HYPERLINK("x")' }), speed('p', 60, { gameId: 'a\nb' }), speed('p', 60, { gameId: 7 }),
    speed('p', 60, { measuredAt: now + 3600000 }), speed('p', 60, { measuredAt: now - 500 * 86400000 }), speed('p', 60, { measuredAt: 'now' }),
    null, 'p',
  ];
  const res = camera({ speeds: [...bad, speed('good', 60)] });
  assert.deepEqual([res.ok, res.speeds, res.skipped], [true, 1, bad.length]);
  assert.deepEqual(tab('PitchSpeeds').slice(1).map((r) => r[0]), ['good']);
  assert.equal(camera({ speeds: Array.from({ length: 501 }, (_, i) => speed(`p${i}`, 60)) }).ok, false);
  assert.equal(tab('PitchSpeeds').length, 2);
  assert.deepEqual(camera({}), { ok: true, version: VERSION, speeds: 0, skipped: 0 }, 'nothing to write is fine');
});

test("stream video: written by the camera with its key, with the dashboard's start time", () => {
  const { api, camera, tab } = cameraSetup();
  const startedAt = Date.now() - 60000;
  assert.equal(camera({ video: { id: VID, startedAt, gameId: 'g1' } }).video, 'linked');
  const cells = tab('Videos');
  assert.deepEqual(cells[0], ['game_id', 'youtube_link', 'started_at', 'adjust_seconds']);
  assert.deepEqual(cells[1].slice(0, 2), ['g1', `https://www.youtube.com/watch?v=${VID}`]);
  assert.equal(cells[1][2].getTime(), startedAt);
  assert.equal(camera({ video: { id: VID, startedAt, gameId: 'g1' } }).video, 'linked', 'sent again: the same row');
  assert.equal(tab('Videos').length, 2);
  // The dashboard gets the start, and when each pitch was recorded, in seconds
  post(api, { rows: [{ id: 'p1', game_id: 'g1', recorded_at: '2026-11-17T10:00:05.400Z' }], pas: [] });
  cells[1][3] = 12;
  const d = dash(api, post(api, { action: 'viewerKey' }).key);
  assert.deepEqual(d.videoStarts, { g1: { at: Math.round(startedAt / 1000) * 1000, adjust: 12 } });
  assert.equal(d.pitches.rows[0][d.pitches.cols.indexOf('recorded_at')], Date.parse('2026-11-17T10:00:05Z') / 1000);
});

test('stream video: only a real video id and a plausible start; the live score never writes it', () => {
  const { api, key, camera, tab } = cameraSetup();
  const now = Date.now();
  for (const bad of [
    { id: 'abc', startedAt: now, gameId: 'g1' },
    { id: `${VID}"`, startedAt: now, gameId: 'g1' },
    { id: VID, startedAt: now + 3600000, gameId: 'g1' },
    { id: VID, startedAt: 'soon', gameId: 'g1' },
    { id: VID, startedAt: now, gameId: '=1+1' },
    'not an object',
  ]) {
    const res = camera({ video: bad });
    assert.deepEqual([res.ok, res.video, res.skipped], [true, undefined, 1], JSON.stringify(bad));
  }
  assert.equal(tab('Videos'), undefined);
  // An older camera still adds the video to its live score reads: that writes nothing any more,
  // nor does the scorer's next update.
  post(api, { action: 'live', state: { gameKey: 'k', gameId: 'g1', sentAt: 1 } });
  const read = api.doPost({ postData: { contents: JSON.stringify({ action: 'liveState', key, video: { id: VID, startedAt: now, gameId: 'g1' } }) } });
  assert.deepEqual([read.ok, read.videoLinked], [true, undefined]);
  assert.deepEqual(post(api, { action: 'live', state: { gameKey: 'k', gameId: 'g1', sentAt: 2 } }), { ok: true, version: VERSION });
  assert.equal(tab('Videos'), undefined);
});

test('stream video: a game keeps the video it has; the same video gets the earliest start', () => {
  const old = Date.now() - 3600000;
  const { camera, tab } = cameraSetup({ Videos: [['game_id', 'youtube_link'], ['g1', 'https://youtu.be/zzzzzzzzzzz'], ['g2', `https://youtu.be/${VID}`]] });
  assert.equal(camera({ video: { id: VID, startedAt: old, gameId: 'g1' } }).video, 'kept');
  assert.deepEqual(tab('Videos')[1], ['g1', 'https://youtu.be/zzzzzzzzzzz'], 'a link typed in the video tool wins');
  assert.equal(tab('Videos')[0][2], 'started_at', 'an old tab gets the new columns');
  // The same video (typed by hand) gets its start time; a later one (camera restarted) doesn't move it
  assert.equal(camera({ video: { id: VID, startedAt: old, gameId: 'g2' } }).video, 'linked');
  camera({ video: { id: VID, startedAt: old + 60000, gameId: 'g2' } });
  assert.equal(tab('Videos')[2][2].getTime(), old);
  camera({ video: { id: VID, startedAt: old - 5000, gameId: 'g2' } });
  assert.equal(tab('Videos')[2][2].getTime(), old - 5000);
  assert.equal(tab('Videos').length, 3, 'no new rows');
});

// ---- Scoresheet upload ----
const G2 = '2026-04-25- @ WOLFSBURG GAME 1';
const CARD_HEADERS = ['game_id', 'date', 'away', 'home', 'final', 'source', 'status', 'notation', 'open_questions',
  'added_at', 'updated_at', 'scoresheet_url'];
const sheetUpload = (api, game, rows, card = {}, key = 'sk') => api.doPost({ postData: { contents: JSON.stringify({
  action: 'scoresheet', key, game_id: game, pbp: { header: PBP_HEADERS, rows },
  scoresheet: { date: '2026-04-11', final: "'7-10", status: 'checked', notation: 'game: ' + game, added_at: '2026-12-04', updated_at: '2026-12-04', ...card },
}) } });
const withSheets = (pbp, cards = []) => {
  const api = load({ PlayByPlay: [[...PBP_HEADERS, '={"video"; x}'], ...pbp], Scoresheets: [CARD_HEADERS.slice(), ...cards],
    VideoTimes: [['game_id', 'event_seq', 'event_code', 'batter', 'seconds', 'link', 'label', 'updated_at']] });
  api.props.set('SCORESHEET_KEY', 'sk');
  return api;
};
const g2Rows = (n) => Array.from({ length: n }, (_, i) => pbpRow(G2, '2026-04-25', i + 1, 'top', 'Baer Elon', 'K', 'Strikeout'));

test('scoresheet upload needs its own key: not the token, not the viewer key', () => {
  const api = withSheets(pbpGame1());
  const before = JSON.stringify(api.ss.sheets.map((s) => s.cells));
  assert.equal(sheetUpload(api, G2, g2Rows(2), {}, 'tok').code, 'bad_key');
  assert.equal(sheetUpload(api, G2, g2Rows(2), {}, '').code, 'bad_key');
  api.props.delete('SCORESHEET_KEY');
  assert.equal(sheetUpload(api, G2, g2Rows(2), {}, 'undefined').code, 'bad_key');
  assert.equal(JSON.stringify(api.ss.sheets.map((s) => s.cells)), before, 'nothing written');
});

test('a new game goes below the last game, with its Scoresheets row; the video formula is untouched', () => {
  const api = withSheets(pbpGame1(), [[G1, '2026-04-11', 'Skylarks', 'Flamingos', '7-10', '', 'checked', 'game: x', '', '2026-11-25', '2026-11-25', '']]);
  const r = sheetUpload(api, G2, g2Rows(3), { away: 'Roadrunners', home: 'Wolfsburg', final: "'3-4", status: 'open questions' });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.pbp, { first: 6, last: 8, rows: 3, replaced: 0 });
  assert.deepEqual(r.scoresheet, { row: 3, added: true });
  const pbp = api.ss.getSheetByName('PlayByPlay');
  assert.deepEqual(pbp.cells.slice(5).map((x) => [x[0], x[2], x[40]]), [[G2, 1, undefined], [G2, 2, undefined], [G2, 3, undefined]]);
  assert.match(pbp.cells[0][40], /^=\{"video"/);
  const card = api.ss.getSheetByName('Scoresheets');
  assert.deepEqual(Array.from(card.cells[2].slice(0, 11)), [G2, '2026-04-11', 'Roadrunners', 'Wolfsburg', '3-4', undefined, 'open questions',
    'game: ' + G2, undefined, '2026-12-04', '2026-12-04']);
  assert.ok(card.textCells.has('3,5'), 'final is formatted as text, without the apostrophe');
});

test('a corrected game replaces its rows in place, growing or shrinking its block', () => {
  const rows = [...g2Rows(3), ...pbpGame1()].map((r) => r.slice());
  const api = withSheets(rows, [[G2, '', '', '', '', '', '', 'old', '', '2026-11-30', '2026-11-30', 'keep me']]);
  let r = sheetUpload(api, G2, g2Rows(5));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.pbp, { first: 2, last: 6, rows: 5, replaced: 3 });
  const pbp = api.ss.getSheetByName('PlayByPlay');
  assert.deepEqual(pbp.cells.slice(1).map((x) => x[0] + '#' + x[2]),
    [1, 2, 3, 4, 5].map((n) => G2 + '#' + n).concat([1, 2, 3, 4].map((n) => G1 + '#' + n)), 'the next game is moved down, not overwritten');
  r = sheetUpload(api, G2, g2Rows(2));
  assert.deepEqual(r.pbp, { first: 2, last: 3, rows: 2, replaced: 5 });
  assert.deepEqual(pbp.cells.slice(1).map((x) => x[0] + '#' + x[2]), [G2 + '#1', G2 + '#2'].concat([1, 2, 3, 4].map((n) => G1 + '#' + n)));
  const card = api.ss.getSheetByName('Scoresheets').cells;
  assert.equal(card.length, 2, 'the row is replaced, not added');
  assert.deepEqual([card[1][7], card[1][9], card[1][11]], ['game: ' + G2, '2026-11-30', 'keep me'], 'added_at and unsent columns are kept');
});

test('scoresheet upload checks everything before writing anything', () => {
  const api = withSheets(pbpGame1());
  const before = JSON.stringify(api.ss.sheets.map((s) => s.cells));
  const bad = [
    [G2, [pbpRow(G1, '2026-04-11', 1, 'top', 'x', 'K', 'Strikeout')], {}, /not from/],
    [G2, [g2Rows(1)[0].slice(1)], {}, /values, not 40/],
    [G2, [], {}, /Between 1 and/],
    [G2, g2Rows(1), { nope: 1 }, /Scoresheets has no nope column/],
    [G2, g2Rows(1), { game_id: G1 }, /another game/],
    ['', g2Rows(1), {}, /No game_id/],
  ];
  for (const [game, rows, card, re] of bad) {
    const r = sheetUpload(api, game, rows, card);
    assert.equal(r.ok, false);
    assert.match(r.error, re);
  }
  const r = api.doPost({ postData: { contents: JSON.stringify({ action: 'scoresheet', key: 'sk', game_id: G2,
    pbp: { header: [...PBP_HEADERS.slice(0, 39), 'video'], rows: [g2Rows(1)[0]] }, scoresheet: {} }) } });
  assert.match(r.error, /PlayByPlay has no video column to write/, 'the video column is never written');
  assert.equal(JSON.stringify(api.ss.sheets.map((s) => s.cells)), before);
  // A game split across the tab is refused rather than guessed at
  const split = withSheets([g2Rows(1)[0], pbpGame1()[0], g2Rows(2)[1]]);
  assert.match(sheetUpload(split, G2, g2Rows(2)).error, /not together/);
});

test('scoresheet upload adds rows when the tab is full, and keeps base states as text', () => {
  const api = withSheets(pbpGame1());
  api.ss.getSheetByName('PlayByPlay').maxRows = 5;
  const rows = g2Rows(4);
  rows[1][PBP_HEADERS.indexOf('base_state_before')] = "'1 2 3";
  const r = sheetUpload(api, G2, rows);
  assert.equal(r.ok, true, r.error);
  const pbp = api.ss.getSheetByName('PlayByPlay');
  assert.equal(pbp.maxRows, 9);
  assert.equal(pbp.cells[6][PBP_HEADERS.indexOf('base_state_before')], '1 2 3');
  assert.ok(pbp.textCells.has(`7,${PBP_HEADERS.indexOf('base_state_before') + 1}`));
});

test('scoresheet upload lists the video stamps whose play changed', () => {
  const api = withSheets(pbpGame1());
  api.setVideoTime(G1, 2, 50, LINK); // 1B Leidinger Max
  api.setVideoTime(G1, 4, 90, LINK);
  const fixed = pbpGame1();
  fixed.splice(1, 0, pbpRow(G1, '2026-04-11', 2, 'top', 'Leidinger Max', 'WP', 'Wild pitch', 0));
  fixed.forEach((x, i) => { x[2] = i + 1; });
  const r = sheetUpload(api, G1, fixed);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.staleVideo.map((s) => [s.event_seq, s.now.split('|')[0]]), [[2, 'WP'], [4, 'SB']]);
});

test('uploads grow a full sheet, keep new rows as text, and never write a formula', () => {
  const api = load();
  api.setup();
  const sheet = api.ss.getSheetByName('Pitches');
  sheet.maxRows = 2; // the header and one row
  const H = api.HEADERS;
  const res = post(api, { rows: [
    { id: 'p1', batter: '=HYPERLINK("x")', pitcher: '+Bob', game_id: 'g' },
    { id: 'p2', batter: 'Ann', pitch_type: '=1+1', balls_before: 2, inning: '-3' },
    { id: 'p3', batter: 'Cy', zone: '@me' },
  ], pas: [] });
  assert.equal(res.ok, true, res.error);
  assert.equal(sheet.maxRows, 4);
  assert.equal(sheet.cells.length, 4);
  // Names are text columns: formatted as text before they are written, so they stay as typed.
  for (const r of [2, 3, 4]) {
    for (const h of ['batter', 'pitcher', 'game_id']) assert.ok(sheet.textCells.has(`${r},${H.indexOf(h) + 1}`), `${h} row ${r}`);
  }
  assert.equal(sheet.cells[1][H.indexOf('batter')], '=HYPERLINK("x")');
  // Other columns: anything a cell would read as a formula gets an apostrophe; numbers don't.
  assert.equal(sheet.cells[2][H.indexOf('pitch_type')], "'=1+1");
  assert.equal(sheet.cells[3][H.indexOf('zone')], "'@me");
  assert.equal(sheet.cells[2][H.indexOf('balls_before')], 2);
  assert.equal(sheet.cells[2][H.indexOf('inning')], '-3');
});

test('every action refuses a request without its key', () => {
  const api = load();
  api.setup();
  const raw = (body) => api.doPost({ postData: { contents: JSON.stringify(body) } });
  for (const action of [undefined, 'viewerKey', 'cameraKey', 'rosters', 'games', 'live', 'nonsense']) {
    const r = raw({ action, token: 'wrong', rows: [], state: {} });
    assert.deepEqual([r.ok, r.error], [false, 'Wrong token'], action);
  }
  // Keys that were never made can't be matched, not even by an empty or missing key.
  for (const action of ['dashboard', 'liveState', 'camera', 'scoresheet']) {
    for (const key of [undefined, '', 'x']) {
      const r = raw({ action, key, token: 'tok' });
      assert.deepEqual([r.ok, r.code], [false, 'bad_key'], `${action} ${key}`);
    }
  }
  // The token never opens what a key protects.
  const viewer = post(api, { action: 'viewerKey' }).key;
  assert.equal(raw({ action: 'camera', key: viewer }).ok, false);
  assert.equal(raw({ action: 'dashboard', key: 'tok' }).ok, false);
  assert.equal(raw({ action: 'dashboard', key: viewer }).ok, true);
});
