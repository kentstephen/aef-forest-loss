# /// script
# requires-python = ">=3.12"
# dependencies = ["zarr>=3", "obstore", "numpy", "scipy", "pyproj", "psutil", "rasterio", "pystac-client", "matplotlib"]
# ///
"""Forest loss and its month from a handful of Sentinel-2 pictures: no embedding, no model, nothing read that is not used.

1. Two green-season pictures, the year before and the year after. Forest (NBR over .4) that fell by over .15, in pieces of
   9 pixels or more, is loss.
2. The date: the two pictures are the ends. A picture is added only inside an interval over 45 days that still holds 5 %
   or more of the loss. The scene mask is read first and the bands only when a fifth of the square is clear.
3. Each connected piece takes the interval most of its pixels share.
Graded, not steered, by Hansen (found, standing lit, year) and by AlphaEarth's yearly finder. Settings were fixed before
the places marked new were read. Writes results/cheap_chain/<place>.json and .png. RAM under 2 GB, stops past 4.

    uv run scripts/cheap_chain.py <place>
"""
import datetime as dt
import json
import sys
import time

import numpy as np
import rasterio
from scipy.ndimage import binary_dilation, label

import cheap_months as c
from cheap_dates import split

NEW = {"arkhangelsk": (42.205, 62.158, (6, 8)), "british-columbia": (-122.735, 54.080, (6, 9)), "xingu": (None, None, (6, 9)),
       "harz": (None, None, (6, 9)), "portugal": (-8.498, 39.912, (6, 9))}
SIDE = 300


def spot(name):
    if name in c.PLACES:
        lon, lat, Y, m, _ = c.PLACES[name]
        return lon, lat, Y, m
    lon, lat, m = NEW[name]
    if lon is None:
        d = json.load(open(c.HERE.parent / "aef-biomass/results/squares.json"))[{"xingu": "xingu-br", "harz": "harz-de"}[name]]
        lon, lat = np.mean(d["vote_no_hansen_examples"], 0)
    return float(lon), float(lat), None, m


def main():
    name = sys.argv[1]
    peak, t0 = c.guard(), time.time()
    lon, lat, Y, (m0, m1) = spot(name)
    r, q = int((c.Y0 - lat) / c.RES), int((lon - c.X0) / c.RES)
    h = SIDE // 2
    rc = (r - h, r + h, q - h, q + h)
    LON, LAT = (a.ravel() for a in np.meshgrid(c.X0 + (np.arange(rc[2], rc[3]) + .5) * c.RES, c.Y0 - (np.arange(rc[0], rc[1]) + .5) * c.RES))
    km2 = float((SIDE * c.RES * 111.32) ** 2 * np.cos(np.radians(lat)))
    ha = km2 * 100 / SIDE ** 2
    loss, cover = c.hansen("lossyear", LON, LAT).astype(int), c.hansen("treecover2000", LON, LAT)
    if Y is None:
        Y = 2000 + max(range(20, 24), key=lambda y: (loss == y).sum())
    box = [float(LON.min()), float(LAT.min()), float(LON.max()), float(LAT.max())]
    items = c.scenes(lon, lat, box, f"{Y - 1}-01-01", f"{Y + 1}-12-31")
    cloud = {d: it.properties["eo:cloud_cover"] for d, it in items.items()}
    got, tried, mb, cpu = {}, set(), 0, time.process_time()

    def take(d):
        """The picture's NBR, or None when under a fifth is clear. The mask is read first."""
        nonlocal mb
        tried.add(d)
        for a in range(3):
            try:
                with rasterio.Env(**c.ENV):
                    s, b, _ = c.band(items[d], "scl", LON, LAT, 1)
                mb += b / 1e6
                if np.isin(s, [4, 5, 7]).mean() < .2:
                    return None
                v, b2, _ = c.nbr(items[d], LON, LAT)
                mb += (b2 - b) / 1e6
                got[d] = v
                return v
            except Exception as e:  # noqa: BLE001
                err = e
                time.sleep(2)
        print(f"  {d} not read: {err!r}")
        return None

    def end(year):
        best = None
        for d in sorted((d for d in items if d.year == year and m0 <= d.month <= m1), key=lambda d: cloud[d])[:5]:
            v = take(d)
            if v is not None and (best is None or np.isfinite(v).mean() > np.isfinite(got[best]).mean()):
                best = d
            if best and np.isfinite(got[best]).mean() > .9:
                break
        return best
    A, B = end(Y - 1), end(Y + 1)
    o = dict(place=name, new=name in NEW, year=Y, km2=round(km2, 2), pair=[str(A), str(B)])
    if A is None or B is None:
        print(f"== {name}: no clear pair"), sys.exit()
    a, b = got[A], got[B]
    ok = np.isfinite(a) & np.isfinite(b)
    fell = (ok & (a > .4) & (a - b > .15)).reshape(SIDE, SIDE)
    lab, n = label(fell, np.ones((3, 3)))
    size = np.bincount(lab.ravel())
    lab[size[lab] < 9] = 0
    fell = (lab > 0).ravel()
    steady = ok & (a > .4) & (b > .4) & ~fell
    pair_mb, pair_n = mb, len(tried)
    px = np.flatnonzero(fell)
    interval = np.zeros((2, SIDE * SIDE))
    if len(px) >= 30:
        while len(tried) < 40:
            ds = sorted(d for d in got if A <= d <= B)
            V = np.stack([got[d] for d in ds])
            if steady.sum() > 300:
                V = V - np.array([np.nanmedian(v[steady]) if np.isfinite(v[steady]).sum() > 100 else np.nan for v in V])[:, None]
            days = np.array([d.toordinal() for d in ds], float)
            lo, hi, _ = split(V[:, px], days)
            pick = set()
            for x, y in {(x, y) for x, y in zip(lo, hi) if y - x > 45}:
                if ((lo == x) & (hi == y)).sum() < .05 * len(px):
                    continue
                cand = [d for d in items if x < d.toordinal() < y and d not in tried]
                if cand:
                    pick.add(min(cand, key=lambda d: cloud[d] / 100 + 1.5 * abs(d.toordinal() - (x + y) / 2) / (y - x)))
            if not pick:
                break
            for d in pick:
                take(d)
        interval[:, px] = lo, hi
        for k in np.unique(lab[lab > 0]):
            m = (lab == k).ravel()
            u, n_ = np.unique(interval[:, m][:, np.isfinite(interval[0, m])], axis=1, return_counts=True)
            if n_.size:
                interval[:, m] = u[:, [np.argmax(n_)]]
    cpu = time.process_time() - cpu
    mid = interval.mean(0)
    near = binary_dilation((loss > 0).reshape(SIDE, SIDE), iterations=3).ravel()
    hit, still = loss == Y - 2000, (cover >= 30) & ~near
    share = lambda x, m: round(float(x[m & ok].mean()), 3) if (m & ok).sum() else None  # noqa: E731
    year = np.array([dt.date.fromordinal(int(d)).year if d > 0 else 0 for d in mid])
    known = fell & np.isin(loss, [Y - 2001, Y - 2000, Y - 1999]) & (loss <= 24)
    o.update(hansen_px=int(hit.sum()), found=share(fell, hit), standing_lit=share(fell, still), loss_ha=round(float(fell.sum() * ha), 1),
             of_loss_in_hansen=share(loss > 0, fell), pictures_kept=len(got), pictures_tried=len(tried), pair_pictures=pair_n, mb=round(mb, 1), pair_mb=round(pair_mb, 1),
             cpu_s=round(cpu, 2), median_days_wide=float(np.median((interval[1] - interval[0])[px])) if len(px) else None,
             year_graded_px=int(known.sum()), same_year_as_hansen=share(year == loss + 2000, known),
             within_a_year=share(np.abs(year - loss - 2000) <= 1, known))
    ((ea, oa), (eb, ob)), nb = c.aef(LON, LAT, rc, (Y - 1, Y + 1))
    lit = (1 - (ea * eb).sum(1) > c.DET["aef_cut"]) & c.gate("aef", ea) & oa & ob
    o["aef"] = dict(found=share(lit, hit), standing_lit=share(lit, still), mb=round(nb / 1e6, 1))
    f = c.HERE / f"data/{name}_nbr.npz"
    if f.exists():  # the five first places: the same pixels dated from every picture
        z = np.load(f)
        V = z["V"].astype(np.float32)
        if steady.sum() > 300:
            V = V - np.array([np.nanmedian(v[steady]) if np.isfinite(v[steady]).sum() > 100 else np.nan for v in V])[:, None]
        use = (z["days"] >= A.toordinal()) & (z["days"] <= B.toordinal())
        x, y, _ = split(V[use][:, px], z["days"][use].astype(float))
        o["within_31d_of_all_pictures"] = round(float((np.abs((x + y) / 2 - mid[px]) <= 31).mean()), 3)
    mo = {}
    for d in mid[px]:
        if d > 0:
            k = dt.date.fromordinal(int(d)).strftime("%Y-%m")
            mo[k] = mo.get(k, 0) + ha
    o["ha_by_month"] = {k: round(float(v), 1) for k, v in sorted(mo.items())}
    out = c.HERE / "results/cheap_chain"
    out.mkdir(parents=True, exist_ok=True)
    json.dump(o, open(out / f"{name}.json", "w"), indent=1)
    draw(name, o, items, A, B, LON, LAT, mid, fell, out)
    print(json.dumps(o), f"\n  {time.time() - t0:.0f} s, peak {peak[0]:.1f} GB", flush=True)


def draw(name, o, items, A, B, LON, LAT, mid, fell, out):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.dates as md
    import matplotlib.pyplot as plt
    from pyproj import Transformer
    from rasterio.windows import Window

    def rgb(d):
        with rasterio.Env(**c.ENV), rasterio.open(items[d].assets["visual"].href) as s:
            X, Y = Transformer.from_crs(4326, s.crs, always_xy=True).transform(LON, LAT)
            q, r = ((X - s.transform.c) / s.transform.a).astype(int), ((Y - s.transform.f) / s.transform.e).astype(int)
            v = s.read(window=Window(q.min(), r.min(), np.ptp(q) + 1, np.ptp(r) + 1))
        v = v[:, r - r.min(), q - q.min()].reshape(3, SIDE, SIDE).transpose(1, 2, 0) / 255
        return np.clip(v / max(np.percentile(v, 99), .2), 0, 1) ** .8
    p, q = rgb(A), rgb(B)
    fig, ax = plt.subplots(1, 3, figsize=(16, 6), layout="constrained")
    asp = 1 / np.cos(np.radians(LAT.mean()))
    ax[0].imshow(p, aspect=asp), ax[0].set_title(f"Before: {A}")
    ax[1].imshow(q, aspect=asp), ax[1].set_title(f"After: {B}")
    g = np.repeat(p.mean(-1, keepdims=True), 3, -1) * .35 + .62
    ax[2].imshow(g, aspect=asp)
    m = np.where(fell & (mid > 0), mid - 719163, np.nan).reshape(SIDE, SIDE)  # days since 1970
    im = ax[2].imshow(m, cmap="viridis", vmin=A.toordinal() - 719163, vmax=B.toordinal() - 719163, interpolation="nearest", aspect=asp)
    ax[2].set_title(f"When it was lost: {o['loss_ha']:.0f} ha, {o['pictures_kept']} pictures, {o['mb']:.0f} MB")
    cb = fig.colorbar(im, ax=ax[2], shrink=.8)
    cb.ax.yaxis.set_major_locator(md.MonthLocator(interval=3)), cb.ax.yaxis.set_major_formatter(md.DateFormatter("%b %Y"))
    for x in ax:
        x.set_xticks([]), x.set_yticks([])
    fig.suptitle(f"{name}, {o['km2']:.0f} square km, no embedding and no model")
    fig.savefig(out / f"{name}.png", dpi=75)


if __name__ == "__main__":
    main()
