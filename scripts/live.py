"""What the forest map (forest_watch.py) asks for, worked out when asked: nothing is computed ahead or saved.

  /scan/<from>/<to>/<i>/<j>/<n>  n x n blocks of 256 x 256 pixels of the published AlphaEarth mosaic, two years: a byte a pixel,
                              0 not forest, 1 forest in both, 1 + k forest lost k years after the first (the vector moved
                              past aef-biomass's frozen cutoff and the first year's land cover head says trees)
  /watch?lon=..&lat=..        a 3 km square: every month's Sentinel-2 since three calendar years ago, opened as one lazy
                              xarray array by lazycogs, and the watcher's alerts by the month the fall began
  /years                      the years the embeddings cover
  /newer/<i0>/<i1>/<j0>/<j1>/<last>  cuts since the last embedding year over a scanned window, from Sentinel-2
  /dates  (POST)              the month each outlined cut of a scan first shows, from Sentinel-2
  /bytes                      embedding bytes fetched so far
Answers go to this machine only. The server lives in this module, so it outlasts a notebook session.
"""
import asyncio
import base64
import datetime as dt
import http.server
import json
import sys
import tempfile
import threading
import time
import urllib.parse
import warnings
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import zarr
from scipy.ndimage import binary_closing, binary_erosion, label

import cheap_months as c
import watch as w

aef_read = w.aef_read
warnings.filterwarnings("ignore", "All-NaN slice")
BLOCK, HALF, STAC = 256, 150, "https://earth-search.aws.element84.com/v1"
TREES = [i for i, x in enumerate(aef_read.CLASSES) if "tree" in str(x).lower()]
LOCK, UP, M, DONE, MASK = threading.Lock(), set(), {}, {}, {}  # MASK: the scanned blocks' forest in the later year, 20 m


def mosaic():
    with LOCK:
        if not M:
            zarr.config.set({"async.concurrency": 64})
            g = zarr.open_group(c.store("tge-labs", "aef-mosaic"), mode="r")
            M.update(arr=g["embeddings"], years=[int(t) for t in g["time"][:]])
        return M["arr"], M["years"]


def trees_of(raw):
    return np.isin(aef_read.head(raw)[2], TREES)


def scan(y0, y1, i, j, n=2):
    """n x n blocks from block i, j: read together (twice as fast as one by one), worked out one at a time to save memory.
    The years between are read only for blocks with loss: a pixel's year is the first from which it stays past the cutoff."""
    if not 1 <= n <= 4:
        raise ValueError("1 to 4 blocks a side")
    arr, years = mosaic()
    s = (slice(None), slice(i * BLOCK, (i + n) * BLOCK), slice(j * BLOCK, (j + n) * BLOCK))
    with ThreadPoolExecutor(2) as ex:
        A, Z = ex.map(lambda y: np.asarray(arr[(years.index(y), *s)]), (y0, y1))
    out = np.zeros((n * BLOCK, n * BLOCK), np.uint8)
    for y in range(0, n * BLOCK, BLOCK):
        for x in range(0, n * BLOCK, BLOCK):
            a, b = (e[:, y:y + BLOCK, x:x + BLOCK].reshape(64, -1).T for e in (A, Z))
            (ua, oa), (ub, ob) = c.unit(a), c.unit(b)
            forest = trees_of(a) & oa & ob
            lost = forest & (1 - (ua * ub).sum(1) > c.DET["aef_cut"])
            MASK[i + y // BLOCK, j + x // BLOCK] = np.packbits(trees_of(b)[: BLOCK * BLOCK].reshape(BLOCK, BLOCK)[::2, ::2])
            when = forest.astype(np.uint8)
            when[lost] = 1 + y1 - y0
            between = [t for t in years if y0 < t < y1]
            if between and lost.sum() >= 20:
                at = (slice(None), slice(i * BLOCK + y, i * BLOCK + y + BLOCK), slice(j * BLOCK + x, j * BLOCK + x + BLOCK))
                with ThreadPoolExecutor(4) as ex:
                    mids = list(ex.map(lambda t: np.asarray(arr[(years.index(t), *at)]).reshape(64, -1).T[lost], between))
                still, u0 = np.ones(int(lost.sum()), bool), ua[lost]
                code = when[lost]
                for t, e in sorted(zip(between, mids), key=lambda p: -p[0]):
                    um, om = c.unit(e)
                    still &= om & (1 - (u0 * um).sum(1) > c.DET["aef_cut"])
                    code[still] = 1 + t - y0
                when[lost] = code
            out[y:y + BLOCK, x:x + BLOCK] = when.reshape(BLOCK, BLOCK)
    return out.tobytes()


def pictures(box, a, b):
    """The least cloudy two pictures of each month that cover the whole box, and the search's file for lazycogs."""
    import rustac
    path = tempfile.NamedTemporaryFile(suffix=".parquet", delete=False).name

    async def go():
        q = dict(collections=["sentinel-2-l2a"], bbox=list(box), datetime=f"{a}T00:00:00Z/{b}T23:59:59Z", limit=250, query={"eo:cloud_cover": {"lt": 80}})
        items = await rustac.search(STAC, **q)
        await rustac.write(path, items)
        return items
    best = {}
    for it in asyncio.run(go()):
        x0, y0, x1, y1 = it["bbox"]
        if not (x0 <= box[0] and y0 <= box[1] and x1 >= box[2] and y1 >= box[3]):
            continue
        if not all(it["assets"].get(b, {}).get("href", "").endswith(".tif") for b in ("nir08", "swir22", "scl", "visual")):
            continue  # a few entries point at files that are not there
        p = it["properties"]
        d = dt.date.fromisoformat(p["datetime"][:10])
        k = p.get("s2:nodata_pixel_percentage", 0)
        if d not in best or k < best[d][0]:
            best[d] = (k, it)
    by = {}
    for d in best:
        by.setdefault((d.year, d.month), []).append(d)
    cloud = lambda d: best[d][1]["properties"]["eo:cloud_cover"]  # noqa: E731
    days = sorted(d for ds in by.values() for d in sorted(ds, key=cloud)[:2])
    every = sorted(best)
    return days, [best[d][1] for d in days], path, [best[d][1] for d in every]


def usual(kept, box):
    """Leaves out what the cloud labels miss: haze, thin cloud and patches of snow. Each picture, read small, is held against
    the ones before and after it, pixel by pixel: haze lifts the blue everywhere, cloud and snow turn spots white."""
    import rasterio
    from rasterio.warp import transform_bounds
    from rasterio.windows import from_bounds
    if len(kept) < 4:
        return kept

    def small(k):
        with rasterio.Env(**c.ENV), rasterio.open(k[0]["assets"]["visual"]["href"]) as s:
            return s.read(window=from_bounds(*transform_bounds(4326, s.crs, *box), s.transform), out_shape=(3, 40, 40), boundless=True, fill_value=0).astype(np.float32)
    with ThreadPoolExecutor(16) as ex:
        P = np.stack(list(ex.map(small, kept)))
    low, blue = P.min(1), P[:, 2]  # the darkest channel is high only where a pixel is white or veiled
    fine = np.ones(len(kept), bool)
    for i in range(len(kept)):
        # cloud, haze and snow pass while a cut stays: only what is brighter than both the pictures before and after goes
        sides = [slice(max(i - 3, 0), i), slice(i + 1, i + 4)]
        sides = [x for x in sides if len(P[x])]
        spots = (low[i] - np.max([np.median(low[x], 0) for x in sides], 0) > 45).mean()
        haze = np.median(blue[i] - np.max([np.median(blue[x], 0) for x in sides], 0))
        fine[i] = haze <= 15 and (spots <= .01 or len(sides) < 2)  # at either end a bright spot may be a new cut
    return [k for k, ok in zip(kept, fine) if ok]


def clear_ones(items, path, box):
    """Every pass worth opening: (picture, clear share). The square's own pixels decide, not the scene's cloud figure: at
    most 3% cloud or shadow, 1% snow, 2% missing. The scene's snow counts too, since snow under trees is often read as
    clear ground, unless the scene is one that always holds some. Never a cloudy one to fill a gap."""
    import lazycogs
    q = lazycogs.open(path, bbox=box, crs="EPSG:4326", resolution=4 * c.RES, bands=["scl"], ids=[it["id"] for it in items],
                      store=lazycogs.store_for(path, skip_signature=True, asset="scl")).load().values[0]
    share = lambda k: np.isin(q, k).mean((1, 2))  # noqa: E731
    cloud, snow, none = share([3, 8, 9, 10]), share([11]), share([0, 1])
    show = (cloud <= .03) & (snow <= .01) & (none <= .02)
    white = np.array([float(it["properties"].get("s2:snow_ice_percentage") or 0) for it in items])
    if (show & (white <= 2)).sum() >= 8:
        show &= white <= 2
    return usual([(it, 1 - float(k)) for it, k, ok in zip(items, cloud, show) if ok], box)


def nbr_stack(items, path, box):
    """Every picture's NBR on the embeddings' own grid, NaN where not clear: (pictures, pixels)."""
    import lazycogs
    kw = dict(bbox=box, crs="EPSG:4326", resolution=c.RES, ids=[it["id"] for it in items],
              store=lazycogs.store_for(path, skip_signature=True, asset="nir08"))
    da = lazycogs.open(path, bands=["nir08", "swir22"], **kw)
    q = lazycogs.open(path, bands=["scl"], **kw)
    with ThreadPoolExecutor(2) as ex:
        (n, s), (q,) = ex.map(lambda a: a.load().values, (da, q))
    n, s = n.astype(np.float32), s.astype(np.float32)
    for i, it in enumerate(items):  # the 1000 that newer files carry, where the pixels show it is still in (cheap_months.nbr)
        p = it["properties"]
        if str(p.get("s2:processing_baseline", "00.00")) >= "04.00" and not p.get("earthsearch:boa_offset_applied", False):
            seen = (n[i] > 0) & (s[i] > 0)
            if seen.any() and min(n[i][seen].min(), s[i][seen].min()) >= 900:
                n[i] -= 1000
                s[i] -= 1000
    ok = np.isin(q, [4, 5, 7]) & (n > 0) & (s > 0)
    V = np.where(ok, (n - s) / np.maximum(n + s, 1), np.nan).astype(np.float32)
    return V.reshape(len(items), -1), [dt.date.fromisoformat(str(t)[:10]) for t in da.time.values]


def summers(V, o, conf, start):
    """A check on the alerts: the share of them still low (NBR .12 under the first year's) in the greenest quarter of a
    year that follows. None where nothing has had such a season since."""
    lit = conf > 0
    if not lit.any():
        return None
    yr = np.array([dt.date.fromordinal(int(d)).year for d in o])
    doy = o % 365.25
    med = np.nanmedian(V, 1)
    mid = max(range(0, 365, 15), key=lambda m: np.nanmedian(med[near]) if (near := np.abs((doy - m + 182.6) % 365.25 - 182.6) <= 45).sum() >= 4 else -1)
    peak = np.abs((doy - mid + 182.6) % 365.25 - 182.6) <= 45
    first = np.nanmedian(V[peak & (yr == yr[0])], 0)
    low, had = np.zeros(len(lit), bool), np.zeros(len(lit), bool)
    for y in range(yr[0] + 1, yr[-1] + 1):
        i = peak & (yr == y)
        if i.any():
            v, after = np.nanmedian(V[i], 0), start < o[i].max()
            had |= after & np.isfinite(v)
            low |= after & (v < first - .12)
    n = (lit & had).sum()
    return round(float((lit & low).sum() / n), 3) if n else None


def middle(P):
    """np.nanmedian down the pictures, by one sort: many times faster on a few pictures of millions of pixels."""
    P = np.sort(P, 0)  # NaN goes last
    n = np.isfinite(P).sum(0)
    at = lambda k: np.take_along_axis(P, np.maximum(k, 0)[None], 0)[0]  # noqa: E731
    return np.where(n > 0, (at((n - 1) // 2) + at(n // 2)) / 2, np.nan)


def coverage(its, gx, gy):
    """The share of a window's sample points a day's scenes cover, less their cloud."""
    best = np.zeros(len(gx))
    for it in its:
        x0, y0, x1, y1 = it["bbox"]
        p = it["properties"]
        v = (1 - p["eo:cloud_cover"] / 100) * (1 - p.get("s2:nodata_pixel_percentage", 0) / 100)
        best = np.where((gx >= x0) & (gx <= x1) & (gy >= y0) & (gy <= y1), np.maximum(best, v), best)
    return best.mean()


def fallen(V, o, now, then, f, forest):
    """Where one year's looks (`now`) fell from the last year's (`then`), as a map. V: the looks, at forest pixels f."""
    H, W = forest.shape
    P, pd = V[then], o[then]
    # Two depths: .2 is a clear cut, .12 a partial one, where skid trails and standing trees share a pixel. Each needs 3
    # looks in a row and half of all looks since, so what greens up again goes, while a last look in fall color, when the
    # whole forest dips and a cut no longer stands out, does not erase one.
    marks, falls = [], []
    for v, d in zip(V[now], o[now]):
        near = np.abs(pd + 365 - d) <= 45
        if near.any():
            fall = v - middle(P[near])
            if np.isfinite(fall).sum() >= 200:
                falls.append(fall - np.clip(np.nanmedian(fall), -.1, .1))
    for cut in (.2, .12):
        run, ripe = np.zeros(len(f), np.int8), np.zeros(len(f), bool)
        since, down = np.zeros(len(f), np.int8), np.zeros(len(f), np.int8)
        for fall in falls:
            seen, low = np.isfinite(fall), fall < -cut
            run = np.where(low, run + 1, np.where(seen, 0, run))
            ripe |= run >= 3
            down += low
            since += seen & (down > 0)
        m = np.zeros(H * W, bool)
        m[f[ripe & (2 * down >= since)]] = True
        marks.append(m.reshape(H, W))
    # a cut is the joined partial damage around at least 6 pixels (.2 ha) of clear cut, a tenth of it or more, and 60 m
    # wide somewhere: thinner ones are field edges, where two years' pictures do not lie exactly on each other
    lab, k = label(binary_closing(np.pad(marks[1] | marks[0], 2), np.ones((3, 3)))[2:-2, 2:-2] & forest, np.ones((3, 3)))
    count = lambda m: np.bincount(lab[m], minlength=k + 1)  # noqa: E731
    deep = count(marks[0])
    deep = (deep >= 6) & (deep >= .1 * np.bincount(lab.ravel(), minlength=k + 1)) & (count(binary_erosion(lab > 0, np.ones((3, 3)))) > 0)
    deep[0] = False
    return deep[lab]


def newer(i0, i1, j0, j1, last, today=None):
    """Cuts newer than the embeddings, whose last year is `last`, over every block of a scanned window: each year since,
    up to today, against the same season of the year before it. NBR down on 3 clear looks in a row, in leaf where the
    trees go bare, at 20 m. A byte a 20 m pixel: 0, or how many years after `last` it was cut. In January that is two
    years to look at, the one just over and the one begun, until the embeddings of the first are published.
    The forest is what the scan just read from the last embedding year."""
    import rustac

    import lazycogs
    t0, h = time.time(), BLOCK // 2
    H, W = (i1 - i0 + 1) * h, (j1 - j0 + 1) * h
    forest = np.zeros((H, W), bool)
    for i in range(i0, i1 + 1):
        for j in range(j0, j1 + 1):
            if (i, j) in MASK:
                forest[(i - i0) * h:(i - i0 + 1) * h, (j - j0) * h:(j - j0 + 1) * h] = np.unpackbits(MASK[i, j]).reshape(h, h)
    res = 2 * c.RES
    west, north = c.X0 + j0 * BLOCK * c.RES, c.Y0 - i0 * BLOCK * c.RES
    box = (west, north - H * res, west + W * res, north)
    today = today or dt.date.today()
    this = today.year
    path = tempfile.NamedTemporaryFile(suffix=".parquet", delete=False).name

    async def go():
        its = await rustac.search(STAC, collections=["sentinel-2-l2a"], bbox=list(box), datetime=f"{last}-01-01T00:00:00Z/{today}T23:59:59Z",
                                  limit=250, query={"eo:cloud_cover": {"lt": 60}})
        await rustac.write(path, its)
        return its
    by = {}
    for it in asyncio.run(go()):
        if all(it["assets"].get(b, {}).get("href", "").endswith(".tif") for b in ("nir08", "swir22", "scl")):
            by.setdefault(it["properties"]["datetime"][:10], []).append(it)
    gx, gy = (a.ravel() for a in np.meshgrid(np.linspace(box[0], box[2], 12), np.linspace(box[1], box[3], 12)))
    month = {}
    for d, its in by.items():
        month.setdefault(d[:7], []).append((coverage(its, gx, gy), d))
    days = sorted(d for m, v in month.items() for k, d in sorted(v, reverse=True)[:2 if int(m[:4]) > last else 1] if k > .2)
    ids = [it["id"] for d in days for it in by[d]]
    kw = dict(bbox=box, crs="EPSG:4326", resolution=res, ids=ids, max_concurrent_reads=64, store=lazycogs.store_for(path, skip_signature=True, asset="nir08"))
    try:
        da = lazycogs.open(path, bands=["nir08", "swir22"], **kw)
        q = lazycogs.open(path, bands=["scl"], **kw)
        t1 = time.time()
        with ThreadPoolExecutor(2) as ex:
            (n, s), (q,) = ex.map(lambda a: a.load().values, (da, q))
    finally:
        Path(path).unlink(missing_ok=True)
    t2 = time.time()
    o = np.array([dt.date.fromisoformat(str(t)[:10]).toordinal() for t in da.time.values], float)
    f = np.flatnonzero(forest)
    V = np.full((len(o), len(f)), np.nan, np.float32)
    for k in range(len(o)):
        a, b, g = (x[k].ravel()[f] for x in (n, s, q))
        ok = np.isin(g, [4, 5, 7]) & (a > 0) & (b > 0)
        a, b = a.astype(np.float32), b.astype(np.float32)
        V[k] = np.where(ok, (a - b) / np.maximum(a + b, 1), np.nan)
    del n, s, q
    some = V[:, ::max(1, len(f) // 40000)]  # the season is the whole window's, so a sample tells it
    leaf = season(some, o, np.ones(some.shape[1], bool))
    year = np.array([dt.date.fromordinal(int(d)).year for d in o])
    out = np.zeros((H, W), np.uint8)
    for y in range(last + 1, this + 1):
        out[(fallen(V, o, leaf & (year == y), leaf & (year == y - 1), f, forest)) & (out == 0)] = y - last
    print(f"newer: {H}x{W}, {len(o)} days {len(ids)} scenes, {int((year > last).sum())} since {last}, leaf {int(leaf[year > last].sum())}, search {t1 - t0:.1f} s, read {t2 - t1:.1f} s, work {time.time() - t2:.1f} s, lit {np.bincount(out.ravel())[1:].tolist()}", file=sys.stderr, flush=True)
    return out.tobytes()


def dates(ask):
    """The month each outlined cut first shows. ask: the scan's first year, its blocks, and each cut's year and up to 40 of
    its pixels. The two clearest days a month are read at 20 m, a few at a time, and only the cuts' pixels and a sample of
    the forest are kept. A cut's month is where its NBR, less the forest's own that day, steps down the most.
    One answer a cut: [last month it still stood, first month it shows], or None where no clear step is seen."""
    import rustac

    import lazycogs
    t0, h, res = time.time(), BLOCK // 2, 2 * c.RES
    i0, i1, j0, j1 = ask["blocks"]
    H, W = (i1 - i0 + 1) * h, (j1 - j0 + 1) * h
    west, north = c.X0 + j0 * BLOCK * c.RES, c.Y0 - i0 * BLOCK * c.RES
    box, today = (west, north - H * res, west + W * res, north), dt.date.today()
    path = tempfile.NamedTemporaryFile(suffix=".parquet", delete=False).name

    async def go():
        its = await rustac.search(STAC, collections=["sentinel-2-l2a"], bbox=list(box), datetime=f"{ask['from']}-01-01T00:00:00Z/{today}T23:59:59Z",
                                  limit=250, query={"eo:cloud_cover": {"lt": 60}})
        await rustac.write(path, its)
        return its
    by = {}
    for it in asyncio.run(go()):
        if all(it["assets"].get(b, {}).get("href", "").endswith(".tif") for b in ("nir08", "swir22", "scl")):
            by.setdefault(it["properties"]["datetime"][:10], []).append(it)
    gx, gy = (a.ravel() for a in np.meshgrid(np.linspace(box[0], box[2], 12), np.linspace(box[1], box[3], 12)))
    month = {}
    for d, its in by.items():
        month.setdefault(d[:7], []).append((coverage(its, gx, gy), d))
    days = sorted(d for v in month.values() for k, d in sorted(v, reverse=True)[:2] if k > .2)
    # the pixels to keep: every cut's own, then the forest's
    own, at = [], []
    for k, p in enumerate(ask["cuts"]):
        for lon, lat in p["some"]:
            own.append(k)
            at.append(min(max(int((north - lat) / res), 0), H - 1) * W + min(max(int((lon - west) / res), 0), W - 1))
    own, nc = np.array(own, int), len(at)
    rng, trees = np.random.default_rng(0), []
    for (i, j), m in list(MASK.items()):
        if i0 <= i <= i1 and j0 <= j <= j1:
            y, x = np.nonzero(np.unpackbits(m).reshape(h, h))
            if len(y):
                pick = rng.integers(0, len(y), min(len(y), max(40, 8000 // ((i1 - i0 + 1) * (j1 - j0 + 1)))))
                trees.append((y[pick] + (i - i0) * h) * W + x[pick] + (j - j0) * h)
    if not trees or not days:
        return [None] * len(ask["cuts"])
    at = np.concatenate([np.array(at, int), *trees])
    few = max(1, min(48, int(4e8 / (H * W * 6))))  # at most .4 GB of pictures at once
    store = lazycogs.store_for(path, skip_signature=True, asset="nir08")

    def some(part):
        kw = dict(bbox=box, crs="EPSG:4326", resolution=res, ids=[it["id"] for d in part for it in by[d]], max_concurrent_reads=64, store=store)
        da = lazycogs.open(path, bands=["nir08", "swir22", "scl"], **kw)
        a = da.load().values.reshape(3, da.sizes["time"], -1)[:, :, at]
        return a, [str(t)[:10] for t in da.time.values]
    got = []
    try:
        head = [d for d in days if d[:4] == days[0][:4]]
        for k in range(0, len(head), few):
            got.append(some(head[k:k + few]))
        rest = days[len(head):]
        # where the first year shows the trees go bare, later pictures more than 20 days outside its leafy stretch say nothing
        n, s, q = np.concatenate([a for a, _ in got], 1)[:, :, nc:].astype(np.float32)
        ok = np.isin(q, [4, 5, 7]) & (n > 0) & (s > 0)
        o = np.array([dt.date.fromisoformat(d).toordinal() for _, ds in got for d in ds], float)
        leaf = season(np.where(ok, (n - s) / np.maximum(n + s, 1), np.nan), o, np.ones(ok.shape[1], bool))
        if leaf.any() and not leaf.all():
            near = lambda d: np.abs((dt.date.fromisoformat(d).toordinal() - o[leaf] + 182.6) % 365.25 - 182.6).min() <= 20  # noqa: E731
            rest = [d for d in rest if near(d)]
        for k in range(0, len(rest), few):
            got.append(some(rest[k:k + few]))
    finally:
        Path(path).unlink(missing_ok=True)
    A = np.concatenate([a for a, _ in got], 1).astype(np.float32)
    o = np.array([dt.date.fromisoformat(d).toordinal() for _, ds in got for d in ds], float)
    n, s, q = A
    for k in range(len(o)):  # the 1000 that newer files can carry (cheap_months.nbr)
        seen = (n[k] > 0) & (s[k] > 0)
        its = by[dt.date.fromordinal(int(o[k])).isoformat()]
        if seen.any() and min(n[k][seen].min(), s[k][seen].min()) >= 900 and any(str(i["properties"].get("s2:processing_baseline", "00.00")) >= "04.00" and not i["properties"].get("earthsearch:boa_offset_applied", False) for i in its):
            n[k] -= 1000
            s[k] -= 1000
    ok = np.isin(q, [4, 5, 7]) & (n > 0) & (s > 0)
    V = np.where(ok, (n - s) / np.maximum(n + s, 1), np.nan)
    F = V[:, nc:]
    leaf = season(F, o, np.ones(F.shape[1], bool)) & (np.isfinite(F).mean(1) > .2)
    V, o = V[leaf], o[leaf]
    rel = V[:, :nc] - np.nanmedian(V[:, nc:], 1)[:, None]
    out = []
    for k, p in enumerate(ask["cuts"]):
        P, y = rel[:, own == k], p["year"]
        t = np.isfinite(P).mean(1) >= .5
        t &= (o >= dt.date(y - 1, 1, 1).toordinal()) & (o <= dt.date(y, 12, 31).toordinal())
        v, d = np.nanmedian(P[t], 1) if t.any() else np.zeros(0), o[t]
        best = None
        for m in range(1, len(v)):
            # the embedding of a year can miss a cut made late in it, so the half year before counts too
            if d[m] < dt.date(y - 1, 7, 1).toordinal():
                continue
            fall = v[:m].mean() - v[m:].mean()
            score = fall * np.sqrt(m * (len(v) - m) / len(v))
            if fall >= .08 and (best is None or score > best[0]):
                best = (score, m)
        ym = lambda x: dt.date.fromordinal(int(x)).strftime("%Y-%m")  # noqa: E731
        out.append([ym(d[best[1] - 1]), ym(d[best[1]])] if best else None)
    print(f"dates: {H}x{W}, {len(days)} days, {len(head) + len(rest)} read, {len(o)} in leaf, {len(out)} cuts, {sum(x is not None for x in out)} dated, {time.time() - t0:.1f} s", file=sys.stderr, flush=True)
    return out


def season(V, o, forest, days=None):
    """The leafy stretch told from every year read, since one year's clear pictures can miss the bare months. A low
    whole-forest reading counts as bare only if a later picture is back up; after a fire none is, and it is left out."""
    days = o if days is None else days
    med = np.array([np.nanmedian(v[forest]) if np.isfinite(v[forest]).mean() > .3 else np.nan for v in V])
    if np.isfinite(med).sum() < 6:
        return np.ones(len(days), bool)
    back = np.array([np.nanmax(med[i:]) if np.isfinite(med[i:]).any() else 0 for i in range(len(med))]) >= .8 * np.nanpercentile(med, 90)
    return w.leafy(V[back], o[back], forest, days)


def watch(lon, lat):
    r, q = int((c.Y0 - lat) / c.RES), int((lon - c.X0) / c.RES)
    r, q = r // 30 * 30, q // 30 * 30  # neighboring asks share a square
    if (r, q) in DONE:
        return DONE[r, q]
    t0 = time.time()
    west, north = c.X0 + (q - HALF) * c.RES, c.Y0 - (r - HALF) * c.RES
    box = (west, north - 2 * HALF * c.RES, west + 2 * HALF * c.RES, north)
    today = dt.date.today()
    first = today.year - 2  # watched from January two years ago; the year before it is what it is held against
    _, years = mosaic()
    year = min(first - 1, years[-1])
    pool = ThreadPoolExecutor(1)
    trees = pool.submit(lambda: trees_of(aef_read.raw((r - HALF, r + HALF, q - HALF, q + HALF), year)))
    days, items, path, every = pictures(box, f"{first - 1}-01-01", today.isoformat())
    t_s = time.time()
    if not items:
        raise ValueError("No Sentinel-2 picture covers this square")
    try:
        with ThreadPoolExecutor(1) as ex:
            shown = ex.submit(clear_ones, every, path, box)
            V, got = nbr_stack(items, path, box)
            shown = shown.result()
    finally:
        Path(path).unlink(missing_ok=True)
    if got != days:
        raise ValueError("The pictures came back on other dates than asked")
    trees = trees.result()
    t1 = time.time()
    o = np.array([d.toordinal() for d in days], float)
    new = o >= dt.date(first, 1, 1).toordinal()
    if trees.sum() < 200:
        conf = start = np.zeros(len(trees))
        leaf = np.ones(len(o), bool)
    else:
        leaf = season(V, o, trees)
        E = w.expected(np.where(leaf[:, None], V, np.nan), o, o[new])
        conf, start = w.watch(V[new], E, trees, o[new], .2, 3, leaf[new])
    step = np.zeros(len(trees), np.uint8)  # 1 = January of the first year watched
    for d in np.unique(start[conf > 0]):
        x = dt.date.fromordinal(int(d))
        step[(conf > 0) & (start == d)] = (x.year - first) * 12 + x.month
    shown_days = [dt.date.fromisoformat(it["properties"]["datetime"][:10]) for it, _ in shown]
    so = np.array([d.toordinal() for d in shown_days], float)
    shown_leaf = season(V, o, trees, so) if trees.sum() >= 200 and len(so) else np.ones(len(so), bool)
    out = dict(west=west, north=north, res=c.RES, n=2 * HALF, first=first, lon=lon, lat=lat, forest_year=year,
               forest_share=round(float(trees.mean()), 3), goes_bare=bool(not leaf.all()), step=base64.b64encode(step.tobytes()).decode(),
               pictures=[dict(date=d.isoformat(), clear=round(k, 3), leaf=bool(g), cloud=round(float(it["properties"]["eo:cloud_cover"]), 1),
                              href=it["assets"]["visual"]["href"]) for (it, k), d, g in zip(shown, shown_days, shown_leaf)], passes=len(every), seconds=round(time.time() - t0, 1))
    print(f"{lat:.3f}, {lon:.3f}: {len(items)} pictures, search {t_s - t0:.1f} s, read {t1 - t_s:.1f} s, watch {time.time() - t1:.1f} s", file=sys.stderr, flush=True)
    out["summer"] = summers(V, o, conf, start)
    out["looked"] = sorted({dt.date.fromordinal(int(d)).strftime("%Y-%m") for d in o[new][leaf[new]]})  # months a cut could be told in
    DONE[r, q] = out
    return out


class Answers(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        kind = "application/json"
        try:
            p = u.path.strip("/").split("/")
            if p[0] == "scan":
                body, kind = scan(*(int(v) for v in p[1:6])), "application/octet-stream"
            elif p[0] == "newer":
                body, kind = newer(*(int(v) for v in p[1:6])), "application/octet-stream"
            elif p[0] == "dates":
                body = json.dumps(dates(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))).encode()
            elif p[0] == "watch":
                a = urllib.parse.parse_qs(u.query)
                body = json.dumps(watch(float(a["lon"][0]), float(a["lat"][0]))).encode()
            elif p[0] == "years":
                body = json.dumps(mosaic()[1]).encode()
            elif p[0] == "bytes":
                body = json.dumps(c.NET[0]).encode()
            else:
                raise ValueError("unknown request")
            code = 200
        except Exception as e:  # noqa: BLE001  shown on the map
            print(f"{self.path}: {e!r}", file=sys.stderr, flush=True)
            body, code, kind = json.dumps({"error": str(e)}).encode(), 500, "application/json"
        try:
            self.send_response(code)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Content-Type", kind)
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):  # the page moved on
            pass

    do_POST = do_GET

    def log_message(self, *a):
        pass


def start(port):
    with LOCK:
        if port in UP:
            return
        server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Answers)
        server.daemon_threads = True
        threading.Thread(target=server.serve_forever, daemon=True).start()
        UP.add(port)
