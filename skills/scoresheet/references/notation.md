# Game file notation

A game file is plain text, one game per file. `#` starts a comment (except inside a "quoted description").
`references/example-game.txt` is a complete game that passes the check — copy its shape.

## Header

```
game: 2026-04-11- @ FLAMINGOS GAME 2      # the game ID, exactly as the app uses it
date: 2026-04-11
away: Berlin Skylarks                      # team names as in the sheet
home: Berlin Flamingos
final: 7-10                                # away-home, as printed
source: DBV Spielberichtsbogen 10220101-2 (2 pages)
notes: corrections agreed with the user, anything unusual
```

## Lineups

```
lineup away
1 Tournoux Syan | 8 | PA5 AB5 R0 H1 RBI0 BB0 K4 CS1
2 Leidinger Max (Leidinger M) | 4 | PA3 AB2 R1 H1 BB1 K1
2 Miquel Mir Pau (Miquel) | | PA2 AB2 H1 RBI2
...
```
- `slot  Name (short name) | starting position | printed batting line`.
- The first line of a slot is the starter, with his position (1–9, or DH). Later lines in the same slot are
  substitutes: leave the position empty; they come in through PH / PR / SUB lines in the plays.
- The short name is used in generated descriptions; without one, the first word of the name is used.
- The batting line lists whatever the sheet prints: PA AB R H RBI BB HBP K SB CS 2B 3B HR SF SH. Every number
  given is checked; leave out what the sheet doesn't show. A player who never batted can have an empty line.
- Starting pitcher: if a team uses a DH, the pitcher is not in the lineup — list him under `pitchers`.

```
pitchers home
Kurzawa Rodriguez Patrich Crichy (Kurzawa) | BF31 H6 K10 BB8 WP2 BK1
Weber Benjamin (Weber) | BF9 H2 K3 BB2 HBP1 BK1
```
The first pitcher listed starts. Checked keys: BF H K BB HBP WP BK.

## Plays

```
plays
T1 | R3 H3 LOB2          # half-inning header: T = top, B = bottom; then the printed R H E LOB
K
1B
3B ; 1-H rbi1
```

One line per plate appearance **or** play between pitches, in order. The batter is not written: the script
follows the batting order. Each line is:

```
CODE [fielders] [E#] ; [runner moves] [rbiN] [ne=O/BBB/R] ["description"]
```
Fielders and the error go **before** the `;`, runner moves **after** it (so `GO 1-3` is pitcher-to-first and
`; 1-3` is a runner going from first to third).

### Plate-appearance codes

| code | meaning | batter goes to |
|---|---|---|
| K, KL | strikeout (KL looking) | out |
| K-PB, K-WP, K-E | strikeout, reached on passed ball / wild pitch / error | 1B |
| BB, IBB, HBP, CI | walk, intentional walk, hit by pitch, catcher's interference | 1B (forced runners move automatically) |
| 1B 2B 3B HR | hits | that base / home |
| GO 6-3 | ground out (fielders) | out |
| FO 8, LO 9, PO 6 | fly out, line out, pop out (fielder) | out |
| FC 3-6 | fielder's choice | 1B (write the runner who is out: `; 1-X`) |
| ROE E6 | reached on error | 1B |
| DP 6-4-3, TP | double / triple play | out (write the other runners out) |
| SF 8, SH 1-3 | sacrifice fly / bunt | out |
| OUT | any other out | out |

`B-2` overrides where the batter ends up (e.g. a single and the batter takes 2nd on the throw: `1B ; B-2`).

### Plays between pitches

`SB`, `CS`, `CS-E` (caught stealing but safe on an error), `PK` (pickoff), `WP`, `PB`, `BK`, `E` (advance on an
error), `DI`, `OA` (advance on the throw), `INT`. They happen during the current batter's plate appearance and
must say who moved: `SB ; 1-2`, `WP ; 3-H 2-3`, `PK 1-4 ; 2-X`, `CS 2-6 ; 1-X`.
On a steal, write the stealing runner's move first (he gets the SB).

### Runner moves

`1-2`, `2-3`, `3-H` (scores), `1-X` (out), and the batter `B-2`. Every runner who moves must be written, except
forced runners on BB / IBB / HBP / CI. A runner who is not mentioned stays where he is. The script stops if two
runners end up on one base, or if a batter reaches first while its runner hasn't moved.

### RBI, errors, descriptions

- `rbi2` — the scorer's RBI count for this plate appearance (the dots on the DBV sheet). No RBI on errors.
- `E6` — the error and the fielder's position; the script finds who played there.
- `ne=OUTS/BASES/RUNS` — what would have happened without the error: outs after the play, the bases as three
  characters (`1_3`, `_23`, `___`, `123`), runs. Default for ROE and K-E: batter out, runners hold. Default for
  CS-E: the runner out. Plays like `SB E2` and `E` have no default — write it: the stolen base alone, e.g.
  `ne=0/_23/0`.
- `"..."` at the end replaces the generated description (use it when the play needs explaining).

### Substitutions and changes

Written on their own line where they happened (before the half-inning header for changes between innings):
- `PH Name` — pinch hitter for the batter due up.
- `PR Name 1` — pinch runner for the runner on that base (creates a PR row).
- `SUB away 2 Miquel Mir Pau 4` — team, batting slot, name, position: a defensive substitution.
- `POS Seegert Steven 3` — a player already in the game moves to another position.
- `P Weber Benjamin` — pitching change (the team is taken from the name).

Positions matter: they decide who is charged with an error, and who goes in the `fielders` column (the fielders
written before the `;`, plus the catcher on PB, K-PB and SB). Write the fielders on outs, caught stealing and
pickoffs whenever the sheet shows them.

## What the check compares

Final score; each half-inning's R, H, E (errors by the fielding team) and LOB; every number in the batting and
pitching lines. `rows` refuses to write anything until all of them match.
