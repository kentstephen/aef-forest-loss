# /// script
# requires-python = ">=3.12"
# dependencies = ["marimo", "anywidget", "traitlets", "lazycogs>=0.8", "rustac[arrow]", "xarray", "zarr>=3", "obstore",
#   "numpy", "scipy", "pyproj", "psutil", "rasterio", "pystac-client", "planetary-computer", "pillow", "shapely"]
# ///
"""Find where forest was cut, then load the pictures there.

1. Go to a forest: the base map is Sentinel-2 or canopy height (Meta's version 2, streamed as cloud files).
2. Scan the view: two years of the published AlphaEarth embeddings, no model run, mark the forest lost between them, and
   Sentinel-2 marks what was cut since.
3. Load imagery at a marked spot, or anywhere: Sentinel-2 since 2019, and the month the cut began.

This process answers the page's requests (scripts/live.py, on FOREST_DATA_PORT); the browser draws with deck.gl-raster.
Run: uvx marimo run --sandbox forest_watch.py
The browser side is web/forest_watch/src/widget.js, built to web/forest_watch.js (npm run build).
"""
import marimo

app = marimo.App(width="full")


@app.cell
def _():
    import json
    import os
    import pathlib
    import sys
    import threading

    HERE = pathlib.Path(__file__).resolve().parent
    sys.path.insert(0, str(HERE / "scripts"))
    # Every open tab runs this cell in a thread of one process, and two importing at once can deadlock: one at a time.
    with vars(threading).setdefault("_forest_watch_imports", threading.Lock()):
        import anywidget
        import traitlets

        import cheap_months
        import live

    PORT = int(os.environ.get("FOREST_DATA_PORT", 2867))
    live.start(PORT)
    return HERE, PORT, anywidget, cheap_months, json, traitlets


@app.cell
def _(HERE, PORT, anywidget, cheap_months, json, traitlets):
    class ForestWatch(anywidget.AnyWidget):
        _esm = HERE / "web" / "forest_watch.js"
        data = traitlets.Unicode("{}").tag(sync=True)

    _where = {"jasper": "Canada", "quebec": "Canada", "british-columbia": "Canada", "rondonia": "Brazil", "xingu": "Brazil", "riau": "Indonesia",
              "arkhangelsk": "Russia", "harz": "Germany"}
    _places = [[k.replace("-", " ").title() + (f", {_where[k]}" if k in _where else ""), v[0], v[1]] for k, v in cheap_months.PLACES.items()]
    ForestWatch(data=json.dumps({"port": PORT, "places": _places, "start": "Stoddard"}))
    return


if __name__ == "__main__":
    app.run()
