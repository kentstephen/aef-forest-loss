"""Sentinel-1 for the months with no clear Sentinel-2 picture: every pass of a month on one orbit track, averaged, in gray.

Standing forest is bright, freshly cut ground darker, water near black. A cut that greens over is bright again within
about a year, and in New Hampshire hardwoods a 44 ha clearcut did not show at all, so it is a stand-in and not a match.
Source: Sentinel-1 RTC, gamma0 VH, Planetary Computer.
"""
import io
import threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

import numpy as np

LOCK, SEEN = threading.Lock(), {}


def passes(lon, lat, since):
    """{month: [file, ...]} on the orbit track with the most passes over a spot."""
    k = (round(lon, 1), round(lat, 1), since)
    with LOCK:
        if k in SEEN:
            return SEEN[k]
    from pystac_client import Client
    d = .015
    its = [i for i in Client.open("https://planetarycomputer.microsoft.com/api/stac/v1").search(
        collections=["sentinel-1-rtc"], bbox=[lon - d, lat - d, lon + d, lat + d], datetime=f"{since}/..").items()
        if "vh" in i.assets and i.bbox[0] <= lon - d and i.bbox[1] <= lat - d and i.bbox[2] >= lon + d and i.bbox[3] >= lat + d]
    out = {}
    if its:
        track = Counter(i.properties["sat:relative_orbit"] for i in its).most_common(1)[0][0]
        for i in its:
            if i.properties["sat:relative_orbit"] == track:
                out.setdefault(i.datetime.strftime("%Y-%m"), []).append(i.assets["vh"].href)
    with LOCK:
        SEEN[k] = out
    return out


def picture(files, box, size):
    """PNG of the month over a lon/lat box, clear where no pass reaches."""
    import planetary_computer
    import rasterio
    from PIL import Image
    from rasterio.enums import Resampling
    from rasterio.vrt import WarpedVRT
    from rasterio.transform import from_bounds
    from scipy.ndimage import uniform_filter
    w, h = size

    def read(href):
        with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY="3"), \
                rasterio.open(planetary_computer.sign(href)) as s, WarpedVRT(
                    s, crs="EPSG:4326", transform=from_bounds(*box, w, h), width=w, height=h, resampling=Resampling.average) as v:
            a = v.read(1)
        return np.where(np.isfinite(a) & (a > 0), a, 0)
    with ThreadPoolExecutor(6) as ex:
        P = np.stack(list(ex.map(read, files[:6])))
    n = (P > 0).sum(0)
    a = P.sum(0) / np.maximum(n, 1)
    a = uniform_filter(a, 3) / np.maximum(uniform_filter((n > 0).astype(np.float32), 3), .01)
    g = np.clip((10 * np.log10(np.maximum(a, 1e-6)) + 22) / 14 * 255, 0, 255).astype(np.uint8)
    f = io.BytesIO()
    Image.merge("LA", (Image.fromarray(g), Image.fromarray(np.where(n > 0, 255, 0).astype(np.uint8)))).save(f, "PNG")
    return f.getvalue()
