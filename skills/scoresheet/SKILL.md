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

## Working through a batch: one subagent per game

Reading a scoresheet takes many page images, and an image stays in the conversation (and is paid for again
on every later step) until the conversation ends. So the session that talks to the user **never looks at a
scoresheet image itself**. It coordinates:

1. Get the PDFs (or photos) into a scratch folder, one folder per game (`g1/`, `g2/`…).
2. Start **one subagent per game** with the Agent tool (general-purpose, in the background, all games of the
   batch at once). Keep the prompt short: point it at `references/subagent.md` (absolute path of this skill's
   folder), give it the game's file(s), its output folder, the game ID if known, and the Rosters names (write
   them to a file once and pass the path). A game is the unit, not a page: the check needs both teams.
3. Each subagent does steps 1–3 below and answers in a few lines: the game file's path, the check's summary
   line, and its numbered questions with what it assumed. Nothing else comes back.
4. The coordinator merges the questions into one list for the user (step 4), applies the answers to the game
   files with small edits (`sed`, Edit), re-runs `check`, and uploads (step 6). To look again at one cell for
   a question, start a subagent for it rather than opening the image here.

Without an Agent tool, do the games one after another and keep image reads to the crops you need: look at a
full page once at most, never twice.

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

Only after the check passes. **Never read rows.json or another generated file into the conversation in order to
type it into a tool call**: a game is 20–35k characters of rows, and typing them out is the most expensive and
slowest thing this skill can do.

1. `python3 scripts/upload.py GAME.txt [--questions Q.txt]` (status becomes "open questions" when a questions file
   is given). It replays the game (refusing if the check fails) and sends the game's Scoresheets row and
   PlayByPlay rows to the sheet script in one request. The script replaces the game's rows in place (inserting or
   deleting rows when the count changed, adding rows when the tab is full), keeps `added_at`, never touches the
   video column, reads the game back, and prints one summary line. Don't read the rows back again yourself.
2. Any "video stamp needs re-stamping" lines it prints: tell the user (event_seq, inning, batter) so they can
   re-stamp those plays in the Video timestamps tool.
3. If it says `PITCHTRACKER_SCRIPT_URL` / `PITCHTRACKER_SCORESHEET_KEY` are not set, or the network refuses
   `script.google.com`, tell the user what is missing (see `references/sheet.md`, "Uploading") and ask before
   falling back to the Sheets connector. The fallback, per game: check the tab has room first (`get_spreadsheet`
   gridProperties.rowCount; `insert_dimension` if not — a failed write has to be typed out again); write the
   Scoresheets row (prefix `final` with `'`) and the PlayByPlay rows to A:AN in one `update_values` each, rows
   produced by `scripts/scoresheet.py rows`; read back only columns A:C; for a corrected game, report video
   stamps that now show "⚠ check" in column AO.

### 7. Refresh the dashboard copy

If the Artifact tools are available, follow `references/sheet.md` ("Refreshing the dashboard"). If not, tell the
user to switch on "Live from the sheet" on the dashboard or ask for a refresh in a session that has them.

## Rebuilding everything

When the notation or the PlayByPlay columns change: read every row of the Scoresheets tab, write each `notation`
to a file (with a script, from a saved `get_values` result — not by retyping), run `check` on all of them, clear
PlayByPlay A2:AN (not the whole tab, so the video formula in AO1 survives), then `upload.py` each game in date
order: each new game goes below the last. Report any game that no longer checks instead of writing it.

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