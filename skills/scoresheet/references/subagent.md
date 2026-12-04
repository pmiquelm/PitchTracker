# One game, read by a subagent

You are reading **one** scoresheet game for the coordinating session, which has the user. Work only in the
output folder you were given. You do not talk to the user and you do not write to the sheet.

1. Read `SKILL.md` steps 1–3 and `references/dbv-scoresheet.md`, `references/notation.md`,
   `references/example-game.txt` in this skill's folder.
2. Render the PDF (`scripts/scoresheet.py render`), look at each page once, then crop and zoom into the play grid
   a few innings at a time, plus the lineup, pitching and totals boxes. Crop to what you need to read: smaller
   crops read better and cost less.
3. Write `game.txt` in the output folder, matching names to the Rosters file you were given.
4. Run `python3 scripts/scoresheet.py check game.txt`. Treat a mismatch as a clue and re-read those cells; keep
   going until it passes, assuming the likeliest reading only where re-reading cannot settle it.
5. Answer with only this, no transcription and no file contents:

```
FILE: <absolute path of game.txt>
CHECK: <the check's first line>, OK
QUESTIONS:
1. <half-inning>, <batter>: written "<what you see>"; assumed <what the file has>.
```

`QUESTIONS: none` when there are none. If the check cannot be made to pass, say `CHECK: FAILS` with its
mismatch lines and your best explanation.
