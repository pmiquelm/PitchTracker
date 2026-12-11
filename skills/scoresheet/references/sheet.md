# The sheet and the dashboard

## Google Sheet

Spreadsheet ID `19rV_0c2tl4G3lSod1bDIWB1WsCph4lUU9KyzIJ2hLzU`.

### Scoresheets (master)

| column | content |
|---|---|
| game_id | as in the game file |
| date | YYYY-MM-DD |
| away, home | team names |
| final | away-home |
| source | e.g. "DBV Spielberichtsbogen 10220101-2 (2 pages)" |
| status | `checked` or `open questions` |
| notation | the whole game file text |
| open_questions | anything still waiting for the user |
| added_at, updated_at | YYYY-MM-DD |

Read a game back with `get_values` on its `notation` cell and run the check on it before relying on it.

### PlayByPlay (generated)

40 columns, written by `scripts/scoresheet.py rows` in this order:
`game_id, date, event_seq, inning, half, batting_team, fielding_team, pa_seq, lineup_slot, batter, pitcher,
event_code, event_desc, is_pa, is_ab, is_hit, bases, outs_before, runner_1b_before, runner_2b_before,
runner_3b_before, base_state_before, outs_on_play, outs_after, runner_1b_after, runner_2b_after, runner_3b_after,
base_state_after, runs_on_play, rbi, away_score_before, home_score_before, bat_lead_before, error_fielder,
error_position, outs_after_no_error, bases_after_no_error, runs_no_error, fielders, runner`.

- `fielders`: every fielder the play involves, in notation order, comma-separated (`GO 6-3` → shortstop, first
  baseman; `CS 2-6` → catcher, shortstop). The catcher is added on PB, K-PB and SB even though the notation names
  no fielder. Empty on plays with no fielders written (K, BB, hits, WP, BK…). The fielder charged with an error is
  in `error_fielder`, not here.
- `runner`: on SB, CS, CS-E and PK the runner the play is about (the stealer: write his move first); on PR the
  pinch runner. Empty otherwise.

- One row per plate appearance or play between pitches; `event_seq` restarts at 1 in every game.
- Base states are text like `1 _ 3`; the rows file prefixes `1 2 3` with `'` so Sheets doesn't read it as a date.
  Columns V, AB and AK are formatted as text.
- If the tab has fewer than 40 columns, append columns first (`appendDimension`).

### Game IDs

Copy the app's ID when the game is in PlateAppearances (e.g. `2026-04-11- @ FLAMINGOS GAME 2` — note the space
after `@`). The dashboard sorts by the leading date and joins the app's pitches by exact game ID. Games are 7
innings.

## Uploading

`scripts/upload.py` posts `{action: "scoresheet", key, game_id, scoresheet: {column: value}, pbp: {header, rows}}`
to the sheet script (`apps-script/Scoresheet.gs` in the PitchTracker repo, version 15 or later). It needs, in the cloud
environment's settings:

- `PITCHTRACKER_SCRIPT_URL`: the web app's `/exec` address (the same one the app uses).
- `PITCHTRACKER_SCORESHEET_KEY`: the sheet's PitchTracker menu → "Scoresheet upload key…". This key can only write a
  game's Scoresheets row and PlayByPlay rows, not the app's tabs; "Replace scoresheet upload key" stops the old one.
- Network access to `script.google.com` and `script.googleusercontent.com` (the script answers via a redirect).

Columns are matched by header name, and everything is checked before anything is written, so a refused upload
leaves the sheet as it was.

## Refreshing the dashboard

Dashboard artifact: https://claude.ai/artifact/2nDvxzwQFSUud6JfcLpdwm ("PitchTracker Dashboard").
Its dataset `pbp` (in the artifact database collection `datasets`) points to a JSON copy of PlayByPlay:
`{"range": "PlayByPlay", "values": [[header...], [row...], ...]}` — the tab's formatted values, trailing empty cells
removed.

1. Get the tab into a file without retyping it: `get_spreadsheet` with `ranges: ["PlayByPlay"]`,
   `includeGridData: true`, `fields: ["sheets.data.rowData.values.formattedValue"]` (large results are saved to a
   file); convert with a short Python script.
2. Upload it to the artifact as an asset; read `datasets/pbp`; update its `source.url` to the new `/_blob/...` and
   `updated` to `{at: now, by: "Claude"}`, pinned to the version you read.
3. Delete the previous asset only after that update succeeded and nothing else refers to it.

The dashboard's other copies (`pitches`, `pas`) come from the Pitches and PlateAppearances tabs the same way, if
the app data was corrected.
