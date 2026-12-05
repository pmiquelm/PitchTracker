"""Locate the play grid by its printed diamonds (one per cell, 10 columns x 9 rows).

Usage: ROTATIONS=grids_v1.json python3 grid2.py PDF... > grids2.json
Output per page: rotate (ccw degrees to upright), skew, x[0..10], y[0..9] (normalized cell boundaries), score.
"""
import json, os, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageFilter

DPI = 60


def pages(pdf):
    d = tempfile.mkdtemp()
    subprocess.run(["pdftoppm", "-r", str(DPI), "-gray", "-png", pdf, d + "/p"], check=True)
    return [Image.open(os.path.join(d, f)).convert("L") for f in sorted(os.listdir(d))]


def dark(im):
    a = np.asarray(im, dtype=np.float32)
    bg = np.asarray(im.filter(ImageFilter.BoxBlur(12)), dtype=np.float32)
    d = np.clip(bg - a, 0, None)
    return np.clip(d / max(8.0, float(np.percentile(d, 99.5))), 0, 1)


def conv(img, k):
    H, W = img.shape
    kh, kw = k.shape
    F = np.fft.rfft2(img, s=(H + kh, W + kw)) * np.fft.rfft2(k[::-1, ::-1], s=(H + kh, W + kw))
    out = np.fft.irfft2(F, s=(H + kh, W + kw))
    return out[kh // 2:kh // 2 + H, kw // 2:kw // 2 + W]


def diamond_kernel(s):
    n = 2 * s + 9
    yy, xx = np.mgrid[:n, :n] - (s + 4)
    d = np.abs(xx) + np.abs(yy)
    ring = np.abs(d - s) <= 0.7
    near = (np.abs(d - s) > 1.5) & (np.abs(d - s) <= 3.0)
    k = ring / ring.sum() - near / near.sum()  # outline minus just inside/outside
    return k


def comb(proj, lo, hi, plo, phi, n):
    best = (-1e18, 0, 0)
    for p in np.arange(plo, phi, 0.25):
        for x0 in np.arange(lo, hi, 0.5):
            idx = (x0 + p * np.arange(n)).round().astype(int)
            if idx[-1] >= len(proj):
                break
            out = np.array([x0 - p, x0 + n * p]).round().astype(int)
            out = out[(out >= 0) & (out < len(proj))]
            sc = proj[idx].sum() - 1.5 * proj[out].sum()
            if sc > best[0]:
                best = (sc, x0, p)
    return best


def find(im, px1=None):
    w, h = im.size
    best = None
    m0 = dark(im)
    for ang in (-0.5, 0.0, 0.5):
        m = np.asarray(Image.fromarray((m0 * 255).astype(np.uint8)).rotate(ang, resample=Image.BILINEAR), dtype=np.float32) / 255 if ang else m0
        for s in sorted({max(3, int(round(f * px1 * w))) for f in (.09, .12, .15)}):  # diamond half-diagonal ~ 0.15 of a cell
            r = np.maximum(conv(m, diamond_kernel(s)), 0)
            r = r * (r > np.percentile(r, 99.0))
            r = r / (r.max() + 1e-9)
            pv = r[int(.18 * h):int(.75 * h)].sum(0)
            pv = np.maximum.reduce([np.roll(pv, k) for k in (-1, 0, 1)])
            sx, cx0, px = comb(pv, .28 * w, .5 * w, px1 * w * .93, px1 * w * 1.07, 10)
            ph = r[:, int(cx0 + 6.5 * px):int(cx0 + 9.5 * px)].max(1) ** 2
            ph = np.maximum.reduce([np.roll(ph, k) for k in (-1, 0, 1)])
            sy, cy0, py = comb(ph, .12 * h, .4 * h, px / 1.045 * .93, px / 1.045 * 1.07, 9)
            sc = sx / (r.sum() + 1) + sy / (ph.sum() + 1)
            if best is None or sc > best["score"]:
                best = {"score": round(float(sc), 3), "skew": ang,
                        "x": [round((cx0 + (k - .5) * px) / w, 4) for k in range(11)],
                        "y": [round((cy0 + (k - .5) * py) / h, 4) for k in range(10)]}
    return best


if __name__ == "__main__":
    rots = json.load(open(os.environ["ROTATIONS"]))
    res = {}
    for pdf in sys.argv[1:]:
        key = os.path.basename(pdf)[:-4]
        res[key] = []
        for i, im in enumerate(pages(pdf)):
            rot = rots[key][i]["rotate"]
            p1 = rots[key][i]["x"][1] - rots[key][i]["x"][0]
            g = find(im.rotate(rot, expand=True) if rot else im, p1)
            g["rotate"] = rot
            res[key].append(g)
        print(key, [(g["skew"], g["score"]) for g in res[key]], file=sys.stderr, flush=True)
    json.dump(res, sys.stdout, indent=1)
