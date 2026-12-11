// Offline backups: export a game to a file through the iOS share sheet (save to
// Files / iCloud Drive, AirDrop, email...) and import it again later.

import { PITCH_COLUMNS, PA_COLUMNS, activeEvents } from './game.js';
import * as db from './db.js';

const FORMAT = 'pitchtracker-backup';

function safeName(s) {
  return String(s).replace(/[^\w.-]+/g, '_').slice(0, 60) || 'game';
}

function stamp() {
  return new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
}

// Must be called synchronously from a tap (iOS requires a user gesture for share).
export async function shareFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return 'shared';
    } catch (err) {
      if (err.name === 'AbortError') return 'cancelled';
      // fall through to download
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  return 'downloaded';
}

export function backupJSON(game, events) {
  const text = JSON.stringify({ format: FORMAT, version: 1, exportedAt: new Date().toISOString(), game, events }, null, 1);
  return shareFile(`pitchtracker-${safeName(game.gameId)}-${stamp()}.json`, text, 'application/json');
}

// A cell a spreadsheet would read as a formula ("=…", "+…", "-…", "@…") starts with an
// apostrophe instead; numbers ("-3") are left as they are.
export function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !Number.isFinite(Number(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csv(columns, rows) {
  return [columns.join(','), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(','))].join('\n');
}

export function toCSV(events) {
  return csv(PITCH_COLUMNS, activeEvents(events).filter((e) => e.type === 'pitch').map((e) => e.row));
}

export function toPaCSV(events) {
  return csv(PA_COLUMNS, activeEvents(events).filter((e) => e.paRow).map((e) => e.paRow));
}

export function exportCSV(game, events) {
  return shareFile(`pitches-${safeName(game.gameId)}-${stamp()}.csv`, toCSV(events), 'text/csv');
}

export function exportPaCSV(game, events) {
  return shareFile(`plate-appearances-${safeName(game.gameId)}-${stamp()}.csv`, toPaCSV(events), 'text/csv');
}

// Checks a backup file's contents before anything of it is stored. Returns the reason it can't be
// used, or null. Rows may only carry the sheet's own columns, for this game, under the event's id,
// so a file can't put anything into the sheet that the app wouldn't have written itself.
export function backupProblem(data) {
  if (!data || data.format !== FORMAT || !data.game || !Array.isArray(data.events)) return 'Not a PitchTracker backup file';
  const g = data.game;
  if (typeof g.key !== 'string' || !g.key || typeof g.gameId !== 'string' || !g.gameId) {
    return 'The backup file has no valid game';
  }
  const rowOk = (row, columns, id) => row === undefined || (row && typeof row === 'object' && !Array.isArray(row)
    && row.id === id && row.game_id === g.gameId
    && Object.entries(row).every(([k, v]) => columns.includes(k) && (v === null || ['string', 'number', 'boolean'].includes(typeof v))));
  for (const e of data.events) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id || e.gameKey !== g.key
      || !Number.isFinite(e.seq) || typeof e.type !== 'string' || !Number.isFinite(e.createdAt)
      || !rowOk(e.row, PITCH_COLUMNS, e.id) || !rowOk(e.paRow, PA_COLUMNS, e.id)) {
      return 'The backup file is damaged (an event in it is not valid), so nothing was imported';
    }
  }
  return null;
}

// Merges a backup file into local storage. Existing events are kept as they are;
// imported pitches are queued for upload (the sheet ignores duplicates by id).
export async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error('Not a PitchTracker backup file'); }
  const problem = backupProblem(data);
  if (problem) throw new Error(problem);
  const existing = await db.getGame(data.game.key);
  if (!existing) await db.putGame(data.game);
  const added = await db.addMissingEvents(data.events);
  return { game: data.game, added, newGame: !existing };
}
