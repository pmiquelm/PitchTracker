// The game video (YouTube): following the plays, and one play's video over the page.

import { h } from '../../js/dom.js';
import { OUTCOME_LABELS } from '../model.js';
import { S } from './state.js';
import { fmtDate, halfName, savePrefs, ui } from './common.js';
import { go, place, remember, sharePlay } from './nav.js';
import { render } from './layout.js';
import { pitchTiles } from './games.js';

// ---------- the video ----------

let apiState = 'idle'; // idle → loading → ready | failed
const apiWaiters = [];

function youtubeApi() {
  if (apiState === 'ready') return Promise.resolve();
  if (apiState === 'failed') return Promise.reject(new Error('api'));
  return new Promise((resolve, reject) => {
    apiWaiters.push({ resolve, reject });
    if (apiState === 'loading') return;
    apiState = 'loading';
    window.onYouTubeIframeAPIReady = () => { apiState = 'ready'; apiWaiters.splice(0).forEach((w) => w.resolve()); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiState = 'failed'; apiWaiters.splice(0).forEach((w) => w.reject(new Error('api'))); };
    document.head.append(s);
  });
}

function videoId(link) {
  const m = /[?&]v=([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/.exec(link || '');
  return m ? m[1] : null;
}

function videoMsg(text, link) {
  const el = document.getElementById('video-msg');
  if (!el) return;
  el.replaceChildren();
  el.hidden = !text;
  if (!text) return;
  el.append(text);
  if (link) el.append(' ', h('a', { href: link, target: '_blank', rel: 'noopener', text: 'Open it on YouTube' }));
}

export function startPlayer() {
  const game = S.model.games.find((g) => g.id === ui.game);
  const id = videoId(game?.video);
  if (!id || !document.getElementById('player')) return;
  const seekTo = S.pendingSeek && S.pendingSeek.game === game.id ? S.pendingSeek.sec : null;
  S.pendingSeek = null;
  youtubeApi().then(() => {
    if (!document.getElementById('player') || ui.game !== game.id) return;
    const p = new window.YT.Player('player', {
      host: 'https://www.youtube-nocookie.com',
      videoId: id,
      playerVars: { rel: 0, playsinline: 1, ...(seekTo !== null ? { start: Math.floor(seekTo) } : {}) },
      events: {
        onReady: () => {
          videoMsg('');
          if (seekTo !== null) { p.seekTo(seekTo, true); p.playVideo(); }
          highlight(seekTo ?? 0, seekTo !== null);
        },
        onError: (e) => {
          videoMsg(e.data === 101 || e.data === 150 || e.data === 153
            ? "This video's owner doesn't let it play outside YouTube."
            : "YouTube couldn't play this video.", game.video);
        },
      },
    });
    S.player = p;
    S.playerVideo = id;
    S.followTimer = setInterval(() => {
      if (!ui.follow || !S.player?.getPlayerState || S.player.getPlayerState() !== 1) return;
      highlight(S.player.getCurrentTime(), true);
    }, 700);
  }, () => videoMsg("YouTube's player couldn't load here.", game.video));
}

export function destroyPlayer() {
  clearInterval(S.followTimer);
  S.followTimer = null;
  try { S.player?.destroy?.(); } catch { /* already gone */ }
  S.player = null;
  S.playerVideo = null;
}

// YouTube ignores seekTo on a video that hasn't started yet (unstarted or cued; iPhones especially),
// and playVideo then starts it from 0:00. So a video that isn't going yet is loaded at that second.
const NOT_STARTED = [-1, 5];

export function seek(sec, play) {
  if (!S.player?.seekTo) return;
  S.linkPlay = null; // the user has moved on from a shared play
  if (play && S.playerVideo && S.player.loadVideoById && NOT_STARTED.includes(S.player.getPlayerState?.())) {
    S.player.loadVideoById({ videoId: S.playerVideo, startSeconds: Math.floor(sec) });
  } else {
    S.player.seekTo(sec, true);
    if (play) S.player.playVideo();
  }
  highlight(sec, false);
  document.querySelector('.video-wrap')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// Marks the last play that starts at or before `sec`; scrolls the list to it when following.
function highlight(sec, scroll) {
  const rows = [...document.querySelectorAll('#plays .play[data-sec]')];
  let cur = null;
  for (const r of rows) if (Number(r.dataset.sec) <= sec + 0.5) cur = r;
  for (const r of document.querySelectorAll('#plays .play.cur')) if (r !== cur) r.classList.remove('cur');
  if (!cur || cur.classList.contains('cur')) return;
  cur.classList.add('cur');
  if (scroll) {
    const list = document.getElementById('plays');
    if (list.scrollHeight > list.clientHeight + 4) {
      // Wide screens: the list scrolls on its own, beside the video.
      list.scrollTo({ top: cur.offsetTop - list.offsetTop - list.clientHeight / 3, behavior: 'smooth' });
    } else {
      // Phones: the page scrolls, under the header and the video that stick at the top. Keep the
      // play just below the video when it would be hidden under it or off the bottom of the screen.
      const covered = (document.querySelector('.video-wrap')?.getBoundingClientRect().bottom ?? 0) + 8;
      const r = cur.getBoundingClientRect();
      if (r.top < covered || r.bottom > window.innerHeight) window.scrollBy({ top: r.top - covered, behavior: 'smooth' });
    }
  }
} // { dialog, player }

export function watch(p, at = p.video) {
  const game = S.model.games.find((g) => g.id === p.game);
  const id = videoId(game?.video);
  if (!game || !id || at === null) { openGame(p); return; }
  closeClip(true);
  remember({ pt: place(), y: window.scrollY }, false);
  remember({ pt: place(), y: window.scrollY, clip: true }, true);
  const msg = h('div', { class: 'video-msg', text: 'Loading the video…' });
  const box = h('div', { class: 'video' }, h('div', { id: 'clip-player' }), msg);
  const dialog = h('dialog', { class: 'clip', 'aria-label': 'Play video' },
    h('div', { class: 'clip-head' },
      h('div', { class: 'who' },
        h('strong', { text: `${halfName(p)} · ${p.batter || ''}${p.pitcher ? ` vs ${p.pitcher}` : ''}` }),
        h('span', { class: 'desc', text: p.isPa ? (p.desc || OUTCOME_LABELS[p.outcome] || '') : 'Not finished' }),
        h('span', { class: 'muted small', text: `${fmtDate(game.date)} · ${game.title}` })),
      h('button', { class: 'icon clip-x', 'aria-label': 'Close', title: 'Close', onclick: () => closeClip(false), text: '✕' })),
    box,
    p.pitches.length ? pitchTiles(p.pitches, (q) => { const pl = S.clip?.player; if (pl?.seekTo) { pl.seekTo(q.video, true); pl.playVideo(); } }) : null,
    h('div', { class: 'buttons' },
      h('button', { onclick: () => closeClip(false), text: 'Close' }),
      p.seq !== null && p.seq !== undefined ? h('button', { onclick: () => sharePlay(p), text: 'Share link' }) : null,
      h('button', { class: 'primary', onclick: () => openGame(p, true), text: 'Open the game' })));
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); closeClip(false); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) closeClip(false); }); // the backdrop
  document.body.append(dialog);
  S.clip = { dialog, player: null };
  dialog.showModal();
  const mine = S.clip;
  youtubeApi().then(() => {
    if (S.clip !== mine) return;
    mine.player = new window.YT.Player('clip-player', {
      host: 'https://www.youtube-nocookie.com',
      videoId: id,
      playerVars: { rel: 0, playsinline: 1, autoplay: 1, start: Math.floor(at) },
      events: {
        onReady: () => {
          msg.hidden = true;
          const pl = mine.player;
          pl.seekTo(at, true);
          pl.playVideo();
        },
        onError: (e) => {
          msg.hidden = false;
          msg.replaceChildren(e.data === 101 || e.data === 150 || e.data === 153 ? "This video's owner doesn't let it play outside YouTube. " : "YouTube couldn't play this video. ",
            h('a', { href: game.video, target: '_blank', rel: 'noopener', text: 'Open it on YouTube' }));
        },
      },
    });
  }, () => { msg.replaceChildren("YouTube's player couldn't load here. ", h('a', { href: game.video, target: '_blank', rel: 'noopener', text: 'Open it on YouTube' })); });
}

// fromHistory: the history step is already gone (Back was pressed, or it is being replaced).
export function closeClip(fromHistory) {
  if (!S.clip) return;
  const { dialog, player: pl } = S.clip;
  S.clip = null;
  try { pl?.destroy?.(); } catch { /* already gone */ }
  if (dialog.open) dialog.close();
  dialog.remove();
  if (!fromHistory && history.state && history.state.clip) history.back();
}

// The Games tab at that play. From the pop-up, the game takes the pop-up's place in the history,
// so Back from the game returns to the hitter or pitcher.
function openGame(p, fromClip = false) {
  S.pendingSeek = { game: p.game, sec: p.video };
  const change = { tab: 'games', game: p.game, ...(ui.session !== 'all' && p.session !== ui.session ? { session: 'all' } : {}) };
  if (!fromClip || !(history.state && history.state.clip)) { closeClip(false); go(change); return; }
  closeClip(true);
  S.linkPlay = null;
  Object.assign(ui, change);
  savePrefs();
  render();
  remember({ pt: place(), y: 0 }, false);
  window.scrollTo(0, 0);
}
