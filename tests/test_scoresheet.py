"""Tests for the scoresheet skill's scripts (skills/scoresheet/scripts). Run: python3 -m unittest discover -s tests -p 'test_*.py'"""
import json, os, re, sys, tempfile, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "skills", "scoresheet", "scripts"))
import scoresheet  # noqa: E402
import upload  # noqa: E402

EXAMPLE = os.path.join(ROOT, "skills", "scoresheet", "references", "example-game.txt")
FIXTURE = os.path.join(ROOT, "tests", "fixtures", "example-game-pbp.json")


def replay(text):
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as f:
        f.write(text)
    try:
        return scoresheet.run(scoresheet.parse(f.name))
    finally:
        os.unlink(f.name)


class ExampleGame(unittest.TestCase):
    def test_replays_and_matches_every_total(self):
        rows, problems, score, *_ = scoresheet.run(scoresheet.parse(EXAMPLE))
        self.assertEqual(problems, [])
        self.assertEqual((score["away"], score["home"]), (7, 10))
        self.assertEqual(len(rows), 90)

    def test_rows_are_the_committed_fixture(self):
        # The dashboard's browser test uses this file: it must be exactly what scoresheet.py writes.
        rows, *_ = scoresheet.run(scoresheet.parse(EXAMPLE))
        with open(FIXTURE, encoding="utf-8") as f:
            self.assertEqual(scoresheet.for_sheet(scoresheet.to_values(rows)), json.load(f))

    def test_a_wrong_total_is_caught(self):
        with open(EXAMPLE, encoding="utf-8") as f:
            text = f.read()
        _, problems, *_ = replay(text.replace("final: 7-10", "final: 7-9"))
        self.assertTrue(any("final score is 7-10" in p for p in problems), problems)


class SheetColumns(unittest.TestCase):
    def test_the_dashboard_reads_only_columns_the_script_writes(self):
        with open(os.path.join(ROOT, "apps-script", "Dashboard.gs"), encoding="utf-8") as f:
            gs = f.read()
        m = re.search(r"const DASH_PBP_COLUMNS = \[([^\]]*)\]", gs)
        wanted = re.findall(r"'([^']+)'", m.group(1))
        self.assertTrue(wanted)
        self.assertEqual([c for c in wanted if c not in scoresheet.COLUMNS], [])

    def test_base_states_go_as_text(self):
        self.assertEqual(scoresheet.for_sheet([["1 2 3", "1 _ 3", 3]]), [["'1 2 3", "1 _ 3", 3]])


class Upload(unittest.TestCase):
    def test_builds_one_request_without_sending(self):
        req = upload.build(EXAMPLE, "checked", "")
        self.assertEqual(req["action"], "scoresheet")
        self.assertEqual(req["game_id"], "2026-04-11- @ FLAMINGOS GAME 2")
        self.assertEqual(req["pbp"]["header"], scoresheet.COLUMNS)
        self.assertEqual(len(req["pbp"]["rows"]), 90)
        self.assertEqual(req["scoresheet"]["final"], "'7-10")  # not a date
        self.assertNotIn("key", req)  # added only when sending, from the environment


if __name__ == "__main__":
    unittest.main()
