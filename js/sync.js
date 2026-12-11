// Uploads pitches that aren't in the Google Sheet yet. Safe to call any time and
// as often as you like: rows carry a unique id and the sheet upserts by id, so
// retries never create duplicates.

import * as db from './db.js';
import { normalizeRosters, normalizeSheetGames } from './roster.js';

const BATCH_SIZE = 200;
// Longer than the server's lock wait (Code.gs), so a busy sheet answers with a
// clear error instead of the request being cut off.
const TIMEOUT_MS = 30000;
// The sheet script must be at least this version for uploads (it reports it in every reply).
// Older scripts lack the session_type column, so live BP rows would be counted as games.
export const SCRIPT_VERSION = 6;
// The oldest sheet script that understands each request. Uploads keep working with a script
// too old for the others.
export const MIN_SCRIPT = {
  upload: SCRIPT_VERSION,
  rosters: 4,     // the Rosters tab
  viewerKey: 8,   // dashboard links (the viewer key and the read-only dashboard action)
  live: 11,       // the live score for the camera's graphic (live.js)
  games: 20,      // the games already in the sheet, to track pitches for one of them
  cameraKey: 21,  // the camera key (pitch speeds and the stream's video, from BaseballCam)
};
const OUTDATED = 'The sheet script is out of date: deploy the new version (merge to main, or paste the files in apps-script/ and Deploy → Manage deployments → Edit → New version)';

let status = { pending: 0, syncing: false, configured: false, error: null, lastSync: null };
const listeners = new Set();
let timer = null;

function emit(patch) {
  status = { ...status, ...patch };
  listeners.forEach((fn) => fn(status));
}

export function getSyncStatus() { return status; }

export function onSyncStatus(fn) {
  listeners.add(fn);
  fn(status);
  return () => listeners.delete(fn);
}

export async function refreshPending() {
  emit({ pending: await db.countDirty() });
}

export function syncSoon(delay = 300) {
  clearTimeout(timer);
  timer = setTimeout(syncNow, delay);
}

// Turns a failed request into a message a recorder can act on. Only a device
// that reports itself offline is "No connection": fetch also throws TypeError
// when Google answers with a sign-in or error page that lacks CORS headers.
export function describeError(err, online = globalThis.navigator?.onLine !== false) {
  if (!online) return 'No connection';
  if (err?.name === 'AbortError') return 'The sheet took too long to answer. Try again';
  if (err instanceof TypeError) {
    return "Couldn't reach the sheet script. Check the web app is deployed with access \"Anyone\" and the address is current";
  }
  if (err instanceof SyntaxError) return 'The sheet script sent back a page instead of data. Check the deployment address';
  return err?.message || String(err);
}

async function post(url, payload, minVersion = SCRIPT_VERSION) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    // No custom headers -> text/plain "simple" request, which Apps Script accepts
    // without a CORS preflight.
    const res = await fetch(url, { method: 'POST', body: JSON.stringify(payload), signal: ctrl.signal });
    if (!res.ok) throw new Error(`The sheet script answered HTTP ${res.status}`);
    const body = await res.json();
    if (!body.ok) throw new Error(body.error || 'Server error');
    if (!(body.version >= minVersion)) throw new Error(OUTDATED);
    return body;
  } finally {
    clearTimeout(t);
  }
}

// Any request but an upload, with the connected sheet's address and token. Resolves with the
// script's answer; throws an error a recorder can read.
async function request(action, extra = {}) {
  const { url, token } = await db.getSettings();
  if (!url) throw new Error('Connect a sheet first');
  try {
    return { url, body: await post(url, { token, action, ...extra }, MIN_SCRIPT[action]) };
  } catch (err) {
    // A script from before this action reads it as an empty upload.
    throw new Error(err?.message === 'No rows' ? OUTDATED : describeError(err));
  }
}

// Uploads everything waiting. Only one runs at a time: asked again while one is running, it
// returns that one and runs once more after it, for anything saved in the meantime.
let running = null;
let again = false;
export function syncNow() {
  if (running) { again = true; return running; }
  running = (async () => {
    do {
      again = false;
      await syncOnce();
    } while (again && !status.error);
  })().finally(() => { running = null; });
  return running;
}

async function syncOnce() {
  await refreshPending();
  const { url, token } = await db.getSettings();
  if (!url) { emit({ configured: false }); return; }
  emit({ configured: true });
  if (!status.pending) { emit({ error: null }); return; }

  emit({ syncing: true });
  try {
    for (let guard = 0; guard < 100; guard++) {
      const batch = await db.getDirty(BATCH_SIZE);
      if (!batch.length) break;
      // Pitches go to the Pitches sheet, finished plate appearances to PlateAppearances.
      await post(url, {
        token,
        rows: batch.filter((e) => e.row).map((e) => e.row),
        pas: batch.filter((e) => e.paRow).map((e) => e.paRow),
      });
      await db.markClean(batch);
      await refreshPending();
    }
    emit({ syncing: false, error: null, lastSync: Date.now() });
  } catch (err) {
    emit({ syncing: false, error: describeError(err) });
  }
}

// Checks the whole upload path (address, deployment access and token) with an
// empty upload, which the script accepts without touching the sheet's rows.
export async function testConnection(url, token) {
  try {
    return await post(url, { token, rows: [] });
  } catch (err) {
    throw new Error(describeError(err));
  }
}

// Downloads the sheet's Rosters tab and keeps a copy on this phone, so lineups can
// be picked from it with no signal. Resolves with the rosters; throws a readable error.
export async function fetchRosters() {
  const { body } = await request('rosters');
  const data = { rosters: normalizeRosters(body.rosters), fetchedAt: Date.now() };
  await db.saveRosters(data);
  return data;
}

// Downloads the games already in the sheet's PlayByPlay tab (teams, starting lineups and
// pitchers) and keeps a copy on this phone. Resolves with them; throws a readable error.
export async function fetchSheetGames() {
  const { body } = await request('games');
  const data = { games: normalizeSheetGames(body.games), fetchedAt: Date.now() };
  await db.saveSheetGames(data);
  return data;
}

export function initSync() {
  window.addEventListener('online', () => syncSoon(0));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncSoon(0);
  });
  setInterval(() => { if (status.pending && !status.syncing) syncNow(); }, 30000);
  syncSoon(0);
}

// The sheet's read-only viewer key, for team dashboard links. The script makes it the first
// time; `renew` replaces it, so every dashboard link shared before stops working.
export async function fetchViewerKey({ renew = false } = {}) {
  const { url, body } = await request('viewerKey', { renew });
  return { url, key: body.key };
}

// The camera key for BaseballCam (made the first time; `renew` replaces it). Needs the token.
export async function fetchCameraKey({ renew = false } = {}) {
  const { url, body } = await request('cameraKey', { renew });
  return { url, key: body.key };
}
