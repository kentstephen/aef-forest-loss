# /// script
# requires-python = ">=3.12"
# dependencies = ["lazycogs>=0.8", "rustac[arrow]", "xarray", "zarr>=3", "obstore", "numpy", "scipy", "pyproj", "psutil", "rasterio", "pystac-client", "planetary-computer", "pillow"]
# ///
"""The map's own square read (live.watch) at one spot: how much it calls cut, and how much of that is still low a later
season. Peak RAM about 1 GB; stops past 3.

    uv run scripts/live_check.py <name> <lon> <lat>
"""
import base64
import collections
import sys

import cheap_months as c
import live

peak = c.guard(3)
name, lon, lat = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
o = live.watch(lon, lat)
n = collections.Counter(base64.b64decode(o["step"]))
ha = (c.RES * 111.32) ** 2 * live.np.cos(live.np.radians(lat)) * 100
top = {f"{o['first'] + (k - 1) // 12}-{(k - 1) % 12 + 1:02d}": round(float(v * ha), 1) for k, v in n.most_common(8) if k}
print(f"{name}: {len(o['pictures'])} pictures, goes bare {o['goes_bare']}, cut {sum(v for k, v in n.items() if k) * ha:.0f} ha, still low later {o['summer']}, {o['seconds']} s, {peak[0]:.1f} GB, {dict(sorted(top.items()))}")
