"""Turn a game's open questions and notes into pins on grid cells.

pins(notation_text, open_questions_text, rows) -> (items, unplaced)
Each item: {"id", "kind": "question"|"note", "text", "pins": [{"half","col","slot"} | {"half","lineup":slot}]}
"""
import re, unicodedata

from cells import assign


def fold(s):
    s = s.replace("ö", "oe").replace("ä", "ae").replace("ü", "ue").replace("ß", "ss")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return s.replace("oe", "o").replace("ae", "a").replace("ue", "u").replace("z", "s")


def players(notation):
    """[(team 'away'|'home', slot, full name, [match keys])] from the lineup blocks."""
    out, team = [], None
    for line in notation.splitlines():
        line = line.split("#")[0].rstrip()
        m = re.match(r"lineup (away|home)", line)
        if m:
            team = m.group(1)
            continue
        if re.match(r"(pitchers|plays)\b", line):
            team = None if line.startswith("plays") else team
            if line.startswith("plays"):
                break
            continue
        m = re.match(r"(\d)\s+([^|(]+?)\s*(?:\(([^)]+)\))?\s*\|", line)
        if team and m:
            slot, full, short = int(m.group(1)), m.group(2).strip(), m.group(3)
            keys = {fold(short)} if short else set()
            surname = full.split()[0]
            keys.add(fold(surname))
            out.append((team, slot, full, sorted(keys, key=len, reverse=True)))
    return out


HALF = re.compile(r"\b(?:(\d)([TB])(\d)|([TB])([1-9]))\b")


def split_items(text):
    text = (text or "").strip()
    if not text or text.lower() == "see notes":
        return []
    parts = re.split(r"(?:^|\s)(\d{1,2})\)\s", " " + text)
    if len(parts) > 1:
        return [(parts[i], parts[i + 1].strip()) for i in range(1, len(parts) - 1, 2)]
    return [(None, text)]


def note_items(notation):
    for line in notation.splitlines():
        if line.startswith("notes:"):
            t = line[6:].strip()
            # split into sentences, keeping a sentence with its half-inning lead ("T6: ...")
            sents = re.split(r"(?<!\b[A-Z][a-z]\.)(?<!\b[A-Z]\.)(?<=[.)])\s+(?=[A-Z])", t)
            return [s.strip() for s in sents if s.strip()]
    return []


def locate(text, plist, rows, cells):
    """Find pins for one comment."""
    pins = []
    tf = fold(text)
    hits = list(HALF.finditer(text))
    segs = []
    for i, m in enumerate(hits):
        inning = int(m.group(1) or m.group(5))
        half = "top" if (m.group(2) or m.group(4)) == "T" else "bottom"
        # the clause holding the token: from the previous separator to the next one
        a = max([text.rfind(c, 0, m.start()) for c in (";", ",", ". ", " and ", "/", "(")] + [-1]) + 1
        bs = [text.find(c, m.end() + 1) for c in (";", ",", ". ", " and ", "/", ")")]
        b = min([x for x in bs if x >= 0] + [len(text)])
        if i + 1 < len(hits):
            b = min(b, hits[i + 1].start())
        if i > 0:
            a = max(a, hits[i - 1].end())
        segs.append((inning, half, text[a:b], m.group(1) is not None))
    bat_team = {"top": "away", "bottom": "home"}

    def names_in(t, team=None):
        f, found = fold(t), []
        for tm, slot, full, keys in plist:
            if team and tm != team:
                continue
            for k in keys:
                for mm in re.finditer(r"(?<![a-z])" + re.escape(k) + r"(?![a-z])", f):
                    found.append((mm.start(), tm, slot, full))
                    break
        found.sort()
        return found

    for inning, half, seg, is_entry in segs:
        hrows = [r for r in rows if r["half"] == half and int(r["inning"]) == inning]
        if not hrows:
            continue
        pa = [r for r in hrows if str(r["is_pa"]) == "1"]
        target = None
        if is_entry:  # "6T4": substitution entered before the 4th batter of that half
            pass
        for pos, tm, slot, full in names_in(seg, bat_team[half]):
            mine = [r for r in pa if r["batter"] == full]
            if mine:
                target = mine[0]
                break
        if target is None:
            # a batting-team player named but no PA by that exact name (e.g. substitute): use his slot
            nm = names_in(seg, bat_team[half])
            if nm:
                same = [r for r in pa if int(r["lineup_slot"]) == nm[0][2]]
                target = same[0] if same else None
        if target is None and pa:
            p = {"half": half, "col": cells[pa[0]["event_seq"]][1], "slot": None, "inning": inning}
            if p not in pins:
                pins.append(p)
            continue
        if target is not None:
            _, col, slot = cells[target["event_seq"]]
            p = {"half": half, "col": col, "slot": slot, "inning": inning}
            if p not in pins:
                pins.append(p)
    pins = [p for p in pins if p.get("slot") is not None or not any(
        q.get("slot") is not None and q["half"] == p["half"] and q["col"] == p["col"] for q in pins)]
    if not pins:
        for pos, tm, slot, full in names_in(text):
            half = "top" if tm == "away" else "bottom"
            p = {"half": half, "lineup": slot}
            if p not in pins:
                pins.append(p)
            break
    return pins


def build(notation, questions, rows):
    plist = players(notation)
    cells = assign(rows)
    items = []
    for num, t in split_items(questions):
        items.append({"kind": "question", "num": num, "text": t, "pins": locate(t, plist, rows, cells)})
    for t in note_items(notation):
        items.append({"kind": "note", "num": None, "text": t, "pins": locate(t, plist, rows, cells)})
    return items
