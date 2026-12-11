// PitchTracker: starts the app. The screens live in js/ui/ (home, setup, tracker, settings…),
// the rules of the game in game.js, storage in db.js and the upload in sync.js.

import * as db from './db.js';
import { initSync } from './sync.js';
import { isSetupLinkHash } from './connect.js';
import { isBpHandoffHash, parseBpHandoff } from './handoff.js';
import { esc } from './dom.js';
import { S } from './ui/state.js';
import { toast, uuid } from './ui/common.js';
import { showHome } from './ui/home.js';
import { showBpSetup } from './ui/setup.js';
import { connectFromLink, keepLinkInAddress, updateSettings } from './ui/settings.js';

// ---------- boot ----------
async function boot() {
  if ('serviceWorker' in navigator) {
    // When a new version finishes installing it takes over (sw.js). Reload so it's
    // used straight away, except during a game: then wait until back on the home screen.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || S.updateReady) return; // first install: nothing old to replace
      S.updateReady = true;
      if (!S.current) location.reload();
    });
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('SW registration failed', err));
  }
  S.persistence = await db.requestPersistence();
  S.settingsCache = await db.getSettings();
  if (!S.settingsCache.deviceId) await updateSettings({ deviceId: uuid() });
  // The link stays in the address bar on purpose: iOS keeps it when the page is
  // added to the Home Screen, so the installed app connects on first launch too.
  // A plan from the practice planner: take it out of the address first (the setup-link step
  // below can reload the page with another address), and open it once the app is up.
  let bpPlan = null;
  if (isBpHandoffHash(location.hash)) {
    bpPlan = location.hash;
    try { sessionStorage.setItem('pt-bp', bpPlan); } catch { /* used directly below */ }
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (isSetupLinkHash(location.hash)) await connectFromLink(location.hash, { fromUrl: true });
  if (await keepLinkInAddress()) { location.reload(); return; }
  // Android Back during a game: close an open dialog, or go back to the games list.
  // Pitches are already saved, so leaving the tracker never loses anything.
  window.addEventListener('popstate', () => {
    const dlg = document.querySelector('dialog[open]');
    if (dlg) { dlg.close(); if (S.current) history.pushState({ tracker: true }, '', location.href); return; }
    if (S.current) showHome();
  });
  // Chrome/Android offers its own install prompt; keep it for the "Install app" button.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    S.installPrompt = e;
    if (!S.current && document.querySelector('[data-act="new"]')) showHome();
  });
  window.addEventListener('appinstalled', () => { S.installPrompt = null; });
  initSync();
  await showHome();
  try { bpPlan = sessionStorage.getItem('pt-bp') || bpPlan; sessionStorage.removeItem('pt-bp'); } catch { /* keep bpPlan */ }
  if (bpPlan) {
    const plan = parseBpHandoff(bpPlan);
    if (plan) await showBpSetup(plan);
    else toast('That practice link isn’t valid, so it was ignored.', 'error');
  }
  try {
    const msg = sessionStorage.getItem('pt-toast');
    if (msg) { sessionStorage.removeItem('pt-toast'); toast(esc(msg)); }
  } catch { /* ignore */ }
}

window.addEventListener('error', (e) => {
  // Errors from scripts that aren't the app's own (Safari's share sheet, browser
  // extensions) arrive as a bare "Script error." with no file. They don't affect
  // the app, so don't show them.
  if (!e.filename || !e.filename.startsWith(location.origin)) {
    console.warn('Ignored error from outside the app:', e.message);
    return;
  }
  toast(`Error: ${esc(e.message)}`, 'error');
});
window.addEventListener('unhandledrejection', (e) => toast(`Error: ${esc(e.reason?.message || e.reason)}`, 'error'));
boot();
