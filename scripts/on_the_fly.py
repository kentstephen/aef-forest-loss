# /// script
# requires-python = ">=3.12"
# dependencies = ["zarr>=3", "obstore", "numpy", "scipy", "pyproj", "psutil", "rasterio", "pystac-client"]
# ///
"""Wall time of the watch from nothing on disk, for one 3 km square: search, forest map, last year, this year, alerts."""
import datetime as dt
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

import cheap_months as c
import watch as w

name = sys.argv[1]
lon, lat, Y, _, _ = c.PLACES[name]
r, q = int((c.Y0 - lat) / c.RES), int((lon - c.X0) / c.RES)
LON, LAT = (a.ravel() for a in np.meshgrid(c.X0 + (np.arange(q - 150, q + 150) + .5) * c.RES, c.Y0 - (np.arange(r - 150, r + 150) + .5) * c.RES))
t = [time.time()]
items = c.scenes(lon, lat, [LON.min(), LAT.min(), LON.max(), LAT.max()], f"{Y - 1}-01-01", f"{Y + 1}-03-31")
by = {}
for d in items:
    by.setdefault((d.year, d.month), []).append(d)
pick = sorted(d for ds in by.values() for d in sorted(ds, key=lambda d: items[d].properties["eo:cloud_cover"])[:2])
t.append(time.time())
cls = w.aef_read.head(w.aef_read.raw((r - 150, r + 150, q - 150, q + 150), Y - 1))[2]
trees = np.isin(cls, [i for i, x in enumerate(w.aef_read.CLASSES) if "tree" in str(x).lower()])
t.append(time.time())
with ThreadPoolExecutor(16) as ex:
    V = np.stack([g[0] for g in ex.map(lambda d: c.nbr(items[d], LON, LAT), pick)])
t.append(time.time())
days = np.array([d.toordinal() for d in pick], float)
b = days < dt.date(Y, 1, 1).toordinal()
conf, _ = w.watch(V[~b], w.expected(V[b], days[b], days[~b]), trees, days[~b], .2, 3)
t.append(time.time())
c.nbr(items[pick[-1]], LON, LAT)
t.append(time.time())
s = np.diff(t)
print(f"{name}: search {s[0]:.1f} s, forest map {s[1]:.1f} s, {len(pick)} pictures {s[2]:.1f} s, alerts {s[3]:.1f} s, all {sum(s[:4]):.1f} s; "
      f"one more picture {s[4]:.1f} s; alert px {(conf > 0).sum()}")
