# /// script
# requires-python = ">=3.12"
# dependencies = ["zarr>=3", "obstore", "numpy", "scipy", "pyproj", "psutil", "rasterio", "pystac-client"]
# ///
"""Forest loss by month with no model run: how little can be read?

WHERE: three finders for one loss year Y, scored on Hansen's loss (v1.12) inside a 3 km square
  aef, olmo  the published yearly embeddings of Y-1 and Y+1, the frozen cutoff and forest gate of aef-biomass
  s2pair     no embedding: two Sentinel-2 pictures a year or two apart, same season, the drop in NBR
WHEN: at the pixels aef finds, the month the NBR falls against the standing forest of the same picture
  dense      up to two pictures a month for 36 months (the reference for the others; same sensor, so not independent)
  monthly, every 2nd / 3rd month, and halving (start with few pictures, add one only inside intervals that hold a drop)
  monthly at 40 m and 80 m from the files' own overviews
Bytes are counted: zarr chunks as fetched, image tiles from the file's own index.
Writes results/cheap_months/<place>.json, so places can run side by side. Keeps one small NBR series per place in data/ (about 13 MB) for cheap_dates.py. Peak RAM estimate under 2 GB; stops past 4 GB.

    uv run scripts/cheap_months.py [place ...]
"""
import asyncio
import datetime as dt
import json
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import psutil
import rasterio
import zarr
from obstore.store import S3Store
from pyproj import Transformer
from pystac_client import Client
from rasterio.windows import Window, from_bounds
from scipy.ndimage import binary_dilation
from zarr.abc.store import Store
from zarr.storage import ObjectStore, WrapperStore

HERE = Path(__file__).resolve().parent.parent
DET = np.load(HERE.parent / "aef-biomass/models/detectors.npz")
RES, X0, Y0 = 8.983111749910169e-05, -180.0, 83.68570533713473
HALF = 150  # pixels: a square of 300, about 3 km north to south
# name: lon, lat, loss year, months of the year used for the two-picture finder, known date or None
PLACES = {
    "jasper": (-118.075, 52.835, 2024, (6, 9), "2024-07-24"),
    "rondonia": (-63.216, -9.270, 2022, (6, 9), None),
    "quebec": (-71.518, 49.722, 2022, (6, 9), None),
    "riau": (101.580, 0.615, 2022, (5, 9), None),
    "stoddard": (-72.1087, 43.1536, 2023, (6, 9), None),
    "arkhangelsk": (42.205, 62.158, 2020, (6, 8), None),
    "british-columbia": (-122.735, 54.080, 2021, (6, 9), None),
    "xingu": (-51.85901, -6.28351, 2020, (6, 9), None),
    "harz": (10.46548, 51.89865, 2021, (6, 9), None),
    "portugal": (-8.498, 39.912, 2022, (6, 9), None),
}
HANSEN = "/vsicurl/https://storage.googleapis.com/earthenginepartners-hansen/GFC-2024-v1.12/Hansen_GFC-2024-v1.12_{}_{}.tif"
ENV = dict(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY="4", GDAL_HTTP_RETRY_DELAY="2",
           AWS_NO_SIGN_REQUEST="YES")
NET = [0]
STALLS = [0]


class Counted(WrapperStore):
    async def get(self, key, prototype, byte_range=None):
        for wait in (15, 30, 60):  # a stalled download never ends by itself, and asked again it comes back in a second or two
            ask = asyncio.ensure_future(super().get(key, prototype, byte_range))
            if (await asyncio.wait({ask}, timeout=wait))[0]:
                r = ask.result()
                break
            ask.cancel()  # and not waited for: the cancel of a stalled download can stall as well
            STALLS[0] += 1
            print(f"stalled read {STALLS[0]}, over {wait} s: {key}", file=sys.stderr, flush=True)
        else:
            raise TimeoutError(f"no answer for {key}")
        if r is not None:
            NET[0] += len(r)
        return r

    get_ranges = Store.get_ranges  # the plain version, which reads through get above, so shard parts are counted


def store(bucket, prefix):
    return Counted(ObjectStore(S3Store(bucket, endpoint="https://data.source.coop", region="us-west-2", prefix=prefix,
                                       virtual_hosted_style_request=False, skip_signature=True), read_only=True))


def unit(q):
    f = q.astype(np.float32) / 127.5
    f = np.sign(f) * f * f
    return f / np.maximum(np.linalg.norm(f, axis=-1, keepdims=True), 1e-6), q[..., 0] != -128


def gate(k, e):
    z = (e - DET[f"{k}_gate_mean"]) / DET[f"{k}_gate_scale"]
    return z @ DET[f"{k}_gate_coef"] + DET[f"{k}_gate_b"][0] >= DET[f"{k}_gate_at"]


def aef(LON, LAT, rc, years):
    g = zarr.open_group(store("tge-labs", "aef-mosaic"), mode="r")
    times = [int(t) for t in g["time"][:]]
    NET[0] = 0
    out = [unit(np.asarray(g["embeddings"][times.index(y), :, rc[0]:rc[1], rc[2]:rc[3]]).reshape(64, -1).T) for y in years]
    return out, NET[0]


def olmo(LON, LAT, rc, years):
    z = zarr.open_group(store("olmoearth", "olmoearth-v1-3-embeddings/embeddings.zarr"), mode="r",
                        path=f"utm{int((LON.mean() + 180) // 6) + 1:02d}")
    X, Y = Transformer.from_crs(4326, z.attrs["proj:code"], always_xy=True).transform(LON, LAT)
    a, _, tx, _, e, ty = z.attrs["spatial:transform"]
    c, r = np.floor((X - tx) / a).astype(int), np.floor((Y - ty) / e).astype(int)
    at = (r - r.min()) * (c.max() + 1 - c.min()) + c - c.min()
    NET[0] = 0
    out = [unit(np.asarray(z["embeddings"][y - 2017, :, r.min():r.max() + 1, c.min():c.max() + 1]).reshape(128, -1)[:, at].T)
           for y in years]
    return out, NET[0]


def hansen(layer, LON, LAT):
    top, left = int(np.ceil(LAT.max() / 10) * 10), int(np.floor(LON.min() / 10) * 10)
    t = f"{abs(top):02d}{'N' if top >= 0 else 'S'}_{abs(left):03d}{'E' if left >= 0 else 'W'}"
    with rasterio.Env(**ENV), rasterio.open(HANSEN.format(layer, t)) as s:
        w = from_bounds(LON.min() - .001, LAT.min() - .001, LON.max() + .001, LAT.max() + .001, s.transform)
        a, tr = s.read(1, window=w), s.window_transform(w)
    return a[((LAT - tr.f) / tr.e).astype(int), ((LON - tr.c) / tr.a).astype(int)]


def scenes(lon, lat, box, a, b):
    cat = Client.open("https://earth-search.aws.element84.com/v1")
    best = {}
    for it in cat.search(collections=["sentinel-2-l2a"], bbox=box, datetime=f"{a}/{b}",
                         query={"eo:cloud_cover": {"lt": 80}}).items():
        x0, y0, x1, y1 = it.bbox
        if not (x0 <= box[0] and y0 <= box[1] and x1 >= box[2] and y1 >= box[3]):
            continue
        k = (it.datetime.date(), it.properties.get("s2:nodata_pixel_percentage", 0))
        if k[0] not in best or k[1] < best[k[0]][0]:
            best[k[0]] = (k[1], it)
    return {d: v[1] for d, v in best.items()}


def band(it, name, LON, LAT, step):
    """One 20 m band at the pixel centers, read at 20 * step m. Returns values, bytes fetched, km2 those tiles cover."""
    lev = {1: None, 2: 0, 4: 1}[step]
    kw = {} if lev is None else {"overview_level": lev}
    with rasterio.open(it.assets[name].href, **kw) as s:
        X, Y = Transformer.from_crs(4326, s.crs, always_xy=True).transform(LON, LAT)
        c, r = np.floor((X - s.transform.c) / s.transform.a).astype(int), np.floor((Y - s.transform.f) / s.transform.e).astype(int)
        inside = (c >= 0) & (r >= 0) & (c < s.width) & (r < s.height)
        c, r = np.clip(c, 0, s.width - 1), np.clip(r, 0, s.height - 1)
        a = s.read(1, window=Window(c.min(), r.min(), c.max() - c.min() + 1, r.max() - r.min() + 1))
        bh, bw = s.block_shapes[0]
        n, km2 = 0, 0
        for by in range(r.min() // bh, r.max() // bh + 1):
            for bx in range(c.min() // bw, c.max() // bw + 1):
                v = s.get_tag_item(f"BLOCK_SIZE_{bx}_{by}", "TIFF", bidx=1)
                n += int(v or 0)
                km2 += bh * bw * abs(s.transform.a * s.transform.e) / 1e6
    return np.where(inside, a[r - r.min(), c - c.min()], 0), n, km2


def nbr(it, LON, LAT, step=1):
    with rasterio.Env(**ENV):
        n, b1, km = band(it, "nir08", LON, LAT, step)
        s, b2, _ = band(it, "swir22", LON, LAT, step)
        q, b3, _ = band(it, "scl", LON, LAT, step)
    # Files of baseline 04.00 on carry 1000 added to every value unless it was taken off when the file was made. The
    # catalog's flag (earthsearch:boa_offset_applied) says False on some files where it is already off, so the pixels
    # decide: with the offset still in, nothing reads under 900.
    off = 0
    if str(it.properties.get("s2:processing_baseline", "00.00")) >= "04.00" and not it.properties.get("earthsearch:boa_offset_applied", False):
        seen = (n > 0) & (s > 0)
        off = 0 if seen.any() and min(n[seen].min(), s[seen].min()) < 900 else 1000
    ok = np.isin(q, [4, 5, 7]) & (n > 0)
    n, s = n.astype(np.float32) - off, s.astype(np.float32) - off
    return np.where(ok & (n > 0) & (s > 0), (n - s) / np.maximum(n + s, 1), np.nan).astype(np.float32), b1 + b2 + b3, (b1 + b2 + b3) / km


def drop_date(V, days, k=4):
    """Per pixel: the split with the biggest fall, mean of up to k clear looks before less up to k after.
    Returns last day before, first day after, size of the fall."""
    n = V.shape[1]
    lo, hi, size = np.zeros(n), np.zeros(n), np.full(n, np.nan)
    for i in range(n):
        t = np.flatnonzero(np.isfinite(V[:, i]))
        if len(t) < 2:
            continue
        v = V[t, i]
        d = [v[max(0, j - k):j].mean() - v[j:j + k].mean() for j in range(1, len(v))]
        j = int(np.argmax(d)) + 1
        lo[i], hi[i], size[i] = days[t[j - 1]], days[t[j]], d[j - 1]
    return lo, hi, size


def halving(V, days, clear, stop=45):
    """Add a picture only inside intervals that hold at least 2 % of the drops. Returns the pictures used."""
    n = len(days)
    use = {int(np.argmax(clear[:max(1, n // 6)])), n - max(1, n // 6) + int(np.argmax(clear[-max(1, n // 6):]))}
    while True:
        ix = sorted(use)
        lo, hi, size = drop_date(V[ix], days[ix])
        add = set()
        for a, b in {(a, b) for a, b in zip(lo, hi) if b - a > stop}:
            if ((lo == a) & (hi == b)).sum() < 0.02 * len(lo):
                continue
            c = [i for i in range(n) if a < days[i] < b and i not in use and clear[i] > .2]
            if c:
                mid = (a + b) / 2
                add.add(max(c, key=lambda i: clear[i] - 1.5 * abs(days[i] - mid) / (b - a)))
        if not add:
            return ix
        use |= add


def guard(cap=4):
    p, peak = psutil.Process(), [0.0]

    def run():
        while True:
            peak[0] = max(peak[0], p.memory_info().rss / 1e9)
            if peak[0] > cap:
                print(f"STOP: over {cap} GB", flush=True)
                os._exit(3)
            time.sleep(.3)
    threading.Thread(target=run, daemon=True).start()
    return peak


def place(name):
    lon, lat, Y, (m0, m1), known = PLACES[name]
    r, c = int((Y0 - lat) / RES), int((lon - X0) / RES)
    rc = (r - HALF, r + HALF, c - HALF, c + HALF)
    LON, LAT = (a.ravel() for a in np.meshgrid(X0 + (np.arange(rc[2], rc[3]) + .5) * RES, Y0 - (np.arange(rc[0], rc[1]) + .5) * RES))
    km2 = (300 * RES * 111.32) ** 2 * np.cos(np.radians(lat))
    o = {"year": Y, "km2": round(float(km2), 2), "where": {}, "when": {}}
    loss, cover = hansen("lossyear", LON, LAT), hansen("treecover2000", LON, LAT)
    near = binary_dilation((loss > 0).reshape(300, 300), iterations=3).ravel()
    hit, still = loss == Y - 2000, (cover >= 30) & ~near
    o["hansen_px"], o["standing_px"] = int(hit.sum()), int(still.sum())
    print(f"== {name} {Y}: Hansen loss {hit.sum()} px, standing forest {still.sum()} px, {km2:.1f} km2", flush=True)

    def judge(tag, lit, ok, mb, sec):
        f, w = float(lit[hit & ok].mean()) if (hit & ok).any() else None, float(lit[still & ok].mean()) if (still & ok).any() else None
        o["where"][tag] = dict(found=f, standing_lit=w, valid=float(ok.mean()), mb=round(float(mb) / 1e6, 2), cpu_s=round(sec, 2), lit_px=int((lit & ok).sum()))
        print(f"   where {tag:7s} {o['where'][tag]}", flush=True)
    lits, forest = {}, None
    for k, fn in (("aef", aef), ("olmo", olmo)):
        t = time.process_time()
        ((a, oa), (b, ob)), n = fn(LON, LAT, rc, (Y - 1, Y + 1))
        g = gate(k, a)
        lits[k] = (1 - (a * b).sum(1) > DET[f"{k}_cut"]) & g & oa & ob
        judge(k, lits[k], oa & ob, n, time.process_time() - t)
        if k == "aef":
            forest = g & ~lits[k] & oa & ob
    box = [float(LON.min()), float(LAT.min()), float(LON.max()), float(LAT.max())]
    items = scenes(lon, lat, box, f"{Y - 1}-01-01", f"{Y + 1}-12-31")
    by = {}
    for d in sorted(items):
        by.setdefault((d.year, d.month), []).append(d)
    pick = sorted(d for ds in by.values() for d in sorted(ds, key=lambda d: items[d].properties["eo:cloud_cover"])[:2])
    t = time.process_time()

    def safe(d, step=1):
        for a in range(3):
            try:
                return nbr(items[d], LON, LAT, step)
            except Exception as e:  # noqa: BLE001
                err = e
                time.sleep(2)
        print(f"   {d} step {step} not read: {err!r}", flush=True)
        return np.full(LON.size, np.nan, np.float32), 0, 0
    with ThreadPoolExecutor(8) as ex:
        got = list(ex.map(safe, pick))
    read_cpu = (time.process_time() - t) / max(len(pick), 1)
    V, mb = np.stack([g[0] for g in got]), np.array([g[1] for g in got])
    perkm = np.array([g[2] for g in got])
    clear = np.isfinite(V).mean(1)
    print(f"   {len(pick)} pictures, median clear {np.median(clear):.0%}, {mb.sum() / 1e6:.0f} MB, {read_cpu:.2f} CPU s each", flush=True)
    # the two-picture finder: the clearest picture of the season in Y-1 and in Y+1
    s = {y: [i for i, d in enumerate(pick) if d.year == y and m0 <= d.month <= m1] for y in (Y - 1, Y + 1)}
    if all(s.values()):
        i, j = (max(s[y], key=lambda i: clear[i]) for y in (Y - 1, Y + 1))
        ok = np.isfinite(V[i]) & np.isfinite(V[j])
        wood = V[i] > .4
        fall = V[i] - V[j]
        judge("s2pair", ok & wood & (fall > .15), ok, mb[i] + mb[j], 2 * read_cpu)
        o["where"]["s2pair"]["dates"] = [str(pick[i]), str(pick[j])]
    (HERE / "data").mkdir(exist_ok=True)
    np.savez_compressed(HERE / f"data/{name}_nbr.npz", V=V.astype(np.float16), days=np.array([d.toordinal() for d in pick]), mb=mb,
                        perkm=perkm, aef=lits["aef"], olmo=lits["olmo"], forest=forest, hit=hit, still=still, near=near, cover=cover, loss=loss)
    # when, at the pixels aef lights
    lit = np.flatnonzero(lits["aef"])
    if len(lit) < 50:
        print("   too little lit ground to date", flush=True)
        return o
    o["against_standing"] = bool(forest.sum() >= 200)  # too little left standing: the NBR as it is
    print(f"   standing forest to compare with: {forest.sum()} px", flush=True)
    if len(lit) > 6000:
        lit = np.random.default_rng(0).choice(lit, 6000, replace=False)
    days = np.array([d.toordinal() for d in pick], float)

    def rel(V):
        if not o["against_standing"]:
            return V[:, lit]
        m = np.array([np.nanmedian(v[forest]) if np.isfinite(v[forest]).sum() > 100 else np.nan for v in V])
        return V[:, lit] - m[:, None]
    R = rel(V)
    lo, hi, size = drop_date(R, days)
    sure = size > .1
    ref = (lo + hi) / 2
    kd = dt.date.fromisoformat(known).toordinal() if known else None

    def when(tag, ix, W, bytes_, pk):
        a, b, z = drop_date(W, days[ix])
        good = sure & np.isfinite(z)
        mid, wide = (a + b) / 2, b - a
        res = dict(pictures=len(ix), mb=round(float(bytes_) / 1e6, 1), kb_per_km2=round(float(pk) / 1e3, 1),
                   within_31d_of_dense=float((np.abs(mid - ref)[good] <= 31).mean()), median_days_off=float(np.median(np.abs(mid - ref)[good])),
                   median_interval_days=float(np.median(wide[good])))
        if kd:
            res["interval_holds_known"] = float(((a[good] <= kd) & (b[good] >= kd)).mean())
            res["within_31d_of_known"] = float((np.abs(mid[good] - kd) <= 31).mean())
        o["when"][tag] = res
        print(f"   when {tag:9s} {res}", flush=True)
    o["dated_share"] = float(sure.mean())
    mo = {}
    for d in ref[sure]:
        q = dt.date.fromordinal(int(d)).strftime("%Y-%m")
        mo[q] = mo.get(q, 0) + 1
    o["months"] = dict(sorted(mo.items()))
    print(f"   a clear fall on {sure.mean():.0%} of lit pixels; months {o['months']}", flush=True)
    every = list(range(len(pick)))
    when("dense", every, R, mb.sum(), perkm.sum())
    first = {}
    for i, d in enumerate(pick):
        k = (d.year, d.month)
        if k not in first or clear[i] > clear[first[k]]:
            first[k] = i
    month = sorted(first.values())
    slot = lambda n: sorted({max((i for k, i in first.items() if (k[0] * 12 + k[1] - 1) // n == b), key=lambda i: clear[i])  # noqa: E731
                             for b in {(k[0] * 12 + k[1] - 1) // n for k in first}})
    for tag, ix in (("monthly", month), ("2-monthly", slot(2)), ("quarterly", slot(3)), ("halving", halving(R, days, clear))):
        when(tag, ix, R[ix], mb[ix].sum(), perkm[ix].sum())
    for step in (2, 4):
        with ThreadPoolExecutor(8) as ex:
            g = list(ex.map(lambda i: safe(pick[i], step), month))
        when(f"monthly {20 * step}m", month, rel(np.stack([x[0] for x in g])), sum(x[1] for x in g), sum(x[2] for x in g))
    return o


def main():
    peak, t0 = guard(), time.time()
    (HERE / "results/cheap_months").mkdir(parents=True, exist_ok=True)
    for n in sys.argv[1:] or PLACES:
        t = time.time()
        try:
            res = place(n)
        except Exception as e:  # noqa: BLE001
            import traceback
            traceback.print_exc()
            print(f"{n} FAILED {e!r}", flush=True)
            continue
        json.dump(res, open(HERE / f"results/cheap_months/{n}.json", "w"), indent=1)
        print(f"   {time.time() - t:.0f} s, peak {peak[0]:.1f} GB", flush=True)
    print(f"done {time.time() - t0:.0f} s, peak {peak[0]:.1f} GB", flush=True)


if __name__ == "__main__":
    main()
