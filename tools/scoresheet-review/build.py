"""Build review data: upright page images + game docs with pin positions.

python3 build.py OUTDIR [GAME_KEY ...]   (keys like 10220101-2; default all)
Needs: scoresheets.json (Scoresheets tab values), games/gNN.json (rows), grids_final.json, teams.json, pdfs/.
Optional: videos.json (Videos tab values, game_id + youtube_link): sets each game's `video`.
Writes OUTDIR/img/<key>-<page>.jpg and OUTDIR/games.json (list of docs, image paths still local).
"""
import json, os, subprocess, sys, tempfile, datetime
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pins import build as build_items

WIDTH = 2200
NAME_OFFSET = 4.5  # name column centre, in cell widths left of the grid


def render(key, grids, outdir):
    d = tempfile.mkdtemp()
    subprocess.run(["pdftoppm", "-r", "150", "-jpeg", f"pdfs/{key}.pdf", d + "/p"], check=True)
    out = []
    for i, f in enumerate(sorted(os.listdir(d))):
        g = grids[i]
        im = Image.open(os.path.join(d, f)).convert("RGB")
        if g.get("rotate"):
            im = im.rotate(g["rotate"], expand=True)
        if g.get("skew"):
            im = im.rotate(g["skew"], resample=Image.BICUBIC, fillcolor="white")
        im.thumbnail((WIDTH, WIDTH), Image.LANCZOS)
        p = os.path.join(outdir, "img", f"{key}-{i + 1}.jpg")
        im.save(p, quality=72, optimize=True, progressive=True)
        out.append({"file": p, "w": im.width, "h": im.height})
    return out


def team_pages(scores):
    idx = [i for i, s in enumerate(scores) if s]
    if len(idx) < 2:
        return {}
    a, b = idx[0], idx[1]
    if scores[a]["top"] + scores[b]["bottom"] >= scores[a]["bottom"] + scores[b]["top"]:
        return {"top": a, "bottom": b}
    return {"top": b, "bottom": a}


def pin_xy(p, grid):
    x, y = grid["x"], grid["y"]
    pw = x[1] - x[0]
    if "lineup" in p:
        s = p["lineup"] - 1
        return x[0] - NAME_OFFSET * pw, (y[s] + y[s + 1]) / 2
    c = min(p["col"], 10) - 1
    cx = (x[c] + x[c + 1]) / 2
    if p.get("slot") is None:
        return cx, y[0] - 0.35 * (y[1] - y[0])
    s = p["slot"] - 1
    return cx, (y[s] + y[s + 1]) / 2


def main():
    outdir = sys.argv[1]
    want = set(sys.argv[2:])
    os.makedirs(os.path.join(outdir, "img"), exist_ok=True)
    G = json.load(open("grids_final.json"))
    T = json.load(open("teams.json"))
    rows_all = json.load(open("scoresheets.json"))["values"]
    videos = {}
    if os.path.exists("videos.json"):
        for v in json.load(open("videos.json"))["values"][1:]:
            if len(v) > 1 and v[1].strip():
                videos[v[0].strip()] = v[1].strip()
    docs = []
    for i, r in enumerate(rows_all):
        r = r + [""] * 12
        url = r[11].strip().rstrip("/")
        if not url:
            continue
        key = url.split("/")[-1].replace("Spiel-", "")
        if want and key not in want:
            continue
        bsm_key = "Spiel-" + key
        rows = json.load(open(f"games/g{i:02d}.json"))
        rows = [dict(zip(rows[0], x)) for x in rows[1:]]
        items = build_items(r[7], r[8], rows)
        imgs = render(bsm_key, G[bsm_key], outdir)
        tp = team_pages(T[bsm_key])
        pages = []
        for pi, im in enumerate(imgs):
            g = G[bsm_key][pi]
            team = next((h for h, j in tp.items() if j == pi), None)
            pages.append({"file": im["file"], "w": im["w"], "h": im["h"],
                          "bats": {"top": "away", "bottom": "home"}.get(team),
                          "grid": None if g.get("none") else {"x": g["x"], "y": g["y"]}})
        out_items = []
        for n, it in enumerate(items):
            pts = []
            for p in it["pins"]:
                pi = tp.get(p["half"])
                if pi is None or not pages[pi]["grid"]:
                    continue
                px, py = pin_xy(p, pages[pi]["grid"])
                label = ("T" if p["half"] == "top" else "B") + (str(p["inning"]) if "inning" in p else "")
                pts.append({"page": pi, "x": round(px, 4), "y": round(py, 4),
                            "where": label if "lineup" not in p else "lineup slot %d" % p["lineup"]})
            out_items.append({"id": f"{key}-{it['kind'][0]}{n + 1}", "kind": it["kind"], "num": it["num"],
                              "text": it["text"], "pins": pts})
        docs.append({"key": key, "game_id": r[0], "date": r[1], "away": r[2], "home": r[3], "final": r[4],
                     "status": r[6], "bsm_url": url, "pages": pages, "items": out_items,
                     "built_at": datetime.date.today().isoformat()})
        if videos.get(r[0].strip()):
            docs[-1]["video"] = videos[r[0].strip()]
        print(key, r[0], len(out_items), "items", sum(len(x["pins"]) for x in out_items), "pins", flush=True)
    json.dump(docs, open(os.path.join(outdir, "games.json"), "w"), indent=1, ensure_ascii=False)


if __name__ == "__main__":
    main()
