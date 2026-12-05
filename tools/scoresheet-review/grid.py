"""Find orientation and play-grid geometry of each scoresheet page.

Usage: python3 grid.py PDF [PDF ...] > grids.json
For each page: rotation (degrees counter-clockwise to make the form upright), and the grid as
normalized coordinates in the upright page: x[0..10] inning-column boundaries, y[0..9] slot-row boundaries,
plus skew angle. Lines are found by projecting dark pixels.
"""
import json, subprocess, sys, tempfile, os
import numpy as np
from PIL import Image

DPI = 60


def pages(pdf):
    d = tempfile.mkdtemp()
    subprocess.run(["pdftoppm", "-r", str(DPI), "-gray", "-png", pdf, d + "/p"], check=True)
    return [Image.open(os.path.join(d, f)) for f in sorted(os.listdir(d))]


def dark(im):
    a = np.asarray(im.convert("L"), dtype=np.float32)
    # local contrast: dark relative to a blurred background handles shadows in photos
    from PIL import ImageFilter
    bg = np.asarray(im.convert("L").filter(ImageFilter.BoxBlur(15)), dtype=np.float32)
    return (bg - a) > 25


def logo_score(im, corner):
    w, h = im.size
    m = dark(im)
    s = min(w, h) // 9
    sl = {"tl": m[:s, :s], "tr": m[:s, -s:], "bl": m[-s:, :s], "br": m[-s:, -s:]}[corner]
    return sl.mean()


def upright_rotation(im):
    w, h = im.size
    if h > w:  # portrait: logo top-right -> rotate 90 ccw; logo bottom-left -> 270
        return 90 if logo_score(im, "tr") >= logo_score(im, "bl") else 270
    return 0 if logo_score(im, "tl") >= logo_score(im, "br") else 180


def best_comb(proj, lo, hi, plo, phi, n):
    """Best x0 and pitch so that n+1 evenly spaced positions hit peaks of proj."""
    best = (-1, 0, 0)
    L = len(proj)
    for p10 in range(int(plo * 10), int(phi * 10) + 1):
        p = p10 / 10
        for x0 in range(int(lo), int(hi)):
            idx = (x0 + p * np.arange(n + 1)).round().astype(int)
            if idx[-1] >= L - 1:
                break
            mid = (x0 + p * (np.arange(n) + .5)).round().astype(int)
            sc = proj[idx].sum() - 1.5 * proj[mid].sum() * (n + 1) / n
            if sc > best[0]:
                best = (sc, x0, p)
    return best


def find_grid(im, angles=None):
    w, h = im.size
    out = None
    for ang in (angles if angles is not None else np.arange(-2.0, 2.01, 0.5)):
        r = im.rotate(ang, resample=Image.BILINEAR, fillcolor=255) if ang else im
        m = dark(r)
        band = m[int(.27 * h):int(.62 * h), :]
        pv = band.sum(0).astype(float)
        pv = np.maximum(pv, np.maximum(np.roll(pv, 1), np.roll(pv, -1)))
        sv, x0, px = best_comb(pv, .28 * w, .42 * w, .036 * w, .046 * w, 10)
        xa, xb = int(x0 + px), int(x0 + 9 * px)
        ph = m[:, xa:xb].sum(1).astype(float)
        ph = np.maximum(ph, np.maximum(np.roll(ph, 1), np.roll(ph, -1)))
        sh, y0, py = best_comb(ph, .15 * h, .30 * h, px / 1.045 * .96, px / 1.045 * 1.04, 9)
        sc = sv / band.shape[0] / 11 + sh / (xb - xa) / 10
        if out is None or sc > out["score"]:
            out = {"score": round(float(sc), 3), "skew": float(ang),
                   "x": [round((x0 + k * px) / w, 4) for k in range(11)],
                   "y": [round((y0 + k * py) / h, 4) for k in range(10)]}
    return out


ROT = {}
if __name__ == "__main__":
    if os.environ.get("ROTATIONS"):
        ROT = {k: {i: g["rotate"] for i, g in enumerate(v)} for k, v in json.load(open(os.environ["ROTATIONS"])).items()}
    res = {}
    for pdf in sys.argv[1:]:
        key = os.path.basename(pdf)[:-4]
        res[key] = []
        for im in pages(pdf):
            rot = ROT.get(key, {}).get(len(res[key])) if key in ROT else None
            rot = upright_rotation(im) if rot is None else rot
            up = im.rotate(rot, expand=True) if rot else im
            g = find_grid(up)
            g["rotate"] = rot
            res[key].append(g)
        print(key, [(g["rotate"], g["skew"], g["score"]) for g in res[key]], file=sys.stderr)
    json.dump(res, sys.stdout, indent=1)
