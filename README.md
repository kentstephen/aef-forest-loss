# aef-forest-loss

A map that finds where forest was cut, and when, without running a model.

1. **Load imagery (I).** Sentinel-2 pictures since 2018 fill the window. Choose a Before and an After on the slider; K locks both.
2. **Load segments (S).** The published yearly [AlphaEarth Foundations](https://deepmind.google/discover/blog/alphaearth-foundations-helps-map-our-planet-in-unprecedented-detail/)
   embeddings, from 2017 on, say which forest was lost and in which year. The land of the last year is divided into pieces that look
   alike, and a piece that lost half or more of itself counts as cut. Cuts since the last embedding year come from Sentinel-2.
3. **Switch views (Space).** Imagery is one whole picture, with nothing drawn over it (B flips Before and After). Segments is the cleared
   land alone, cut out of the After picture, on a dark map. `[` and `]` step through the years, each adding its cuts to the ones before,
   and B jumps between the first and the last.

H hides everything but the map, for a screenshot. G switches between whole fields and the marked pixels as they are.

Nothing is computed ahead or saved, and no GPU is used. A view of 621 km² took 55 seconds for 2018 to 2026. A view 70 km wide takes a few minutes the first time.

## Run it

Needs [uv](https://docs.astral.sh/uv/). No accounts or keys. The change cutoff and the land cover head that says what was forest come from
[aef-biomass](https://github.com/kentstephen/aef-biomass), which has to sit in the folder next to this one.

```
git clone https://github.com/kentstephen/aef-biomass
git clone https://github.com/kentstephen/aef-forest-loss
cd aef-forest-loss
uvx marimo run --sandbox forest_watch.py
```

The page asks a small local server (port 2867, or `FOREST_DATA_PORT`) for its data. To change the page itself, edit
`web/forest_watch/src/widget.js`, then `cd web/forest_watch && npm install && npm run build`.

## What it does not do

- Light thinning, cuts under about 0.4 ha, and places with few clear pictures are missed.
- A month is the first clear look at a cut. After cloudy or leafless months the cut can be older.
- Loss only, no regrowth, and it does not say why the trees went: fire and storms count too.

Tests, numbers and known errors are in [FINDINGS.md](FINDINGS.md). The scripts behind them are in `scripts/`, their output in `results/`.

## Data

AlphaEarth Foundations embeddings (Google), read from Source Cooperative. Sentinel-2 L2A (modified Copernicus data) from Earth Search.
Base map: Sentinel-2 cloudless 2025 by EOX. Labels: CARTO, OpenStreetMap contributors.
