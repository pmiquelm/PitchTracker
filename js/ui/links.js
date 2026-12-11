// Sharing: the setup QR code, team dashboard links and the camera code for BaseballCam.

import { fetchViewerKey, fetchCameraKey } from '../sync.js';
import { buildSetupLink, buildViewerLink, buildCameraCode, sheetCode } from '../connect.js';
import qrcodegen from '../vendor/qrcodegen.js';
import { esc } from '../dom.js';
import { S } from './state.js';
import { confirmAction, isStandalone, openDialog, toast } from './common.js';
import { appBaseUrl } from './settings.js';

// The setup link as a QR code, drawn on this phone (no outside service), shown only
// on request and only briefly: it closes after 60 s, when tapped closed, and as soon
// as the app leaves the screen (switching apps, locking the phone).
const QR_SECONDS = 60;

function qrSvg(text) {
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM);
  const border = 4;
  const size = qr.size + border * 2;
  let d = '';
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.getModule(x, y)) d += `M${x + border},${y + border}h1v1h-1z`;
    }
  }
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="QR code with the link"
    shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

export async function showQrDialog(dashLink = null) {
  if (!S.settingsCache.url || !S.settingsCache.token) return;
  const code = await sheetCode(S.settingsCache.url);
  let left = QR_SECONDS;
  const rules = dashLink
    ? `<li>Opens the <strong>read-only team dashboard</strong>: anyone who scans it can see all the sheet's data.</li>
      <li>Scan with the phone's own <strong>Camera</strong> app, not a scanner app.</li>
      <li>The dashboard asks to confirm the same sheet code.</li>`
    : `<li>Lets a phone <strong>add pitches to your sheet</strong>: show it only to your recorders.</li>
      <li>Scan with the phone's own <strong>Camera</strong> app, not a scanner app.</li>
      <li>Don't screenshot or post it. The other phone must show the same sheet code.</li>`;
  const dlg = openDialog(`
    <h2>${dashLink ? 'Scan to open the dashboard' : 'Scan to connect'}</h2>
    <div class="qr-box">${qrSvg(dashLink || buildSetupLink(appBaseUrl(), S.settingsCache))}</div>
    <p class="center">Sheet code <strong class="sheet-code inline">${code}</strong> · closes in <span id="qr-left">${left}</span> s</p>
    <ul class="small qr-rules">${rules}</ul>
    <div class="row-buttons"><button data-act="close" class="primary">Close</button></div>`);
  dlg.scrollTop = 0; // the browser focuses Close on open, which can scroll the code out of view
  // Wipe the code from the page first, then close: removal is instant, not after the
  // dialog's (asynchronous) close event.
  const shut = () => { dlg.querySelector('.qr-box')?.replaceChildren(); if (dlg.open) dlg.close(); };
  const timer = setInterval(() => {
    left -= 1;
    const el = dlg.querySelector('#qr-left');
    if (el) el.textContent = left;
    if (left <= 0) shut();
  }, 1000);
  const hide = () => { if (document.visibilityState === 'hidden') shut(); };
  document.addEventListener('visibilitychange', hide);
  window.addEventListener('pagehide', shut);
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-act="close"]')) shut(); }, true);
  dlg.addEventListener('close', () => {
    shut();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', hide);
    window.removeEventListener('pagehide', shut);
  });
}

// ---------- team dashboard links ----------
// dashboard/ next to the app. Its link carries the script address and the sheet's read-only
// viewer key (never the token), which only the script can make or replace.
function dashboardBaseUrl() {
  return new URL('dashboard/', appBaseUrl()).href;
}

// The last dashboard link made, for the sheet it was made for. Fetched in the background when the
// home screen shows, so "Open team dashboard" can go straight there: asking the sheet takes a
// second or more, and on iOS a window opened before then shows a blank about:blank sheet.
let dashLinkCache = null; // { url, link }
let dashLinkFetch = null;

function cachedDashLink() {
  return dashLinkCache && dashLinkCache.url === S.settingsCache.url ? dashLinkCache.link : null;
}

async function getDashLink({ renew = false } = {}) {
  if (!renew && cachedDashLink()) return cachedDashLink();
  const conn = await fetchViewerKey({ renew });
  const link = buildViewerLink(dashboardBaseUrl(), conn);
  dashLinkCache = { url: conn.url, link };
  return link;
}

export function prefetchDashLink() {
  if (dashLinkFetch || cachedDashLink() || !navigator.onLine) return;
  dashLinkFetch = getDashLink().catch(() => { /* asked again on the tap, which shows the error */ })
    .finally(() => { dashLinkFetch = null; });
}

// Installed on iOS, a window opened from the app is an in-app Safari sheet, and the dashboard
// (inside the app's scope) is then handed back to the app's own full-screen window: a sheet that
// flashes up and vanishes. So the installed app opens it in place, as one more page of the app,
// and the dashboard shows a way back (it reads this mark). In a browser it gets its own tab.
function openDashboard(link) {
  try { sessionStorage.setItem('pt-dash-from-app', appBaseUrl()); } catch { /* private mode */ }
  location.assign(link);
}

export async function dashboardLinkAction(btn) {
  const act = btn.dataset.act;
  if (act === 'renew-dash' && !(await confirmRenewDashboard())) return;
  if (btn.disabled) return;
  const renew = act === 'renew-dash';
  if (act === 'open-dash' && !renew && cachedDashLink()) {
    const link = cachedDashLink();
    if (isStandalone()) openDashboard(link);
    else {
      const win = window.open(link, '_blank');
      if (win) win.opener = null; else location.assign(link);
    }
    return;
  }
  // Opened now, while this is still the tap: a window opened after waiting for the sheet is
  // blocked as a pop-up. Not in the installed app, which opens the dashboard in place.
  const win = act === 'open-dash' && !isStandalone() ? window.open('', '_blank') : null;
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = act === 'open-dash' ? 'Opening the dashboard…' : 'Asking the sheet…';
  let link;
  try {
    if (dashLinkFetch && !renew) await dashLinkFetch;
    link = await getDashLink({ renew });
  } catch (err) {
    win?.close();
    toast(`Couldn't get the dashboard link: ${esc(err.message)}`, 'error');
    return;
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
  if (act === 'share-dash') shareDashboardLink(link);
  else if (act === 'qr-dash') showQrDialog(link);
  else if (act === 'open-dash') {
    if (win) { win.opener = null; win.location.href = link; } else openDashboard(link);
  }
  else if (act === 'renew-dash') toast('New dashboard link made: old links no longer work. Share the new one');
}

function confirmRenewDashboard() {
  return new Promise((resolve) => {
    let answer = false;
    const dlg = openDialog(`
      <h2>Replace the dashboard link?</h2>
      <p class="small">Every dashboard link and QR code shared so far stops working, on every phone that opened one.
        Do this if a link reached someone it shouldn't have. Then share the new link with the team.</p>
      <p class="small">Recorders' setup links are not affected.</p>
      <div class="row-buttons">
        <button data-act="close">Cancel</button>
        <button data-act="yes" class="primary">Replace</button>
      </div>`, (act, b, d) => {
      if (act === 'yes') { answer = true; d.close(); }
    });
    dlg.addEventListener('close', () => resolve(answer));
  });
}

async function shareDashboardLink(link) {
  try {
    if (navigator.share) {
      await navigator.share({ title: 'PitchTracker team dashboard', text: 'The team dashboard (read-only):', url: link });
      return;
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
  }
  try {
    await navigator.clipboard.writeText(link);
    toast('Dashboard link copied');
  } catch {
    toast('Could not share or copy the link on this device', 'error');
  }
}

// ---------- the camera code (BaseballCam) ----------
// The script address and the camera key, which reads the live score and writes only pitch speeds
// and the stream's video link. Made and replaced by the script, with the token.
export async function cameraCodeAction(btn) {
  const renew = btn.dataset.act === 'renew-cam';
  if (renew && !(await confirmAction('Replace the camera code?',
    'The camera phone stops sending speeds and its video link until it gets the new code. Do this if the code reached someone it shouldn\'t have.',
    'Replace'))) return;
  if (btn.disabled) return;
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Asking the sheet…';
  let code;
  try {
    code = buildCameraCode(await fetchCameraKey({ renew }));
  } catch (err) {
    toast(`Couldn't get the camera code: ${esc(err.message)}`, 'error');
    return;
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
  if (renew) toast('New camera code made: paste it into BaseballCam');
  try {
    if (navigator.share) {
      await navigator.share({ title: 'PitchTracker camera code', text: code });
      return;
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
  }
  try {
    await navigator.clipboard.writeText(code);
    toast('Camera code copied: paste it into BaseballCam');
  } catch {
    toast('Could not share or copy the code on this device', 'error');
  }
}
