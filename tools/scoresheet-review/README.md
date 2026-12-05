# Scoresheet review page

The "Scoresheet Review" artifact (https://claude.ai/artifact/RvTVDzGR5zt1KsvQA82r5C) shows each game's
scanned Spielberichtsbogen with Claude's open questions and transcription notes pinned to the cells they are
about, and lets the user type an answer under each question.

Not part of the app: nothing here is served or loaded by PitchTracker.

## Where the data lives

- Page images: the artifact's asset store (`/_blob/<id>`).
- `games/<key>` documents in the artifact database (key = BSM game number, e.g. `10220101-2`):
  `game_id, date, away, home, final, status, bsm_url, video, pages[{img, asset_id, w, h, bats, grid{x[11], y[10]}}],
  items[{id, kind question|note, num, text, pins[{page, x, y, where}]}]`. Pin `x`/`y` are fractions of the page image.
  Only editors can write games. `video` (the game's YouTube link, from the Videos tab) is only used to group the
  dropdown: Skylarks games with a video, then the other Skylarks games, then everyone else.
- `answers/<item id>`: `{text, by, at, game, game_id, question}` written by the page. Read them with
  `ArtifactData list answers`, apply them to the game file as usual (scoresheet skill, step 4), then rebuild that game.
- `answers/<key>-comment`: the free comment on a whole game (the box shown on every game, notes-only ones
  included), same shape as an answer with `question: "General comment on the game"`.
- `approvals/<key>`: `{by, at, game_id}`, written when the user presses "Approve notes" on a game (deleted by Undo).
  The dropdown then says "notes approved" for that game.
- `implemented` on a game doc (YYYY-MM-DD): set by Claude once the approved game's answers and notes have been
  applied, when the user says to implement them. The dropdown then says "all implemented". `build.py` does not write
  it, so set it again after rebuilding a game.

## Adding or refreshing games

Run from a work directory (scripts use relative paths). Needs `BSM_EMAIL` / `BSM_PASSWORD` in the environment.

1. `scoresheets.json`: the Scoresheets tab values (A2:L) from the Google Sheets connector (`get_values`), and
   `videos.json`: the Videos tab values (A1:B), so rebuilt games keep their `video` link.
2. Write each row's `notation` to `games/gNN.txt` (NN = row index) and run the scoresheet skill's
   `scoresheet.py rows games/gNN.txt games/gNN.json` on each.
3. `python3 bsm_fetch.py pdfs <scoresheet_url>.pdf ...`: signs in to BSM and downloads the PDFs.
4. Grids. `python3 grid.py pdfs/*.pdf > grids_v1.json` (orientation + line-based grid), then
   `ROTATIONS=grids_v1.json python3 grid2.py pdfs/*.pdf > grids2.json` (diamond-based grid, usually better).
   Check every page with `python3 pairs.py check.png grids2.json Spiel-<key>-<page> ...` (and the same with
   `grids_v1.json`): the red box must start at inning column 1 / slot 1, and the bottom-right cell must hold the small
   dotted diamond. Pick the right one per page into `grids_final.json`; a page shifted by exactly one cell can be fixed by
   moving all `x` (or `y`) by one cell width. Mark a page with no play grid (a line-up card) as `{"rotate": r, "none": true}`.
   If a page comes out upside down, flip its `rotate` (90 <-> 270, 0 <-> 180).
5. `python3 teams.py`: decides which page each team bats on by comparing filled cells with each team's plate
   appearances (also a check of the grid: expect correlations above 0.5 for the right team).
6. `python3 build.py out [key ...]`: renders upright page images and builds the game docs with pin positions.
7. Upload `out/img/*.jpg` to the artifact as assets, put each `/_blob/` url into the page's `img`, and write the
   docs to `games/<key>` with one `ArtifactData` batch.

Pins: `pins.py` reads the numbered open questions and the `notes:` line. A half-inning token (`T6`, `B4`, `6T4`) plus a
batting-team player named in the same clause pins that player's plate-appearance cell; a token without a player pins the
column; a name without a token pins the player's lineup row; anything else is shown as a note without a pin.
Grid columns follow the scorer's convention: a new column each inning, plus one more when the team bats around (`cells.py`).
