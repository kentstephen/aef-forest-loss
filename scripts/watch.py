# /// script
# requires-python = ">=3.12"
# dependencies = ["zarr>=3", "obstore", "numpy", "scipy", "pyproj", "psutil", "rasterio", "pystac-client"]
# ///
"""Watching a forest for new cuts, one picture at a time, using only what was known on each day. No GPU, no model run.

Before the year: forest = "trees" in aef-biomass's land cover head on last year's published AlphaEarth, and last year's
Sentinel-2 NBR. Through the year each new picture is held against the same pixel last year within 45 days of the same
date (its median), less the shift all the forest shows that day (held to +-.1, so a fire that takes everything still
counts). An alert: the fall passes a cutoff on k clear looks in a row, in a piece of 9 pixels or more.
Graded for the watched year on Hansen's loss of that year and on standing forest (30 m from any loss), and on planted
cuts: 8 x 8 pixel blocks of standing forest that take real open ground's series from a known day.
Reads data/<place>_nbr.npz (cheap_months.py: up to two pictures a month). RAM under 1 GB.

    uv run scripts/watch.py <place>
"""
import datetime as dt
import json
import sys
import time

import numpy as np
from scipy.ndimage import label

import cheap_months as c

sys.path.insert(0, str(c.HERE.parent / "aef-biomass/scripts"))
import aef_read  # noqa: E402

RULES = [(cut, k) for cut in (.1, .15, .2, .25) for k in (2, 3)]
N = 300


def expected(P, pd, days):
    """Per watched picture and pixel: the median of last year's looks within 45 days of the same date."""
    out = np.full((len(days), P.shape[1]), np.nan, np.float32)
    for i, d in enumerate(days):
        w = np.abs((pd + 365) - d) <= 45
        wrap = np.abs(pd - (d - 730)) <= 45
        if (w | wrap).any():
            out[i] = np.nanmedian(P[w | wrap], 0)
    return out


def leafy(P, pd, forest, days, bare_at=.5, share=.8):
    """Which of `days` fall in the stretch of the year when this forest carries its leaves, told from the year before.
    Bare hardwoods read like a cut, and snow among them reads like leaves, so the reading alone does not tell. Leaves
    last one unbroken stretch: from the greenest quarter of last year, walk out both ways until two pictures in a row
    show the whole forest under `share` of its high. A forest that never has two pictures in a row under `bare_at` of
    its high does not go bare and keeps the whole year. A fire that takes the forest is still seen, since only last
    year is asked."""
    med = np.array([np.nanmedian(v[forest]) if np.isfinite(v[forest]).mean() > .3 else np.nan for v in P])
    ok = np.isfinite(med)
    if ok.sum() < 6:
        return np.ones(len(days), bool)
    med, at = med[ok], np.asarray(pd)[ok] % 365.25
    med, at = med[np.argsort(at)], np.sort(at)
    gap = lambda a, b: (a - b + 182.625) % 365.25 - 182.625  # noqa: E731
    mids = np.arange(0, 365, 10)
    best = [np.median(med[np.abs(gap(at, m)) <= 45]) if (np.abs(gap(at, m)) <= 45).sum() >= 3 else -1 for m in mids]
    mid = mids[int(np.argmax(best))]
    gone = med < bare_at * max(best)
    if not (gone & np.roll(gone, 1)).any():
        return np.ones(len(days), bool)
    off, bare = gap(at, mid), med < share * max(best)
    ends = []
    for side in (1, -1):
        o = np.argsort(off * side)
        o = o[off[o] * side >= 0]
        two = [k for k in range(len(o) - 1) if bare[o[k]] and bare[o[k + 1]]]
        ends.append(182.7 if not two else abs(off[o[two[0] - 1]]) if two[0] else 0)
    g = gap(np.asarray(days) % 365.25, mid)
    return (g <= ends[0] + 1) & (g >= -ends[1] - 1)


def watch(W, E, forest, days, cut, k, use=None):
    """The day each pixel is confirmed (0 = never) and the day of the first of its k falls. use: pictures to look at."""
    run, first = np.zeros(W.shape[1], int), np.zeros(W.shape[1])
    conf, start = np.zeros(W.shape[1]), np.zeros(W.shape[1])
    ripe = np.zeros(W.shape[1], bool)
    for i, d in enumerate(days):
        r = W[i] - E[i]
        seen = np.isfinite(r) & forest
        if seen.sum() < 200 or (use is not None and not use[i]):
            continue
        fall = np.clip(np.median(r[seen]), -.1, .1) - r
        low = seen & (fall > cut)
        first = np.where(low & (run == 0), d, first)
        run = np.where(low, run + 1, np.where(seen, 0, run))
        ripe |= run >= k
        lab, _ = label(ripe.reshape(N, N), np.ones((3, 3)))
        s = np.bincount(lab.ravel())
        big = (lab.ravel() > 0) & (s[lab.ravel()] >= 9)
        new = big & (conf == 0)
        conf[new], start[new] = d, first[new]
    return conf, start


def main():
    name = sys.argv[1]
    c.guard()
    lon, lat, Y, _, known = c.PLACES[name]
    r, q = int((c.Y0 - lat) / c.RES), int((lon - c.X0) / c.RES)
    raw = aef_read.raw((r - 150, r + 150, q - 150, q + 150), Y - 1)
    t = time.process_time()
    _, height, cls = aef_read.head(raw)
    trees = np.isin(cls, [i for i, x in enumerate(aef_read.CLASSES) if "tree" in str(x).lower()])
    z = np.load(c.HERE / f"data/{name}_nbr.npz")
    V, days = z["V"].astype(np.float32), z["days"].astype(float)
    y0, y1 = dt.date(Y, 1, 1).toordinal(), dt.date(Y + 1, 4, 1).toordinal()  # three months on, for cuts late in the year
    p, w = days < y0, (days >= y0) & (days < y1)
    loss, still = z["loss"].astype(int), z["still"]
    hit = loss == Y - 2000
    E = expected(V[p], days[p], days[w])
    have = np.isfinite(E).any(0)
    o = dict(place=name, year=Y, pictures_before=int(p.sum()), pictures_watched=int(w.sum()), mb_watched=round(float(z["mb"][w].sum()) / 1e6, 1),
             forest_share=round(float(trees.mean()), 3), hansen_px=int(hit.sum()), standing_px=int((still & trees).sum()),
             hansen_called_forest=round(float(trees[hit].mean()), 3), rules={})
    # plants
    rng = np.random.default_rng(0)
    clean = (trees & still & have & (loss == 0)).reshape(N, N)
    openg = np.flatnonzero(~trees & ~hit & (np.isfinite(V[w]).sum(0) >= 6) & (np.nanmedian(V[w], 0) < np.nanmedian(V[w][:, still & trees]) - .15))
    spots = [(i, j) for i in range(4, N - 12, 14) for j in range(4, N - 12, 14) if clean[i:i + 8, j:j + 8].all()]
    rng.shuffle(spots)
    spots = spots[:60] if len(openg) >= 100 else []
    P, T = V[w].copy(), []
    for m, (i, j) in enumerate(spots):
        px = (np.arange(i, i + 8)[:, None] * N + np.arange(j, j + 8)).ravel()
        day = y0 + 15 + 300 * m / max(len(spots) - 1, 1)
        after = days[w] >= day
        P[np.ix_(after, px)] = V[w][np.ix_(after, rng.choice(openg, 64))]
        T.append((day, px))
    o["planted"] = len(T)
    for cut, k in RULES:
        conf, start = watch(V[w], E, trees, days[w], cut, k)
        res = dict(found=round(float((conf[hit] > 0).mean()), 3), standing_lit=round(float((conf[still & trees] > 0).mean()), 4),
                   alert_px=int((conf > 0).sum()), alerts_in_hansen=round(float((loss[conf > 0] > 0).mean()), 3) if (conf > 0).any() else None)
        if known:
            kd, g = dt.date.fromisoformat(known).toordinal(), (conf > 0) & hit
            res["known_date"] = dict(before=round(float((conf[g] < kd).mean()), 3), median_days_after=float(np.median(conf[g] - kd))) if g.any() else None
        if T:
            pc, _ = watch(P, E, trees, days[w], cut, k)
            lag = []
            for day, px in T:
                g = pc[px][pc[px] >= day]
                lag.append(float(np.median(g) - day) if len(g) >= 32 else np.inf)
            lag = np.array(lag)
            res["plants"] = dict(found=round(float(np.isfinite(lag).mean()), 3), within_60d=round(float((lag <= 60).mean()), 3),
                                 median_days=float(np.median(lag[np.isfinite(lag)])) if np.isfinite(lag).any() else None)
        o["rules"][f"{cut}/{k}"] = res
    o["cpu_s_all_rules"] = round(time.process_time() - t, 1)
    t = time.process_time()
    watch(V[w], expected(V[p], days[p], days[w]), trees, days[w], .15, 2)
    o["cpu_s_one_rule"] = round(time.process_time() - t, 2)
    out = c.HERE / "results/watch"
    out.mkdir(exist_ok=True)
    json.dump(o, open(out / f"{name}.json", "w"), indent=1)
    print(name, {k: v for k, v in o.items() if k != "rules"})
    for k, v in o["rules"].items():
        print("  ", k, v)


if __name__ == "__main__":
    main()
