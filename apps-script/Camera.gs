// PitchTracker sheet script: the live score for the stream graphic, and what the camera
// (BaseballCam) writes: pitch speeds and the stream's video link. See Code.gs for setup.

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
  if (!isKey_(TOKEN_PROPERTY, body.token)) return json({ ok: false, error: 'Wrong token' });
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
  if (!isCameraKey_(body.key) && !isKey_(VIEW_KEY_PROPERTY, body.key)) {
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
  return secretKey_(CAMERA_KEY_PROPERTY, renew);
}

function isCameraKey_(key) {
  return isKey_(CAMERA_KEY_PROPERTY, key);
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
