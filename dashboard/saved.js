// The dashboard's last copy of the sheet, kept on this device so the next visit shows it at once
// while the sheet is read again in the background. One record: { url, hash, loadedAt, data }.
// IndexedDB, not localStorage: the data can be bigger than localStorage allows.
// Everything here is best effort: with no IndexedDB (private mode, an old browser) the dashboard
// works as before, reading the sheet before showing anything.

const DB = 'pt-dashboard';
const STORE = 'saved';
const KEY = 'last';

function open() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('No IndexedDB')); return; }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// The saved copy for this sheet's address, or null (none, another sheet's, or unreadable).
export async function readSaved(url) {
  try {
    const rec = await run('readonly', (s) => s.get(KEY));
    return rec && rec.url === url && typeof rec.hash === 'string' && rec.data && typeof rec.data === 'object' ? rec : null;
  } catch {
    return null;
  }
}

export async function writeSaved(rec) {
  try { await run('readwrite', (s) => s.put(rec, KEY)); } catch { /* full or unavailable: next visit reads the sheet first */ }
}

export async function clearSaved() {
  try { await run('readwrite', (s) => s.delete(KEY)); } catch { /* nothing to clear */ }
}
