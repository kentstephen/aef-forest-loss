# /// script
# requires-python = ">=3.12"
# dependencies = ["zarr>=3", "obstore", "numpy", "scipy", "pyproj", "psutil", "rasterio", "pystac-client"]
# ///
"""Does the land cover and height head help say what was forest? One AlphaEarth year (Y-1) through aef-biomass's map head
(a class and a canopy height a pixel), laid over the two-picture finder of cheap_chain.py at the same pictures.
Scored on Hansen as there. Heights 3 m and 5 m are aef-biomass's own gates, not tuned here. RAM under 1 GB.

    uv run scripts/cheap_gate.py <place>
"""
import json
import sys
import time

import numpy as np
from scipy.ndimage import binary_dilation, label

import cheap_months as c
from cheap_chain import spot

sys.path.insert(0, str(c.HERE.parent / "aef-biomass/scripts"))
import aef_read  # noqa: E402

name = sys.argv[1]
c.guard()
o = json.load(open(c.HERE / f"results/cheap_chain/{name}.json"))
lon, lat, _, _ = spot(name)
Y = o["year"]
r, q = int((c.Y0 - lat) / c.RES), int((lon - c.X0) / c.RES)
rc = (r - 150, r + 150, q - 150, q + 150)
LON, LAT = (a.ravel() for a in np.meshgrid(c.X0 + (np.arange(rc[2], rc[3]) + .5) * c.RES, c.Y0 - (np.arange(rc[0], rc[1]) + .5) * c.RES))
loss, cover = c.hansen("lossyear", LON, LAT).astype(int), c.hansen("treecover2000", LON, LAT)
items = {str(d): it for d, it in c.scenes(lon, lat, [LON.min(), LAT.min(), LON.max(), LAT.max()], f"{Y - 1}-01-01", f"{Y + 1}-12-31").items()}
a, b = (c.nbr(items[d], LON, LAT)[0] for d in o["pair"])
qa, qb = aef_read.raw(rc, Y - 1), aef_read.raw(rc, Y + 1)
t = time.process_time()
_, h0, k0 = aef_read.head(qa)
sec = time.process_time() - t
_, h1, k1 = aef_read.head(qb)
trees = [i for i, x in enumerate(aef_read.CLASSES) if "tree" in str(x).lower()]
was, now = np.isin(k0, trees), np.isin(k1, trees)
ea, eb = c.unit(qa)[0], c.unit(qb)[0]
moved = 1 - (ea * eb).sum(1) > c.DET["aef_cut"]
ok = np.isfinite(a) & np.isfinite(b)
fall = a - b > .15
near = binary_dilation((loss > 0).reshape(300, 300), iterations=3).ravel()
hit, still = loss == Y - 2000, (cover >= 30) & ~near
rules = {"pictures alone (NBR over .4)": fall & (a > .4), "pictures + class trees": fall & was, "pictures + 3 m": fall & (h0 >= 3),
         "pictures + 5 m": fall & (h0 >= 5), "trees to not trees, no pictures": was & ~now, "AlphaEarth moved + old gate": moved & c.gate("aef", ea),
         "AlphaEarth moved + 3 m": moved & (h0 >= 3), "AlphaEarth moved + class trees": moved & was,
         "both: moved, fell, 3 m": moved & fall & (h0 >= 3)}
res = {}
for k, m in rules.items():
    lab, _ = label((m & ok).reshape(300, 300), np.ones((3, 3)))
    s = np.bincount(lab.ravel())
    m = (s[lab] >= 9).ravel() & (lab.ravel() > 0)
    res[k] = [round(float(m[g & ok].mean()), 3) if (g & ok).any() else None for g in (hit, still)]
lost = moved & (h0 >= 3) & hit & ok
became = {str(aef_read.CLASSES[i]): round(float((k1[lost] == i).mean()), 2) for i in np.unique(k1[lost])} if lost.any() else {}
out = c.HERE / "results/cheap_gate"
out.mkdir(exist_ok=True)
json.dump(dict(rules=res, became=became, head_cpu_s=round(sec, 3), standing_px=int(still.sum()), trees_at_loss=round(float(was[hit].mean()), 3),
               height_at_loss=round(float(np.nanmedian(h0[hit])), 1)), open(out / f"{name}.json", "w"), indent=1)
