// Team dashboard: a read-only view of the sheet, for the whole team.
//
// It opens from a dashboard link (made in the app: Settings → Team dashboard), which carries the
// sheet script's address and its read-only viewer key in the #fragment. Browsers never send the
// fragment to GitHub Pages; the page keeps the two on this device and takes them out of the
// address bar (except in Safari on iPhone and iPad, for Add to Home Screen: see linkInAddress). The last copy of the sheet's data is kept on the device too (saved.js): the next
// visit shows it at once and reads the sheet again in the background, and the sheet answers just
// "unchanged" when nothing has changed since.
//
// The address shows where the dashboard is (place.js), so any page, or one play, can be shared
// with teammates. Such a link carries no key: it opens on a device that already has the dashboard.
// (Only in Safari on iPhone and iPad does the address carry the key as well, for Add to Home
// Screen; the share buttons still leave it out.)
//
// The parts of the page live in dashboard/ui/ (data, nav, layout, games, people, video, charts);
// the numbers in model.js, winprob.js, leaders.js and adjust.js (all unit-tested).

import { h } from '../js/dom.js';
import {
  decodeViewerLink, isSetupLinkHash, isValidScriptUrl, isViewerLinkHash, sheetCode,
} from '../js/connect.js';
import { placeFromHash, placeToHash } from './place.js';
import { S } from './ui/state.js';
import {
  STORE, address, appUrl, backButton, linkInAddress, readJson, root, standalone, writeJson,
} from './ui/common.js';
import { start } from './ui/data.js';

// ---------- connecting ----------

const validConn = (c) => !!c && isValidScriptUrl(c.url) && typeof c.key === 'string' && /^[A-Za-z0-9_-]{8,200}$/.test(c.key);

async function boot() {
  const stored = readJson(STORE);
  const saved = validConn(stored) ? { url: stored.url, key: stored.key } : null;
  if (isViewerLinkHash(location.hash)) {
    const fromLink = decodeViewerLink(location.hash);
    // A page can come along (the address Safari on an iPhone keeps, added to the Home Screen).
    const linkPlace = placeFromHash(location.hash);
    clearHash();
    if (!fromLink) {
      showMessage('This dashboard link is not valid', 'Ask whoever runs PitchTracker for the link again (in the app: Settings → Team dashboard).', true);
      return;
    }
    const same = saved && saved.url === fromLink.url && saved.key === fromLink.key;
    if (!same && !(await confirmSheet(fromLink, saved))) {
      if (saved) { S.conn = saved; start(); } else showMessage('Not opened', 'Open the dashboard link again when you want to see it.');
      return;
    }
    S.conn = fromLink;
    writeJson(STORE, S.conn);
    S.pendingPlace = linkPlace;
    if (linkInAddress) history.replaceState(null, '', address(linkPlace ? placeToHash(linkPlace) : ''));
  } else if (isSetupLinkHash(location.hash)) {
    // The app's setup link (it can add pitches) opened here by mistake: take it out of the
    // address bar and never use it.
    clearHash();
    showMessage("That's the app's setup link", 'It connects a phone that records pitches; it is not a dashboard link. Use the team dashboard link instead.', true);
    return;
  } else {
    // A link to a page of the dashboard (or a reload): it opens there once the data is in.
    S.pendingPlace = placeFromHash(location.hash);
    S.conn = saved;
  }
  if (!S.conn) { showNoLink(); return; }
  start();
}

export function clearHash() {
  history.replaceState(null, '', location.pathname + location.search);
}

// Like the app, never connect to a sheet from a link without showing which one: a link from
// someone else could show made-up data. The owner's app shows the same code in Settings.
async function confirmSheet(c, saved) {
  const code = await sheetCode(c.url);
  const old = saved ? await sheetCode(saved.url) : null;
  return new Promise((resolve) => {
    root.replaceChildren(h('main', { class: 'state card narrow' },
      h('h1', { text: 'Open the team dashboard?' }),
      h('p', { text: 'Sheet code' }),
      h('p', { class: 'sheet-code', text: code }),
      h('p', { class: 'muted small', text: 'A read-only view of the PitchTracker sheet. Open it if you got this link from your team; the code matches the one in the app (Settings → Sheet code).' }),
      old && old !== code ? h('p', { class: 'small', text: `This replaces the dashboard this device had open before (sheet ${old}).` }) : null,
      h('div', { class: 'buttons' },
        h('button', { onclick: () => (appUrl ? location.assign(appUrl) : resolve(false)), text: 'Cancel' }),
        h('button', { class: 'primary', onclick: () => resolve(true), text: 'Open' }))));
  });
}

function showNoLink() {
  const input = h('input', { placeholder: 'Paste the dashboard link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const go = async () => {
    const c = decodeViewerLink(input.value);
    if (!c) { input.setCustomValidity('Not a dashboard link'); input.reportValidity(); return; }
    if (!(await confirmSheet(c, null))) { showNoLink(); return; }
    S.conn = c;
    writeJson(STORE, S.conn);
    start();
  };
  // Home Screen apps on iPhone start with empty storage; iOS asks with a small Paste bubble.
  const paste = async () => {
    try { input.value = await navigator.clipboard.readText(); } catch {
      input.focus();
      input.setCustomValidity('Long-press here and choose Paste, then Open'); input.reportValidity();
      return;
    }
    go();
  };
  const installed = standalone() && !!navigator.clipboard?.readText;
  input.addEventListener('input', () => input.setCustomValidity(''));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  root.replaceChildren(h('main', { class: 'state card narrow' },
    h('h1', { text: 'PitchTracker team dashboard' }),
    S.pendingPlace
      ? h('p', { text: "This link points to a page of your team's dashboard, which isn't open on this device yet. Open the team dashboard link first, or paste it here, and the page opens." })
      : installed
        ? h('p', { text: 'On the Home Screen the dashboard keeps its own storage, so it needs the dashboard link once more: copy it from the message you got it in, then tap Paste & open.' })
        : h('p', { text: 'Open the dashboard link you were sent, or paste it here.' }),
    installed ? h('div', { class: 'buttons' }, h('button', { class: 'primary', onclick: paste, text: 'Paste & open' })) : null,
    h('p', { class: 'muted small', text: 'The link comes from whoever runs PitchTracker for your team (in the app: Settings → Team dashboard).' }),
    input,
    h('div', { class: 'buttons' }, backButton(), h('button', { class: installed ? null : 'primary', onclick: go, text: 'Open' }))));
}

export function showMessage(title, text, withPaste = false) {
  root.replaceChildren(h('main', { class: 'state card narrow' },
    h('h1', { text: title }), h('p', { text }),
    withPaste || appUrl ? h('div', { class: 'buttons' }, backButton(), withPaste ? h('button', { onclick: showNoLink, text: 'Paste a link' }) : null) : null));
}

boot();
