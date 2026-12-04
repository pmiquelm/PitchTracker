#!/usr/bin/env python3
"""Scoresheet notation -> checked play-by-play.

  python3 scoresheet.py check GAME.txt          replay the game and compare it with the totals written in the file
  python3 scoresheet.py rows GAME.txt OUT.json  write the PlayByPlay rows (header + one row per play) as JSON values
  python3 scoresheet.py render SHEET.pdf OUTDIR [--rotate 90] [--dpi 300]   render the pages to PNG

Standard library only. The notation is described in reference/notation.md.
"""
import json, os, re, shutil, subprocess, sys

COLUMNS = ["game_id", "date", "event_seq", "inning", "half", "batting_team", "fielding_team", "pa_seq", "lineup_slot",
           "batter", "pitcher", "event_code", "event_desc", "is_pa", "is_ab", "is_hit", "bases", "outs_before",
           "runner_1b_before", "runner_2b_before", "runner_3b_before", "base_state_before", "outs_on_play", "outs_after",
           "runner_1b_after", "runner_2b_after", "runner_3b_after", "base_state_after", "runs_on_play", "rbi",
           "away_score_before", "home_score_before", "bat_lead_before",
           "error_fielder", "error_position", "outs_after_no_error", "bases_after_no_error", "runs_no_error", "fielders", "runner"]
# Plays where the catcher is involved even though the notation names no fielder.
CATCHER_PLAYS = {"PB", "K-PB", "SB"}
# Plays about one runner: the runner column names him (the stealer, the runner caught or picked off, the pinch runner).
RUNNER_PLAYS = {"SB", "CS", "CS-E", "PK"}

# Plate-appearance results: (batter's default destination, is_ab, bases for a hit, label)
PA = {
    "K": ("X", 1, 0, "Strikeout"), "KL": ("X", 1, 0, "Strikeout looking"),
    "K-PB": ("1", 1, 0, "Strikeout, reached on passed ball"), "K-WP": ("1", 1, 0, "Strikeout, reached on wild pitch"),
    "K-E": ("1", 1, 0, "Strikeout, reached on error"),
    "BB": ("1", 0, 0, "Walk"), "IBB": ("1", 0, 0, "Intentional walk"), "HBP": ("1", 0, 0, "Hit by pitch"),
    "CI": ("1", 0, 0, "Catcher's interference"),
    "1B": ("1", 1, 1, "Single"), "2B": ("2", 1, 2, "Double"), "3B": ("3", 1, 3, "Triple"), "HR": ("H", 1, 4, "Home run"),
    "GO": ("X", 1, 0, "Ground out"), "FO": ("X", 1, 0, "Fly out"), "LO": ("X", 1, 0, "Line out"),
    "PO": ("X", 1, 0, "Pop out"), "FC": ("1", 1, 0, "Fielder's choice"), "ROE": ("1", 1, 0, "Reached on error"),
    "DP": ("X", 1, 0, "Double play"), "TP": ("X", 1, 0, "Triple play"),
    "SF": ("X", 0, 0, "Sacrifice fly"), "SH": ("X", 0, 0, "Sacrifice bunt"), "OUT": ("X", 1, 0, "Out"),
}
FORCED = {"BB", "IBB", "HBP", "CI"}           # runners move up only when forced
HIT = {"1B", "2B", "3B", "HR"}
# Plays between pitches (no plate appearance ends): label
NONPA = {"SB": "Stolen base", "CS": "Caught stealing", "CS-E": "Caught stealing, safe on error", "PK": "Picked off",
         "WP": "Wild pitch", "PB": "Passed ball", "BK": "Balk", "E": "Advance on error", "DI": "Defensive indifference",
         "OA": "Advance on the throw", "INT": "Runner out (interference)"}
POSNAME = {"1": "P", "2": "C", "3": "1B", "4": "2B", "5": "3B", "6": "SS", "7": "LF", "8": "CF", "9": "RF", "DH": "DH"}
BASEWORD = {1: "1B", 2: "2B", 3: "3B"}


class Fail(Exception):
    pass


def bs(r):
    return " ".join(str(i) if r[i] else "_" for i in (1, 2, 3))


def parse_stats(text):
    out = {}
    for m in re.finditer(r"\b([A-Z]+)(-?\d+)\b", text or ""):
        out[m.group(1)] = int(m.group(2))
    return out


class Player:
    def __init__(self, name, short=None):
        self.name = name.strip()
        self.short = (short or self.name.split()[0]).strip()


def parse(path):
    g = {"meta": {}, "lineup": {"away": {}, "home": {}}, "people": {}, "pos": {"away": {}, "home": {}},
         "expect_bat": {}, "expect_pit": {}, "pitchers": {"away": [], "home": []}, "halves": []}
    section = None
    cur = None
    for n, raw in enumerate(open(path, encoding="utf-8"), 1):
        # '#' starts a comment, except inside a "quoted description"
        parts = raw.rstrip("\n").split('"')
        for i in range(0, len(parts), 2):
            if "#" in parts[i]:
                parts = parts[:i] + [parts[i].split("#", 1)[0]]
                break
        line = '"'.join(parts).rstrip()
        if not line.strip():
            continue
        s = line.strip()
        m = re.match(r"^(lineup|pitchers)\s+(away|home)$", s)
        if m:
            section, team = m.group(1), m.group(2)
            continue
        if s == "plays":
            section = "plays"
            continue
        if section is None:
            k, _, v = s.partition(":")
            g["meta"][k.strip()] = v.strip()
            continue
        try:
            if section == "lineup":
                m = re.match(r"^(\d)\s+(.+)$", s)
                if not m:
                    raise Fail("lineup lines look like: 1 Name (short) | position | PA5 AB4 ...")
                slot = int(m.group(1))
                parts = [p.strip() for p in m.group(2).split("|")]
                nm = re.match(r"^(.*?)(?:\s*\(([^)]+)\))?$", parts[0])
                p = Player(nm.group(1), nm.group(2))
                g["people"][p.name] = (team, p)
                g["lineup"][team].setdefault(slot, []).append(p.name)
                if len(g["lineup"][team][slot]) == 1:
                    pos = parts[1] if len(parts) > 1 else ""
                    if pos:
                        g["pos"][team][pos] = p.name
                if len(parts) > 2 and parts[2]:
                    g["expect_bat"][p.name] = parse_stats(parts[2])
                elif len(parts) == 2 and re.search(r"\bPA\d", parts[1]):
                    g["expect_bat"][p.name] = parse_stats(parts[1])
            elif section == "pitchers":
                parts = [p.strip() for p in s.split("|")]
                nm = re.match(r"^(.*?)(?:\s*\(([^)]+)\))?$", parts[0])
                p = Player(nm.group(1), nm.group(2))
                if p.name not in g["people"]:
                    g["people"][p.name] = (team, p)
                g["pitchers"][team].append(p.name)
                if len(parts) > 1:
                    g["expect_pit"][p.name] = parse_stats(parts[1])
            else:
                m = re.match(r"^([TB])(\d+)\b\s*(?:\|\s*(.*))?$", s)
                if m:
                    cur = {"half": "top" if m.group(1) == "T" else "bottom", "inning": int(m.group(2)),
                           "expect": parse_stats(m.group(3)), "lines": [], "line_no": n}
                    g["halves"].append(cur)
                    continue
                if cur is None:
                    raise Fail("a play before the first half-inning header (T1, B1, ...)")
                cur["lines"].append((n, s))
        except Fail as e:
            raise Fail(f"line {n}: {e}")
    for k in ("game", "away", "home"):
        if not g["meta"].get(k):
            raise Fail(f"missing '{k}:' at the top")
    return g


def run(g):
    meta = g["meta"]
    away, home = meta["away"], meta["home"]
    teams = {"away": away, "home": home}
    gid, date = meta["game"], meta.get("date", "")
    people = g["people"]
    sh = lambda name: people[name][1].short if name in people else name.split()[0]
    slot_of = {"away": {}, "home": {}}
    current = {"away": {}, "home": {}}
    for t in ("away", "home"):
        for slot, names in g["lineup"][t].items():
            current[t][slot] = names[0]
            slot_of[t][names[0]] = slot
        if set(current[t]) != set(range(1, 10)):
            raise Fail(f"lineup {t}: need slots 1-9, have {sorted(current[t])}")
    pos = {t: dict(g["pos"][t]) for t in ("away", "home")}
    pitcher = {t: (g["pitchers"][t][0] if g["pitchers"][t] else pos[t].get("1")) for t in ("away", "home")}
    if not pitcher["away"] or not pitcher["home"]:
        raise Fail("each team needs a starting pitcher (first name under 'pitchers away/home', or position 1 in the lineup)")
    nxt = {"away": 1, "home": 1}
    score = {"away": 0, "home": 0}
    rows, seq, pa = [], 0, 0
    bat = {}
    pit = {}
    halves_out = []
    problems = []

    def stat(d, name, k, v=1):
        d.setdefault(name, {}).setdefault(k, 0)
        d[name][k] += v

    for H in g["halves"]:
        bt = "away" if H["half"] == "top" else "home"
        ft = "home" if bt == "away" else "away"
        inn = H["inning"]
        r = {1: None, 2: None, 3: None}
        outs = 0
        h_runs = h_hits = h_err = 0
        pending_note = []
        done = False
        for (ln, s) in H["lines"]:
            if done and s.split()[0] not in ("SUB", "POS", "P"):
                raise Fail(f"line {ln} ({s}): a play after the third out of {H['half']} {inn}")
            try:
                desc_override = None
                mq = re.search(r'"(.*)"\s*$', s)
                if mq:
                    desc_override = mq.group(1)
                    s = s[:mq.start()].strip()
                head = s.split()[0]
                # ---- substitutions and changes ----
                if head == "P":
                    name = s[1:].strip()
                    t = people[name][0] if name in people else ft
                    if name not in people:
                        people[name] = (t, Player(name))
                    pitcher[t] = name
                    pos[t] = {k: v for k, v in pos[t].items() if v != name}
                    pos[t]["1"] = name
                    continue
                if head == "PH":
                    name = s[2:].strip()
                    slot = nxt[bt]
                    old = current[bt][slot]
                    current[bt][slot] = name
                    slot_of[bt][name] = slot
                    if name not in people:
                        people[name] = (bt, Player(name))
                    pending_note.append(f"PH {sh(name)} for {sh(old)}")
                    continue
                if head == "PR":
                    m = re.match(r"^PR\s+(.+?)\s+([123])$", s)
                    if not m:
                        raise Fail("PR lines look like: PR Name 1   (the base the runner is on)")
                    name, b = m.group(1), int(m.group(2))
                    old = r[b]
                    if not old:
                        raise Fail(f"PR: nobody on {BASEWORD[b]}")
                    slot = slot_of[bt][old]
                    current[bt][slot] = name
                    slot_of[bt][name] = slot
                    pr_before = dict(r)
                    r[b] = name
                    if name not in people:
                        people[name] = (bt, Player(name))
                    seq += 1
                    rows.append(dict(game_id=gid, date=date, event_seq=seq, inning=inn, half=H["half"],
                                     batting_team=teams[bt], fielding_team=teams[ft], pa_seq="", lineup_slot=nxt[bt],
                                     batter=current[bt][nxt[bt]], pitcher=pitcher[ft], event_code="PR",
                                     event_desc=desc_override or f"{sh(name)} pinch-runs for {sh(old)}",
                                     is_pa=0, is_ab=0, is_hit=0, bases=0, outs_before=outs,
                                     before=pr_before, r_after=dict(r), outs_on_play=0, outs_after=outs, runs=0, rbi=0,
                                     a=score["away"], h=score["home"], err=None, fielders="", runner=name))
                    continue
                if head == "SUB":
                    m = re.match(r"^SUB\s+(away|home)\s+(\d)\s+(.+?)\s+(\S+)$", s)
                    if not m:
                        raise Fail("SUB lines look like: SUB away 2 Name 4   (team, batting slot, name, position)")
                    t, slot, name, p = m.group(1), int(m.group(2)), m.group(3), m.group(4)
                    current[t][slot] = name
                    slot_of[t][name] = slot
                    if name not in people:
                        people[name] = (t, Player(name))
                    pos[t] = {k: v for k, v in pos[t].items() if v != name}
                    pos[t][p] = name
                    if p == "1":
                        pitcher[t] = name
                    continue
                if head == "POS":
                    m = re.match(r"^POS\s+(.+?)\s+(\S+)$", s)
                    if not m:
                        raise Fail("POS lines look like: POS Name 5")
                    name, p = m.group(1), m.group(2)
                    t = people.get(name, (None,))[0]
                    if t is None:
                        raise Fail(f"POS: unknown player {name}")
                    pos[t] = {k: v for k, v in pos[t].items() if v != name}
                    pos[t][p] = name
                    if p == "1":
                        pitcher[t] = name
                    continue

                # ---- a play ----
                segs = [x.strip() for x in s.split(";")]
                toks = segs[0].split()
                code = toks[0]
                # before the ';' come the fielders (5-3, 8, E6); after it the runners (1-3, 2-H, B-2)
                rest = [(0, t) for t in toks[1:]] + [(1, t) for t in " ".join(segs[1:]).split()]
                is_pa = code in PA
                if not is_pa and code not in NONPA:
                    raise Fail(f"unknown code {code}")
                fielders, moves, rbi, err_pos, ne = None, [], 0, None, None
                for part, tk in rest:
                    if part == 1 and re.fullmatch(r"[B123]-[123HX]", tk):
                        moves.append((tk[0], tk[2]))
                    elif re.fullmatch(r"rbi\d", tk):
                        rbi = int(tk[3:])
                    elif re.fullmatch(r"E[1-9]", tk):
                        err_pos = tk[1]
                    elif re.fullmatch(r"ne=\d/[1_]?[2_]?[3_]?/\d", tk) or re.fullmatch(r"ne=\d/[_123 ]{3}/\d", tk):
                        o_, b_, r_ = tk[3:].split("/")
                        ne = (int(o_), b_, int(r_))
                    elif part == 0 and (re.fullmatch(r"[1-9](-[1-9])*", tk) or re.fullmatch(r"F[1-9]", tk)):
                        fielders = tk.lstrip("F")
                    else:
                        raise Fail(f"cannot read '{tk}'")
                batter = current[bt][nxt[bt]]
                before = dict(r)
                ob = outs
                new = dict(r)
                runs = 0
                oop = 0
                scored, moved, outs_list = [], [], []
                bdest = None
                if is_pa:
                    bdest = PA[code][0]
                    for f, t in moves:
                        if f == "B":
                            bdest = t
                    if code in FORCED:
                        # forced advances unless written out
                        written = {f for f, _ in moves}
                        if r[1] and "1" not in written:
                            if r[2] and "2" not in written:
                                if r[3] and "3" not in written:
                                    moves.append(("3", "H"))
                                moves.append(("2", "3"))
                            moves.append(("1", "2"))
                written = {f for f, _ in moves if f != "B"}
                for f, t in moves:
                    if f == "B":
                        continue
                    name = r[int(f)]
                    if not name:
                        raise Fail(f"no runner on {BASEWORD[int(f)]} to move ({f}-{t}); bases are {bs(r)}")
                    new[int(f)] = None
                for f, t in moves:
                    if f == "B":
                        continue
                    name = r[int(f)]
                    if t == "H":
                        runs += 1
                        scored.append(name)
                        stat(bat, name, "R")
                    elif t == "X":
                        oop += 1
                        outs_list.append(name)
                    else:
                        if new[int(t)]:
                            raise Fail(f"two runners on {BASEWORD[int(t)]} after this play (bases before {bs(r)})")
                        new[int(t)] = name
                        moved.append((name, int(t)))
                if is_pa:
                    if bdest == "X":
                        oop += 1
                    elif bdest == "H":
                        runs += 1
                        scored.append(batter)
                        stat(bat, batter, "R")
                    else:
                        if new[int(bdest)]:
                            raise Fail(f"batter to {BASEWORD[int(bdest)]} but it is occupied (bases before {bs(r)})")
                        new[int(bdest)] = batter
                # runners left where they were: fine, but warn when a hit or out leaves a runner forced to stay
                if is_pa and bdest == "1" and r[1] and "1" not in written:
                    raise Fail(f"batter reaches 1B but the runner on 1B ({sh(r[1])}) has no move")
                r = new
                outs = ob + oop
                if outs > 3:
                    raise Fail(f"{outs} outs")
                # error and its 'no error' version
                err = None
                if err_pos or code in ("ROE", "CS-E", "E", "K-E"):
                    if not err_pos:
                        raise Fail(f"{code} needs the fielder, e.g. E6")
                    fielder = pos[ft].get(err_pos)
                    if not fielder:
                        raise Fail(f"nobody at position {err_pos} for {teams[ft]}; add a SUB/POS line")
                    if ne is None:
                        if is_pa:      # batter out, runners hold
                            ne = (ob + 1, bs(before).replace(" ", ""), 0)
                        elif code == "CS-E":
                            nb = dict(before)
                            for f, t in moves:
                                if f != "B":
                                    nb[int(f)] = None
                            ne = (ob + 1, bs(nb).replace(" ", ""), 0)
                        else:
                            raise Fail("say what would have happened without the error: ne=OUTS/BASES/RUNS, e.g. ne=1/_23/0")
                    o_, b_, r_ = ne
                    b_ = b_.replace(" ", "")
                    if len(b_) != 3:
                        raise Fail("ne bases are three characters, e.g. 1_3 or ___")
                    err = (fielder, int(err_pos), o_, " ".join(b_), r_)
                    h_err += 1
                    stat(bat, "__fielding__" + teams[ft], "E")
                lead = None   # the runner the event is about (steals, pickoffs)
                if not is_pa:
                    for f, t in moves:
                        if f != "B" and before[int(f)]:
                            lead = (before[int(f)], int(f), t)
                            break
                # every fielder the play involves, in notation order (the error itself is in error_fielder)
                fl = []
                for p_ in (fielders.split("-") if fielders else []):
                    nm_ = pitcher[ft] if p_ == "1" else pos[ft].get(p_)
                    if not nm_:
                        raise Fail(f"nobody at position {p_} for {teams[ft]}; add a SUB/POS line")
                    if nm_ not in fl:
                        fl.append(nm_)
                if code in CATCHER_PLAYS:
                    c_ = pos[ft].get("2")
                    if not c_:
                        raise Fail(f"nobody catching for {teams[ft]}; add a SUB/POS line")
                    if c_ not in fl:
                        fl.insert(0, c_)
                # description
                if desc_override:
                    desc = desc_override
                else:
                    def names(xs):
                        xs = [sh(x) for x in xs]
                        return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + " and " + xs[-1]
                    if code == "SB" and lead:
                        label = f"{sh(lead[0])} steals {BASEWORD.get(lead[1] + 1, 'home')}"
                    elif code in ("CS", "CS-E") and lead:
                        label = f"{sh(lead[0])} caught stealing {BASEWORD.get(lead[1] + 1, 'home')}"
                    elif code == "PK" and lead:
                        label = f"{sh(lead[0])} picked off {BASEWORD[lead[1]]}"
                    else:
                        label = PA[code][3] if is_pa else NONPA[code]
                    if fielders:
                        sep = ", " if code in NONPA else " "
                        label += sep + (("F" + fielders) if code in ("FO", "LO", "PO", "SF") and "-" not in fielders else fielders)
                    if err:
                        label += f", safe on E{err[1]} ({sh(err[0])})" if code == "CS-E" else f" (E{err[1]} {sh(err[0])})"
                    bits = []
                    if scored:
                        bits.append(names(scored) + (" scores" if len(scored) == 1 else " score"))
                    for name, b in moved:
                        if (is_pa and name == batter) or (lead and name == lead[0] and code in ("SB", "CS-E") and b == lead[1] + 1):
                            continue
                        bits.append(f"{sh(name)} to {BASEWORD[b]}")
                    for name in outs_list:
                        if lead and name == lead[0] and code in ("CS", "PK"):
                            continue
                        f = [int(f) for f, t in moves if f != "B" and before[int(f)] == name][0]
                        at = f" at {BASEWORD.get(f + 1, 'home')}" if code in ("FC", "DP", "TP") else ""
                        bits.append(f"{sh(name)} out{at}")
                    desc = label.strip() + ("; " + ", ".join(bits) if bits else "")
                    if pending_note:
                        desc += " (" + "; ".join(pending_note) + ")"
                pending_note = []
                info = PA.get(code, ("", 0, 0, ""))
                is_hit = 1 if code in HIT else 0
                if is_pa:
                    pa += 1
                h_runs += runs
                h_hits += is_hit
                seq += 1
                rows.append(dict(game_id=gid, date=date, event_seq=seq, inning=inn, half=H["half"],
                                 batting_team=teams[bt], fielding_team=teams[ft], pa_seq=pa if is_pa else "",
                                 lineup_slot=nxt[bt], batter=batter, pitcher=pitcher[ft], event_code=code, event_desc=desc,
                                 is_pa=int(is_pa), is_ab=info[1] if is_pa else 0, is_hit=is_hit, bases=info[2] if is_pa else 0,
                                 outs_before=ob, before=before, r_after=dict(r), outs_on_play=oop, outs_after=outs,
                                 runs=runs, rbi=rbi, a=score["away"], h=score["home"], err=err, fielders=", ".join(fl),
                                 runner=(lead[0] if code in RUNNER_PLAYS and lead else "")))
                score[bt] += runs
                # stats
                pp = pitcher[ft]
                if is_pa:
                    stat(bat, batter, "PA")
                    if info[1]:
                        stat(bat, batter, "AB")
                    if is_hit:
                        stat(bat, batter, "H")
                        stat(pit, pp, "H")
                        if code != "1B":
                            stat(bat, batter, {"2B": "2B", "3B": "3B", "HR": "HR"}[code])
                    if rbi:
                        stat(bat, batter, "RBI", rbi)
                    if code in ("BB", "IBB"):
                        stat(bat, batter, "BB"); stat(pit, pp, "BB")
                    if code == "HBP":
                        stat(bat, batter, "HBP"); stat(pit, pp, "HBP")
                    if code.startswith("K"):
                        stat(bat, batter, "K"); stat(pit, pp, "K")
                    if code == "SF":
                        stat(bat, batter, "SF")
                    if code == "SH":
                        stat(bat, batter, "SH")
                    stat(pit, pp, "BF")
                    nxt[bt] = nxt[bt] % 9 + 1
                if code == "SB":
                    for f, t in moves:
                        if f != "B" and t not in ("X",):
                            stat(bat, before[int(f)], "SB")
                            break
                if code in ("CS", "CS-E"):
                    for f, t in moves:
                        if f != "B":
                            stat(bat, before[int(f)], "CS")
                            break
                if code == "WP":
                    stat(pit, pp, "WP")
                if code == "BK":
                    stat(pit, pp, "BK")
                stat(pit, pp, "R", runs)
                if outs == 3:
                    done = True
            except Fail as e:
                raise Fail(f"line {ln} ({s}): {e}")
        if outs != 3 and not (H is g["halves"][-1]):
            problems.append(f"{H['half']} {inn}: ended with {outs} outs")
        lob = sum(1 for v in r.values() if v) if outs == 3 or H is g["halves"][-1] else 0
        got = {"R": h_runs, "H": h_hits, "E": h_err, "LOB": lob}
        for k, v in H["expect"].items():
            if k in got and got[k] != v:
                problems.append(f"{'T' if H['half'] == 'top' else 'B'}{inn}: {k} is {got[k]}, the sheet says {v}")
        halves_out.append((H, got))
        # lines after the third out are a mistake
        used = [ln for ln, s in H["lines"]]
    for name, exp in g["expect_bat"].items():
        got = bat.get(name, {})
        for k, v in exp.items():
            if got.get(k, 0) != v:
                problems.append(f"{name}: {k} is {got.get(k, 0)}, the sheet says {v}")
    for name, exp in g["expect_pit"].items():
        got = pit.get(name, {})
        for k, v in exp.items():
            if got.get(k, 0) != v:
                problems.append(f"pitcher {name}: {k} is {got.get(k, 0)}, the sheet says {v}")
    fin = meta.get("final")
    if fin:
        a_, h_ = [int(x) for x in fin.split("-")]
        if (a_, h_) != (score["away"], score["home"]):
            problems.append(f"final score is {score['away']}-{score['home']}, the sheet says {fin}")
    return rows, problems, score, halves_out, bat, pit


def to_values(rows):
    out = [COLUMNS]
    for x in rows:
        b, a = x["before"], x["r_after"]
        e = x["err"]
        lead = (x["a"] - x["h"]) if x["half"] == "top" else (x["h"] - x["a"])
        out.append([x["game_id"], x["date"], x["event_seq"], x["inning"], x["half"], x["batting_team"], x["fielding_team"],
                    x["pa_seq"], x["lineup_slot"], x["batter"], x["pitcher"], x["event_code"], x["event_desc"], x["is_pa"],
                    x["is_ab"], x["is_hit"], x["bases"], x["outs_before"], b[1] or "", b[2] or "", b[3] or "", bs(b),
                    x["outs_on_play"], x["outs_after"], a[1] or "", a[2] or "", a[3] or "", bs(a), x["runs"], x["rbi"],
                    x["a"], x["h"], lead] + ([e[0], e[1], e[2], e[3], e[4]] if e else ["", "", "", "", ""]) + [x["fielders"], x["runner"]])
    return out


def for_sheet(values):
    """'1 2 3' would be read as a date by Google Sheets: send it as text."""
    return [[("'" + v) if v == "1 2 3" else v for v in row] for row in values]


def render(pdf, outdir, rotate=0, dpi=300):
    os.makedirs(outdir, exist_ok=True)
    if shutil.which("pdftoppm"):
        subprocess.run(["pdftoppm", "-r", str(dpi), "-png", pdf, os.path.join(outdir, "page")], check=True)
    else:
        import fitz  # PyMuPDF
        doc = fitz.open(pdf)
        for i, page in enumerate(doc, 1):
            page.get_pixmap(dpi=dpi).save(os.path.join(outdir, f"page-{i}.png"))
    files = sorted(f for f in os.listdir(outdir) if f.startswith("page") and f.endswith(".png"))
    if rotate:
        from PIL import Image
        for f in files:
            p = os.path.join(outdir, f)
            Image.open(p).rotate(rotate, expand=True).save(p)
    return [os.path.join(outdir, f) for f in files]


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    cmd, path = argv[1], argv[2]
    if cmd == "render":
        rot = int(argv[argv.index("--rotate") + 1]) if "--rotate" in argv else 0
        dpi = int(argv[argv.index("--dpi") + 1]) if "--dpi" in argv else 300
        for f in render(path, argv[3], rot, dpi):
            print(f)
        return 0
    try:
        g = parse(path)
        rows, problems, score, halves, bat, pit = run(g)
    except Fail as e:
        print("CANNOT REPLAY:", e)
        return 1
    if cmd == "check":
        print(f"{g['meta']['game']}: {g['meta']['away']} {score['away']}, {g['meta']['home']} {score['home']}; "
              f"{len(rows)} plays, {sum(1 for x in rows if x['is_pa'])} plate appearances")
        for H, got in halves:
            print(f"  {'T' if H['half'] == 'top' else 'B'}{H['inning']}: R{got['R']} H{got['H']} E{got['E']} LOB{got['LOB']}")
        if problems:
            print("DOES NOT MATCH THE SHEET:")
            for p in problems:
                print("  -", p)
            return 1
        print("OK: every total written in the file matches.")
        return 0
    if cmd == "rows":
        if problems:
            print("Refusing to write rows: the check fails. Run 'check' first.")
            return 1
        json.dump(for_sheet(to_values(rows)), open(argv[3], "w", encoding="utf-8"), ensure_ascii=False)
        print(f"wrote {len(rows)} rows (+ header) to {argv[3]}")
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
