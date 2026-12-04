# Reading the DBV Spielberichtsbogen

The official form of the Deutscher Baseball und Softball Verband (version 2024). One page per batting team.
Printed landscape: render, then rotate 90° so the header reads left to right.

## Layout

- **Top strip**: "Gast" / "Heim" tick box with the team names — tells you whose batting page this is. Line score per
  inning (1–12) with R / H / E totals for both teams. Date ("Gespielt am"), place, league, game number
  ("Spiel-Nr."), start/end time.
- **Left block**, one row group per batting slot (1–9): A PO E DP (fielding), IP, Nr. (shirt), Name, Pass-Nr.,
  then **Pos. / in / Pos. / in**: the starting position and, for substitutes or position changes, the new position
  and when it took effect, written like `5B1` = "inning 5, bottom, at the first batter" or `7T1`. "PH"/"PR"
  instead of a position mark pinch hitters and runners. A slot may have up to 4 names (starter + substitutes).
- **Play grid**: one column per inning, one cell per slot. Each cell has a diamond.
- **Bottom of the grid**: per inning a small box `R | H` over `E | LOB`, then team totals (AB + BB + HP + SH + SF +
  I/O = PA; R + LOB + PO(opp) = PA).
- **Right block**: each batter's line — PA AB R RBI H 2B 3B HR K BB/IBB HP SH SF SB CS — and team totals.
- **Bottom left**: the *fielding team's* pitchers (the ones facing these batters are on the *other* page): IP, BF,
  AB, R, ER, H, 2B, 3B, HR, K, BB/IBB, HP, SH, SF, WP, BK, W/L/S, and the catcher with PB / SB / CS against.

So the pitching lines for the batters on page 1 come from page 2, and vice versa.

## Reading a cell

- Result written beside the diamond: `1B 2B 3B HR BB HP K` (a backwards K is looking), `5-3` / `6-3` (ground out,
  fielder to first), `F8` (fly out to centre), `FC`, `E6` (reached on error by the shortstop), `KPB` (strikeout,
  reached on passed ball).
- **Roman numeral** I / II / III in the diamond: this was the 1st / 2nd / 3rd out of the inning. Use it to check the
  order of outs.
- **Filled diamond**: the runner scored. Outlined only: did not score.
- **Dots** next to the result: one per RBI. (A dot by the diamond of a runner who stayed on base can also just be a
  leftover; trust the RBI column when in doubt.)
- **`x7`** beside a base: the runner advanced on the play of batter number 7 (by lineup slot). `x9 x2` on one runner =
  moved up on #9's play, then scored on #2's. These tell you exactly which play moved whom — follow them.
- **`SB1`**: stolen base during batter #1's plate appearance. **`CS2-6`**: caught stealing, catcher to shortstop.
  **`CS2-E6`**: caught stealing but safe on the shortstop's error (still a CS in the stats).
- **`WP6`, `PB6`, `BK7`, `(WP)`**: advanced on a wild pitch / passed ball / balk during #6's / #7's plate
  appearance. A lowercase **`e6`** or **`e2`** beside a runner: advanced on that error.
- **`PK1-4`** (sometimes looks like "PH1-4"): picked off, pitcher to second baseman.
- **Vertical line** between two cells of a slot: a substitution happened there. A **diagonal slash** after a cell: the
  inning ended with that batter. A **wavy line**: the half-inning ended mid-row (e.g. third out on a runner).
- A struck-through mark has usually been corrected; ask if it matters.

## Habits of this scorer (from games transcribed so far)

- Surnames are often misspelt; always map to the Rosters tab.
- Errors are noted on the runner who benefited (`e6` on León Guerrero meant he scored on the shortstop's error during a
  steal), so read the runners' cells as carefully as the batters'.
- A plate appearance still open when the inning ends on the bases (caught stealing, pickoff) shows the next batter
  leading off the following inning.

## Things worth a question

- A total that cannot be reconciled after re-reading (say which inning or player).
- Whether a play was a hit or an error when the marks are ambiguous — the user sometimes overrides the scorer.
- Which of two players with the same surname it was.
- Advances not marked but implied by where runners end up.
