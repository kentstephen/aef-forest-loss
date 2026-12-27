# /// script
# requires-python = ">=3.12"
# dependencies = ["marimo", "anywidget", "traitlets", "lazycogs>=0.8", "rustac[arrow]", "xarray", "zarr>=3", "obstore",
#   "numpy", "scipy", "pyproj", "psutil", "rasterio", "pystac-client", "planetary-computer", "pillow", "shapely", "scikit-image"]
# ///
"""Find where forest was cut, then load the pictures there.

1. Load imagery: Sentinel-2 since 2018. Choose Before and After.
2. Load the segments: the yearly AlphaEarth embeddings, no model run, mark the forest lost and its year, and Sentinel-2 marks
   what was cut since. Pieces of land that mostly fell are shown whole.
3. Switch between a whole picture and the cleared land alone, cut out of the After picture, and step through the years.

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

    # the places the page offers, the first one opened
    _shown = {"rondonia": "Brazil", "xingu": "Brazil", "jasper": "Canada", "quebec": "Canada", "british-columbia": "Canada", "riau": "Indonesia",
              "arkhangelsk": "Russia", "harz": "Germany", "portugal": ""}
    _places = [[k.replace("-", " ").title() + (f", {v}" if v else ""), *cheap_months.PLACES[k][:2]] for k, v in _shown.items()]
    _places.insert(1, ["Southern Amazonas, Brazil", -65.8929, -9.1197, .646])  # the last number: degrees across the window
    ForestWatch(data=json.dumps({"port": PORT, "places": _places, "start": _places[0][0]}))
    return


if __name__ == "__main__":
    app.run()
