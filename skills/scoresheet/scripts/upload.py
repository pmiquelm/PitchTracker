#!/usr/bin/env python3
"""Write one checked game to the sheet: its Scoresheets row and its PlayByPlay rows, in one request.

  python3 upload.py GAME.txt [--status "open questions"] [--questions FILE] [--dry-run]

The rows go from the game file to the sheet without passing through the conversation, so nothing
is typed out through the Sheets connector. Run it from Bash; it prints a short summary only.

Needs (environment variables of the cloud environment):
  PITCHTRACKER_SCRIPT_URL      the sheet script's web app address (…/exec), as in the app's Settings
  PITCHTRACKER_SCORESHEET_KEY  the sheet's PitchTracker menu → "Scoresheet upload key…"

The sheet script replaces the game's rows in place (inserting or deleting rows when the count
changed), keeps the game's added_at, never touches the video column, reads the game back before
answering, and lists video stamps whose play changed (they show "⚠ check" until re-stamped).

  --status     "checked" (default) or "open questions"
  --questions  a text file with the game's numbered open questions (goes to open_questions)
  --dry-run    check and build the request, print its size, send nothing
"""
import datetime, json, os, sys, urllib.error, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scoresheet  # noqa: E402


def arg(argv, name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default


def build(path, status, questions):
    g = scoresheet.parse(path)
    rows, problems, score, *_ = scoresheet.run(g)
    if problems:
        raise SystemExit("Refusing to upload: the check fails. Run 'scoresheet.py check' first.")
    values = scoresheet.for_sheet(scoresheet.to_values(rows))
    meta = g["meta"]
    today = datetime.date.today().isoformat()
    card = {
        "date": meta.get("date", ""),
        "away": meta.get("away", ""),
        "home": meta.get("home", ""),
        "final": "'" + meta.get("final", f"{score['away']}-{score['home']}"),  # '3-4' is not a date
        "source": meta.get("source", ""),
        "status": status,
        "notation": open(path, encoding="utf-8").read().rstrip("\n"),
        "open_questions": questions,
        "added_at": today,  # the script keeps the first one
        "updated_at": today,
    }
    return {"action": "scoresheet", "game_id": meta["game"], "scoresheet": card,
            "pbp": {"header": values[0], "rows": values[1:]}}


def main(argv):
    if len(argv) < 2 or argv[1].startswith("-"):
        print(__doc__)
        return 2
    status = arg(argv, "--status", "checked")
    if status not in ("checked", "open questions"):
        print('--status is "checked" or "open questions"')
        return 2
    qfile = arg(argv, "--questions")
    questions = open(qfile, encoding="utf-8").read().strip() if qfile else ""
    if questions and status == "checked":
        status = "open questions"
    try:
        body = build(argv[1], status, questions)
    except scoresheet.Fail as e:
        print("CANNOT REPLAY:", e)
        return 1
    if "--dry-run" in argv:
        print(f"{body['game_id']}: {len(body['pbp']['rows'])} rows, status {status}, "
              f"{len(json.dumps(body))} bytes; nothing sent")
        return 0
    url = os.environ.get("PITCHTRACKER_SCRIPT_URL", "").strip()
    key = os.environ.get("PITCHTRACKER_SCORESHEET_KEY", "").strip()
    if not url.startswith("https://script.google.com/") or not key:
        print("Set PITCHTRACKER_SCRIPT_URL (…/exec) and PITCHTRACKER_SCORESHEET_KEY in the environment. "
              "Until then, write with the Sheets connector as in references/sheet.md.")
        return 3
    body["key"] = key
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"),
                                 headers={"Content-Type": "text/plain;charset=utf-8"}, method="POST")
    try:
        # Apps Script answers a POST with a redirect to the result, which urllib follows with a GET.
        with urllib.request.urlopen(req, timeout=120) as r:
            text = r.read().decode("utf-8")
    except urllib.error.URLError as e:
        print("Could not reach the sheet script:", e)
        return 4
    try:
        res = json.loads(text)
    except ValueError:
        print("The sheet script did not answer with JSON (is the address the /exec one?):", text[:200])
        return 4
    if not res.get("ok"):
        print("REFUSED:", res.get("error"))
        return 1
    p, c = res["pbp"], res["scoresheet"]
    print(f"{res['game_id']}: PlayByPlay rows {p['first']}-{p['last']} ({p['rows']} plays"
          + (f", replacing {p['replaced']}" if p["replaced"] else ", new game") + "); "
          f"Scoresheets row {c['row']}" + (" (new)" if c["added"] else "") + "; read back OK.")
    for s in res.get("staleVideo", []):
        print(f"  video stamp needs re-stamping: event_seq {s['event_seq']} was {s['stamped']}, now {s['now'] or 'gone'}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
