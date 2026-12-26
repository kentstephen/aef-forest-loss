# /// script
# requires-python = ">=3.12"
# dependencies = ["zarr>=3", "obstore", "numpy", "scipy", "pyproj", "psutil", "rasterio", "pystac-client", "planetary-computer"]
# ///
"""watch.py with Sentinel-1 radar in place of, and beside, Sentinel-2. No GPU, no model run.

Radar: gamma0 VH (terrain corrected, 10 m, Planetary Computer), the one orbit track with most passes over the square, each
pass averaged over 5 x 5 pixels against speckle. Each pass is held against the pixel's own mean of the year before on the
same track, less the shift the forest shows that day (held to +-1 dB). Alert: a fall over a cutoff on k passes in a row, in
a piece of 9 pixels or more. Same forest, Hansen grading and planted cuts (places, days, donor pixels) as watch.py.

    uv run scripts/watch_radar.py <place>
"""
import datetime as dt
import json
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import planetary_computer
import rasterio
from pyproj import Transformer
from pystac_client import Client
from rasterio.windows import Window
from scipy.ndimage import label, uniform_filter

import cheap_months as c
import watch as w0

N = 300


def confirm(F, forest, days, cut, k):
    """F: fall per look and pixel, NaN = not seen. Day each pixel is confirmed, 0 = never."""
    run, conf, ripe = np.zeros(F.shape[1], int), np.zeros(F.shape[1]), np.zeros(F.shape[1], bool)
    for f, d in zip(F, days):
        seen = np.isfinite(f) & forest
        run = np.where(seen & (f > cut), run + 1, np.where(seen, 0, run))
        ripe |= run >= k
        lab, _ = label(ripe.reshape(N, N), np.ones((3, 3)))
        big = (lab.ravel() > 0) & (np.bincount(lab.ravel())[lab.ravel()] >= 9)
        conf[big & (conf == 0)] = d
    return conf


def falls(R, forest, hold):
    return np.array([np.clip(np.nanmedian(r[forest]), -hold, hold) - r if np.isfinite(r[forest]).sum() > 200 else r * np.nan for r in R])


def main():
    name = sys.argv[1]
    c.guard()
    t0 = time.time()
    lon, lat, Y, _, known = c.PLACES[name]
    r, q = int((c.Y0 - lat) / c.RES), int((lon - c.X0) / c.RES)
    LON, LAT = (a.ravel() for a in np.meshgrid(c.X0 + (np.arange(q - 150, q + 150) + .5) * c.RES, c.Y0 - (np.arange(r - 150, r + 150) + .5) * c.RES))
    y0, y1 = dt.date(Y, 1, 1).toordinal(), dt.date(Y + 1, 4, 1).toordinal()
    box = [float(LON.min()), float(LAT.min()), float(LON.max()), float(LAT.max())]
    its = [i for i in Client.open("https://planetarycomputer.microsoft.com/api/stac/v1", modifier=planetary_computer.sign_inplace)
           .search(collections=["sentinel-1-rtc"], bbox=box, datetime=f"{Y - 1}-01-01/{Y + 1}-03-31").items()
           if "vh" in i.assets and i.bbox[0] <= box[0] and i.bbox[1] <= box[1] and i.bbox[2] >= box[2] and i.bbox[3] >= box[3]]
    if not its:
        print(name, "no radar pass covers the square"), sys.exit()
    track = Counter(i.properties["sat:relative_orbit"] for i in its).most_common(1)[0][0]
    its = sorted({i.datetime.date(): i for i in its if i.properties["sat:relative_orbit"] == track}.values(), key=lambda i: i.datetime)

    def one(i):
        for _ in range(3):
            try:
                with rasterio.Env(**{**c.ENV, "AWS_NO_SIGN_REQUEST": "NO"}), rasterio.open(i.assets["vh"].href) as s:
                    X, Yy = Transformer.from_crs(4326, s.crs, always_xy=True).transform(LON, LAT)
                    cc, rr = np.floor((X - s.transform.c) / s.transform.a).astype(int), np.floor((Yy - s.transform.f) / s.transform.e).astype(int)
                    a = s.read(1, window=Window(cc.min(), rr.min(), np.ptp(cc) + 1, np.ptp(rr) + 1), boundless=True, fill_value=0)
                    bh, bw = s.block_shapes[0]
                    n = sum(int(s.get_tag_item(f"BLOCK_SIZE_{x}_{y}", "TIFF", bidx=1) or 0) for y in range(max(rr.min(), 0) // bh, rr.max() // bh + 1)
                            for x in range(max(cc.min(), 0) // bw, cc.max() // bw + 1))
                v = a[rr - rr.min(), cc - cc.min()].reshape(N, N).astype(np.float32)
                ok = np.isfinite(v) & (v > 0)
                m = uniform_filter(np.where(ok, v, 0), 5) / np.maximum(uniform_filter(ok.astype(np.float32), 5), 1e-3)
                return np.where(ok, 10 * np.log10(np.maximum(m, 1e-6)), np.nan).ravel(), n
            except Exception as e:  # noqa: BLE001
                err = e
                time.sleep(2)
        print("  not read", i.id, repr(err)[:120])
        return np.full(N * N, np.nan, np.float32), 0
    with ThreadPoolExecutor(8) as ex:
        got = list(ex.map(one, its))
    S, sd = np.stack([g[0] for g in got]), np.array([i.datetime.date().toordinal() for i in its], float)
    b, sw = sd < y0, (sd >= y0) & (sd < y1)
    mb = sum(g[1] for g, x in zip(got, sw) if x) / 1e6

    # optical, forest and plants exactly as watch.py
    raw = w0.aef_read.raw((r - 150, r + 150, q - 150, q + 150), Y - 1)
    cls = w0.aef_read.head(raw)[2]
    trees = np.isin(cls, [i for i, x in enumerate(w0.aef_read.CLASSES) if "tree" in str(x).lower()])
    z = np.load(c.HERE / f"data/{name}_nbr.npz")
    V, days = z["V"].astype(np.float32), z["days"].astype(float)
    p, w = days < y0, (days >= y0) & (days < y1)
    loss, still = z["loss"].astype(int), z["still"]
    hit = loss == Y - 2000
    E = w0.expected(V[p], days[p], days[w])
    rng = np.random.default_rng(0)
    clean = (trees & still & np.isfinite(E).any(0) & (loss == 0)).reshape(N, N)
    openg = np.flatnonzero(~trees & ~hit & (np.isfinite(V[w]).sum(0) >= 6) & (np.nanmedian(V[w], 0) < np.nanmedian(V[w][:, still & trees]) - .15))
    spots = [(i, j) for i in range(4, N - 12, 14) for j in range(4, N - 12, 14) if clean[i:i + 8, j:j + 8].all()]
    rng.shuffle(spots)
    spots = spots[:60] if len(openg) >= 100 else []
    base = np.nanmean(S[b], 0)
    O, D = V[w] - E, S[sw] - base
    PO, PD, T = O.copy(), D.copy(), []
    for m, (i, j) in enumerate(spots):
        px = (np.arange(i, i + 8)[:, None] * N + np.arange(j, j + 8)).ravel()
        day, don = y0 + 15 + 300 * m / max(len(spots) - 1, 1), rng.choice(openg, 64)
        a = days[w] >= day
        PO[np.ix_(a, px)] = V[w][np.ix_(a, don)] - E[np.ix_(a, px)]
        a = sd[sw] >= day
        PD[np.ix_(a, px)] = S[sw][np.ix_(a, don)] - base[px]
        T.append((day, px))
    o = dict(place=name, track=int(track), passes_before=int(b.sum()), passes_watched=int(sw.sum()), mb_watched=round(mb, 1), planted=len(T),
             vh_forest=round(float(np.nanmedian(base[trees])), 1), vh_open=round(float(np.nanmedian(base[openg])), 1) if len(openg) else None, rules={})
    FO, FD, QO, QD = falls(O, trees, .1), falls(D, trees, 1), falls(PO, trees, .1), falls(PD, trees, 1)

    def grade(tag, conf, pc):
        res = dict(found=round(float((conf[hit] > 0).mean()), 3), standing_lit=round(float((conf[still & trees] > 0).mean()), 4))
        if T:
            lag = []
            for day, px in T:
                g = pc[px][pc[px] >= day]
                lag.append(np.median(g) - day if len(g) >= 32 else np.inf)
            lag = np.array(lag)
            res.update(plants_found=round(float(np.isfinite(lag).mean()), 3), within_60d=round(float((lag <= 60).mean()), 3),
                       median_days=round(float(np.median(lag[np.isfinite(lag)]))) if np.isfinite(lag).any() else None)
        o["rules"][tag] = res
        print("  ", tag.ljust(22), res)
    either = lambda a, b_: np.where((a > 0) & (b_ > 0), np.minimum(a, b_), np.maximum(a, b_))  # noqa: E731
    co, cp = confirm(FO, trees, days[w], .2, 3), confirm(QO, trees, days[w], .2, 3)
    print(name, {k: v for k, v in o.items() if k != "rules"}, f"{time.time() - t0:.0f} s")
    grade("optical .2/3", co, cp)
    for cut in (1, 1.5, 2, 3):
        for k in (2, 3, 4):
            a, a2 = confirm(FD, trees, sd[sw], cut, k), confirm(QD, trees, sd[sw], cut, k)
            grade(f"radar {cut} dB/{k}", a, a2)
            if k == 3:
                grade(f"either, radar {cut} dB/{k}", either(co, a), either(cp, a2))
    json.dump(o, open(c.HERE / f"results/watch/{name}_radar.json", "w"), indent=1)


if __name__ == "__main__":
    main()
