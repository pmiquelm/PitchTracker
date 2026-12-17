// "How the numbers work": the dashboard's explanations in one place, opened with the ? button in
// the header. Plain data (no DOM): dash.js renders it. Blocks: { p } a paragraph, { dl: [[term,
// text], ...] } definitions, { h } a subheading, { key: 'pitches' } the pitch tile key, { example }
// a worked example. Keep it in step with the code it describes (model.js, winprob.js, adjust.js,
// leaders.js); the few numbers that can drift are passed in. { table: { head, rows } } is a small
// table of text, and { model: 're' | 'rates' } the run model's full tables, drawn by dash.js.
import { AUTO_VIDEO_LEAD_SECONDS, LIVE_PITCH_GAP_SECONDS, SPEED_BAND, PRIOR_VALUE } from './model.js';
import { PRIOR_MOVES } from './winprob.js';

// Worked examples from the fitted run model (winprob.js model(): we, re, swing) and the average
// swing of a plate appearance (leverage 1). Every number on the page is this league's. Situations
// are from the home team's side; d is home runs minus away runs; bases are bits (1st 1, 2nd 2, 3rd 4).
export function wpExamples(fit, avgSwing) {
  if (!fit) return null;
  const pc = (v) => `${Math.round(100 * v)}%`;
  const pts = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(100 * v).toFixed(1)}`;
  const runs = (v) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`;
  const runsS = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(2)}`;
  const we = (i, top, b, o, d) => fit.we(i, top, b, o, d);
  const li = (i, top, b, o, d) => (avgSwing ? (fit.swing(i, top, b, o, d) / avgSwing).toFixed(1) : '–');
  const re = (b, o) => fit.re[b * 3 + o];

  const chances = [
    ['First pitch of the game, 0–0', we(1, true, 0, 0, 0)],
    ['Tied 2–2, start of the 4th', we(4, true, 0, 0, 0)],
    ['Home team down 0–5 after two innings', we(3, true, 0, 0, -5)],
    ['Home team up 3–2, start of the top of the 7th', we(7, true, 0, 0, 1)],
    ['Home team up 5–2, start of the top of the 7th', we(7, true, 0, 0, 3)],
    ['Tied, bottom of the 7th, nobody on, no outs', we(7, false, 0, 0, 0)],
    ['Tied, bottom of the 7th, runner on 3rd, one out', we(7, false, 4, 1, 0)],
    ['Home team down 3–4, bottom of the 7th, bases loaded, two outs', we(7, false, 7, 2, -1)],
  ].map(([s, v]) => [s, pc(v)]);

  const reRows = [
    ['Nobody on, no outs', re(0, 0)], ['Nobody on, two outs', re(0, 2)], ['Runner on 1st, no outs', re(1, 0)],
    ['Runner on 2nd, no outs', re(2, 0)], ['Runner on 3rd, one out', re(4, 1)], ['Bases loaded, no outs', re(7, 0)], ['Bases loaded, two outs', re(7, 2)],
  ].map(([s, v]) => [s, runs(v)]);

  // A two-run homer to take the lead late, against the same swing early and in a blowout.
  const hrLateB = we(6, false, 1, 1, -1);
  const hrLateA = we(6, false, 0, 1, 1);
  const hrEarlyB = we(1, false, 0, 0, 0);
  const hrEarlyA = we(1, false, 0, 0, 1);
  const hrBlowB = we(5, false, 0, 0, 7);
  const hrBlowA = we(5, false, 0, 0, 8);
  const wpa = {
    lateBefore: pc(hrLateB), lateAfter: pc(hrLateA), late: pts(hrLateA - hrLateB),
    earlyBefore: pc(hrEarlyB), earlyAfter: pc(hrEarlyA), early: pts(hrEarlyA - hrEarlyB), blow: pts(hrBlowA - hrBlowB),
  };

  const leverage = [
    ['First pitch of the game', li(1, true, 0, 0, 0)],
    ['Tied, bottom of the 4th, runner on 2nd, one out', li(4, false, 2, 1, 0)],
    ['Home team up 3–2, top of the 7th, runners on 1st and 2nd, two outs', li(7, true, 3, 2, 1)],
    ['Tied, bottom of the 7th, runners on 2nd and 3rd, two outs', li(7, false, 6, 2, 0)],
    ['Home team up 9–1, top of the 6th, nobody on', li(6, true, 0, 0, 8)],
  ];

  // RE24: a single that puts runners on 1st and 2nd, and a strikeout with the bases loaded.
  const re24 = {
    single: runsS(re(3, 0) - re(1, 0)), from1: runs(re(1, 0)), to12: runs(re(3, 0)),
    k: runsS(re(7, 1) - re(7, 0)), loaded0: runs(re(7, 0)), loaded1: runs(re(7, 1)),
  };

  // An error: tied in the bottom of the 5th, runner on 2nd, two outs, a grounder that should end
  // the inning is booted; the run scores and the batter is on 1st.
  const eB = we(5, false, 2, 2, 0);
  const eA = we(5, false, 1, 2, 1);
  const eClean = we(5, false, 2, 3, 0);
  const error = { before: pc(eB), after: pc(eA), clean: pc(eClean), wpa: pts(eA - eB), wpaClean: pts(eClean - eB), charged: pts(eA - eClean) };

  return { chances, reRows, wpa, leverage, re24, error };
}

function wpSection(innings, ex) {
  const blocks = [
    { p: 'For every play in a scoresheet game, the dashboard works out each team\'s chance of winning before and after it. The chart on a game\'s page follows our team (or the home team when we didn\'t play): point at the line to see each play, tap it to jump the video there. Every play is then valued by how much it moved the chance. Games recorded only in the app have no win probability: it needs every plate appearance of both teams.' },
    { h: 'How the chance is worked out' },
    { p: 'From any moment of the game (inning, top or bottom, outs, runners on base, score) the model goes through every way the rest of the game could go, weighs each by how likely it is, and adds up how often each side wins. It isn\'t a simulation with random dice, so the same situation always gives the same number. It plays a half-inning one event at a time: a plate appearance (out, walk or hit by pitch, single, double, triple, home run) or, with runners on, a wild pitch, passed ball, balk or advance on an error, a steal, or a runner caught stealing or picked off.' },
    { p: `How likely each event is comes from this league's own games (the rates are at the bottom of this section). While there are few games, each rate is blended with a typical rate worth 50 plate appearances (or 50 chances), so a handful of games can't swing the model. It follows the league's rules: ${innings} innings, the run rule (20 runs after 3 innings, 15 after 4, 10 after 5 and 6), and extra innings starting with runners on 1st and 2nd.` },
    { p: `Where the runners end up comes from this league's games too. For every kind of event, from every situation (runners on base and outs), the scoresheets show where the runners went and how many scored: a runner on 3rd scoring on a ground ball or a fly ball, a runner on 1st going to 3rd on a single, a double play. Until a situation has been seen many times, that is blended with a simple rule worth ${PRIOR_MOVES} plays: on a single a runner from 2nd scores and one from 1st stops at 2nd; on a double a runner from 1st stops at 3rd; on an out the runners hold, and some outs with a runner on 1st and fewer than two outs are double plays.` },
    { p: 'The model treats every hitter and pitcher as league average. It knows the game situation, not who is batting, so a strong hitter coming up doesn\'t raise their team\'s chance until they do something. It doesn\'t know about home field either: both teams are the same to it.' },
  ];
  if (ex) {
    blocks.push(
      { h: 'Some chances of winning' },
      { p: 'The home team\'s chance in a few situations, from this league\'s model as it stands:' },
      { table: { head: ['Situation', 'Home team wins'], rows: ex.chances } },
      { p: 'A lead is worth more the later it is, and runners on base matter most late in a close game: a runner on 3rd with one out in a tied bottom of the 7th is a long way from nobody on.' },
    );
  }
  blocks.push(
    { h: 'Run expectancy' },
    { p: 'The runs a team can expect from a base and out state until the end of the half-inning. It is the building block of the model: the chance of winning is the runs each side can still expect, played against the score and the innings left.' },
    { p: 'The "observed" column below is what actually followed in this league\'s games. With runners on it is much higher than the model\'s figure, and that is not a mistake in the model: innings with runners on base come mostly against the weaker pitchers, so what followed them says as much about the pitcher as about the situation. (It even has a runner on 3rd with no outs worth more than a run over the bases empty, which can\'t be.) For valuing a play, the model\'s figure is the fair one: the same situation against an average pitcher.' },
  );
  if (ex) blocks.push({ table: { head: ['Bases and outs', 'Runs to come'], rows: ex.reRows } });
  blocks.push(
    { p: 'The full table, the model\'s figure next to what actually followed in this league\'s games ("observed", noisy until many more games are in; faded where seen fewer than 5 times):' },
    { model: 're' },
    { h: 'WPA: win probability added' },
    { p: 'How many percentage points a play moved the batting team\'s chance of winning. The fielding side gets the same with the sign flipped. It is the main number in "Biggest plays" (the eight plays with the largest WPA either way) and "Who moved the game".' },
  );
  if (ex) {
    blocks.push({ example: `Bottom of the 6th, the home team down 3–4 with a runner on 1st and one out: they win ${ex.wpa.lateBefore} of the time. A two-run homer makes it 5–4 with one out and nobody on: ${ex.wpa.lateAfter}. The homer is worth ${ex.wpa.late} to the hitter, and the same with the sign flipped to the pitcher. A solo homer in the bottom of the 1st at 0–0 (${ex.wpa.earlyBefore} to ${ex.wpa.earlyAfter}) is worth ${ex.wpa.early}; one with an 8–1 lead in the 5th, ${ex.wpa.blow}.` });
  }
  blocks.push(
    { h: 'Leverage' },
    { p: 'How tense a moment is: how much the chance of winning is expected to move on the next play, compared with an average plate appearance. 1 is average, 2 twice as much at stake, 0.3 a quiet moment. "Avg leverage" in "Who moved the game" is the average over a player\'s plate appearances: a high one means they were up (or pitching) when it mattered.' },
  );
  if (ex) blocks.push({ table: { head: ['Situation', 'Leverage'], rows: ex.leverage } });
  blocks.push(
    { h: 'RE24: value in runs' },
    { p: 'A play\'s value in runs instead of win chance: run expectancy after, minus before, plus any runs that scored. Unlike WPA it ignores the score and the inning, so a 3-run homer counts the same in a blowout as in a tie game. It is the fairer measure of how good a play was; WPA is the measure of how much it mattered. "Net runs" in "Who moved the game" adds it up per player.' },
  );
  if (ex) {
    blocks.push({ example: `A single with a runner on 1st and no outs moves it from ${ex.re24.from1} runs to come to ${ex.re24.to12} (runners on 1st and 2nd): RE24 ${ex.re24.single}. A strikeout with the bases loaded and no outs takes it from ${ex.re24.loaded0} to ${ex.re24.loaded1}: ${ex.re24.k}.` });
  }
  blocks.push(
    { h: 'Errors' },
    { p: 'A play with an error is valued twice: as it happened, and as if the fielder had made it. The hitter and pitcher share the "made it" version; the difference is charged to the fielder who erred. A dropped third strike counts as a strikeout for both, and the passed ball or wild pitch on it goes to the catcher or pitcher. "Error by" in "Biggest plays" names the fielder.' },
  );
  if (ex) {
    blocks.push({ example: `Tied in the bottom of the 5th, runner on 2nd, two outs: the home team wins ${ex.error.before} of the time. A routine grounder is booted, the run scores and the batter is safe: ${ex.error.after}, a swing of ${ex.error.wpa}. Fielded cleanly it would have ended the inning at ${ex.error.clean} (${ex.error.wpaClean}), so the hitter gets ${ex.error.wpaClean} (the out they made), the pitcher the opposite, and the fielder is charged the other ${ex.error.charged}.` });
  }
  blocks.push(
    { h: 'Who moved the game' },
    { p: 'The table on each game\'s page gives every player\'s share of the game\'s value, in percentage points of win probability, signed so that good for the player is positive, with the net in runs (RE24) too.' },
    { dl: [
      ['Hitting and pitching', 'A plate appearance\'s value (as if any error had not happened) goes to the hitter, and the same with the sign flipped to the pitcher.'],
      ['Running', 'Steals, caught stealing and pickoffs go to the runner. On defense half goes to the pitcher and half to the catcher (or the fielder who made the pickoff).'],
      ['Fielding', 'Errors go to the fielder who made them, passed balls to the catcher. Wild pitches and balks count as pitching.'],
      ['Errors', 'How many errors the player made in the game.'],
      ['Net WPA, net runs', 'The sum over all of a player\'s roles, so a pitcher who also hit has both in one number.'],
    ] },
    { h: 'Team totals' },
    { p: 'Every play\'s value split by who it went to. While a team bats: its hitters, its runners, and what the other team gave away (errors, passed balls, wild pitches, balks), adding up to its batting. While it fields: its pitchers and its fielders, adding up to its fielding, which equals the other team\'s batting with the sign flipped. Each also in runs (RE24).' },
    { h: 'Season totals' },
    { p: 'The Hitters and Pitchers pages add the same credits up over every scoresheet game in the selection (games recorded only in the app have none, so "Scoresheet G" can be fewer than a player\'s games). Each part is in the tables both as WPA and in runs (RE24). The Leaders tab ranks them too. "Season so far" draws WPA and runs added up game after game: a line climbing means games better than an average player would have had, falling worse. For hitters it has three lines: hitting and running, fielding, and the two combined (net). For pitchers it is the net, and for one pitcher the team\'s other pitchers are drawn faintly behind. Tap a game on it to go to that game in the player\'s plate appearances at the bottom of the page (for the whole team, or a game they didn\'t play, to the game itself).' },
    { dl: [
      ['Hitters', 'Hitting (plate appearances), running (steals, caught stealing and pickoffs, with SB and CS/PK counted) and fielding (errors, passed balls, and the catcher\'s or fielder\'s half of the running game), adding up to net WPA and net runs. A pinch runner or a defensive substitute who never batted is listed too.'],
      ['Errors for hitters', 'Reaching on an error counts as the out it should have been: the hitter gets no credit for the other team\'s mistake. The difference shows against the fielder, in their fielding column and their error count.'],
      ['Pitchers', 'Pitching (batters faced, wild pitches and balks) and the running game (the pitcher\'s half of steals, caught stealing and pickoffs), adding up to net WPA and net runs. Errors behind the pitcher are taken off the play they happened on, but not the plays after it: a run that scores after an error that should have ended the inning still counts against the pitcher.'],
    ] },
    { h: 'The model\'s rates' },
    { p: 'How often each event happened in this league\'s games ("observed"), the typical rate it is blended with, and the rate the model uses. The steal and base-running rates count only the plays where they could happen.' },
    { model: 'rates' },
  );
  return { id: 'help-wp', title: 'Win probability', blocks };
}

// The league's linear weights (model.js leagueValues) as a table.
function weightsTable(league) {
  if (!league?.scale) return null;
  const names = { BB: 'Walk', HBP: 'Hit by pitch', '1B': 'Single', '2B': 'Double', '3B': 'Triple', HR: 'Home run', OUT: 'Out' };
  const runs = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(2)}`;
  return { table: { head: ['Event', 'Runs', 'wOBA weight'], rows: Object.keys(names).map((k) => [names[k], runs(league.runValue[k]), k === 'OUT' ? '0' : league.weights[k].toFixed(2)]) } };
}

export function helpSections({ priorChances, innings, fit = null, avgSwing = null, league = null }) {
  const wp = wpExamples(fit, avgSwing);
  const weights = weightsTable(league);
  return [
    {
      id: 'help-data',
      title: 'Where the numbers come from',
      blocks: [
        { p: 'Everything comes from the team sheet. This device keeps the link, your view settings and a copy of the last data read, so the dashboard opens at once with that copy and checks the sheet straight away: if anything changed, the numbers update by themselves (↻ checks again). The time at the bottom says when the sheet was last read.' },
        { dl: [
          ['Scoresheet games', 'Games whose official scoresheet has been transcribed into the PlayByPlay tab. They give every plate appearance of both teams, base running, runs and errors, and are the only games with win probability.'],
          ['App-recorded pitches', 'Pitches tapped into the PitchTracker app during a game or live BP: pitch type, in or out of the zone, what the batter did, the count. All the pitch rates (swing, whiff, chase, freeze, strike %…) come only from these. Where a game has both, the app\'s plate appearances are matched to the scoresheet\'s in order within each half-inning.'],
          ['Games / Live BP / Both', 'The menu at the top right chooses which sessions every tab counts. Live BP is our hitters against our pitchers.'],
          ['Small samples', 'A rate resting on fewer than 5 chances is faded in tables and drawn as a hollow dot in charts. It is shown, but don\'t read much into it.'],
        ] },
      ],
    },
    {
      id: 'help-pitches',
      title: 'Pitch tiles',
      blocks: [
        { p: 'Each plate appearance shows its pitches in order as small tiles. The letter is the result, the colour the pitch type. A faded tile is a ball; a red dot in the corner is a chase (a swing at a pitch out of the zone). When the camera\'s radar timed a pitch, its speed in mph is under its tile, and the at-bat\'s fastest is in bold.' },
        { key: 'pitches' },
      ],
    },
    {
      id: 'help-rates',
      title: 'Hitting and pitching rates',
      blocks: [
        { p: 'Batting average, OBP, slugging, K % and BB % are the usual ones (K % and BB % per plate appearance). The rest come from the app\'s pitches. A swing is any swing: a miss, a foul or a ball in play. The zone is as the recorder called it.' },
        { h: 'Hitters' },
        { dl: [
          ['Quality at-bat (QAB %)', 'Share of finished plate appearances with recorded pitches that were a quality at-bat: a hit, walk, hit by pitch, sacrifice or catcher\'s interference, or 6 or more pitches seen, or 2 or more fouls with two strikes.'],
          ['Swing rate', 'Swings over all pitches seen.'],
          ['Whiff rate', 'Misses over swings.'],
          ['Chase rate', 'Swings at pitches out of the zone, over pitches out of the zone. Lower is better.'],
          ['Zone swing rate', 'Swings at pitches in the zone, over pitches in the zone.'],
          ['1st-pitch swing rate', 'How often the first pitch of a plate appearance was swung at.'],
          ['2-strike whiff rate', 'Misses over swings with two strikes.'],
          ['Freeze, freeze rate', 'A freeze is a called third strike (a strikeout looking). Freeze rate divides freezes by the pitches a hitter could have protected against: two-strike pitches in the zone. The FB / CB split shows it for fastballs and curveballs.'],
          ['Pitches / PA', 'Pitches seen per finished plate appearance with recorded pitches.'],
          ['wOBA', 'Weighted on-base average: like OBP, but each way of reaching base counts for what it is worth in runs (a double more than a single, a home run most). The weights are this league\'s own, from its games: see "Linear weights" below. It is scaled so the league\'s wOBA equals its OBP. Intentional walks, sacrifice bunts and catcher\'s interference are left out; reaching on an error counts as the out it should have been.'],
          ['wRAA', 'Runs above average: how many runs the hitter\'s wOBA is worth over an average hitter\'s, over their plate appearances. Unlike "Hitting runs" (RE24) it doesn\'t depend on how many runners were on when they batted.'],
          ['wRC+', 'Runs created per plate appearance against the league, where 100 is average: 130 is 30% more runs than an average hitter, 70 is 30% fewer. Against every team in the sheet, with no correction for the ballpark.'],
          ['BABIP', 'Batting average on balls in play: hits other than home runs, over at-bats minus strikeouts and home runs, plus sacrifice flies. Luck and defense move it a lot over few games.'],
          ['GB %, LD %, Fly %', 'Ground balls, line drives and fly balls (pop-ups included) over the balls in play whose type is known. See "Balls in play" below.'],
        ] },
        { h: 'Pitchers' },
        { dl: [
          ['Strike rate', 'Pitches that were not a ball (called and swinging strikes, fouls and balls in play), over all pitches.'],
          ['1st-pitch strike rate', 'First pitches that were not a ball.'],
          ['1-1 strike rate', 'Pitches thrown at 1-1 that were not a ball: the count that decides whether the hitter gets ahead.'],
          ['Putaway rate', 'Batters who got to two strikes and then struck out.'],
          ['Quick outs', 'Batters retired (out, strikeout or sacrifice) in 3 pitches or fewer.'],
          ['Leadoff batters retired', 'The first batter of each half-inning, retired.'],
          ['Zone rate', 'Pitches in the zone.'],
          ['3-ball count rate', 'Batters who got to three balls. Lower is better.'],
          ['CSW', 'Called strikes plus swinging strikes, over all pitches.'],
          ['Whiff, chase and freeze', 'The same rates as for hitters, from the batters\' side: a high whiff, chase or freeze rate is good for the pitcher.'],
          ['AVG against', 'Batting average of the hitters faced.'],
          ['IP, R', 'Innings pitched (outs recorded, 12.1 is 12 innings and one out) and runs charged, from scoresheet games only: games recorded only in the app have no outs or runs. A run is charged to the pitcher who let its runner on base, as in the official rules, so a reliever isn\'t charged with the runners he inherited (a pinch runner stays the first pitcher\'s). Runs are all runs: the scoresheets don\'t say which are earned, so there is no ERA.'],
          ['RA9', 'Runs charged per 9 innings, from scoresheet games.'],
          ['FIP', 'Fielding-independent pitching: what the pitcher\'s runs per 9 innings would be from strikeouts, walks, hit batters and home runs alone, the things no fielder touches: 13 × HR + 3 × (BB + HBP) − 2 × K, per inning, plus a constant that makes the league\'s FIP equal its RA9. Far apart from RA9, it says the defense and luck on balls in play helped or hurt. From scoresheet games; faded under 3 innings.'],
          ['BABIP against, GB %, LD %, Fly %', 'The same as for hitters, from the batters faced. Ground balls are good for a pitcher, line drives bad.'],
        ] },
        { h: 'Compared with the team' },
        { p: 'On a player\'s page each card also shows the team\'s figure, in green where the player is better and red where worse (swing rates are neither). "Adjusted" is the rate against average opponents: see below.' },
      ],
    },
    {
      id: 'help-bip',
      title: 'Balls in play',
      blocks: [
        { p: 'Every plate appearance that put the ball in play: hits, outs in the field, sacrifices, fielder\'s choices and reaching on an error. Strikeouts, walks, hit by pitch and outs by rule are left out. Each split shows what the balls became: hits (by kind), reached on an error or fielder\'s choice (E / FC), and outs, then Hit % (hits over balls in play), AVG and SLG (sacrifices are not at-bats, as in the batting line).' },
        { h: 'How it was hit' },
        { p: 'Ground ball, line drive, fly ball, pop-up or bunt. The app asks after every hit and knows it from the out (ground out, line out, fly out, sac fly, sac bunt, errors on a grounder, liner or fly). A scoresheet says it in the code (GO, LO, FO, PO, SF, SH); a double play or fielder\'s choice thrown from an infielder (6-4-3) counts as a ground ball and one caught by an outfielder alone as a fly ball. Scoresheet hits don\'t say how they were hit: those take the app\'s answer when the app recorded the same plate appearance, and are "Not recorded" otherwise. Pop-ups only come from scoresheets (the app calls them fly balls); Fly % includes them.' },
        { h: 'Where it went' },
        { p: 'By the fielder who played the ball: on a scoresheet the first fielder written (6-3 is the shortstop, F8 the center fielder), the fielder charged on a reached-on-error, or else the fielder the app recorded. The sides are as seen from home plate: left is the third baseman, shortstop and left fielder, up the middle the pitcher, catcher and center fielder, right the first and second basemen and right fielder. Without the batter\'s side this isn\'t pull or opposite field.' },
        { h: 'Which pitch was hit' },
        { p: 'The last pitch of the plate appearance, when the app recorded it: in or out of the zone as the recorder called it, and fastball or curveball.' },
      ],
    },
    {
      id: 'help-charts',
      title: 'Reading the charts',
      blocks: [
        { dl: [
          ['Game by game', 'One dot per game in date order. The dashed line is the rate over all the games; on a player\'s page the grey line is the whole team in the same games. Bigger dots rest on more chances, hollow ones on fewer than 5.'],
          ['Compare', 'One row per player on the chosen rate, best first. The dashed line is the whole team. Where a rate splits by pitch type, the blue and orange dots are fastballs and curveballs.'],
          ['By count', 'For pitchers: in each ball-strike count, how often batters swung and the mix of pitches thrown.'],
          ['Tooltips', 'Point at (or tap) any chart for the numbers behind it.'],
          ['Tables', 'Click a column heading to sort by it, again to reverse, a third time to go back.'],
        ] },
      ],
    },
    wpSection(innings, wp),
    {
      id: 'help-weights',
      title: 'Linear weights',
      blocks: [
        { p: 'What each way a plate appearance ends is worth in runs, on average, in this league: the RE24 of every walk, single, double and so on in the scoresheet games, averaged (reaching on an error counts as the out it should have been). Until an event has been seen many times, its average is blended with the model\'s own figure, worth ' + PRIOR_VALUE + ' plate appearances. A play\'s RE24 depends on the runners on base; these averages don\'t, so they judge a hitter by what they did, not by when they came up.' },
        { p: 'The wOBA weight is an event\'s runs above an out, scaled so that the league\'s wOBA equals its on-base percentage.' },
        ...(weights ? [weights] : []),
        { p: 'wRAA and wRC+ are worked out from wOBA, and FIP\'s constant from the league\'s runs per 9 innings, all from the games in the sheet (live BP left out). Every team in the sheet counts, so "average" is the league as transcribed, not just our games.' },
      ],
    },
    {
      id: 'help-adjusted',
      title: 'Adjusted for opponents',
      blocks: [
        { p: 'Plain rates depend on who you played. A hitter who faced the league\'s best pitchers will strike out more than the same hitter facing its worst. The adjusted rates estimate what each player would have done against average opponents.' },
        { h: 'How it works' },
        { p: 'Each adjusted rate (K %, BB %, OBP, AVG, QAB %, whiff, chase, strike and CSW) is looked at one chance at a time: each plate appearance, swing or pitch is a yes or a no. The model gives every hitter, every pitcher, every team at bat and every team in the field a strength. A chance\'s odds of a yes are the league\'s odds, moved up or down by the strength of the hitter and their team and of the pitcher and their team.' },
        { p: 'All the strengths are worked out together, from every game in the selection, until they best explain everything that happened. That is what makes it fair. A pitcher\'s strength comes from what the hitters they faced did, judged by what those hitters did against everyone else. A strong lineup doesn\'t make the pitcher it faced look bad if other teams hit them like an average pitcher.' },
        { example: 'Two hitters both strike out 20% of the time against average pitching. One faces mostly a pitcher who strikes out 35% of the batters faced, the other mostly one who strikes out 10%. Their plain K % might be 30% and 12%. If those pitchers also faced other teams, the model sees how tough each one is, and both hitters come out near 20% adjusted.' },
        { h: 'Small samples are pulled toward the team' },
        { p: `Every player starts as if they already had ${priorChances} chances at their team's level, and their own chances move them from there. Someone with 3 plate appearances stays close to their team. Someone with 100 is mostly their own numbers. Teams get the same pull, which barely matters once a team has played a game or two. Two strikeouts in two plate appearances is never shown as a 100% strikeout rate.` },
        { h: 'What you see' },
        { dl: [
          ['Adjusted', 'The rate against an average opponent. On the cards under the plain rate, as the dot on the compare chart with "Adjust for opponents" ticked (the small ring is the player\'s own rate), and in the Hitters or Pitchers table with its "Adjust for opponents" ticked (the same setting as the chart\'s), which then lists each adjusted rate and how much the opponents faced moved it.'],
          ['opp.', 'How much the opponents a player faced pushed that rate, in percentage points against the league (thousandths for AVG and OBP). For a hitter\'s K %, +3 means they faced pitchers who strike out 3 points more batters than average: a tougher schedule. For their OBP, −.020 is tougher.'],
          ['League', 'The rate for an average hitter against an average pitcher, listed above the table.'],
        ] },
        { h: 'When to trust it' },
        { p: 'The more teams\' games are in the sheet, the better it separates "our hitters are good" from "their pitchers are bad". With only our own games, every opponent is measured only against us, and the adjustment can do little. K %, BB %, OBP and AVG gain the most from adding other teams\' scoresheets; the pitch rates (whiff, chase, strike, CSW) exist only where pitches were recorded in the app, mostly our own games.' },
        { p: 'Slugging and the count-based pitcher rates (putaway, 1-1 strikes, quick outs and the like) aren\'t adjusted: they aren\'t a simple yes or no per chance. Win probability is not adjusted either: it treats every player as average.' },
      ],
    },
    {
      id: 'help-speed',
      title: 'Pitch speed',
      blocks: [
        { p: 'Speeds come from the radar gun on the camera phone (BaseballCam). The camera ties each reading to the pitch the scorer records next, and writes it to the sheet\'s PitchSpeeds tab with that pitch. A pitch with no speed (no radar, the radar missed it, or the scorer\'s tap didn\'t reach the camera) is simply left out: every number here is over the timed pitches only, and the section says how many of all the pitches those are. Speeds are in mph, as the radar measured them.' },
        { p: 'The camera only keeps a reading as a pitch when it looks like one. A second reading a few seconds after the first (the ball off the bat, the catcher\'s throw back), a speed no pitch has, or one far faster than this pitcher has thrown is not taken for the pitch.' },
        { dl: [
          ['Average, Top', 'The average and the fastest of the timed pitches. "Lowest" is the slowest.'],
          ['Fastball, Curveball', 'The same for each pitch type, as the scorer called it.'],
          ['FB − CB', 'How much slower the curveball is than the fastball, on average. A bigger gap is harder for a hitter to time.'],
          ['By pitcher', 'On the whole team\'s page: each pitcher with a timed pitch, fastest on average first.'],
          ['As the outing goes on', 'By the pitcher\'s pitch count in that game (pitches 1–15, 16–30 and so on), with the difference from the first 15. A drop late in an outing can mean a tired arm.'],
          ['By speed', `Pitches in ${SPEED_BAND} mph bands, fastest first, with how batters handled them: strike, swing, whiff and CSW rates as in "Hitting and pitching rates", and how many were put in play. For a hitter it is the pitches they saw.`],
          ['Game by game', 'Each game or live BP session with a timed pitch, newest first.'],
        ] },
      ],
    },
    {
      id: 'help-leaders',
      title: 'Leaderboards',
      blocks: [
        { dl: [
          ['Top 5', 'Each board shows the top five, for one team or all teams. Ties share a rank.'],
          ['Streaks', 'Carry over from one game to the next in date order (GAME 1 before GAME 2 on the same day). "Active" means the player\'s latest chance kept it going.'],
          ['Rate boards', 'Need a minimum sample, given under each board\'s title (for example at least 10 swings).'],
          ['Recorded results', 'Boards about hits, outs, reaching base, strikeouts and walks use games whose results are recorded (scoresheet or app), so a game scored only on paper counts even with no pitches tracked. Boards about pitches (freezes, whiffs, counts) need the tracked pitches.'],
        ] },
      ],
    },
    {
      id: 'help-video',
      title: 'Video',
      blocks: [
        { p: 'Where a game has a video and its plays have times, ▶ plays the moment. "Follow the video" highlights the play being shown as the video runs. Tap a point on the win probability chart to jump the video there.' },
        { p: `In games scored live (the pitches tapped in as they were thrown, at the field or from a live stream), each pitch square is a button too: it plays that pitch. A pitch's time is its play's time, moved on by how long after the at-bat's first pitch it was recorded, so it is as close as the play's time and the scorer's taps. A game counts as scored live when its pitches were recorded on the day of the game, usually ${LIVE_PITCH_GAP_SECONDS} seconds or more apart within an at-bat. Games entered afterwards, from the scoresheet or the video, get no pitch times, and neither does a play with no time.` },
        { p: `A game or live BP session streamed with BaseballCam, with the camera code from the app and the live score on, links its video by itself, with the moment the video starts. A play nobody has stamped by hand then starts ${AUTO_VIDEO_LEAD_SECONDS} seconds before the scorer recorded its first pitch (or, with no pitch, its result). Those times are only as close as the scorer's taps, usually within a few seconds; a stamp from the sheet's Video timestamps window always wins. Plays between pitches (a steal, a pickoff) get no worked-out time. When a game's scoresheet is added, its plate appearances are paired with the app's in order within each half-inning; where the app has a different number of them, the pairs stop getting times from the first one whose batter's name doesn't match, rather than showing another batter's moment. If every time in a game is early or late by the same amount, the sheet's Videos tab has an adjust_seconds column for that game (positive: later in the video).` },
      ],
    },
    {
      id: 'help-links',
      title: 'Sharing links',
      blocks: [
        { p: "The address always shows the page you're on: a game, a team, a player, the leaders or a section here. The link button at the top (or the browser's own Share or Copy) sends it to a teammate, and it opens the same page with the same sessions (games, live BP or both). Next to each play, the link button sends that play: the game opens there, at its moment in the video when it has one." },
        { p: "A link to a page carries no key. It opens only on a device that already has the team dashboard; anyone else is asked for the team dashboard link first, then sees the page. So passing one on shows nothing to someone outside the team." },
        { p: 'Links name players and teams as the sheet does. If a name changes later, an older link opens that team instead of the player; if a game is taken out, it opens the latest game.' },
      ],
    },
  ];
}
