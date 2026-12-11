// The team dashboard's numbers: no DOM, no network, so tests can run it on sample data.
//
// Everything is built from "plays". A game with a transcribed scoresheet (the PlayByPlay tab)
// takes its plays from there, base-running plays included, and each plate appearance gets its
// pitches from the app (same game ID, then the n-th plate appearance of each half-inning, as the
// claude.ai dashboard matches them). A game only the app recorded (and every live BP session)
// takes its plate appearances from the PlateAppearances tab and its pitches from Pitches.

import { gameDate, gameNumber, PA_RESULTS } from '../js/game.js';
import { rates as wpRates, model as wpModel, valuePlays, reTable, seasonValues, sumValues, advances,
  outcomeValues } from './winprob.js';

export const NO_TEAM = 'No team entered';

const text = (v) => String(v ?? '').trim();
const num = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const yes = (v) => v === true || v === 1 || text(v) === '1' || text(v).toUpperCase() === 'TRUE';
const team = (v) => text(v) || NO_TEAM;

// {cols, rows} from the script → objects by column name.
export function objects(tab) {
  const cols = tab?.cols || [];
  return (tab?.rows || []).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
}

function groupBy(list, keyOf) {
  const m = new Map();
  for (const x of list) {
    const k = keyOf(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

// What a play's code means for the batting line. Scoresheet codes (K-PB, ROE, SF…) and the
// app's (SAC_FLY, E_GROUND…) both land here.
export function outcomeOf(code) {
  const c = text(code).toUpperCase();
  if (!c) return '';
  if (c === 'K' || c === 'KL' || /^K-/.test(c)) return 'K'; // KL: looking; K-PB, K-WP, K-E: reached
  if (c === 'BB' || c === 'IBB') return 'BB';
  if (c === 'HBP') return 'HBP';
  if (['1B', '2B', '3B', 'HR'].includes(c)) return c;
  if (c === 'SF' || c === 'SAC_FLY') return 'SF';
  if (c === 'SH' || c === 'SAC_BUNT') return 'SH';
  if (c === 'CI') return 'CI';
  if (c === 'ROE' || c === 'E' || /^E_/.test(c)) return 'ROE';
  if (c === 'FC') return 'FC';
  return 'OUT';
}

const BASES = { '1B': 1, '2B': 2, '3B': 3, HR: 4 };

// ---- batted balls: how the ball was hit, and where it went ----
// The app records how every ball in play was hit (batted_ball) and the fielder who played it. A
// scoresheet says it in the code (GO, LO, FO, PO, SF, SH) and names the fielders in the
// description ("Ground out 6-3", "Fly out F8"), but not for hits: those come from the app when it
// recorded the same plate appearance.
export const BATTED = { ground: 'Ground ball', line: 'Line drive', fly: 'Fly ball', pop: 'Pop-up', bunt: 'Bunt' };
const CODE_BATTED = { GO: 'ground', LO: 'line', FO: 'fly', PO: 'pop', SF: 'fly', SH: 'bunt',
  SAC_FLY: 'fly', SAC_BUNT: 'bunt', E_GROUND: 'ground', E_LINE: 'line', E_FLY: 'fly' };
export const POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
// Which part of the field each fielder covers, looking out from home plate.
export const SIDE = { '3B': 'left', SS: 'left', LF: 'left', P: 'middle', C: 'middle', CF: 'middle', '1B': 'right', '2B': 'right', RF: 'right' };
export const OUTFIELD = ['LF', 'CF', 'RF'];
// Results that put the ball in play (an out by rule doesn't).
const IN_PLAY = ['1B', '2B', '3B', 'HR', 'OUT', 'ROE', 'FC', 'SF', 'SH'];
const isBip = (out, code) => IN_PLAY.includes(out) && text(code).toUpperCase() !== 'OUT_RULE';

// The fielders a scoresheet description names right after the result ("Double play 6-4-3", "Fly
// out F8"), as positions, or [] (a description written by hand names none this way).
export function fieldersIn(desc) {
  const m = /^[A-Za-z' ]+? F?([1-9](?:-[1-9])*)(?=$|[\s,;(])/.exec(text(desc));
  return m ? m[1].split('-').map((d) => POSITIONS[Number(d) - 1]) : [];
}

// How a scoresheet play was hit, from its code; double plays and fielder's choices from their
// fielders (thrown from an infielder: a ground ball; caught by an outfielder alone: a fly ball).
export function battedOfCode(code, fielders = []) {
  const c = text(code).toUpperCase();
  if (CODE_BATTED[c]) return CODE_BATTED[c];
  if (['DP', 'TP', 'FC'].includes(c) && fielders.length) {
    if (fielders.length > 1 && !OUTFIELD.includes(fielders[0])) return 'ground';
    if (fielders.length === 1 && OUTFIELD.includes(fielders[0])) return 'fly';
  }
  return '';
}
const validBatted = (v) => (BATTED[text(v)] ? text(v) : '');
const validPos = (v) => (POSITIONS.includes(text(v).toUpperCase()) ? text(v).toUpperCase() : '');
const NOT_AB = ['BB', 'HBP', 'SF', 'SH', 'CI'];

export const OUTCOME_LABELS = {
  '1B': 'Single', '2B': 'Double', '3B': 'Triple', HR: 'Home run', BB: 'Walk', HBP: 'Hit by pitch',
  K: 'Strikeout', OUT: 'Out', ROE: 'Reached on error', FC: "Fielder's choice", SF: 'Sac fly', SH: 'Sac bunt',
  CI: "Catcher's interference",
};

// A speed the dashboard believes: a number in the range the script accepts.
const speedOf = (v) => { const n = num(v); return n !== null && n >= 10 && n <= 125 ? n : null; };

function pitchOf(p) {
  return {
    type: text(p.pitch_type),
    zone: text(p.zone),
    action: text(p.action),
    result: text(p.result),
    balls: num(p.balls_before),
    strikes: num(p.strikes_before),
    inPa: num(p.pitch_in_pa),
    paEnd: text(p.pa_end), // 'strikeout' or 'walk' on the pitch that ended the plate appearance
    at: num(p.recorded_at), // when the scorer recorded it, seconds since 1970 (for video times)
    count: num(p.pitcher_pitch_count), // the pitcher's n-th pitch of the game
    mph: speedOf(p.speed_mph), // the camera's radar reading (PitchSpeeds tab), null if none
    video: null, // the second of the game's video where this pitch is (pitchVideoTimes)
  };
}

// A play with no time stamped by hand, in a game whose video has a start time (the camera's
// stream, linked with its camera key), starts this long before its first pitch was recorded:
// the batter stepping in, the pitch itself, and the scorer's tap a few seconds after it.
export const AUTO_VIDEO_LEAD_SECONDS = 10;
const MAX_VIDEO_SECONDS = 48 * 3600;

// The second of the game's video where a play starts, worked out from when its first pitch (or,
// with no pitch, its result) was recorded; null if it can't be. `start` is {at: ms, adjust: s}.
export function autoVideoTime(play, start) {
  const at = play.pitches.find((q) => q.at !== null)?.at ?? play.at ?? null;
  if (!start || at === null || !Number.isFinite(start.at)) return null;
  const sec = Math.round(at - start.at / 1000 - AUTO_VIDEO_LEAD_SECONDS + (Number(start.adjust) || 0));
  return sec >= 0 && sec <= MAX_VIDEO_SECONDS ? sec : null;
}

// A game's pitches were tapped in as they were thrown (scored live: at the field, or from a live
// stream), not entered afterwards, when they were recorded on the day of the game (give or take a
// day, for time zones), and the taps within an at-bat are this far apart or more (the median gap;
// live it's usually 15 to 30 seconds, typed in one or two).
export const LIVE_PITCH_GAP_SECONDS = 5;
const DAY_SECONDS = 86400;
// A pitch more than this long after its at-bat's first one is a stray tap: no time for it.
const MAX_AT_BAT_SECONDS = 15 * 60;

// Each pitch's own moment in the video, in games scored live: its play's time, moved on by how long
// after the at-bat's first pitch it was recorded. Plays without a video time (and their pitches),
// and games whose pitches were entered after the fact, get none.
export function pitchVideoTimes(plays) {
  const games = new Map(); // game → { taps, gaps between taps within at-bats }
  for (const p of plays) {
    const at = p.pitches.map((q) => q.at).filter((v) => v !== null);
    if (!games.has(p.game)) games.set(p.game, { taps: [], gaps: [] });
    const g = games.get(p.game);
    g.taps.push(...at);
    for (let i = 1; i < at.length; i++) g.gaps.push(at[i] - at[i - 1]);
  }
  const live = new Set();
  for (const [game, g] of games) {
    const day = Date.parse(`${gameDate(game)}T00:00:00Z`) / 1000; // NaN with no date: not live
    const sameDay = g.taps.length > 0 && Math.abs(median(g.taps) - (day + DAY_SECONDS / 2)) <= 1.5 * DAY_SECONDS;
    if (sameDay && (!g.gaps.length || median(g.gaps) >= LIVE_PITCH_GAP_SECONDS)) live.add(game);
  }
  for (const p of plays) {
    const first = p.pitches.find((q) => q.at !== null)?.at ?? null;
    for (const q of p.pitches) {
      const d = q.at === null || first === null ? null : q.at - first;
      q.video = p.video !== null && live.has(p.game) && d !== null && d >= 0 && d <= MAX_AT_BAT_SECONDS ? Math.round(p.video + d) : null;
    }
  }
}

function median(list) {
  const v = list.slice().sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

// Whether two spellings of a batter's name share a word ("Max" and "Leidinger Max").
function sameBatter(a, b) {
  const words = (v) => text(v).toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length > 1);
  const x = new Set(words(a));
  return words(b).some((w) => x.has(w));
}

// Plays in at-bat order. The scoresheet numbers plays as they happen, so a steal during Bob's
// at-bat comes before Bob's plate appearance. Video times mark when an at-bat starts, so lists show
// each plate appearance first, then the plays during it. Plays after the last plate appearance of a
// half-inning (a pickoff for the third out) stay at its end. Same rule as atBatOrder in apps-script/Video.gs.
// Scores and win probability still follow the order of play (sort by seq for that).
export function atBatOrder(list) {
  const out = [];
  let during = [];
  let half = null;
  for (const p of list) {
    const h = `${p.inning}|${p.half}`;
    if (h !== half) { out.push(...during); during = []; half = h; }
    if (p.isPa) { out.push(p, ...during); during = []; } else during.push(p);
  }
  out.push(...during);
  return out;
}

const halfKey = (inning, half) => `${text(inning)}|${text(half).toLowerCase()}`;

// The parts of the script's dashboard answer (dashboard_ in apps-script/Dashboard.gs) the page keeps and builds from.
// A test checks they're exactly what the script sends: a part left off here is silently dropped.
export const DATA_KEYS = ['pitches', 'pas', 'pbp', 'videoTimes', 'videos', 'videoStarts', 'scoresheets'];

export function buildModel(data) {
  const pbp = objects(data.pbp);
  const appPas = objects(data.pas);
  const appPitches = objects(data.pitches);
  const videoLinks = data.videos || {};
  const videoStarts = data.videoStarts || {};
  const scoresheetLinks = data.scoresheets || {};

  // A time counts only if the play at that number is still the one that was stamped.
  const videoAt = new Map();
  for (const v of objects(data.videoTimes)) {
    const sec = num(v.seconds);
    if (sec !== null && sec >= 0) {
      videoAt.set(`${text(v.game_id)}|${text(v.event_seq)}`, { sec, check: `${text(v.event_code)}|${text(v.batter)}` });
    }
  }

  const pitchesByPa = groupBy(appPitches, (p) => `${text(p.game_id)}|${text(p.pa_number)}`);
  for (const list of pitchesByPa.values()) {
    list.sort((a, b) => (num(a.pitch_in_pa) ?? 0) - (num(b.pitch_in_pa) ?? 0) || (num(a.pitch_number) ?? 0) - (num(b.pitch_number) ?? 0));
  }
  const pitchesFor = (game, pa) => (pitchesByPa.get(`${game}|${text(pa)}`) || []).map(pitchOf);
  // The pitch that ended a strikeout or walk carries pa_end; rows that lack it get it from the result.
  const finish = (pitches, out) => {
    const last = pitches[pitches.length - 1];
    if (last && !pitches.some((q) => q.paEnd)) {
      if (out === 'K' && ['called_strike', 'swinging_strike'].includes(last.result)) last.paEnd = 'strikeout';
      if (out === 'BB' && last.result === 'ball') last.paEnd = 'walk';
    }
    return pitches;
  };

  // Run and win values for every scoresheet play (winprob.js), with runners moving as they did in
  // this league's play-by-play.
  const rateRows = wpRates(pbp, appPas);
  const runModel = wpModel(rateRows, undefined, advances(pbp));
  const values = valuePlays(pbp, runModel);

  const plays = [];
  // Scoresheet plays whose pairing with the app's plate appearance is in doubt: in a half-inning where
  // the app has a different number of them, from the first pair whose batters' names don't agree on.
  // (A plate appearance the app missed shifts every later pair onto another batter's pitches.) They
  // keep their pitches, as before, but get no worked-out video time.
  const doubtful = new Set();
  const pbpByGame = groupBy(pbp.filter((e) => text(e.game_id)), (e) => text(e.game_id));
  const appPasByGame = groupBy(appPas.filter((p) => text(p.game_id)), (p) => text(p.game_id));

  // ---- games with a scoresheet ----
  for (const [game, events] of pbpByGame) {
    events.sort((a, b) => (num(a.event_seq) ?? 0) - (num(b.event_seq) ?? 0));
    const charged = chargedRuns(events);
    const app = (appPasByGame.get(game) || []).filter((p) => text(p.result))
      .sort((a, b) => (num(a.pa_number) ?? 0) - (num(b.pa_number) ?? 0));
    const appByHalf = groupBy(app, (p) => halfKey(p.inning, p.half));
    const pbpPasByHalf = groupBy(events.filter((e) => yes(e.is_pa)), (e) => halfKey(e.inning, e.half));
    const broken = new Set(); // half-innings where a pair's names disagreed
    const seen = new Map();
    const gamePlays = [];
    for (const e of events) {
      const isPa = yes(e.is_pa);
      let pitches = [];
      let a = null;
      if (isPa) {
        const k = halfKey(e.inning, e.half);
        const i = seen.get(k) || 0;
        seen.set(k, i + 1);
        a = (appByHalf.get(k) || [])[i] || null;
        if (a) pitches = pitchesFor(game, a.pa_number);
        if ((appByHalf.get(k)?.length ?? 0) !== (pbpPasByHalf.get(k)?.length ?? 0)) {
          if (!a || !sameBatter(a.batter, e.batter)) broken.add(k);
          if (broken.has(k)) doubtful.add(`${game}|${text(e.event_seq)}`);
        }
      }
      const code = text(e.event_code);
      const t = videoAt.get(`${game}|${text(e.event_seq)}`);
      const out = isPa ? outcomeOf(code) : '';
      finish(pitches, out);
      const bip = isPa && isBip(out, code);
      const fielders = bip ? fieldersIn(e.event_desc) : [];
      const errAt = num(e.error_position) ?? num(/\(E([1-9])\b/.exec(text(e.event_desc))?.[1]);
      gamePlays.push({
        game,
        seq: num(e.event_seq),
        inning: num(e.inning),
        half: text(e.half).toLowerCase(),
        team: team(e.batting_team),
        opp: team(e.fielding_team),
        batter: text(e.batter),
        pitcher: text(e.pitcher),
        code,
        desc: text(e.event_desc) || OUTCOME_LABELS[out] || code,
        isPa,
        outcome: out,
        ab: isPa && (e.is_ab === '' || e.is_ab === undefined ? !NOT_AB.includes(out) : yes(e.is_ab)),
        hit: isPa && (e.is_hit === '' || e.is_hit === undefined ? out in BASES : yes(e.is_hit)),
        bases: isPa ? (num(e.bases) ?? BASES[out] ?? 0) : 0,
        rbi: num(e.rbi) ?? 0,
        runs: num(e.runs_on_play) ?? 0,
        outsOnPlay: num(e.outs_on_play),
        charged: charged.get(text(e.event_seq)) || 0,
        outsBefore: num(e.outs_before),
        basesBefore: text(e.base_state_before),
        awayBefore: num(e.away_score_before),
        homeBefore: num(e.home_score_before),
        pitches,
        bip,
        battedBall: bip ? battedOfCode(code, fielders) || validBatted(a?.batted_ball) : '',
        fielder: bip ? fielders[0] || (out === 'ROE' && errAt >= 1 && errAt <= 9 ? POSITIONS[errAt - 1] : '') || validPos(a?.fielder) : '',
        video: t && t.check === `${code}|${text(e.batter)}` ? t.sec : null,
        session: 'game',
        source: 'pbp',
        wp: values.get(`${game}|${text(e.event_seq)}`) || null,
      });
    }
    plays.push(...atBatOrder(gamePlays));
  }

  // ---- games and live BP only the app recorded ----
  for (const [game, pas] of appPasByGame) {
    if (pbpByGame.has(game)) continue;
    pas.sort((a, b) => (num(a.pa_number) ?? 0) - (num(b.pa_number) ?? 0));
    for (const p of pas) {
      const code = text(p.result);
      const out = outcomeOf(code);
      plays.push(appPlay(game, p, code, out, finish(pitchesFor(game, p.pa_number), out)));
    }
  }
  // Pitches whose plate appearance has no row (still going, or never finished): they count
  // for the pitch numbers, not for results.
  const hasPa = new Set(appPas.map((p) => `${text(p.game_id)}|${text(p.pa_number)}`));
  for (const [k, list] of pitchesByPa) {
    const game = text(list[0].game_id);
    if (!game || hasPa.has(k) || pbpByGame.has(game)) continue;
    plays.push(appPlay(game, list[0], '', '', list.map(pitchOf)));
  }

  // The first plate appearance of each half-inning (games only: live BP has no innings).
  const firstOfHalf = new Map();
  for (const p of plays) {
    if (!p.isPa || p.session !== 'game' || !p.half || p.inning === null) continue;
    const k = `${p.game}|${p.inning}|${p.half}`;
    const cur = firstOfHalf.get(k);
    if (!cur || (p.source === 'app' && p.seq < cur.seq)) firstOfHalf.set(k, p);
  }
  for (const p of firstOfHalf.values()) p.leadoff = true;

  // Times stamped by hand win; the others are worked out from the stream's start, if known.
  for (const p of plays) {
    if (p.video !== null || !Object.hasOwn(videoStarts, p.game)) continue;
    if (p.source === 'pbp' && doubtful.has(`${p.game}|${p.seq}`)) continue;
    p.video = autoVideoTime(p, videoStarts[p.game]);
    if (p.video !== null) p.videoAuto = true;
  }
  pitchVideoTimes(plays);

  // The league's linear weights and constants (wOBA, wRC+, FIP), shared by every play for line().
  const league = leagueValues(plays, runModel);
  for (const p of plays) p.lg = league;

  return {
    plays,
    games: buildGames(plays, videoLinks, scoresheetLinks),
    // The fitted model too (fit.we, fit.re, fit.swing), and the average swing of a plate appearance
    // (leverage 1), for the worked examples on the "How the numbers work" page.
    runModel: { rates: rateRows, re: reTable(runModel, values), fit: runModel, avgSwing: avgSwing(values), league },
  };
}

// ---- runs charged to pitchers ----
// A run is charged to the pitcher who let its runner on base, as in the official rules: a reliever
// isn't charged with the runners he inherited. The play-by-play names the runners on each base, so
// each runner is followed from the play he reached on (a pinch runner takes over his runner's
// play). When runners leave the bases on a play that scores runs, the lead runners are the ones who
// scored. A runner nobody let on (the runner placed on 2nd in extra innings) is charged to the
// pitcher on the mound when he scores. One game's PlayByPlay rows in order → Map event_seq → runs
// charged to that play's pitcher (they add up to the game's runs).
export function chargedRuns(events) {
  const out = new Map();
  const charge = (seq) => out.set(seq, (out.get(seq) || 0) + 1);
  let half = null;
  let names = ['', '', ''];
  let from = [null, null, null]; // the play each runner reached on
  for (const e of events) {
    const h = `${text(e.inning)}|${text(e.half).toLowerCase()}`;
    if (h !== half) { half = h; names = ['', '', '']; from = [null, null, null]; }
    const seq = text(e.event_seq);
    const pa = yes(e.is_pa);
    const batter = text(e.batter);
    const before = [e.runner_1b_before, e.runner_2b_before, e.runner_3b_before].map(text);
    const after = [e.runner_1b_after, e.runner_2b_after, e.runner_3b_after].map(text);
    const origin = before.map((n, i) => (n && n === names[i] ? from[i] : null));
    const runs = num(e.runs_on_play) ?? 0;
    if (runs > 0) {
      const left = [2, 1, 0].filter((i) => before[i] && !after.includes(before[i])).map((i) => origin[i]);
      if (pa && batter && !after.includes(batter)) left.push(seq);
      for (let k = 0; k < runs; k++) charge(left[k] ?? seq);
    }
    from = after.map((n, i) => {
      if (!n) return null;
      const j = before.indexOf(n);
      if (j >= 0) return origin[j];
      return pa && n === batter ? seq : origin[i];
    });
    names = after;
  }
  return out;
}

// ---- linear weights: wOBA, wRC+ and FIP ----
// Each plate appearance's class for wOBA: the events it weighs, and the outs (a strikeout, an out,
// a fielder's choice, reaching on an error, a sacrifice fly). Intentional walks, sacrifice bunts
// and catcher's interference are left out, as in the usual wOBA.
export const WOBA_EVENTS = ['BB', 'HBP', '1B', '2B', '3B', 'HR'];
export const wobaClass = (p) => (!p.isPa || text(p.code).toUpperCase() === 'IBB' ? null
  : WOBA_EVENTS.includes(p.outcome) ? p.outcome : ['K', 'OUT', 'FC', 'ROE', 'SF'].includes(p.outcome) ? 'OUT' : null);
// How many plate appearances the model's own value of an event is worth, against the average of
// the real ones (RE24, as if any error had been made: reaching on an error is the out it should be).
export const PRIOR_VALUE = 20;
const VALUE_OF = { BB: 'walk', HBP: 'walk', '1B': 'single', '2B': 'double', '3B': 'triple', HR: 'hr', OUT: 'out' };

// The league's constants, from its games (live BP left out): each event's run value, the wOBA
// weights (run value above an out, scaled so the league's wOBA equals its OBP), runs per plate
// appearance (for wRC+), and runs per 9 innings and the FIP constant (from scoresheet games, the
// only ones with outs and runs).
export function leagueValues(plays, fit) {
  const prior = outcomeValues(fit);
  const games = plays.filter((p) => p.session === 'game');
  const sum = {};
  const n = {};
  for (const p of games) {
    const c = wobaClass(p);
    if (!c || !p.wp) continue;
    sum[c] = (sum[c] || 0) + p.wp.re24Clean;
    n[c] = (n[c] || 0) + 1;
  }
  const runValue = Object.fromEntries(Object.entries(VALUE_OF).map(([c, k]) => [c, ((sum[c] || 0) + PRIOR_VALUE * prior[k]) / ((n[c] || 0) + PRIOR_VALUE)]));
  const pas = games.filter((p) => p.isPa);
  const counted = pas.filter(wobaClass);
  const above = (c) => runValue[c] - runValue.OUT;
  const raw = ratio(counted.reduce((a, p) => a + (wobaClass(p) === 'OUT' ? 0 : above(wobaClass(p))), 0), counted.length);
  const onBase = pas.filter((p) => p.hit || p.outcome === 'BB' || p.outcome === 'HBP').length;
  const obp = ratio(onBase, pas.filter((p) => p.ab || ['BB', 'HBP', 'SF'].includes(p.outcome)).length);
  const scale = raw && obp ? obp / raw : null;
  const weights = Object.fromEntries(Object.keys(VALUE_OF).map((c) => [c, scale === null || c === 'OUT' ? 0 : above(c) * scale]));
  const sheet = games.filter((p) => p.source === 'pbp');
  const sheetPas = sheet.filter((p) => p.isPa);
  const outs = sheet.reduce((a, p) => a + (p.outsOnPlay ?? 0), 0);
  const runs = sheet.reduce((a, p) => a + p.runs, 0);
  const ra9 = ratio(27 * runs, outs);
  const fipCore = outs ? fipPoints(sheetPas) / (outs / 3) : null;
  return {
    runValue, weights, scale, woba: scale === null ? null : obp,
    runsPerPa: ratio(runs, sheetPas.length), ra9, fipConstant: ra9 === null || fipCore === null ? null : ra9 - fipCore,
  };
}

// 13 per home run, 3 per walk or hit batter, −2 per strikeout: the FIP numerator.
const FIP_POINTS = { HR: 13, BB: 3, HBP: 3, K: -2 };
const fipPoints = (pas) => pas.reduce((a, p) => a + (FIP_POINTS[p.outcome] ?? 0), 0);

// The average expected swing in win probability over every plate appearance: what leverage 1 is.
function avgSwing(values) {
  const pa = [...values.values()].filter((v) => v.isPa && Number.isFinite(v.liRaw));
  return pa.length ? pa.reduce((a, v) => a + v.liRaw, 0) / pa.length : null;
}

function appPlay(game, row, code, out, pitches) {
  return {
    game,
    seq: num(row.pa_number),
    inning: num(row.inning),
    half: text(row.half).toLowerCase(),
    team: team(row.batting_team),
    opp: team(row.pitching_team),
    batter: text(row.batter),
    pitcher: text(row.pitcher),
    code,
    desc: text(row.result_label) || PA_RESULTS[code]?.label || OUTCOME_LABELS[out] || (code ? code : 'Not finished'),
    isPa: !!out,
    outcome: out,
    ab: !!out && !NOT_AB.includes(out),
    hit: out in BASES,
    bases: BASES[out] || 0,
    rbi: 0,
    runs: 0,
    outsOnPlay: null, // innings pitched and runs allowed come from scoresheet games only
    charged: 0,
    outsBefore: null,
    basesBefore: '',
    awayBefore: null,
    homeBefore: null,
    pitches,
    at: num(row.recorded_at), // when the row was recorded (seconds since 1970): for a video time with no pitch
    bip: isBip(out, code),
    battedBall: isBip(out, code) ? validBatted(row.batted_ball) || CODE_BATTED[code] || '' : '',
    fielder: isBip(out, code) ? validPos(row.fielder) : '',
    video: null,
    session: text(row.session_type) === 'bp' ? 'bp' : 'game',
    source: 'app',
    wp: null,
  };
}

// Newest first; doubleheaders by game number.
export function compareGames(a, b) {
  return (b.date || '').localeCompare(a.date || '') || (b.number ?? 0) - (a.number ?? 0) || b.id.localeCompare(a.id);
}

function buildGames(plays, videoLinks, scoresheetLinks) {
  const byGame = groupBy(plays, (p) => p.game);
  const games = [];
  for (const [id, list] of byGame) {
    const pbp = list[0].source === 'pbp';
    const teams = [];
    for (const p of list) for (const t of [p.team, p.opp]) if (t !== NO_TEAM && !teams.includes(t)) teams.push(t);
    let away = null;
    let home = null;
    let score = null;
    if (pbp) {
      const top = list.find((p) => p.half === 'top');
      const bottom = list.find((p) => p.half === 'bottom');
      away = top?.team ?? bottom?.opp ?? null;
      home = top?.opp ?? bottom?.team ?? null;
      const last = list.reduce((a, p) => (p.seq > a.seq ? p : a)); // the last play made, whatever the list order
      if (last.awayBefore !== null && last.homeBefore !== null) {
        score = {
          away: last.awayBefore + (last.half === 'top' ? last.runs : 0),
          home: last.homeBefore + (last.half === 'bottom' ? last.runs : 0),
        };
      }
    }
    games.push({
      id,
      date: gameDate(id),
      number: gameNumber(id),
      title: gameTitle(id),
      session: list[0].session,
      teams,
      away,
      home,
      score,
      video: videoLinks[id] || null,
      scoresheet: scoresheetLink(scoresheetLinks[id]),
      timed: list.filter((p) => p.video !== null).length,
      source: list[0].source,
      plays: list,
    });
  }
  return games.sort(compareGames);
}

// The game's scoresheet PDF on the federation's match system, or null. The script already checks
// the link; this checks again because it becomes an href.
export function scoresheetLink(url) {
  const s = typeof url === 'string' ? url.trim() : '';
  return /^https:\/\/bsm\.baseball-softball\.de\/matches\/\d{1,9}\/combined_scoresheets\/Spiel-\d{1,12}-\d{1,2}$/.test(s) ? s : null;
}

// "2026-04-11- @ FLAMINGOS GAME 2" → "@ FLAMINGOS GAME 2".
export function gameTitle(id) {
  const rest = String(id).replace(/^\s*\d{4}-\d{2}-\d{2}[\s\-_.:]*/, '').trim();
  return rest || String(id);
}

// ---- stats ----

const SWINGS = ['SWING', 'FOUL', 'IN_PLAY'];
const ratio = (a, b) => (b > 0 ? a / b : null);

const isSwing = (p) => SWINGS.includes(p.action);
// A freeze: strike three called, no swing (a strikeout looking). Freeze rate divides by 2-strike
// pitches in the zone: the strikes a batter could have swung at with two strikes.
export const frozen = (p) => p.result === 'called_strike' && (p.paEnd === 'strikeout' || p.strikes === 2);
const twoK = (p) => (p.strikes === 2 && p.zone === 'IN') || frozen(p);
export const TYPES = ['FB', 'CB'];

// Counts and rates over a list of pitches, as the claude.ai dashboard works them out. `byType`
// holds the same for each pitch type.
export function pitchNumbers(pitches, withTypes = true) {
  const n = { pitches: 0, balls: 0, inZone: 0, outZone: 0, swings: 0, zSwings: 0, whiffs: 0, called: 0, chases: 0,
    first: 0, firstStrikes: 0, firstSwings: 0, twokSwings: 0, twokWhiffs: 0, twok: 0, freezes: 0 };
  for (const p of pitches) {
    n.pitches++;
    const ball = p.result === 'ball';
    const sw = isSwing(p);
    if (ball) n.balls++;
    if (p.zone === 'IN') { n.inZone++; if (sw) n.zSwings++; }
    if (p.zone === 'OUT') { n.outZone++; if (sw) n.chases++; }
    if (sw) n.swings++;
    if (p.action === 'SWING') n.whiffs++;
    if (p.result === 'called_strike') n.called++;
    if (p.inPa === 1 || (p.inPa === null && p.balls === 0 && p.strikes === 0)) {
      n.first++;
      if (!ball) n.firstStrikes++;
      if (sw) n.firstSwings++;
    }
    if (p.strikes === 2 && sw) { n.twokSwings++; if (p.action === 'SWING') n.twokWhiffs++; }
    if (twoK(p)) n.twok++;
    if (frozen(p)) n.freezes++;
  }
  const out = {
    ...n,
    strikes: n.pitches - n.balls,
    csw: n.called + n.whiffs,
    strikePct: ratio(n.pitches - n.balls, n.pitches),
    zonePct: ratio(n.inZone, n.pitches),
    swingPct: ratio(n.swings, n.pitches),
    zSwingPct: ratio(n.zSwings, n.inZone),
    whiffPct: ratio(n.whiffs, n.swings),
    chasePct: ratio(n.chases, n.outZone),
    cswPct: ratio(n.called + n.whiffs, n.pitches),
    firstStrikePct: ratio(n.firstStrikes, n.first),
    firstSwingPct: ratio(n.firstSwings, n.first),
    twokWhiffPct: ratio(n.twokWhiffs, n.twokSwings),
    freezePct: ratio(n.freezes, n.twok),
  };
  if (withTypes) {
    out.byType = {};
    for (const t of TYPES) {
      const sub = pitches.filter((p) => p.type === t);
      out.byType[t] = { ...pitchNumbers(sub, false), usage: ratio(sub.length, n.pitches) };
    }
  }
  return out;
}

const QAB = ['hit', 'walk', 'hbp', 'sac', 'interference'];
const RETIRED = ['out', 'strikeout', 'sac'];
export const CATEGORY = { '1B': 'hit', '2B': 'hit', '3B': 'hit', HR: 'hit', BB: 'walk', HBP: 'hbp', K: 'strikeout', OUT: 'out',
  SF: 'sac', SH: 'sac', ROE: 'error', FC: 'fc', CI: 'interference' };

// A quality at-bat (of a finished plate appearance with pitches): reached base or moved a runner
// over with a sacrifice, saw 6 or more pitches, or fouled off two or more with two strikes.
export const isQab = (p) => QAB.includes(CATEGORY[p.outcome]) || p.pitches.length >= 6
  || p.pitches.filter((q) => q.strikes === 2 && q.result === 'foul').length >= 2;

// A batting line from plays (the batter's, or those a pitcher faced). Only finished plate
// appearances count for results; their pitches go into the pitch numbers. The plate-appearance
// rates (quality at-bats, 1-1 strikes, putaways, quick outs) count plate appearances with pitches.
export function line(plays) {
  const pas = plays.filter((p) => p.isPa);
  const c = (o) => pas.filter((p) => p.outcome === o).length;
  const s = {
    games: new Set(plays.map((p) => p.game)).size,
    pa: pas.length,
    ab: pas.filter((p) => p.ab).length,
    h: pas.filter((p) => p.hit).length,
    d: c('2B'),
    t: c('3B'),
    hr: c('HR'),
    bb: c('BB'),
    hbp: c('HBP'),
    k: c('K'),
    sf: c('SF'),
    rbi: pas.reduce((x, p) => x + p.rbi, 0),
    tb: pas.reduce((x, p) => x + (p.hit ? p.bases : 0), 0),
  };
  s.xbh = s.d + s.t + s.hr;
  s.avg = ratio(s.h, s.ab);
  s.obp = ratio(s.h + s.bb + s.hbp, s.ab + s.bb + s.hbp + s.sf);
  s.slg = ratio(s.tb, s.ab);
  s.kPct = ratio(s.k, s.pa);
  s.bbPct = ratio(s.bb, s.pa);
  s.lookingK = pas.filter((p) => p.outcome === 'K' && p.pitches.length
    && p.pitches[p.pitches.length - 1].result === 'called_strike').length;
  s.pitch = pitchNumbers(plays.flatMap((p) => p.pitches));
  const tracked = pas.filter((p) => p.pitches.length);
  const withPitches = plays.filter((p) => p.pitches.length);
  s.tracked = tracked.length;
  s.batters = withPitches.length; // batters faced (or plate appearances) with a pitch, finished or not
  s.perPa = ratio(tracked.reduce((x, p) => x + p.pitches.length, 0), tracked.length);
  const cat = (p) => CATEGORY[p.outcome];
  s.qab = tracked.filter(isQab).length;
  s.qabPct = ratio(s.qab, tracked.length);
  const oneOne = withPitches.map((p) => p.pitches.find((q) => q.balls === 1 && q.strikes === 1)).filter(Boolean);
  s.ooPitches = oneOne.length;
  s.ooStrikes = oneOne.filter((q) => q.result !== 'ball').length;
  s.ooPct = ratio(s.ooStrikes, s.ooPitches);
  const two = tracked.filter((p) => p.pitches.some((q) => q.strikes === 2));
  s.twokPas = two.length;
  s.putaways = two.filter((p) => p.outcome === 'K').length;
  s.putawayPct = ratio(s.putaways, s.twokPas);
  s.quickOuts = tracked.filter((p) => RETIRED.includes(cat(p)) && p.pitches.length <= 3).length;
  s.quickPct = ratio(s.quickOuts, tracked.length);
  const lead = pas.filter((p) => p.leadoff);
  s.leadoffs = lead.length;
  s.leadoffOuts = lead.filter((p) => RETIRED.includes(cat(p))).length;
  s.leadoffPct = ratio(s.leadoffOuts, s.leadoffs);
  s.threeBall = withPitches.filter((p) => p.pitches.some((q) => q.balls === 3 || (q.balls === 2 && q.result === 'ball'))).length;
  s.threeBallPct = ratio(s.threeBall, withPitches.length);
  // Balls in play: how they were hit, out of those whose type is known (fly balls include pop-ups).
  const bip = pas.filter((p) => p.bip);
  const typed = bip.filter((p) => p.battedBall);
  const bb = (...types) => typed.filter((p) => types.includes(p.battedBall)).length;
  s.bip = bip.length;
  s.typed = typed.length;
  s.gb = bb('ground');
  s.ld = bb('line');
  s.fly = bb('fly', 'pop');
  s.pu = bb('pop');
  s.gbPct = ratio(s.gb, s.typed);
  s.ldPct = ratio(s.ld, s.typed);
  s.flyPct = ratio(s.fly, s.typed);
  // Batting average on balls in play: hits other than home runs, over at-bats that ended with the
  // ball in play in the park (sacrifice flies count, as in the usual BABIP).
  s.babipDen = s.ab - s.k - s.hr + s.sf;
  s.babip = ratio(s.h - s.hr, s.babipDen);
  // wOBA, wRAA and wRC+, with the league's weights (leagueValues, on every play built by buildModel).
  const lg = plays.find((p) => p.lg)?.lg || null;
  const counted = pas.filter(wobaClass);
  s.wobaPa = counted.length;
  s.woba = lg?.scale ? ratio(counted.reduce((x, p) => x + lg.weights[wobaClass(p)], 0), counted.length) : null;
  s.wraa = s.woba === null ? null : ((s.woba - lg.woba) / lg.scale) * s.wobaPa;
  s.wrcPlus = s.wraa === null || !lg.runsPerPa || !s.pa ? null : 100 * (s.wraa / s.pa + lg.runsPerPa) / lg.runsPerPa;
  // For a pitcher: outs recorded and runs charged (scoresheet games), runs allowed per 9 innings,
  // and FIP on the same scale as runs allowed per 9.
  const sheet = plays.filter((p) => p.source === 'pbp');
  s.outs = sheet.reduce((x, p) => x + (p.outsOnPlay ?? 0), 0);
  s.ra = sheet.reduce((x, p) => x + (p.charged || 0), 0);
  s.ra9 = ratio(27 * s.ra, s.outs);
  s.fip = s.outs && lg?.fipConstant !== null && lg?.fipConstant !== undefined
    ? fipPoints(sheet.filter((p) => p.isPa)) / (s.outs / 3) + lg.fipConstant : null;
  return s;
}

// ---- balls in play, split ----

// What a set of balls in play did: hits by kind, outs, reached on error or fielder's choice, and
// the average and slugging on them (sacrifices are not at-bats, as in the batting line).
export function bipLine(list) {
  const c = (o) => list.filter((p) => p.outcome === o).length;
  const r = {
    n: list.length,
    ab: list.filter((p) => p.ab).length,
    h: list.filter((p) => p.hit).length,
    s1: c('1B'), d: c('2B'), t: c('3B'), hr: c('HR'),
    outs: list.filter((p) => ['OUT', 'SF', 'SH'].includes(p.outcome)).length,
    roe: c('ROE'),
    fc: c('FC'),
    tb: list.reduce((x, p) => x + (p.hit ? p.bases : 0), 0),
  };
  r.avg = ratio(r.h, r.ab);
  r.slg = ratio(r.tb, r.ab);
  r.hitPct = ratio(r.h, r.n);
  const typed = list.filter((p) => p.battedBall);
  r.typed = typed.length;
  const share = (...types) => ratio(typed.filter((p) => types.includes(p.battedBall)).length, typed.length);
  r.gbPct = share('ground');
  r.ldPct = share('line');
  r.flyPct = share('fly', 'pop');
  return r;
}

const DEPTH = (pos) => (OUTFIELD.includes(pos) ? 'outfield' : 'infield');
export const SIDE_LABELS = { left: 'Left side', middle: 'Up the middle', right: 'Right side' };

// Balls in play split three ways: how they were hit (with "not recorded" last), where they went
// (each fielder, each side of the field, infield or outfield) and which pitch was hit (in or out of
// the zone, and its type: the plate appearance's last pitch, when the app recorded it).
export function battedBalls(plays) {
  const bip = plays.filter((p) => p.isPa && p.bip);
  const typed = bip.filter((p) => p.battedBall).length;
  const row = (key, label, list, extra = {}) => ({ key, label, ...bipLine(list), ...extra });
  const byType = Object.entries(BATTED).map(([k, label]) => {
    const list = bip.filter((p) => p.battedBall === k);
    return row(k, label, list, { share: ratio(list.length, typed) });
  }).filter((r) => r.n);
  const untyped = bip.filter((p) => !p.battedBall);
  if (untyped.length) byType.push(row('', 'Not recorded', untyped, { share: null }));

  const placed = bip.filter((p) => p.fielder);
  const byPosition = Object.fromEntries(POSITIONS.map((pos) => [pos, row(pos, pos, placed.filter((p) => p.fielder === pos), {
    share: ratio(placed.filter((p) => p.fielder === pos).length, placed.length) })]));
  const byArea = [
    ...Object.entries(SIDE_LABELS).map(([k, label]) => row(k, label, placed.filter((p) => SIDE[p.fielder] === k))),
    row('infield', 'Infield', placed.filter((p) => DEPTH(p.fielder) === 'infield')),
    row('outfield', 'Outfield', placed.filter((p) => DEPTH(p.fielder) === 'outfield')),
  ].map((r) => ({ ...r, share: ratio(r.n, placed.length) }));

  const last = (p) => {
    const q = p.pitches[p.pitches.length - 1];
    return q && q.action === 'IN_PLAY' ? q : null;
  };
  const pitched = bip.filter(last);
  const byPitch = [
    row('IN', 'In the zone', pitched.filter((p) => last(p).zone === 'IN')),
    row('OUT', 'Out of the zone', pitched.filter((p) => last(p).zone === 'OUT')),
    ...TYPES.map((ty) => row(ty, ty, pitched.filter((p) => last(p).type === ty))),
  ].map((r) => ({ ...r, share: ratio(r.n, pitched.length) }));

  return { total: bipLine(bip), typed, placed: placed.length, pitched: pitched.length, byType, byPosition, byArea, byPitch };
}

// The same line for each game, in date order (doubleheaders by game number), for trend charts.
export function byGame(plays, games) {
  const by = groupBy(plays, (p) => p.game);
  return games.slice().sort((a, b) => compareGames(b, a)).filter((g) => by.has(g.id)).map((g) => ({
    id: g.id,
    title: g.title,
    label: g.date ? g.date.slice(5).replace('-', '/') + (g.number ? ` G${g.number}` : '') : g.title,
    line: line(by.get(g.id)),
  }));
}

// Swing rate and pitch mix in each ball-strike count.
// Win probability and runs added over the season, game by game in date order (scoresheet games
// only), for the hitters (role 'batter') or pitchers of `team`. Each value is split: for hitters
// { net, batting (hitting and running), fielding }, for pitchers { net, pitching, runGame }, each
// { wpa, runs }. Each game: the team's value that game and so far, and each player's (by key, as in
// players()). A player's total so far carries over the games they missed, where they have no entry
// in `players`.
export const CUMULATIVE_PARTS = { batter: ['batting', 'fielding'], pitcher: ['pitching', 'runGame'] };
export function cumulativeValues(plays, games, team, role) {
  const batter = role === 'batter';
  const zero = () => ({ wpa: 0, runs: 0 });
  const add = (...xs) => xs.reduce((a, x) => (x ? { wpa: a.wpa + x.wpa, runs: a.runs + x.runs } : a), zero());
  const split = (r) => (batter ? { net: add(r.bat), batting: add(r.hit, r.run), fielding: add(r.fld) }
    : { net: add(r.pitNet), pitching: add(r.pit), runGame: add(r.runGame) });
  const plus = (a, b) => Object.fromEntries(Object.keys(b).map((k) => [k, add(a?.[k], b[k])]));
  const by = groupBy(plays.filter((p) => p.wp && (p.team === team || p.opp === team)), (p) => p.game);
  const sofar = new Map();
  let teamSoFar = null;
  return games.slice().sort((a, b) => compareGames(b, a)).filter((g) => by.has(g.id)).map((g) => {
    const vals = [...seasonValues(by.get(g.id)).values()].filter((r) => r.team === team && (batter ? r.bat : r.pitNet));
    const players = new Map();
    for (const r of vals) {
      const v = split(r);
      sofar.set(r.key, plus(sofar.get(r.key), v));
      players.set(r.key, v);
    }
    const t = split(sumValues(vals));
    teamSoFar = plus(teamSoFar, t);
    return {
      id: g.id, title: g.title, label: g.date ? g.date.slice(5).replace('-', '/') + (g.number ? ` G${g.number}` : '') : g.title,
      team: { game: t, total: teamSoFar },
      players, // key → that game's value
      totals: new Map(sofar), // key → so far
    };
  });
}

export function countGrid(pitches) {
  const cells = [];
  for (let b = 0; b <= 3; b++) {
    for (let k = 0; k <= 2; k++) {
      const list = pitches.filter((p) => p.balls === b && p.strikes === k);
      cells.push({ balls: b, strikes: k, pitches: list.length, swingPct: ratio(list.filter(isSwing).length, list.length),
        mix: TYPES.map((t) => ({ type: t, share: ratio(list.filter((p) => p.type === t).length, list.length) })) });
    }
  }
  return cells;
}

// What one side did against each player on the other: role 'batter' groups the plays by batter
// (with the batting team), 'pitcher' by pitcher (with the fielding team). Most batters faced first.
export function versus(plays, role) {
  const nameOf = (p) => (role === 'batter' ? p.batter : p.pitcher);
  const teamOf = (p) => (role === 'batter' ? p.team : p.opp);
  const by = groupBy(plays.filter((p) => nameOf(p)), (p) => `${teamOf(p)}\u0000${nameOf(p)}`);
  return [...by].map(([key, list]) => ({ key, name: nameOf(list[0]), team: teamOf(list[0]), line: line(list) }))
    .sort((a, b) => b.line.batters - a.line.batters || b.line.pa - a.line.pa || a.name.localeCompare(b.name));
}

export function outcomeCounts(plays) {
  const counts = new Map();
  for (const p of plays) if (p.isPa) counts.set(p.outcome, (counts.get(p.outcome) || 0) + 1);
  return Object.keys(OUTCOME_LABELS).filter((o) => counts.get(o))
    .map((o) => ({ outcome: o, label: OUTCOME_LABELS[o], count: counts.get(o) }));
}

// Each pitch type a pitcher (or the pitches a hitter saw) has, most used first.
export function arsenal(pitches) {
  const total = pitches.length;
  return [...groupBy(pitches.filter((p) => p.type), (p) => p.type)]
    .map(([type, list]) => ({ type, usage: ratio(list.length, total), ...pitchNumbers(list) }))
    .sort((a, b) => b.pitches - a.pitches);
}

// Everyone who batted (role 'batter', grouped by the batting team) or pitched (role 'pitcher',
// by the fielding team), with their line, most plate appearances first.
export function players(plays, role) {
  const nameOf = (p) => (role === 'batter' ? p.batter : p.pitcher);
  const teamOf = (p) => (role === 'batter' ? p.team : p.opp);
  const groups = groupBy(plays.filter((p) => nameOf(p)), (p) => `${teamOf(p)}\u0000${nameOf(p)}`);
  return [...groups].map(([key, list]) => ({ key, team: teamOf(list[0]), name: nameOf(list[0]), plays: list, line: line(list) }))
    .sort((a, b) => a.team.localeCompare(b.team) || b.line.pa - a.line.pa || a.name.localeCompare(b.name));
}

// Whether a player's v is better (1) or worse (-1) than the team's t on metric m: high is good
// unless m.lowGood; m.neutral (how often a hitter swings) is neither way. Equal is neither.
export function better(m, v, t) {
  if (m.neutral || v === null || v === undefined || t === null || t === undefined || v === t) return 0;
  return (v > t) === !m.lowGood ? 1 : -1;
}

// ---- pitch speed ----
// The camera (BaseballCam) reads each pitch with its radar and writes the speed to the PitchSpeeds
// tab, by the pitch's id; the script joins it to the pitch (speed_mph). Pitches without one (no
// radar, or a reading the camera couldn't tie to the pitch) are left out of every number here.

// Average, top and lowest speed of a list of pitches, over those with a speed.
export function speedLine(pitches) {
  const v = pitches.map((p) => p.mph).filter((x) => x !== null && x !== undefined);
  return {
    timed: v.length,
    pitches: pitches.length,
    avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null,
    max: v.length ? Math.max(...v) : null,
    min: v.length ? Math.min(...v) : null,
  };
}

// The pitcher's n-th pitch of the game, in groups: is the arm still as quick late in the outing?
export const SPEED_COUNT_GROUPS = [[1, 15], [16, 30], [31, 45], [46, 60], [61, 75], [76, Infinity]];
export const SPEED_BAND = 5; // mph in each band of `speedBands`

// Everything the speed section shows for a list of pitches (a pitcher's, or those a hitter saw).
export function speeds(pitches) {
  const timed = pitches.filter((p) => p.mph !== null && p.mph !== undefined);
  const all = speedLine(pitches);
  const byType = [...groupBy(timed, (p) => p.type || '')]
    .map(([type, list]) => ({ type, ...speedLine(list), usage: ratio(list.length, timed.length) }))
    .sort((a, b) => b.timed - a.timed);
  const fb = byType.find((t) => t.type === 'FB');
  const cb = byType.find((t) => t.type === 'CB');
  const byCount = SPEED_COUNT_GROUPS.map(([from, to]) => ({
    from, to, ...speedLine(timed.filter((p) => p.count !== null && p.count >= from && p.count <= to)),
  })).filter((g) => g.timed);
  // How batters handled the pitches at each speed, in bands of SPEED_BAND mph, fastest first.
  const bands = [...groupBy(timed, (p) => Math.floor(p.mph / SPEED_BAND) * SPEED_BAND)]
    .map(([from, list]) => ({ from, to: from + SPEED_BAND, ...speedLine(list), ...pitchNumbers(list, false), timed: list.length,
      inPlay: list.filter((p) => p.result === 'in_play').length }))
    .sort((a, b) => b.from - a.from);
  return {
    ...all,
    byType,
    // How much slower the curveball is than the fastball: the bigger, the harder to time.
    gap: fb && cb ? fb.avg - cb.avg : null,
    byCount,
    bands,
  };
}

// Speed game by game, newest first, for the games with at least one timed pitch.
export function speedByGame(plays, games) {
  const by = groupBy(plays, (p) => p.game);
  return games.slice().sort((a, b) => compareGames(b, a)).filter((g) => by.has(g.id)).map((g) => {
    const pitches = by.get(g.id).flatMap((p) => p.pitches);
    return {
      id: g.id,
      title: g.title,
      label: g.date ? g.date.slice(5).replace('-', '/') + (g.number ? ` G${g.number}` : '') : g.title,
      ...speedLine(pitches),
      fb: speedLine(pitches.filter((p) => p.type === 'FB')),
    };
  }).filter((g) => g.timed);
}

export function filterSession(plays, session) {
  return session === 'all' ? plays : plays.filter((p) => p.session === session);
}
