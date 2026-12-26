# /// script
# requires-python = ">=3.12"
# dependencies = ["zarr>=3", "obstore", "numpy", "scipy", "pyproj", "psutil", "rasterio", "pystac-client"]
# ///
"""Does leaving out the leafless season, where a forest has one, cost the watcher any finds? The same grading as watch.py, .2 on 3 looks, one place.

    uv run scripts/watch_leafy.py <place>
"""
import datetime as dt
import json
import sys
import warnings

import numpy as np

import cheap_months as c
import watch as w

warnings.filterwarnings("ignore")
name = sys.argv[1]
lon, lat, Y, _, _ = c.PLACES[name]
r, q = int((c.Y0 - lat) / c.RES), int((lon - c.X0) / c.RES)
cls = w.aef_read.head(w.aef_read.raw((r - 150, r + 150, q - 150, q + 150), Y - 1))[2]
trees = np.isin(cls, [i for i, x in enumerate(w.aef_read.CLASSES) if "tree" in str(x).lower()])
z = np.load(c.HERE / f"data/{name}_nbr.npz")
V, days = z["V"].astype(np.float32), z["days"].astype(float)
y0, y1 = dt.date(Y, 1, 1).toordinal(), dt.date(Y + 1, 4, 1).toordinal()
p, a = days < y0, (days >= y0) & (days < y1)
hit, still = z["loss"].astype(int) == Y - 2000, z["still"]
E = w.expected(V[p], days[p], days[a])
out = {}
for share in (0, .4, .5, .6):  # how far the forest must fall to count as going bare
    use, B = np.ones(int(a.sum()), bool), V[p]
    if share:  # last year's bare looks are left out of what a new look is held against, too
        use = w.leafy(V[p], days[p], trees, days[a], share)
        B = np.where(w.leafy(V[p], days[p], trees, days[p], share)[:, None], V[p], np.nan)
    E = w.expected(B, days[p], days[a])
    conf, _ = w.watch(V[a], E, trees, days[a], .2, 3, use)
    out[share] = dict(found=round(float((conf[hit] > 0).mean()), 3), standing_lit=round(float((conf[still & trees] > 0).mean()), 4),
                      median_alert=str(dt.date.fromordinal(int(np.median(conf[hit & (conf > 0)])))) if (hit & (conf > 0)).any() else None,
                      pictures=int(use.sum()))
json.dump(out, open(c.HERE / f"results/watch/{name}_leafy.json", "w"), indent=1)
print(name, *(f"\n  {k}: {v}" for k, v in out.items()))
