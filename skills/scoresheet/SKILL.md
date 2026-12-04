---
name: scoresheet
description: Transcribe baseball scoresheets (DBV "Spielberichtsbogen" PDFs or photos) into checked play-by-play for the PitchTracker Google Sheet and dashboard. Use this whenever the user uploads or mentions scoresheets, Spielberichtsbogen, box scores or game sheets to add, asks to "add these games", wants a game's play-by-play corrected, wants PlayByPlay rebuilt from the Scoresheets tab, or answers questions about a scoresheet transcription — even if they don't say "skill" or "play-by-play".
---

# Scoresheet → play-by-play

The user scores baseball games on the paper DBV form and keeps the data in a Google Sheet that also receives
pitch data from the PitchTracker app. This skill turns each scoresheet into a short, checked **game file** and,
from it, the rows of the sheet's PlayByPlay tab. The dashboard computes run expectancy, win probability and
leverage from those rows, so a wrong out or a misplaced runner quietly corrupts every number after it. That is
why every game is replayed and checked against the totals printed on the scoresheet before anything is written.

## Where things live

- Google Sheet `19rV_0c2tl4G3lSod1bDIWB1WsCph4lUU9KyzIJ2hLzU` (Google Sheets connector).
  - **Scoresheets** tab — the master copy: one row per game, the whole game file in the `notation` column.
  - **PlayByPlay** tab — generated from Scoresheets by `scripts/scoresheet.py`. Never hand-edit it; fix the game file and regenerate.
    It has a 41st column, `video` (AO), added by the sheet's Video timestamps tool: one formula in AO1. Write only
    columns A:AN. Never write, clear or delete column AO — the formula fills the whole column, and losing it loses
    every video link. Video times live in the **VideoTimes** tab, keyed by game_id + event_seq.
  - **Rosters** tab — the official spelling of every player ("Last First"). Use these names.
  - **Pitches**, **PlateAppearances** — written by the app. Read them only to cross-check (see below).
- Dashboard: the user's "PitchTracker Dashboard" artifact keeps a copy of PlayByPlay (dataset `pbp`).

Details of columns, game IDs and the dashboard refresh: `references/sheet.md`.

## Workflow

### 1. Render and read

For each PDF: `python3 scripts/scoresheet.py render SHEET.pdf OUTDIR --rotate 90` (the DBV form is printed
landscape, so the pages usually need rotating; check one page first). Look at each page, then crop and zoom into
the play grid a few innings at a time — handwriting in the small cells is unreadable at full-page size. Read
`references/dbv-scoresheet.md` before the first sheet: it explains the form's layout and how this scorer writes
advances, steals, RBIs, outs and substitutions.

Page 1 is usually the home team batting, page 2 the visitors — check the "Gast/Heim" box at the top.

### 2. Write the game file

Write one game file per game, following `references/notation.md` exactly (`references/example-game.txt` is a
complete, checked game). Put into it, from the scoresheet:
- both lineups with positions, every substitute, and the batting line printed for each player (PA AB R H RBI …);
- both teams' pitchers with their printed lines (BF H K BB HBP WP BK);
- for every half-inning the printed R / H / E / LOB box, then every plate appearance and every play between
  pitches (steals, wild pitches, balks, pickoffs…) in order, with substitutions where they happened;
- the final score.

Names: match each name on the sheet to the Rosters tab (scoresheet spellings are often off — "Gronowski" is
Granowski Henri, "Mannet" is Mannel Julius). If a first name is ambiguous (two Tochatscheks), ask.

### 3. Check

`python3 scripts/scoresheet.py check GAME.txt`. It replays the game (bases, outs, score, who is batting) and compares
every computed total with the printed ones. Treat a mismatch as a clue, not as something to make go away:
re-read the cells of that inning or player. Common causes: a runner advance you missed (`x7` marks), an out
number misread, a substitution in the wrong place, a dot (RBI) not counted. Only when re-reading cannot settle it
does it become a question for the user. Never edit the printed totals to force a match unless the user has
agreed to a correction — then note it in the file's `notes:` line.

### 4. Ask

Collect everything you could not read or settle into **one list per batch**, numbered, each item saying the game,
the half-inning, the batter, what is written and what you assumed. Keep the assumption in the file so the game
still checks. The user knows the games well and answers tersely ("correct", "should be x2", "it's Levin"); apply
each answer, re-run the check, and mention any knock-on change (e.g. a hit becoming an error changes team hits).

### 5. Cross-check with the app (when the game is in the app)

If PlateAppearances has rows with the same game ID, compare plate appearance by plate appearance within each
half-inning: batter, result, outs. Report differences in a short table with which source is probably right. Do not
change the app's tabs unless the user asks (they may have reasons — e.g. an umpire's miscount). The dashboard links
each scoresheet plate appearance to the app's pitches in that order, so the game IDs must match exactly.

### 6. Write to the sheet

Only after the check passes:
1. `python3 scripts/scoresheet.py rows GAME.txt rows.json` (it refuses if the check fails).
2. Scoresheets tab: add (or replace) the game's row — `game_id, date, away, home, final, source, status ("checked"
   or "open questions"), notation (the whole game file), open_questions, added_at, updated_at`.
3. PlayByPlay tab: replace the game's rows. New game → write below the last row. Existing game → its rows are
   contiguous: overwrite them, deleting or inserting rows first if the count changed. Write with `update_values`
   to columns A:AN only (values from rows.json, header row excluded — the header is already there).
4. Read the game's rows back and compare with rows.json before moving on. A wrong write is silent otherwise.
5. If a corrected game file inserted or removed plays, the game's event_seq numbers shifted, so video stamps keyed
   by the old numbers may now point at the wrong play. Read column AO for the game's rows and tell the user which
   stamped events now show "⚠ check" (event_seq, inning, batter) so they can re-stamp them.

### 7. Refresh the dashboard copy

If the Artifact tools are available, follow `references/sheet.md` ("Refreshing the dashboard"). If not, tell the
user to switch on "Live from the sheet" on the dashboard or ask for a refresh in a session that has them.

## Rebuilding everything

When the notation or the PlayByPlay columns change: read every row of the Scoresheets tab, write each `notation`
to a file, run `check` and `rows` on all of them, and rewrite PlayByPlay from scratch (header + all games in date
order). Clear A2:AN, not the whole tab, so the video formula in AO1 survives. Report any game that no longer checks instead of writing it.

## Conventions agreed with the user

- Errors are charged to the fielder. Each error play records the fielder and what would have happened without the
  error (default: batter out, runners hold; for an error on a steal, write `ne=` with the steal alone). The dashboard
  credits batter and pitcher with that clean play and charges the rest to the fielder.
- Every play records the fielders involved (`fielders` column, from the notation before the `;`, plus the catcher
  on PB, K-PB and SB) and, on SB / CS / CS-E / PK, the runner it is about (`runner`). The dashboard uses them to
  credit runners and charge catchers, so write the fielders on outs, caught stealing and pickoffs whenever the
  sheet shows them, and write a stealer's move first.
- Follow the official scorer's call (e.g. an HBP stays an HBP even if the app logged a strikeout because the umpire
  lost the count) unless the user decides otherwise.
- Games are 7 innings.
- Game IDs use the app's format: `YYYY-MM-DD- @ OPPONENT GAME n` for road games, as in the app; ask for the ID of
  a game that isn't in the app if the pattern isn't obvious.