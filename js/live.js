// Live score for the camera's stream graphic (BaseballCam).
//
// After every tap in a live game the whole state (score, bases, count, names: see
// buildLiveState in game.js) goes to the sheet script, which keeps it in its cache, not in
// the sheet. The camera reads it from there about once a second with the dashboard's viewer key.
//
// This is best effort and completely separate from the pitch upload (sync.js): pitches are
// saved and uploaded exactly as before, and a live message that fails is simply replaced by
// the next one. Only the newest state matters, so there's at most one request in flight and
// anything that was waiting is dropped for the newer state.

import * as db from './db.js';
import { describeError, MIN_SCRIPT } from './sync.js';

// The first sheet script that understands {action: 'live'}.
export const LIVE_SCRIPT_VERSION = MIN_SCRIPT.live;
const TIMEOUT_MS = 10000;
const RETRY_MS = 4000;
// Sent again now and then while a live game is open, so the camera knows the scorer is still
// there during long breaks, and the state survives the script cache being cleared.
const HEARTBEAT_MS = 60000;
const OUTDATED = 'The sheet script is out of date for the live score: merge to main (or deploy the new apps-script/ files)';

let waiting = null;   // newest state not sent yet
let lastSent = null;  // last state the script accepted (for the heartbeat)
let inFlight = false;
let ending = false;   // the state waiting is the last one (live turned off)
let retryTimer = null;
let heartbeat = null;
let status = { active: false, ok: null, error: null, lastOk: null };
const listeners = new Set();

function emit(patch) {
  status = { ...status, ...patch };
  listeners.forEach((fn) => fn(status));
}

export function getLiveStatus() { return status; }

export function onLiveStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let wired = false;
function wire() {
  if (wired || typeof window === 'undefined') return;
  wired = true;
  window.addEventListener('online', () => { if (status.active) pump(); });
}

// Queues the newest live state and sends it as soon as possible.
export function sendLive(state) {
  wire();
  ending = false;
  if (!status.active) emit({ active: true });
  waiting = { ...state, sentAt: Date.now() };
  clearTimeout(retryTimer);
  if (!heartbeat) {
    heartbeat = setInterval(() => {
      if (!waiting && lastSent && !inFlight) { waiting = { ...lastSent, sentAt: Date.now() }; pump(); }
    }, HEARTBEAT_MS);
  }
  pump();
}

// Live turned off: sends this last state (it tells the camera to hide the graphic), then stops.
export function endLive(state) {
  sendLive(state);
  ending = true;
}

// Leaving a live game: stop sending. The camera keeps the last state until it's old.
export function stopLive() {
  ending = false;
  waiting = null;
  lastSent = null;
  clearTimeout(retryTimer);
  clearInterval(heartbeat);
  heartbeat = null;
  emit({ active: false, ok: null, error: null });
}

async function pump() {
  if (inFlight || !waiting) return;
  const state = waiting;
  waiting = null;
  inFlight = true;
  try {
    await post(state);
    lastSent = state;
    emit({ ok: true, error: null, lastOk: Date.now() });
    if (ending && !waiting) { stopLive(); return; }
  } catch (err) {
    emit({ ok: false, error: err.message });
    // Try again in a moment, with the newest state (this one, unless a newer one came in).
    if (status.active) {
      if (!waiting) waiting = state;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { if (waiting) waiting = { ...waiting, sentAt: Date.now() }; pump(); }, RETRY_MS);
    }
  } finally {
    inFlight = false;
  }
  // Something newer came in while this one was on its way (after a failure the retry sends it).
  if (waiting && status.ok) pump();
}

async function post(state) {
  const { url, token } = await db.getSettings();
  if (!url) throw new Error('Connect a sheet first');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let body;
    try {
      // text/plain "simple" request, like the uploads: no CORS preflight.
      const res = await fetch(url, { method: 'POST', body: JSON.stringify({ action: 'live', token, state }), signal: ctrl.signal });
      if (!res.ok) throw new Error(`The sheet script answered HTTP ${res.status}`);
      body = await res.json();
    } catch (err) {
      throw new Error(describeError(err));
    }
    // A script from before the live score reads this as an empty upload.
    if (!body.ok) throw new Error(body.error === 'No rows' ? OUTDATED : body.error || 'Server error');
    if (!(body.version >= LIVE_SCRIPT_VERSION)) throw new Error(OUTDATED);
    return body;
  } finally {
    clearTimeout(t);
  }
}
