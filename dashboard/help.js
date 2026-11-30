// "How the numbers work": the dashboard's explanations in one place, opened with the ? button in
// the header. Plain data (no DOM): dash.js renders it. Blocks: { p } a paragraph, { dl: [[term,
// text], ...] } definitions, { h } a subheading, { key: 'pitches' } the pitch tile key, { example }
// a worked example. Keep it in step with the code it describes (model.js, winprob.js, adjust.js,
// leaders.js); the few numbers that can drift are passed in.

export function helpSections({ priorChances, innings }) {
  return [
    {
      id: 'help-data',
      title: 'Where the numbers come from',
      blocks: [
        { p: 'Everything is read fresh from the team sheet each time the dashboard opens (↻ reads it again). Nothing is kept on this device apart from the link and your view settings.' },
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
        { p: 'Each plate appearance shows its pitches in order as small tiles. The letter is the result, the colour the pitch type. A faded tile is a ball; a red dot in the corner is a chase (a swing at a pitch out of the zone).' },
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
        ] },
        { h: 'Compared with the team' },
        { p: 'On a player\'s page each card also shows the team\'s figure, in green where the player is better and red where worse (swing rates are neither). "Adjusted" is the rate against average opponents: see below.' },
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
    {
      id: 'help-wp',
      title: 'Win probability',
      blocks: [
        { p: 'For every play in a scoresheet game, the dashboard works out each team\'s chance of winning before and after it. The chart on a game\'s page follows our team (or the home team when we didn\'t play), and every play is valued by how much it moved that chance.' },
        { h: 'How the chance is worked out' },
        { p: 'From any moment of the game (inning, top or bottom, outs, runners on base, score) the model plays out the rest of the game over every way it could go, and adds up how often each side wins. It plays a half-inning one event at a time: a plate appearance (out, walk or hit by pitch, single, double, triple, home run) or, with runners on, a wild pitch, passed ball or balk, a steal, or a runner caught stealing or picked off.' },
        { p: `How likely each event is comes from this league's own games. While there are few, each rate is blended with a typical rate worth 50 plate appearances (or 50 chances), so a handful of games can't swing the model. It follows the league's rules: ${innings} innings, the run rule (20 runs after 3 innings, 15 after 4, 10 after 5 and 6), and extra innings starting with runners on 1st and 2nd. Runners move simply: on a single a runner from 2nd scores and one from 1st stops at 2nd; on a double a runner from 1st stops at 3rd. Some outs with a runner on 1st and fewer than two outs become double plays.` },
        { p: 'The model treats every hitter and pitcher as league average. It knows the game situation, not who is batting, so a strong hitter coming up doesn\'t raise their team\'s chance until they do something.' },
        { h: 'The numbers it gives' },
        { dl: [
          ['WPA (win probability added)', 'How many percentage points a play moved the batting team\'s chance of winning. A home run that takes a team from 40% to 65% is +25. The fielding side gets the same with the sign flipped.'],
          ['Leverage', 'How much the chance of winning could move on this play, compared with an average plate appearance: 1 is average, 2 twice as tense, 0.3 a quiet moment (a big lead late on). It is the expected size of the swing on the next play, divided by its average over every plate appearance.'],
          ['Run expectancy', 'The runs a team can expect from a base and out state to the end of the half-inning (bases loaded with no outs is worth far more than nobody on with two outs). The table under each game shows the model\'s figures next to what actually followed in the league\'s games.'],
          ['RE24 (net runs)', 'A play\'s value in runs instead of win chance: run expectancy after, minus before, plus runs scored. Unlike WPA it ignores the score and inning, so a 3-run homer counts the same in a blowout as in a tie game.'],
        ] },
        { h: 'Errors and who gets the credit' },
        { p: 'A play with an error is valued twice: as it happened, and as if the fielder had made it. The hitter and pitcher share the "made it" version; the difference is charged to the fielder who erred. A dropped third strike counts as a strikeout for both, and the passed ball or wild pitch on it goes to the catcher or pitcher.' },
        { dl: [
          ['Hitting and pitching', 'A plate appearance\'s value goes to the hitter, and the same with the sign flipped to the pitcher.'],
          ['Running', 'Steals, caught stealing and pickoffs go to the runner. On defense half goes to the pitcher and half to the catcher (or the fielder who made the pickoff).'],
          ['Fielding', 'Errors, passed balls and the like go to whoever made them. In the team totals they show as "given away" by the fielding team.'],
          ['Net WPA, net runs', 'The sum over all of a player\'s roles in the game, signed so that good for the player is positive.'],
        ] },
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
          ['Adjusted', 'The rate against an average opponent. On the cards under the plain rate, as the dot on the compare chart with "Adjust for opponents" ticked (the small ring is the player\'s own rate), and in the "Against average opponents" table.'],
          ['opp.', 'How much the opponents a player faced pushed that rate, in percentage points against the league (thousandths for AVG and OBP). For a hitter\'s K %, +3 means they faced pitchers who strike out 3 points more batters than average: a tougher schedule. For their OBP, −.020 is tougher.'],
          ['League', 'The rate for an average hitter against an average pitcher, listed above the table.'],
        ] },
        { h: 'When to trust it' },
        { p: 'The more teams\' games are in the sheet, the better it separates "our hitters are good" from "their pitchers are bad". With only our own games, every opponent is measured only against us, and the adjustment can do little. K %, BB %, OBP and AVG gain the most from adding other teams\' scoresheets; the pitch rates (whiff, chase, strike, CSW) exist only where pitches were recorded in the app, mostly our own games.' },
        { p: 'Slugging and the count-based pitcher rates (putaway, 1-1 strikes, quick outs and the like) aren\'t adjusted: they aren\'t a simple yes or no per chance. Win probability is not adjusted either: it treats every player as average.' },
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
          ['Recorded results', 'Boards about hits, outs and reaching base use games whose results are recorded (scoresheet or app).'],
        ] },
      ],
    },
    {
      id: 'help-video',
      title: 'Video',
      blocks: [
        { p: 'Where a game has a video and its plays have times, ▶ plays the moment. "Follow the video" highlights the play being shown as the video runs. Tap a point on the win probability chart to jump the video there.' },
      ],
    },
  ];
}
