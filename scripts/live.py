"""What the forest map (forest_watch.py) asks for, worked out when asked: nothing is computed ahead or saved.

  /scan/<from>/<to>/<i>/<j>/<n>  n x n blocks of 256 x 256 pixels of the published AlphaEarth mosaic, two years: a byte a pixel,
                              0 not forest, 1 forest in both, 1 + k forest lost k years after the first (the vector moved
                              past aef-biomass's frozen cutoff and the first year's land cover head says trees)
  /watch?lon=..&lat=..&cut=..  a 3 km square: its clear Sentinel-2 pictures since 2018, and the watcher's alerts by the month
                              the fall began, in the years around the cut's own
  /sky?lon=..&w=..            where the cloud is in a square's pictures, over the whole window on the screen
  /around?date=..&w=..        the other tiles it takes to fill the whole window around a square's picture
  /years                      the years the embeddings cover
  /newer/<i0>/<i1>/<j0>/<j1>/<last>  cuts since the last embedding year over a scanned window, from Sentinel-2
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
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import shapely
import zarr
from scipy.ndimage import binary_closing, binary_erosion, label
from shapely.geometry import shape

import cheap_months as c
import watch as w

aef_read = w.aef_read
warnings.filterwarnings("ignore", message="Got image with third dimension")
warnings.filterwarnings("ignore", "All-NaN")
warnings.filterwarnings("ignore", "Mean of empty")
START = 2018  # the pictures' first year
BLOCK, HALF, STAC = 256, 150, "https://earth-search.aws.element84.com/v1"
TREES = [i for i, x in enumerate(aef_read.CLASSES) if "tree" in str(x).lower()]
SHOWN = {}  # a watched square's clear pictures, as catalog entries
LISTS, ASKING = {}, threading.Lock()  # (year, box): the day it was asked and Earth Search's entries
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


SCANS = {}  # (y0, y1, i, j, n): a finished answer, squeezed; a view read once comes back at once. About 1 KB to 60 KB each


def pieces(e):
    """The land of one year cut into pieces that look alike in the embeddings, (64, h, w) int8 to (h, w) uint16. The page
    gives a piece the year most of its loss fell in, and leaves out a piece that lost less than half of itself."""
    from skimage.segmentation import felzenszwalb
    q = c.unit(e.reshape(64, -1).T)[0]
    some = q[::37]
    mean = some.mean(0)
    p = (q - mean) @ np.linalg.svd(some - mean, full_matrices=False)[2][:8].T
    s = felzenszwalb((p / max(float(p[:, 0].std()), 1e-6)).reshape(*e.shape[1:], 8), scale=100, sigma=.6, min_size=60, channel_axis=2)
    return s.astype(np.uint16)


def scan(y0, y1, i, j, n=2):
    """n x n blocks from block i, j: read together (twice as fast as one by one), worked out one at a time to save memory.
    The years between are read only for blocks with loss: a pixel's year is the first from which it stays past the cutoff."""
    if not 1 <= n <= 4:
        raise ValueError("1 to 4 blocks a side")
    if (y0, y1, i, j, n) in SCANS:
        return zlib.decompress(SCANS[y0, y1, i, j, n])
    arr, years = mosaic()
    s = (slice(None), slice(i * BLOCK, (i + n) * BLOCK), slice(j * BLOCK, (j + n) * BLOCK))
    with ThreadPoolExecutor(2) as ex:
        A, Z = ex.map(lambda y: np.asarray(arr[(years.index(y), *s)]), (y0, y1))
    out, todo = np.zeros((n * BLOCK, n * BLOCK), np.uint8), []
    for y in range(0, n * BLOCK, BLOCK):
        for x in range(0, n * BLOCK, BLOCK):
            a, b = (e[:, y:y + BLOCK, x:x + BLOCK].reshape(64, -1).T for e in (A, Z))
            (ua, oa), (ub, ob) = c.unit(a), c.unit(b)
            forest = trees_of(a) & oa & ob
            lost = forest & (1 - (ua * ub).sum(1) > c.DET["aef_cut"])
            MASK[i + y // BLOCK, j + x // BLOCK] = np.packbits(trees_of(b)[: BLOCK * BLOCK].reshape(BLOCK, BLOCK)[::2, ::2])
            when = forest.astype(np.uint8)
            when[lost] = 1 + y1 - y0
            out[y:y + BLOCK, x:x + BLOCK] = when.reshape(BLOCK, BLOCK)
            if lost.sum() >= 20:
                todo.append((y, x, lost, ua[lost], np.ones(int(lost.sum()), bool)))
    # the years between, the latest first: every block's at once, since the wait is for the answers and not for the bytes
    between = sorted((t for t in years if y0 < t < y1), reverse=True)

    def one(k):
        t, (y, x, lost, _, _) = k
        at = (slice(None), slice(i * BLOCK + y, i * BLOCK + y + BLOCK), slice(j * BLOCK + x, j * BLOCK + x + BLOCK))
        return np.asarray(arr[(years.index(t), *at)]).reshape(64, -1).T[lost]
    if between and todo:
        jobs = [(t, k) for t in between for k in todo]
        with ThreadPoolExecutor(16) as ex:
            for (t, (y, x, lost, u0, still)), e in zip(jobs, ex.map(one, jobs)):
                um, om = c.unit(e)
                still &= om & (1 - (u0 * um).sum(1) > c.DET["aef_cut"])
                yy, xx = np.divmod(np.flatnonzero(lost)[still], BLOCK)
                out[y + yy, x + xx] = 1 + t - y0
    body = out.tobytes() + (pieces(Z) if (out > 1).any() else np.zeros(out.shape, np.uint16)).tobytes()
    SCANS[y0, y1, i, j, n] = zlib.compress(body, 1)
    while len(SCANS) > 1500:
        SCANS.pop(next(iter(SCANS)), None)
    return body


def catalog(box, a, b, cloud):
    """The Sentinel-2 list over a box between two days, under a cloud share, and the file of it that lazycogs reads.
    Earth Search is asked for a year once: a list is kept while the server runs, and a square inside a window already
    listed, or a second step of the same scan, takes it from there. Pages stay at 100 entries: one is about 23 KB, and a
    page over 6 MB comes back as a 502. Three years are asked at a time, and a failed page again after a wait."""
    import rustac
    today = dt.date.today()
    out = []

    async def year(y):
        return await rustac.search(STAC, collections=["sentinel-2-l2a"], bbox=list(box), datetime=f"{y}-01-01T00:00:00Z/{y}-12-31T23:59:59Z",
                                   limit=100, query={"eo:cloud_cover": {"lt": 80}})

    async def keep():
        await rustac.write(path, out)
    def listed(y):
        have = next((v for (k, w), v in list(LISTS.items()) if k == y and w[0] <= box[0] and w[1] <= box[1] and w[2] >= box[2] and w[3] >= box[3]
                     and (y < today.year or v[0] == today)), None)
        if have is None:
            for wait in (2, 6, 15, None):
                try:
                    got = asyncio.run(year(y))
                    break
                except rustac.RustacError as e:
                    print(f"catalog {y}: {e!r}", file=sys.stderr, flush=True)
                    if wait is None:
                        raise RuntimeError("the Sentinel-2 catalog (Earth Search) is not answering. Try again in a minute") from e
                    time.sleep(wait)
            for it in got:  # only what is used, a tenth of the size
                it["links"], it["assets"] = [], {k: v for k, v in it["assets"].items() if k in ("blue", "nir08", "swir22", "scl", "visual")}
            have = LISTS[y, tuple(box)] = (today, got)
            print(f"catalog {y}: {len(got)} entries", file=sys.stderr, flush=True)
        return have[1]
    with ASKING, ThreadPoolExecutor(3) as ex:  # two steps wanting the same list wait for one search
        for got in ex.map(listed, range(a.year, b.year + 1)):
            out += got
        while len(LISTS) > 120:
            LISTS.pop(next(iter(LISTS)))
    ours = shapely.box(*box)  # held to each picture's true outline, as the catalog does: its bounding box is larger
    out = [it for it in out if it["properties"]["eo:cloud_cover"] < cloud and a.isoformat() <= it["properties"]["datetime"][:10] <= b.isoformat()
           and shapely.intersects(shape(it["geometry"]), ours)]
    path = tempfile.NamedTemporaryFile(suffix=".parquet", delete=False).name
    if out:
        asyncio.run(keep())
    return out, path


def pictures(box, a, b, since):
    """The least cloudy two pictures of each month from a to b that cover the whole box, the search's file for lazycogs, and
    every pass there is from `since` to today."""
    items, path = catalog(box, min(a, since), dt.date.today(), 80)
    ours = shapely.box(*box)
    best = {}
    for it in items:
        x0, y0, x1, y1 = it["bbox"]
        if not (x0 <= box[0] and y0 <= box[1] and x1 >= box[2] and y1 >= box[3]):
            continue
        if not all(it["assets"].get(b, {}).get("href", "").endswith(".tif") for b in ("nir08", "swir22", "scl", "visual")):
            continue  # a few entries point at files that are not there
        p = it["properties"]
        d = dt.date.fromisoformat(p["datetime"][:10])
        # of a day's tiles, the one whose picture holds the most of the box, then the fullest. The bbox above is not enough: far
        # from the equator a tile lies at an angle to it, and one that overlaps can hold what this one misses
        k = (-round(shape(it["geometry"]).intersection(ours).area / ours.area, 2), p.get("s2:nodata_pixel_percentage", 0))
        if d not in best or k < best[d][0]:
            best[d] = (k, it)
    by = {}
    for d in best:
        by.setdefault((d.year, d.month), []).append(d)
    cloud = lambda d: best[d][1]["properties"]["eo:cloud_cover"]  # noqa: E731
    days = sorted(d for ds in by.values() for d in sorted(ds, key=cloud)[:2])
    days = [d for d in days if a <= d <= b]
    every = sorted(d for d in best if d >= since)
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
    with ThreadPoolExecutor(48) as ex:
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
    items, path = catalog(box, dt.date(last, 1, 1), today, 60)
    by = {}
    for it in items:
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
        ex = ThreadPoolExecutor(2)
        try:  # a stalled read is left behind, and the page says these cuts are missing
            (n, s), (q,) = ex.map(lambda a: a.load().values, (da, q), timeout=120)
        except TimeoutError:
            raise TimeoutError("the Sentinel-2 pictures took over 2 minutes") from None
        finally:
            ex.shutdown(wait=False)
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


def season(V, o, forest, days=None):
    """The leafy stretch told from every year read, since one year's clear pictures can miss the bare months. A low
    whole-forest reading counts as bare only if a later picture is back up; after a fire none is, and it is left out."""
    days = o if days is None else days
    med = np.array([np.nanmedian(v[forest]) if np.isfinite(v[forest]).mean() > .3 else np.nan for v in V])
    if np.isfinite(med).sum() < 6:
        return np.ones(len(days), bool)
    back = np.array([np.nanmax(med[i:]) if np.isfinite(med[i:]).any() else 0 for i in range(len(med))]) >= .8 * np.nanpercentile(med, 90)
    return w.leafy(V[back], o[back], forest, days)


def watch(lon, lat, cut=None):
    """The clear pictures of a square since START, and the month each pixel fell. The month is looked for around the year
    the scan gave the cut: from the January before it, since a cut late in a year can show up in the next one, to the end
    of the year after, held against the year before those. With no cut, only the pictures: nothing is dated."""
    r, q = int((c.Y0 - lat) / c.RES), int((lon - c.X0) / c.RES)
    r, q = r // 30 * 30, q // 30 * 30  # neighboring asks share a square
    if (r, q, cut) in DONE:
        return DONE[r, q, cut]
    t0 = time.time()
    west, north = c.X0 + (q - HALF) * c.RES, c.Y0 - (r - HALF) * c.RES
    box = (west, north - 2 * HALF * c.RES, west + 2 * HALF * c.RES, north)
    today = dt.date.today()
    first = cut - 1 if cut else today.year - 2  # watched from this January on; the year before it is what it is held against
    until = min(today, dt.date(cut + 1, 12, 31)) if cut else today
    _, years = mosaic()
    year = max(years[0], min(first - 1, years[-1]))
    pool = ThreadPoolExecutor(1)
    trees = pool.submit(lambda: trees_of(aef_read.raw((r - HALF, r + HALF, q - HALF, q + HALF), year)))
    days, items, path, every = pictures(box, dt.date(first - 1, 1, 1), until, dt.date(START, 1, 1))
    if not cut:  # only pictures are wanted: one a month tells when the trees are in leaf, and the time goes by the files opened
        best = {}
        for d, it in zip(days, items):
            if (d.year, d.month) not in best or it["properties"]["eo:cloud_cover"] < best[d.year, d.month][1]["properties"]["eo:cloud_cover"]:
                best[d.year, d.month] = (d, it)
        days, items = [d for d, _ in best.values()], [it for _, it in best.values()]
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
        conf = start = np.zeros(len(trees))
        if cut:
            E = w.expected(np.where(leaf[:, None], V, np.nan), o, o[new])
            conf, start = w.watch(V[new], E, trees, o[new], .2, 3, leaf[new])
    step = np.zeros(len(trees), np.uint8)  # 1 = January of the first year watched
    for d in np.unique(start[conf > 0]):
        x = dt.date.fromordinal(int(d))
        step[(conf > 0) & (start == d)] = (x.year - first) * 12 + x.month
    shown_days = [dt.date.fromisoformat(it["properties"]["datetime"][:10]) for it, _ in shown]
    so = np.array([d.toordinal() for d in shown_days], float)
    shown_leaf = season(V, o, trees, so) if trees.sum() >= 200 and len(so) else np.ones(len(so), bool)
    out = dict(west=west, north=north, res=c.RES, n=2 * HALF, first=first, start=START, cut=cut, lon=lon, lat=lat, forest_year=year,
               forest_share=round(float(trees.mean()), 3), goes_bare=bool(not leaf.all()), step=base64.b64encode(step.tobytes()).decode(),
               pictures=[dict(date=d.isoformat(), clear=round(k, 3), leaf=bool(g), cloud=round(float(it["properties"]["eo:cloud_cover"]), 1),
                              href=it["assets"]["visual"]["href"]) for (it, k), d, g in zip(shown, shown_days, shown_leaf)], passes=len(every), seconds=round(time.time() - t0, 1))
    print(f"{lat:.3f}, {lon:.3f}: {len(items)} pictures, search {t_s - t0:.1f} s, read {t1 - t_s:.1f} s, watch {time.time() - t1:.1f} s", file=sys.stderr, flush=True)
    out["summer"] = summers(V, o, conf, start)
    out["looked"] = sorted({dt.date.fromordinal(int(d)).strftime("%Y-%m") for d in o[new][leaf[new]]})  # months a cut could be told in
    SHOWN[r, q] = [it for it, _ in shown]
    DONE[r, q, cut] = out
    return out


def sky(lon, lat, w, s, e, n):
    """Where the cloud is in each of a square's pictures over the whole window on the screen, which is far wider than the
    square they were picked for: a grid of 96 columns, a bit a cell, from the pictures' own cloud labels read small.
    Ground that is labeled cloud in over 40% of the pictures is bright ground and not cloud. Haze and smoke carry no label:
    they lift the blue of the whole window, so each picture gets how far its blue is over the clearest quarter's, in 1/10000."""
    import rustac

    import lazycogs
    r, q = int((c.Y0 - lat) / c.RES) // 30 * 30, int((lon - c.X0) / c.RES) // 30 * 30
    items = SHOWN[r, q]
    if not items:
        return dict(box=[w, s, e, n], rows=0, cols=0, bits="", haze=[])
    t0, res = time.time(), (e - w) / 96
    rows = max(1, int((n - s) / res))
    box = (w, n - rows * res, w + 96 * res, n)
    path = tempfile.NamedTemporaryFile(suffix=".parquet", delete=False).name

    async def keep():
        await rustac.write(path, items)
    asyncio.run(keep())
    try:
        near = [it for it in items if it["bbox"][0] < box[2] and it["bbox"][2] > box[0] and it["bbox"][1] < box[3] and it["bbox"][3] > box[1]]
        kw = dict(bbox=box, crs="EPSG:4326", resolution=res, ids=[it["id"] for it in near], max_concurrent_reads=64,
                  store=lazycogs.store_for(path, skip_signature=True, asset="scl"))
        with ThreadPoolExecutor(2) as ex:
            g, blue = ex.map(lambda b: lazycogs.open(path, bands=[b], **kw).load().values[0], ("scl", "blue"))
    finally:
        Path(path).unlink(missing_ok=True)
    if len(g) != len(items):
        raise ValueError("The cloud labels came back for other dates than asked")
    blue = blue.astype(np.float32)
    for v, it in zip(blue, near):  # the 1000 that newer files can carry (cheap_months.nbr)
        p = it["properties"]
        if (v > 0).any() and np.percentile(v[v > 0], 1) >= 900 and str(p.get("s2:processing_baseline", "00.00")) >= "04.00" and not p.get("earthsearch:boa_offset_applied", False):
            v -= 1000
    blue[(blue <= 0) | (g == 0)] = np.nan
    haze = np.nan_to_num(np.nanmedian((blue - np.nanpercentile(blue, 25, axis=0)).reshape(len(blue), -1), 1))
    cloud = np.isin(g, [8, 9, 10])
    cloud &= cloud.mean(0) <= .4
    print(f"sky: {len(g)} pictures, {g.shape[1]}x{g.shape[2]}, {time.time() - t0:.1f} s", file=sys.stderr, flush=True)
    return dict(box=box, rows=g.shape[1], cols=g.shape[2], haze=[round(float(v)) for v in haze], bits=base64.b64encode(np.packbits(cloud.ravel()).tobytes()).decode())


def around(lon, lat, date, w, s, e, n):
    """The other tiles it takes to fill a window around a square's picture, which is one tile about 110 km wide: the same
    day's first, then for what that day's pass missed the clearest near in time, within 60 days. Lowest first."""
    import rustac
    r, q = int((c.Y0 - lat) / c.RES) // 30 * 30, int((lon - c.X0) / c.RES) // 30 * 30
    main = next((it for it in SHOWN.get((r, q), []) if it["properties"]["datetime"][:10] == date), None)
    if main is None:
        raise ValueError("that picture is not one of this square's")
    if e - w > 4 or n - s > 4:
        return dict(tiles=[], open=None)  # hundreds of tiles: too wide to fill
    gx, gy = (a.ravel() for a in np.meshgrid(np.linspace(w, e, 40), np.linspace(s, n, 40)))
    holds = lambda it: shapely.contains_xy(shape(it["geometry"]), gx, gy)  # noqa: E731
    left = ~holds(main)
    if not left.any():
        return dict(tiles=[], open=0)
    d = dt.date.fromisoformat(date)

    async def near():
        return await rustac.search(STAC, collections=["sentinel-2-l2a"], bbox=[w, s, e, n], limit=100, query={"eo:cloud_cover": {"lt": 40}},
                                   datetime=f"{d - dt.timedelta(60)}T00:00:00Z/{d + dt.timedelta(60)}T23:59:59Z")
    got = asyncio.run(near())
    rank = []
    for it in got:
        off = abs((dt.date.fromisoformat(it["properties"]["datetime"][:10]) - d).days)
        cloud = it["properties"]["eo:cloud_cover"]
        if it["id"] != main["id"] and it["assets"].get("visual", {}).get("href", "").endswith(".tif") and (off == 0 or cloud < 10):
            rank.append((off > 0, 3 * cloud + off / 2, it))
    out = []
    for _, _, it in sorted(rank, key=lambda k: k[:2]):
        new = left & holds(it)
        if new.any():
            left &= ~new
            out.append(dict(id=it["id"], date=it["properties"]["datetime"][:10], href=it["assets"]["visual"]["href"]))
        if not left.any():
            break
    return dict(tiles=out[::-1], open=round(float(left.mean()), 3))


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
            elif p[0] == "watch":
                a = urllib.parse.parse_qs(u.query)
                body = json.dumps(watch(float(a["lon"][0]), float(a["lat"][0]), int(a["cut"][0]) if "cut" in a else None)).encode()
            elif p[0] == "sky":
                a = {k: float(v[0]) for k, v in urllib.parse.parse_qs(u.query).items()}
                body = json.dumps(sky(*(a[k] for k in ("lon", "lat", "w", "s", "e", "n")))).encode()
            elif p[0] == "around":
                a = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
                body = json.dumps(around(float(a["lon"]), float(a["lat"]), a["date"], *(float(a[k]) for k in "wsen"))).encode()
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
