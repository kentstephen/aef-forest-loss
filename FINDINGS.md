# Findings: forest loss by month, cheaply

Five 3 km squares, December 26, 2026. No model was run. Scripts: `scripts/cheap_months.py`, `scripts/cheap_dates.py`.
Results: `results/cheap_months/`.

## Finding the loss (year Y, scored on Hansen loss of that year)

Found / standing forest lit / MB read for the square:

| Place | AlphaEarth | OlmoEarth | Two Sentinel-2 pictures (NBR fell over .15) |
|---|---|---|---|
| Rondonia 2022 | 90% / 0.4% / 18 | 60% / 0.1% / 53 | 88% / 0.5% / 1.6 |
| Stoddard NH 2023 | 96% / 0.7% / 45 | 81% / 0.2% / 57 | 85% / 0.7% / 1.5 |
| Quebec 2022 (100 loss pixels) | 98% / 0.1% / 16 | 96% / 0.0% / 26 | 95% / 2.1% / 3.1 |
| Jasper fire 2024 | 85% / 0.9% / 24 | 82% / 0.7% / 55 | 24% / 9.9% / 1.6 |
| Riau 2022 (152 loss pixels) | 84% / 77% / 18 | 84% / 74% / 116 | 20% / 27% / 3.1 |

## Dating it

Halving: start with two pictures, add one only inside an interval that still holds many of the drops.
Planted clearings (standing forest's own NBR to a known day, real open ground's after it; 40 a place). "Within" is the
clearing's shared date within 31 days of the planted day. Rule: the strongest lasting fall over all looks.

| Place | All pictures: n, MB, within | Halving: n, MB, within |
|---|---|---|
| Rondonia | 67, 53, 70% | 11, 8.3, 62% |
| Stoddard | 69, 55, 82% | 12, 9.9, 80% |
| Riau | 62, 99, 82% | 11, 17.7, 85% |
| Quebec | 72, 78, 57% | 10, 11.5, 62% |

Real date: at Jasper (fire reached the area about July 24, 2024) 8 pictures, 6.4 MB, hold the date on over 99% of
the pixels AlphaEarth lights, in an interval of 42 days.

## Notes

- Earth Search's `earthsearch:boa_offset_applied` says False on some 2022 files whose offset is already off. Taking it
  off twice gives NBR over 1 and pulls dates to early 2022. The reader now decides from the pixels. aef-biomass
  `scripts/tree_loss_tests.py` (its Sentinel-2 check of Riau, Nicaragua and Latvia) trusts the flag and was not rechecked.
- Leaving out pictures where the forest is not green did not help overall.
- Not tested: the pair and the halving chained with no embedding at all, slow loss, thinning, regrowth, any model.

## The whole chain with no embedding (`scripts/cheap_chain.py`, `results/cheap_chain/`)

Two green-season pictures find the loss, more are added only where the date is open. Settings fixed before the new places
were read. "Year" is the share of loss pixels dated to Hansen's own year (a 30 m Landsat map with its own errors).

| Place | Found, chain / AlphaEarth | Standing forest lit, chain / AlphaEarth | Year | Pictures tried, MB, CPU s |
|---|---|---|---|---|
| Arkhangelsk (new) | 83% / 93% | 1.3% / 0.1% | 99.7% | 16, 9.9, 2.6 |
| British Columbia (new) | 85% / 99% | 3.3% / 9.4% | 92% | 41, 10.6, 6.7 |
| Portugal, fire (new) | 85% / 80% | 19% / 1.0% | 93% | 6, 10.0, 2.4 |
| Harz, beetle (new) | 56% / 52% | 1.6% / 0.7% | 78% | 16, 12.5, 1.6 |
| Xingu (new) | 84% / 63% | 34% / 0.2% | 46% | 12, 7.3, 2.6 |
| Stoddard | 86% / 96% | 0.7% / 0.7% | 99.6% | 18, 12.8, 1.3 |
| Rondonia | 84% / 91% | 0.2% / 0.4% | 71% | 20, 15.1, 1.5 |
| Quebec (100 loss px) | 96% / 98% | 7.3% / 0.1% | 38% (154 px) | 23, 19.0, 1.7 |
| Riau (152 loss px) | 25% / 84% | 29% / 77% | too few (38 px) | 27, 35.5, 3.4 |
| Jasper, fire | 28% / 85% | 1.9% / 0.9% | 27% | 38, 14.0, 5.6 |

- Clean cut blocks in closed forest come out whole and dated (Arkhangelsk, Stoddard).
- Xingu: by the pictures, much of what lights is pasture and regrowth drying out between two dry seasons. "NBR over .4" is not
  a forest test there. Quebec and Portugal likely share the cause; not checked.
- Jasper: most of the forest reads under .4 before the fire, so it is never looked at, and only about a quarter of the
  loss found is dated to summer 2024.
- The month is not settled: at the five first places the chain's date is within 31 days of the date from every picture on
  32 to 64% of pixels, well under the planted test. Stoddard reads May 2023 from the chain, March 2023 from all pictures.
- With dating, the chain reads 7 to 36 MB a square; the AlphaEarth pair alone reads 16 to 45.
- Offset flag recheck, aef-biomass's Sentinel-2 check: 1 of 31 Riau pictures (2022), 1 of 32 Nicaragua (2025) and 0 of
  32 Latvia had the offset taken off twice (centers approximate). Each year there is a median of up to four pictures.
  The check itself was not rerun; its input pixels are no longer on disk.

## Land cover as the forest check (`scripts/cheap_gate.py`, `results/cheap_gate/`)

aef-biomass's map head (class and canopy height from the same AlphaEarth year) at the ten places. Found / standing lit:

| Rule | Xingu | Portugal | Jasper | Harz | Median of ten |
|---|---|---|---|---|---|
| Two pictures alone | .84 / .335 | .85 / .193 | .28 / .019 | .56 / .016 | .84 / .026 |
| Two pictures + class trees | .77 / .115 | .98 / .243 | .91 / .048 | .58 / .015 | .86 / .032 |
| Two pictures + 3 m | .55 / .041 | .70 / .190 | .89 / .022 | .56 / .015 | .79 / .018 |
| Class went from trees to not trees | .64 / .050 | .75 / .077 | .98 / .169 | .67 / .014 | .65 / .006 |
| AlphaEarth moved + old forest gate | .63 / .002 | .80 / .007 | .85 / .009 | .52 / .007 | .88 / .007 |
| AlphaEarth moved + class trees | .65 / .006 | .82 / .020 | .99 / .178 | .84 / .008 | .91 / .007 |

- The class says what was forest; it does not find the cut by itself. Arkhangelsk's lost ground still reads "trees" on 90%
  two summers on, Quebec's on 73%, Stoddard's on 68%.
- The head costs about .05 CPU s a square on an embedding already read.
- Jasper's "standing" ground is 3,168 px inside a burn; what lights there may be real. Not checked. Riau is unchanged by any rule.

## Watching for new cuts (`scripts/watch.py`, `results/watch/`)

One picture at a time, only what was known on each day. Forest from the year before (published AlphaEarth, land cover head says
trees); each new Sentinel-2 picture against the same pixel at the same season last year; an alert after a fall over .2 on 3
clear looks in a row. Rule picked from eight on the first five places, then run unchanged on the other five. Watched January
of the year to April 1 of the next, 23 to 30 pictures (at most two a month).

| Place | Hansen loss found | Standing forest lit | Alerts on ground Hansen also calls loss (any year) | Planted cuts found, median days to alert |
|---|---|---|---|---|
| Rondonia (picked on) | 88% | 0.4% | 92% | 96%, 49 |
| Stoddard (picked on) | 91% | 0.9% | 73% | 62%, 85 |
| Quebec (picked on, 100 px) | 93% | 0.05% | 58% | 85%, 82 |
| Riau (picked on, 152 px) | 50% | 0.1% | 60% | 67%, 138 |
| Jasper fire (picked on) | 98% | 36% of 584 px | 96% | real fire: 43 days |
| Arkhangelsk (held back) | 82% | 0.5% | 96% | no open ground to plant |
| British Columbia (held back) | 85% | 0.2% | 93% | 70%, 99 |
| Harz (held back) | 82% | 1.5% | 88% | 90%, 72 |
| Xingu (held back) | 60% | 2.5% | 89% | only 3 planted |
| Portugal fire (held back) | 98% | 22% of 1,618 px | 83% | none planted |

- Cost for a square-year: 17 to 48 MB, about .3 CPU s of arithmetic and .05 CPU s a picture to read, no GPU. The image tiles
  read cover about 420 km2 each, so a larger area shares most of the download.
- Two looks in place of three alerts 2 to 6 weeks sooner on planted cuts and lights 1.4 to 16 times the standing forest.
- The alert is slow because three clear looks at two pictures a month take weeks. Every pass, or radar, not tried.
- Standing ground inside the two burns is a small set beside the fire; not checked by eye.

## From nothing on disk (`scripts/on_the_fly.py`)

One 3 km square, two years of pictures, everything read live: 12.7 s at Riau, 11.6 s at Stoddard. Read soon after other reads of
the same files, so server caches may flatter it.

## Radar for cloudy places (`scripts/watch_radar.py`, `results/watch/*_radar.json`)

Sentinel-1 VH, one orbit, a fall of 2 dB on three looks, joined to the optical watcher (either one alerts).

| Place | Optical: Hansen found / standing lit / planted median days | Either |
|---|---|---|
| Riau | 50% / 0.1% / 138 | 50% / 0.2% / 31 |
| British Columbia | 85% / 0.2% / 99 | 93% / 1.7% / 31 |
| Harz | 82% / 1.5% / 72 | 85% / 2.4% / no faster |
| Xingu | 60% / 2.5% / only 3 planted | 65% / 5.3% |

- It helps where open ground is much darker than forest (Riau 4.5 dB, British Columbia 3.7) and hardly where it is not (Rondonia and
  Xingu 1.3 dB, Harz 0). Riau's planted cuts come from few open pixels, which flatters them. No rule was picked and held back.
- 30 to 122 MB a square-year, more than the optical pictures.

## The map (`forest_watch.py`, `scripts/live.py`, `web/forest_watch/`)

Scan a view with two years of the published embeddings, then load Sentinel-2 at a marked spot or anywhere. No model run, no GPU,
nothing saved. A scan covers the whole window: 956 km2 in 24 s, about 5 MB a 4.8 km2 block (four blocks a request, twice as fast as one); a square of 93 pictures since January 2023 in 9 to 12 s.
lazycogs 0.8 returns the same pixels as the rasterio reader (10 pictures at Stoddard, no difference).

- **Bare trees read as cuts.** With the watcher as graded above, a square near Stoddard lit 316 ha, 19% of it still low in a later
  summer. Hardwoods had been compared across leaf-out. The one graded year at Stoddard did not show it.
- **The fix** (`watch.leafy`): a forest that goes bare is only looked at in its unbroken leafy stretch. The same square: 44 ha, all
  still low later; the embeddings alone mark 51 ha there, the same shape. A forest that never goes bare keeps the whole year.
- Cost on the ten graded places, season told from one year (`scripts/watch_leafy.py`): eight unchanged; Stoddard 91% to 87% found
  with standing forest lit .9% to .4%; British Columbia 85% to 74%. The rule was shaped while looking at these places, so none of
  them is held back.
- The map tells the season from every year it reads (one year's clear pictures missed it in a neighboring square and lit 245 ha).
  Twelve squares (`scripts/live_check.py`): seven in New Hampshire and Vermont at 1 to 46 ha, at least 94% still low later in six of them (54% of 2 ha in the other). Told this way Harz, Jasper and British
  Columbia count as going bare too; finds there under this version are not graded.
- **Newer than the embeddings:** 25 ha cut May to August 2026 at -72.043, 43.173, seen in the August picture. Not in the 2025 vectors.
- Riau's square is 73% lit: a plantation cleared block by block in the pictures; the embeddings moved on 99.8% of what was lit
  through August 2025.
- Xingu: 73 ha, only 61% still low later. Fast regrowth, dry season or false alarms, not told apart.
- A winter cut in hardwoods is dated to the next leafy month, and a cut made during 2023 can be dated to early 2024.
- It shows loss only. Growth is gradual and neither step looks for it.

## Clear pictures only (the map, `scripts/live.py`; radar tried with `scripts/radar.py`)

- Every pass is checked at the spot itself: at most 3% cloud, 1% snow, then left out if hazier or whiter than the pictures both
  before and after it. Comparing with the usual look of the ground instead dropped every 2026 picture at Riau, since cut soil is bright.
- Kept: Stoddard 50 of 186 passes since 2023, Riau 14 of 157, Jasper 14 of 379. Looked at as contact sheets before the last
  change to the rule; at the two ends of the series a bright patch is let through, as it may be a new cut.
- Radar (month averages, VH) was shown for months without a clear picture and is no longer in the map: a cut is checked in optical
  pictures. What it showed:
  Riau: cleared blocks go dark one after another and are bright again within about a year. Stoddard: the 44 ha clearcut cannot be
  seen in any of five months.
- The map draws the embeddings' loss and the newer cuts as outlines of one kind, colored by year (below), patches of 50 pixels (about .4 ha) and up. The Sentinel-2 watcher only dates the
  clicked cut, inside a 3 km square around it. Cuts newer than 2025 come from
  a second pass over the whole window (`newer` in `scripts/live.py`): this year's Sentinel-2 against the same season last year, NBR down
  .2 on 3 clear looks and still down at the last, at 20 m.
- That pass against the 10 m watcher on its 2026 cuts: a 62 ha square 99% within 20 m, a patchy 25 ha one 92%; 99 to 100% of what it
  marks is near something the watcher marked. Both squares are near Stoddard, and the two share a rule, so this shows agreement, not truth.
- Cost: 344 km2 17 s for both passes; about 1,900 km2 18 s for the embeddings and 18 s for the second, 3.1 GB peak.


### The 2026 pass missed partial cuts (fixed)

- Missed around Stoddard: about 180 ha of 2025 to 2026 logging. Two causes: partial cuts with skid trails fall .12 to .2, not over .2, and a rule
  that a cut be low at the last look, which failed in fall color when the whole forest dips.
- Now: clear cut (.2) as the seed, grown through joined partial damage (.12), low on half the looks since. At least a tenth clear, 60 m wide somewhere.
- Stoddard 55 to 236 ha (31 pieces). Of 10 new pieces drawn at random before the last two tests, 9 show new cutting in the pictures and
  one (43.044, -72.035) does not; the "tenth clear" test removes it and was set from that one case.
- Rondonia 151 to 298 ha. Before the width test most new pieces were slivers on field edges; the rest have not been looked at again. A 23 ha
  block at -9.183, -63.200 is outlined and still looks like trees in June 2026.

## Clicking a cut

- It answers one thing: when that patch fell, with the least cloudy picture from either side of it (midsummer preferred where trees go bare).
- The date comes from the .2 rule only, so a partial cut is dated by its barest pixels: the 50 ha one at 43.142, -72.196 says September 2025
  though more of it fell in 2026.
- 15 to 20 s for a 3 km square, nearly all of it reading Sentinel-2; other cuts inside a square already read open at once.

## The year of every cut, and the month on a click

- The scan gives each cut a year: the first embedding year from which a pixel stays past the cutoff. The years between are read only for
  blocks with loss. A cut late in a year can first show in the next one. The month is worked out only for a cut that is clicked.
- Finding the month of every cut in the scan was tried and taken out: 119 of 127 cuts at Stoddard and 292 of 314 at Rondonia got one, usually
  within a month or two of the click's own answer, but it took 20 to 200 s more than the scan itself.

- "Lost" is the first year of cuts, 2018 to 2024, read against the embeddings of the year before. Pictures start in 2018, so Before is grayed out
  on cuts older than the first picture. 2018 has about as many clear days as later years at nine of ten places (not Riau), 2017 is thinner at all ten.
- The month is looked for from the January before the scan's year to the end of the year after. A click took 19 to 24 s, with pictures since 2019.

## The catalog and the clouds

- A catalog entry's bbox can hold a square that its picture does not: far from the equator a tile lies at an angle to it. Two squares near
  Arkhangelsk kept 5 and 6 pictures of about 580 passes, and Before and After fell on the same one. Of a day's tiles, the one whose footprint holds
  the most of the square is now used: 83 and 90 pictures there, 95 at Stoddard as before.
- Haze and smoke carry no cloud label. `sky` also gives how far each picture's blue lies over the clearest quarter's; the slider leaves out
  pictures over .01, any cloud over .1% of the window, and where trees go bare those more than 75 days from midsummer.

- Earth Search answers a page over about 6 MB with a 502: a page of 100 entries (2 MB) works, one of 400 does not, and 250 is at the edge. `catalog` asks
  for 100 a page, a year at a time, and reuses a list for every later step and click inside the same window.
- Pictures are clear in the 3 km around a cut but the window shows far more. `sky` reads the pictures' cloud labels over the whole window (1 to 2 s), and
  Before, After and the slider choose by it. Riau has no picture of 2023 free of cloud: the best has 3% of the window under it.

## Cuts since the last embedding year, over New Year

- `newer` looks at every year after the last published embedding, each against the year before it. It used to look at the current year
  only, so in January the year just over would have dropped out.
- Stand-in for January at Stoddard (embeddings cut off at 2024, pictures at January 15, 2026): 57 cuts found in 2025, 55 of them (99% of the
  area) touching loss in the 2025 embedding. With today's date the result is unchanged. How much 2025 loss it misses was not measured.

## Floodplain forest is marked as lost when it is not (open)

Guapore floodplain, 12.51 S, 64.40 W, 2022 against 2025, an 800 pixel square: 2,073 ha marked, Hansen has 21 ha of loss (through 2024).
Most of the marked ground still reads as trees in 2025, and the pictures show browner, drier trees and no cut blocks. Riau does the same
(596 ha marked, Hansen 4). Tried, each held against known loss:

| Rule added | River marked, ha | What it costs |
|---|---|---|
| None (now) | 2,073 | |
| Later year must not read as trees | 165 | Rondonia found 88 to 41%, Stoddard 95 to 24%, Arkhangelsk 85 to 5% |
| Twice the cutoff | 325 | Rondonia 88 to 70%, Arkhangelsk 85 to 47% |
| Moved more than in the years before | 2,021 to 2,036 | little, and no help |
| Unlike every one of the three years before | 1,018 | Xingu 69 to 49%, Portugal 80 to 65% |
| Sentinel-2 NBR down .12 or more | 633 | Rondonia 88 to 66%, Xingu 69 to 53% |
| Off mapped water (JRC), or not wetland (WorldCover) | 2,052, 2,072 | nothing, and no help: the maps call it forest |

None is in the map.

## Whole pieces of land instead of marked pixels

December 26, 2026, one 1,536 pixel square in Southern Amazonas (center near -9.36, -65.80), 2017 to 2025.

- The 2025 embeddings (8 principal components) are cut into pieces with Felzenszwalb's method. A piece with half or more of its pixels lost takes the
  year most of them fell in; touching pieces of one year are joined.
- At scale 100 the pieces hold 97% of the 15,305 ha marked, and 3% of what they cover was not marked. 84% of the loss inside them is of the piece's own year.
  Scale 30 gives the same; scale 300 covers 6% unmarked land and 78% is of the piece's year.
- Specks inside standing forest mostly drop out. Larger damaged patches of 2025 stay: in one checked square they were real damage that greened back, not clearing.
- The pieces come from the embeddings of the last year, not from the After picture. 2026 cuts are counted into the 2025 pieces.
