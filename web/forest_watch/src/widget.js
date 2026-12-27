// The forest map: a base that shows where forest is (Sentinel-2 or canopy height), the forest the yearly embeddings
// say was lost, and the Sentinel-2 pictures and dated cuts of one square. Work is asked of the notebook's process
// (scripts/live.py); every picture here is drawn by deck.gl-raster.
// Build: npm install && npm run build   (writes ../forest_watch.js, which the notebook loads)
import { MapboxOverlay } from "@deck.gl/mapbox";
import { GeoArrowPolygonLayer } from "@geoarrow/deck.gl-geoarrow";
import * as arrow from "apache-arrow";
import { COGLayer } from "@developmentseed/deck.gl-geotiff";
import { DecoderPool } from "@developmentseed/geotiff";
import * as maplibregl from "maplibre-gl";
import MAPLIBRE_CSS from "maplibre-gl/dist/maplibre-gl.css";
import MAP_WORKER from "../build/map-worker.txt";
import DECODE_WORKER from "../build/decode-worker.txt";

// marimo serves one file, so both workers travel inside it and start from memory
const inline = (code) => URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
maplibregl.setWorkerUrl(inline(MAP_WORKER));
const decodeUrl = inline(DECODE_WORKER);

const STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";
const S2 = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg";
const CANOPY = false;  // the canopy height base, off for now
const CHM = "https://data.source.coop/tge-labs/meta-chm-v2/";
const RES = 8.983111749910169e-05, X0 = -180, Y0 = 83.68570533713473, B = 256, N2 = 2;
const THIS = new Date().getFullYear(), MON = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const EMB = 2025;  // the last embedding year; 2017 is the first, so cuts can be told from 2018. Newer ones come from Sentinel-2 (/newer)
const YEARS = Array.from({ length: Math.max(EMB, THIS) - 2017 }, (_, i) => 2018 + i);
const SIZES = [.5, 1, 2, 3, 5, 10, 20, 50];  // hectares; patches under half of one are never outlined
const FIT = "fw-fit-on";
const HIDE = ["notebook-actions-dropdown", "cell-actions-button", "drag-button", "expand-output-button", "fullscreen-output-button",
  "chrome-sidebar", "chrome-footer", "chrome-controls-top-right", "chrome-controls-bottom-right"];
const FONTS = "https://fonts.googleapis.com/css2?family=Instrument+Sans:wdth,wght@75..100,400..700&display=swap";
const CSS = HIDE.map((t) => `html.${FIT} [data-testid='${t}']`).join(",") + `,html.${FIT} div[class*='top-[25vh]']{display:none!important}html.${FIT}{overflow:hidden}
.fw-pane{--card:rgba(26,29,33,.8);--line:rgba(255,255,255,.12);--text:#e6e9ec;--muted:#a7b0b9;--faint:rgba(255,255,255,.18);--cool:#56b4e9;--sel:rgba(255,255,255,.08);--on:#15181b;position:relative}
.fw-pane.fw-fit{position:fixed!important;inset:0!important;z-index:9999;margin:0!important;padding:0!important;max-width:none!important;max-height:none!important;overflow:hidden!important;background:#0e0e0e;border:0!important;border-radius:0!important;box-shadow:none!important}
.fw-pane :not(button):not(select):focus{outline:0!important}
.fw-ui{color:var(--text);font:14px/1.45 "Instrument Sans",ui-sans-serif,system-ui,sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
.fw-ui,.fw-ui *{box-sizing:border-box}
.fw-ui button,.fw-ui select{font:inherit;color:inherit}.fw-ui .fw-btn,.fw-ui .fw-spots button{font-size:12.5px}
.fw-ui button:focus-visible,.fw-ui select:focus-visible{outline:2px solid var(--cool);outline-offset:2px}
.fw-ui kbd{font:10.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--muted);border:1px solid var(--line);border-radius:4px;padding:1px 4px}
.fw-glass{background:var(--card);backdrop-filter:blur(18px) saturate(1.15);-webkit-backdrop-filter:blur(18px) saturate(1.15);border:1px solid var(--line);border-radius:10px;box-shadow:0 6px 22px rgba(0,0,0,.35)}
.fw-card{position:absolute;left:12px;bottom:12px;z-index:10000;width:352px;max-width:calc(100% - 24px);max-height:calc(100% - 24px);overflow:auto;padding:11px 13px 12px}
.fw-hd{display:flex;align-items:center;gap:8px;margin-bottom:9px}
.fw-hd b{font-size:13px;font-weight:600;flex:1}
.fw-ui select{height:26px;padding:0 6px;border:1px solid var(--line);border-radius:8px;background:#23272c;font-size:12.5px}
.fw-big{display:flex;align-items:flex-end;gap:11px;margin-top:11px}
.fw-big b{font-size:42px;line-height:.86;font-weight:600;letter-spacing:-.035em;font-stretch:88%;white-space:nowrap}
.fw-big span{font-size:12.5px;line-height:1.35;color:var(--muted)}
.fw-sub{font-size:11.5px;line-height:1.4;color:var(--muted);margin:7px 0 0}
.fw-row{display:flex;align-items:center;gap:8px;margin-top:7px}
.fw-lab{font-size:12px;color:var(--muted);min-width:38px}
.fw-seg{display:flex;gap:2px;padding:2px;border:1px solid var(--line);border-radius:9px;flex:1}
.fw-seg button{flex:1;border:0;background:none;color:var(--muted);padding:2px 6px;border-radius:7px;cursor:pointer;font-size:12.5px;white-space:nowrap}.fw-win{position:relative;flex:1;height:34px}.fw-win input{position:absolute;left:6px;top:0;width:calc(100% - 12px);height:22px;margin:0;background:none;pointer-events:none;-webkit-appearance:none;appearance:none}
.fw-win input::-webkit-slider-runnable-track{background:none;height:22px}.fw-win input::-moz-range-track{background:none;height:22px}
.fw-win input::-webkit-slider-thumb{pointer-events:auto;-webkit-appearance:none;appearance:none;width:16px;height:16px;margin-top:3px;border-radius:50%;background:var(--text);border:2px solid var(--on);cursor:grab}
.fw-win input::-moz-range-thumb{pointer-events:auto;width:12px;height:12px;border-radius:50%;background:var(--text);border:2px solid var(--on);cursor:grab}
.fw-win i{position:absolute;top:9px;height:4px;border-radius:2px}.fw-win .trk{left:14px;right:14px;background:var(--faint)}.fw-win .spn{background:var(--text)}
.fw-win .tks{position:absolute;left:14px;right:14px;top:21px;display:flex;justify-content:space-between;font-size:11px;line-height:1;color:var(--muted)}.fw-win .tks span{width:0;display:flex;justify-content:center}.fw-win .tks span.on{color:var(--text)}
.fw-seg button:hover{color:var(--text)}
.fw-seg button.on{background:var(--text);color:var(--on)}
.fw-btn{height:30px;padding:0 10px;display:inline-flex;align-items:center;justify-content:center;gap:7px;cursor:pointer;white-space:nowrap;border:1px solid var(--line);background:transparent;border-radius:8px;font-size:12.5px;flex:1}
.fw-btn:hover{border-color:rgba(255,255,255,.3);background:var(--sel)}
.fw-btn:disabled{opacity:.45;cursor:default}
.fw-spots{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:9px}
.fw-spots button{display:flex;justify-content:space-between;gap:6px;border:1px solid var(--line);background:none;border-radius:7px;padding:2px 8px;cursor:pointer;font-size:12.5px}
.fw-spots button:hover,.fw-spots button.on{background:var(--sel);border-color:rgba(255,255,255,.3)}
.fw-spots span{white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.fw-bars{display:flex;align-items:flex-end;gap:4px;margin-top:4px;font-size:12px;text-align:center}
.fw-bars div{flex:1;min-width:0}.fw-bars i{display:block;border-radius:2px 2px 0 0;margin:1px 0 3px}.fw-bars em{font-style:normal;font-size:11px;color:var(--muted)}
.fw-sw{width:13px;height:11px;border:2px solid;border-radius:2px;flex:none}
.fw-key{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--muted);margin-top:8px}
.fw-key i{width:34px;height:8px;border-radius:2px;flex:none}
/* the pictures card: the date, before and after, and one line to drag along */
.fw-time{position:absolute;left:376px;right:12px;bottom:12px;z-index:10000;padding:12px 18px 10px;display:none;max-width:900px}
.fw-time.up{display:block}
.fw-th{display:flex;align-items:center;gap:14px}
.fw-th b{font-size:18px;font-weight:600;letter-spacing:-.01em;flex:1}
.fw-th small{display:block;font-size:12px;font-weight:400;color:var(--muted);letter-spacing:0}
.fw-th .fw-seg{flex:none}.fw-th .fw-seg button{padding:4px 14px}
.fw-track{position:relative;height:36px;margin-top:6px;cursor:pointer;touch-action:none;border-radius:6px}
.fw-track:before{content:"";position:absolute;left:0;right:0;top:15px;height:6px;border-radius:3px;background:rgba(255,255,255,.16)}
.fw-track i{position:absolute;top:15px;height:6px;border-radius:3px;min-width:8px}
.fw-track u{position:absolute;top:8px;width:20px;height:20px;margin-left:-10px;border-radius:50%;background:#fff;pointer-events:none}
.fw-track s{position:absolute;top:27px;width:1px;height:5px;background:rgba(255,255,255,.28);pointer-events:none}.fw-track s.y{height:10px;background:rgba(255,255,255,.6)}
.fw-track u.off{width:12px;height:12px;top:12px;margin-left:-6px;background:#23272c;border:2px solid #fff}.fw-track.shut{cursor:default}.fw-track.shut u,.fw-track.shut i{opacity:.55}
.fw-th .fw-seg em{display:block;font-style:normal;font-size:11.5px;line-height:1.2;opacity:.8}.fw-th .fw-btn{height:36px}.fw-th .fw-btn.on{background:var(--text);color:var(--on)}.fw-btn.on kbd{color:var(--on);border-color:rgba(0,0,0,.35)}
.fw-tyr{display:flex;font-size:12px;color:var(--muted)}.fw-tyr span{flex:1}
.fw-load{height:3px;margin-top:12px;border-radius:2px;background:rgba(255,255,255,.12);overflow:hidden}
.fw-load i{display:block;height:100%;width:30%;border-radius:2px;background:var(--text);animation:fw-load 1.4s ease-in-out infinite alternate}
@keyframes fw-load{to{transform:translateX(233%)}}
@media (prefers-reduced-motion:reduce){.fw-load i{animation:none;width:100%;opacity:.5}}
.fw-gam{flex:1;min-width:0;display:flex;align-items:center;gap:7px;font-size:12px;color:var(--muted)}.fw-gam input{flex:1;min-width:0;width:0;accent-color:var(--text)}.fw-gam output{min-width:20px;color:var(--text)}
@media (max-width:820px){.fw-time{left:12px;bottom:auto;top:12px}}
.fw-bar{position:absolute;left:0;right:0;top:0;height:3px;z-index:10002;overflow:hidden;pointer-events:none;opacity:0;transition:opacity .3s}
.fw-bar.busy,.fw-bar.load{opacity:1}
.fw-bar i{position:absolute;top:0;height:3px;width:28%;background:linear-gradient(90deg,transparent,var(--text),transparent);animation:fw-run 1.2s ease-in-out infinite}
@keyframes fw-run{0%{left:-28%}100%{left:100%}}
.fw-msg{position:absolute;left:50%;transform:translateX(-50%);top:14px;z-index:10002;font-size:13px;padding:6px 12px;display:none;max-width:min(560px,calc(100% - 24px))}
.fw-trip{position:absolute;left:50%;transform:translateX(-50%);top:14px;z-index:10001;display:none;align-items:center;gap:8px;padding:8px 10px}.fw-trip.up{display:flex}.fw-trip .fw-btn{flex:none}.fw-trip b{min-width:190px;text-align:center;font-size:22px;line-height:1.1;font-weight:600}.fw-trip b small{display:block;font-size:12px;font-weight:400;color:var(--muted)}
.fw-msg.err{color:#f5c26b;user-select:text}
@media (prefers-reduced-motion:reduce){.fw-bar i{animation:none;left:0;width:100%}}
.fw-pane.fw-clean .fw-ui,.fw-pane.fw-clean .fw-bar{display:none!important}
`;
const MAP_CSS = `.fw-clean .maplibregl-ctrl,.fw-clean .deck-tooltip{display:none!important}
:host,canvas,.maplibregl-map{outline:0!important}
.maplibregl-ctrl-group{border:1px solid rgba(255,255,255,.12)!important;box-shadow:0 6px 22px rgba(0,0,0,.35)!important;border-radius:10px!important;background:rgba(26,29,33,.92)!important}
.maplibregl-ctrl-group button+button{border-top-color:rgba(255,255,255,.12)!important}
.maplibregl-ctrl button .maplibregl-ctrl-icon{filter:invert(1)}
.maplibregl-ctrl-scale,.maplibregl-ctrl-attrib{background:rgba(26,29,33,.8)!important;color:#c3cad1!important;border-color:#9ba5af!important;font:11px/1.5 "Instrument Sans",ui-sans-serif,system-ui,sans-serif!important}
.maplibregl-ctrl-attrib a{color:#c3cad1!important}.maplibregl-ctrl-attrib-button{filter:invert(1)}`;

const el_ = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const css = (c) => `rgb(${c.join(",")})`;
// matplotlib's viridis from .3 to 1: under .3 it is too dark to see over forest
const VIR = [[53, 95, 141], [42, 120, 142], [33, 145, 140], [34, 168, 132], [68, 191, 112], [122, 209, 81], [189, 223, 38], [253, 231, 37]];
const viridis = (t) => { const x = Math.max(0, Math.min(1, t)) * (VIR.length - 1), i = Math.min(VIR.length - 2, Math.floor(x)); return mix(VIR[i], VIR[i + 1], x - i); };
// canopy height in meters to a green that gets lighter with height; bare ground is left clear
const GREEN = Array.from({ length: 256 }, (_, h) => { const t = Math.min(h / 30, 1); return t < .5 ? mix([14, 52, 34], [46, 139, 87], t * 2) : mix([46, 139, 87], [205, 245, 178], t * 2 - 1); });
const name = (p) => say(p.date);
const quadkey = (x, y, z) => { let q = ""; for (let i = z; i > 0; i--) q += ((x >> (i - 1)) & 1) + 2 * ((y >> (i - 1)) & 1); return q; };
const say = (iso) => { const [y, m, d] = iso.split("-"); return `${MON[m - 1]} ${+d}, ${y}`; };
const ha1 = (v) => v >= 100 ? Math.round(v).toLocaleString("en-US") : v.toFixed(1);

// Pixels at a cut's edge often cross the cutoff a year off from the rest. A run of one year too small to be drawn by itself
// takes the year of the cut it touches most, so a cut is not broken up or full of slivers. Changes `a` in place.
function settle(a, W, least = 50) {
  for (let pass = 0, moved = true; moved && pass < 4; pass++) {
    moved = false; const seen = new Uint8Array(a.length);
    for (let s = 0; s < a.length; s++) {
      if (a[s] < 2 || seen[s]) continue;
      const v = a[s], cells = [s], by = new Map(); seen[s] = 1;
      for (let k = 0; k < cells.length; k++) {
        const c = cells[k], x = c % W;
        for (const n of [x ? c - 1 : -1, x < W - 1 ? c + 1 : -1, c - W, c + W]) {
          if (n < 0 || n >= a.length || a[n] < 2) continue;
          if (a[n] !== v) by.set(a[n], (by.get(a[n]) || 0) + 1); else if (!seen[n]) { seen[n] = 1; cells.push(n); }
        }
      }
      if (cells.length >= least || !by.size) continue;
      const to = [...by].reduce((m, n) => n[1] > m[1] ? n : m)[0]; for (const c of cells) a[c] = to; moved = true;
    }
  }
  return a;
}

// The marked pixels of one tile as whole pieces of land: a piece (`ids`) takes the year most of its loss fell in, all of it,
// or nothing where less than half of it was lost
function whole(a, ids) {
  let m = 0; for (const v of ids) if (v > m) m = v;
  const K = 16, n = new Uint32Array(m + 1), by = new Uint32Array((m + 1) * K), to = new Uint8Array(m + 1);
  for (let i = 0; i < a.length; i++) { n[ids[i]]++; if (a[i] > 1) by[ids[i] * K + a[i]]++; }
  for (let s = 0; s <= m; s++) { let sum = 0, top = 0; for (let v = 2; v < K; v++) { const c = by[s * K + v]; sum += c; if (c > by[s * K + top]) top = v; } if (sum >= n[s] / 2) to[s] = top; }
  return a.map((_, i) => to[ids[i]]);
}

// The perimeters of the marked patches of a pixel grid (0 = not marked), as lon/lat rings with nothing inside them.
// Side by side pixels are one patch while their values are within `near`; patches and holes under `least` pixels are
// left out. A ring runs through the middles of the pixel edges, so it does not step.
function perimeters(a, W, H, west, north, near = 0, least = 50) {
  const mark = (c) => [west + (c % W + .5) * RES, north - (Math.floor(c / W) + .5) * RES];
  const lab = new Int32Array(a.length), out = []; let id = 0;
  for (let s = 0; s < a.length; s++) {
    if (!a[s] || lab[s]) continue;
    const cells = [s], count = new Map(); lab[s] = ++id;
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k], x = c % W; count.set(a[c], (count.get(a[c]) || 0) + 1);
      for (const n of [x ? c - 1 : -1, x < W - 1 ? c + 1 : -1, c - W, c + W]) if (n >= 0 && n < a.length && a[n] && !lab[n] && Math.abs(a[n] - a[c]) <= near) { lab[n] = id; cells.push(n); }
    }
    if (cells.length < least) continue;
    const next = new Map(), V = W + 1, put = (p, q) => { const l = next.get(p); if (l) l.push(q); else next.set(p, [q]); };
    for (const c of cells) {  // each open side of a pixel, walked with the patch on the right
      const x = c % W, y = (c - x) / W, v = y * V + x;
      if (!y || lab[c - W] !== id) put(v, v + 1);
      if (x === W - 1 || lab[c + 1] !== id) put(v + 1, v + 1 + V);
      if (y === H - 1 || lab[c + W] !== id) put(v + 1 + V, v + V);
      if (!x || lab[c - 1] !== id) put(v + V, v);
    }
    const value = [...count].reduce((m, n) => n[1] > m[1] ? n : m)[0];
    for (const [p0, l0] of next) while (l0.length) {
      const path = []; let p = p0, area = 0;
      do {
        const q = next.get(p).pop(), px = p % V, py = (p - px) / V, qx = q % V, qy = (q - qx) / V;
        area += px * qy - qx * py; path.push([west + (px + qx) / 2 * RES, north - (py + qy) / 2 * RES]); p = q;
      } while (p !== p0 && next.get(p)?.length);
      const n = path.length;  // each corner drawn toward its neighbors, so the line follows the patch and not the pixels
      const soft = path.map((c, i) => [0, 1].map((k) => (path[(i + n - 1) % n][k] + 2 * c[k] + path[(i + 1) % n][k]) / 4));
      soft.push(soft[0]);
      if (area > 0 || -area / 2 >= 20) out.push({ id, hole: area < 0, path: soft, value, px: cells.length, at: mark(cells[cells.length >> 1]), some: cells.filter((c, i) => i % Math.ceil(cells.length / 40) === 0).map(mark) });
    }
  }
  return out;
}

const within = (P, x, y) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
const inside = (d, x, y) => d.polys.some((p) => within(p[0], x, y));

// The rings of perimeters() as one feature a patch: its outer rings, the largest first, each with its own holes
function features(rings, from) {
  const by = new Map(); for (const r of rings) { const l = by.get(r.id); if (l) l.push(r); else by.set(r.id, [r]); }
  return [...by.values()].map((l) => {
    const outer = l.filter((r) => !r.hole).sort((a, b) => b.path.length - a.path.length), polys = outer.map((r) => [r.path]);
    if (!polys.length) return null;
    for (const h of l) if (h.hole) (polys.find((p) => within(p[0], ...h.path[0])) || polys[0]).push(h.path);
    return { polys, path: outer[0].path, px: outer[0].px, at: outer[0].at, year: from + outer[0].value - 1 };
  }).filter(Boolean);
}

// The cuts as a GeoArrow table: a multipolygon, a year and a color a row
function table(cuts, hue) {
  const xy = [], ring = [0], poly = [0], geom = [0], rgba = new Uint8Array(cuts.length * 4);
  cuts.forEach((d, i) => {
    rgba.set([...hue(d.year), 255], i * 4);
    for (const p of d.polys) { for (const r of p) { for (let k = r.length - 1; k >= 0; k--) xy.push(r[k][0], r[k][1]); ring.push(xy.length / 2); } poly.push(ring.length - 1); }
    geom.push(poly.length - 1);
  });
  const f = (name, type, metadata) => new arrow.Field(name, type, false, metadata), n = cuts.length;
  const list = (child, off, name) => arrow.makeData({ type: new arrow.List(f(name, child.type)), length: off.length - 1, nullCount: 0, valueOffsets: Int32Array.from(off), child });
  const pairs = arrow.makeData({ type: new arrow.FixedSizeList(2, f("xy", new arrow.Float64())), length: xy.length / 2, nullCount: 0, child: arrow.makeData({ type: new arrow.Float64(), data: Float64Array.from(xy) }) });
  const geometry = list(list(list(pairs, ring, "vertices"), poly, "rings"), geom, "polygons");
  const year = arrow.makeData({ type: new arrow.Int32(), data: Int32Array.from(cuts, (d) => d.year) });
  const color = arrow.makeData({ type: new arrow.FixedSizeList(4, f("rgba", new arrow.Uint8())), length: n, nullCount: 0, child: arrow.makeData({ type: new arrow.Uint8(), data: rgba }) });
  const schema = new arrow.Schema([f("geometry", geometry.type, new Map([["ARROW:extension:name", "geoarrow.multipolygon"]])), f("year", year.type), f("color", color.type)]);
  return new arrow.RecordBatch(schema, arrow.makeData({ type: new arrow.Struct(schema.fields), length: n, nullCount: 0, children: [geometry, year, color] }));
}

function render({ model, el }) {
  const D = JSON.parse(model.get("data")), API = `http://${location.hostname}:${D.port}`;
  if (!document.getElementById("fw-font")) { const f = el_("link"); f.id = "fw-font"; f.rel = "stylesheet"; f.href = FONTS; document.head.append(f); }
  document.getElementById("fw-css")?.remove();
  const st = el_("style"); st.id = "fw-css"; st.textContent = CSS; document.head.append(st);
  let host = el;
  while (host.getRootNode() !== document && host.getRootNode().host) host = host.getRootNode().host;
  let pane = host.parentElement || host;
  while (pane.parentElement && getComputedStyle(pane).display === "contents") pane = pane.parentElement;
  pane.classList.add("fw-pane");
  const mapCss = el_("style"); mapCss.textContent = MAPLIBRE_CSS + MAP_CSS;
  const box = el_("div"); box.style.cssText = "width:100%;height:100vh;background:#0e0e0e";
  el.append(mapCss, box);

  const S = { base: "sat", gamma: 1.5, marks: true, from: YEARS[0], until: YEARS[YEARS.length - 1], since: 2017, to: EMB, last: THIS, size: 1, follow: true, kind: "fields", walk: null, two: { fields: [], outlines: [] }, all: [], lost: [], spots: [], ha: 0, forest: 0, scanning: 0, look: null, pic: 0, mapReady: false };
  const card = el_("div", "fw-ui fw-card fw-glass", `
<div class='fw-hd'><b>Forest loss</b><select data-k='place' title='go to a place'>${D.places.map((p, i) => `<option value='${i}'${p[0] === D.start ? " selected" : ""}>${p[0]}</option>`).join("")}</select></div>
<div class='fw-row'><span class='fw-lab'>View</span><div class='fw-seg' data-k='base'><button data-v='sat'>Imagery</button><button data-v='plain'>Segments</button>${CANOPY ? "<button data-v='chm'>Canopy</button>" : ""}</div><kbd>Space</kbd></div>
<div class='fw-key' data-k='chmkey'><span>0 m</span><i style='width:90px;background:linear-gradient(90deg,${[1, 8, 15, 22, 30].map((h) => css(GREEN[h])).join(",")})'></i><span>30 m and up</span></div>
<div class='fw-row'><span class='fw-lab'>Lost</span><div class='fw-win' data-k='win' title='The years cuts are shown for: drag either end'><i class='trk'></i><i class='spn'></i><div class='tks'>${YEARS.map((y) => `<span>${y}</span>`).join("")}</div>${["from", "until"].map((k) => `<input type='range' min='0' max='${YEARS.length - 1}' step='1' data-w='${k}' aria-label='${k === "from" ? "first" : "last"} year of cuts'>`).join("")}</div></div>
<div class='fw-row'><span class='fw-lab'>Size</span><label class='fw-gam' title='Leaves out smaller cuts'><input type='range' min='0' max='${SIZES.length - 1}' step='1' data-t='size' aria-label='smallest cut shown'><output style='min-width:78px'></output></label></div>
<div class='fw-row'><span class='fw-lab'>Shapes</span><div class='fw-seg' data-k='kind'><button data-v='fields' title='whole pieces of the last year\'s land, each in the year it was lost'>Whole fields</button><button data-v='outlines' title='the marked pixels as they are'>Pixels</button></div><kbd>G</kbd></div>
<div class='fw-row'><button class='fw-btn' data-k='scan'>Load segments <kbd>S</kbd></button><button class='fw-btn' data-k='look'>Load imagery <kbd>I</kbd></button></div>
<div class='fw-row'><button class='fw-btn' data-k='walk'>Step through the years <kbd>[</kbd> <kbd>]</kbd></button></div>
<div class='fw-row' data-k='pics' style='display:none'><label class='fw-gam'>Gamma <input type='range' min='1' max='2.6' step='.05' value='${S.gamma}' data-t='gamma'><output>${S.gamma.toFixed(1)}</output></label></div>
<div data-k='found'></div>`);
  const time = el_("div", "fw-ui fw-time fw-glass");
  const bar = el_("div", "fw-bar", "<i></i>"), msg = el_("div", "fw-ui fw-msg fw-glass");
  const trip = el_("div", "fw-ui fw-trip fw-glass", "<button class='fw-btn' data-d='-1' aria-label='back'>&#8249;</button><b></b><button class='fw-btn' data-d='1' aria-label='forward'>&#8250;</button><button class='fw-btn' data-d='play'>Play <kbd>P</kbd></button><button class='fw-btn' data-d='end'>Close <kbd>Esc</kbd></button>");
  pane.append(card, time, bar, msg, trip);
  const q = (k) => card.querySelector(`[data-k='${k}']`);
  const tell = (t, err) => { msg.textContent = t || ""; msg.classList.toggle("err", !!err); msg.style.display = t ? "block" : "none"; bar.classList.toggle("busy", !!t && !err); };
  const seg = (root, v) => root.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === String(v)));

  const p0 = D.places.find((p) => p[0] === D.start) || D.places[0];
  const map = new maplibregl.Map({ container: box, style: STYLE, center: [p0[1], p0[2]], zoom: 12, attributionControl: false });
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: `Sentinel-2 cloudless 2025 by EOX (modified Copernicus data)${CANOPY ? " | Canopy height v2: Meta" : ""} | AlphaEarth Foundations: Google` }), "top-right");
  // the credits start folded to their button; maplibre opens them once, when the first of them arrives
  let folded = false;
  const fold = () => { const c = box.querySelector(".maplibregl-ctrl-attrib.maplibregl-compact"); if (folded || !c) return; folded = true; c.classList.remove("maplibregl-compact-show"); c.removeAttribute("open"); };
  fold(); map.on("styledata", fold); map.on("load", fold);
  map.addControl(new maplibregl.NavigationControl(), "top-right");
  map.addControl(new maplibregl.ScaleControl(), "top-left");
  const overlay = new MapboxOverlay({ interleaved: false, layers: [], pickingRadius: 6 });
  map.addControl(overlay);
  map.on("load", () => {
    const under = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    map.addSource("s2", { type: "raster", tiles: [S2], tileSize: 256, maxzoom: 15 });
    map.addLayer({ id: "s2", type: "raster", source: "s2", paint: { "raster-brightness-max": .92 } }, under);
    S.mapReady = true; draw();
  });

  // ---- drawing ----
  const pool = new DecoderPool({ size: 4, createWorker: () => new Worker(decodeUrl, { type: "module" }) });
  const paint = (device, px, w, h, smooth) => device.createTexture({ data: new ImageData(px, w, h), width: w, height: h, sampler: { minFilter: smooth ? "linear" : "nearest", magFilter: smooth ? "linear" : "nearest", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" } });
  const heights = async (image, o) => {
    const { array: a } = await image.fetchTile(o.x, o.y, { pool: o.pool, signal: o.signal, boundless: false });
    const src = a.layout === "band-separate" ? a.bands[0] : a.data, n = a.width * a.height, px = new Uint8ClampedArray(n * 4);
    for (let i = 0, k = 0; i < n; i++, k += 4) { const h = src[i]; if (!h || h === 255) continue; const c = GREEN[h]; px[k] = c[0]; px[k + 1] = c[1]; px[k + 2] = c[2]; px[k + 3] = 255; }
    return { image: paint(o.device, px, a.width, a.height), width: a.width, height: a.height, byteLength: n * 4 };
  };
  // the picture's own colors, brightened in the shader: gamma lifts dark forest most and bright soil least
  const Gamma = { name: "gamma", fs: "uniform gammaUniforms {\n  float power;\n} gamma;\n", inject: { "fs:DECKGL_FILTER_COLOR": "if (color.a < 0.01) discard; color.rgb = pow(max(color.rgb, 0.0), vec3(gamma.power));" },
    uniformTypes: { power: "f32" }, getUniforms: (p) => ({ power: p.power ?? 1 }) };
  const photo = async (image, o) => {
    const { array: a } = await image.fetchTile(o.x, o.y, { pool: o.pool, signal: o.signal, boundless: false });
    const n = a.width * a.height, px = new Uint8ClampedArray(n * 4), apart = a.layout === "band-separate", c = a.count;
    for (let i = 0, k = 0; i < n; i++, k += 4) { for (let j = 0; j < 3; j++) px[k + j] = apart ? a.bands[j][i] : a.data[i * c + j]; px[k + 3] = px[k] | px[k + 1] | px[k + 2] ? 255 : 0; }
    // the last two pixels along a picture's edge are half dark: they are left out, then the empty ones beside a full one take
    // its color, still clear, since smoothing would else draw a dark line there
    const W = a.width, beside = (i, full) => { for (const m of [i % W ? i - 1 : -1, (i + 1) % W ? i + 1 : -1, i - W, i + W]) if (m >= 0 && m < n && !!px[m * 4 + 3] === full) return m; return -1; };
    for (let pass = 0; pass < 2; pass++) { const edge = []; for (let i = 0; i < n; i++) if (px[i * 4 + 3] && beside(i, false) >= 0) edge.push(i); for (const i of edge) px[i * 4 + 3] = 0; }
    for (let i = 0; i < n; i++) if (!px[i * 4 + 3]) { const m = beside(i, true); if (m >= 0) for (let j = 0; j < 3; j++) px[i * 4 + j] = px[m * 4 + j]; }
    return { image: paint(o.device, px, a.width, a.height, true), width: a.width, height: a.height, byteLength: n * 4 };
  };
  const drop = (t) => t.content?.image?.destroy?.();
  const canopy = (id, url) => new COGLayer({ id, source: url, pool, getTileData: heights, renderTile: (d) => ({ image: d.image }), onTileUnload: drop, onTileError: () => {}, onError: () => true });
  const canopyLayers = () => {
    if (map.getZoom() < 8.5) return [canopy("chm-wide", CHM + "overview/chm_overview_z8.tif")];
    const b = map.getBounds(), n = 1024, tx = (x) => Math.floor((x + 180) / 360 * n), ty = (y) => Math.floor((1 - Math.log(Math.tan(Math.PI / 4 + y * Math.PI / 360)) / Math.PI) / 2 * n), out = [];
    for (let y = ty(b.getNorth()); y <= ty(b.getSouth()); y++) for (let x = tx(b.getWest()); x <= tx(b.getEast()); x++) { const k = quadkey(x, y, 10); out.push(canopy("chm-" + k, CHM + "chm/" + k + ".tif")); }
    return out.slice(0, 40);
  };
  // Outlines are one plain light gray; the year is told by stepping, not by color
  const LIGHT = [232, 235, 238], WAIT = [38, 42, 46];
  const hue = () => LIGHT, swatch = () => "";
  const ring = (w, n, dx, dy) => [[w, n], [w + dx, n], [w + dx, n - dy], [w, n - dy], [w, n]];
  const upTo = () => { const p = S.follow && S.base !== "chm" && showing(); return p ? +p.date.slice(0, 4) : 9999; };
  const fills = new Map();  // a date: the tiles beside its picture, and the window they were found for
  // the picture takes the place of what is drawn already, and shows nowhere else
  const CUTOUT = { blend: true, blendColorOperation: "add", blendAlphaOperation: "add", blendColorSrcFactor: "dst-alpha", blendColorDstFactor: "zero", blendAlphaSrcFactor: "zero", blendAlphaDstFactor: "one" };
  function draw() {
    if (!S.mapReady) return;
    // two views: the segments on the dark map, or a whole picture. `at` is the year stepped to
    const at = S.walk === null ? null : stops()[S.walk], bare = S.base === "plain", pic = bare ? S.pair?.after : showing(), L = [];
    map.setLayoutProperty("s2", "visibility", S.base !== "chm" && !bare ? "visible" : "none");
    if (S.base === "chm") L.push(...canopyLayers());
    const photoLayer = (id, href, on, cut) => new COGLayer({ id, source: href, parameters: cut ? CUTOUT : {}, opacity: on ? 1 : 0, pool, getTileData: photo, onTileUnload: drop, renderTile: (d) => ({ image: d.image, renderPipeline: [{ module: Gamma, props: { power: 1 / S.gamma } }] }), updateTriggers: { renderTile: S.gamma }, onTileError: (e) => console.error(e) });
    // the other of Before and After waits under it, unseen, so a flip has its pictures already
    const stack = (p, on, cut) => [...(fills.get(p.date)?.tiles || []).map((t) => photoLayer(`fill-${p.date}-${t.id}`, t.href, on, cut)), photoLayer("s2-" + p.date, p.href, on, cut)];
    if (S.base !== "chm") { for (const p of S.warm || at ? both() : []) if (p.date !== pic?.date) L.push(...stack(p, false)); if (pic && !bare) L.push(...stack(pic, true)); }
    // The cuts, a layer a year. They stay loaded: the base only turns their fill on or off, and the year up only shows or hides
    // layers. A layer's outline is ready before its fill, so a new set waits unseen under the old one until it is whole.
    const cap = at ? at : bare && S.pair?.after ? +S.pair.after.date.slice(0, 4) : upTo(), now = performance.now();
    if (!S.next && S.live?.lost !== S.lost && !(S.scanning && S.lost.length && now - (S.made || 0) < 2000)) {
      const by = new Map(); for (const d of S.lost) { const l = by.get(d.year); if (l) l.push(d); else by.set(d.year, [d]); }
      S.setId = (S.setId || 0) + 1; S.made = now;
      S.next = { lost: S.lost, years: [...by].map(([y, shown]) => ({ y, shown, id: `lost-${S.setId}-${y}`, batch: table(shown, hue) })) };
      if (!S.next.years.length) { S.live = S.next; S.next = null; } else requestAnimationFrame(swap);
    }
    if (S.chosen?.shape !== S.sel) S.chosen = S.sel ? { shape: S.sel, y: 0, shown: [S.sel], id: `one-${S.setId = (S.setId || 0) + 1}`, batch: table([S.sel], hue) } : null;
    const shapes = (d, on) => new GeoArrowPolygonLayer({ id: d.id, data: d.batch, getPolygon: d.batch.getChildAt(0).data[0], filled: true, stroked: true, getFillColor: WAIT, getLineColor: bare ? WAIT : LIGHT, updateTriggers: { getLineColor: bare },
      _subLayerProps: { fill: { opacity: bare ? 1 : 0 } }, getLineWidth: 16, lineWidthUnits: "meters", lineWidthMinPixels: .4, lineWidthMaxPixels: 1.5, lineJointRounded: true, visible: on, pickable: true, earcutWorkerUrl: null,
      onClick: (i) => { const c = d.shown[i.index]; if (!S.sel && c && S.walk === null) goSpot(S.spots.find((x) => x.shape === c) || { lon: i.coordinate[0], lat: i.coordinate[1], shape: c }); return true; } });
    const seen = (d) => bare && S.marks && !S.sel && d.y <= cap;  // on the base map alone: nothing is ever drawn over the imagery
    if (S.next) for (const d of S.next.years) L.push(shapes(d, false));
    if (S.live) for (const d of S.live.years) L.push(shapes(d, !!seen(d)));
    if (S.chosen) L.push(shapes(S.chosen, bare && S.marks));
    // on the base map After is drawn last and only where a shape is: the clearings, cut out of the picture
    if (bare && pic) L.push(...stack(pic, true, true));
    S.drawn = { shown: S.chosen ? S.chosen.shown : (S.live?.years || []).filter(seen).flatMap((d) => d.shown) };
    const cutAt = (layer, k) => [...(S.live?.years || []), S.chosen].find((d) => d && d.id === layer?.id)?.shown[k];

    overlay.setProps({ layers: L, onClick: (i) => { if (!i.object && i.coordinate) ground(...i.coordinate); }, getCursor: ({ isHovering }) => isHovering ? "pointer" : "grab", getTooltip: ({ object, index, layer }) => { const d = !S.clean && object && !S.sel && cutAt(layer, index); return d && S.px ? `${d.year}, ${ha1(d.px * S.px)} ha` : null; } });
  }
  // the new set of cuts takes over once every year's fill is there
  function swap() {
    if (!S.next) return;
    const all = overlay._deck?.layerManager?.getLayers() || [];
    if (!S.next.years.every((d) => all.some((l) => l.id === d.id + "-fill" && l.state?.triangles))) { requestAnimationFrame(swap); return; }
    S.live = S.next; S.next = null; draw();
    if (S.live.lost !== S.lost) setTimeout(draw, 2050);
  }
  let wait = 0;
  map.on("move", () => { cancelAnimationFrame(wait); wait = requestAnimationFrame(draw); });

  // ---- step one: scan the view with the yearly embeddings ----
  let run = 0;
  async function scan(sure) {
    const me = ++run, b = map.getBounds(), from = Math.min(S.from, EMB) - 1, to = Math.min(S.until, EMB); // the first year of cuts takes the embeddings of the year before to see them
    // every block the window touches, N2 x N2 a request, from the middle out
    const row = (y) => Math.floor((Y0 - y) / RES / B / N2) * N2, col = (x) => Math.floor((x - X0) / RES / B / N2) * N2;
    const i0 = row(b.getNorth()), i1 = row(b.getSouth()) + N2 - 1, j0 = col(b.getWest()), j1 = col(b.getEast()) + N2 - 1;
    const H = i1 - i0 + 1, W = j1 - j0 + 1, jobs = [], size = `${i0},${i1},${j0},${j1}`;
    if (H * W > 600 && sure !== true && S.sure !== size) {  // never cut short in silence: say what it takes, and scan it all if asked again
      S.sure = size; tell(`This view is ${(H * W * 4.7 / 1000).toFixed(1)} to ${(H * W * 2.35 * (to - from + 1) / 1000).toFixed(1)} GB of embeddings, around ${Math.ceil(H * W * .08 / 60)} to ${Math.ceil(H * W * .04 * (to - from + 1) / 60)} minutes. Scan again to read it all, or zoom in.`, true); return;
    }
    const all = new Uint8Array(H * W * B * B);
    const ids = new Map(); S.walk = null; walked();
    S.two = { fields: [], outlines: [] }; S.all = []; S.lost = []; S.spots = []; S.scanned = null; if (S.sel) letGo(); S.since = from; S.to = to; S.last = Math.max(to, S.until); S.px = (RES * 111320) ** 2 * Math.cos((b.getNorth() + b.getSouth()) / 2 * Math.PI / 180) / 1e4;
    const cuts = (a, W, west, north) => features(perimeters(settle(a.map((v) => v > 1 ? v : 0), W), W, a.length / W, west, north), from).sort((p, r) => p.year - r.year);
    for (let i = i0; i <= i1; i += N2) for (let j = j0; j <= j1; j += N2) jobs.push([i, j]);
    const mid = [(i0 + i1 - 1) / 2, (j0 + j1 - 1) / 2]; jobs.sort((p, r) => Math.hypot(p[0] - mid[0], p[1] - mid[1]) - Math.hypot(r[0] - mid[0], r[1] - mid[1]));
    const t0 = performance.now(), total = jobs.length; let done = 0, bad = 0;
    S.scanning = total; tell(`Loading the segments, ${from} to ${to}: 0%`); draw();
    try {
      const was = await (await fetch(API + "/bytes")).json();
      const work = async () => {
        for (let job; (job = jobs.shift());) {
          const [i, j] = job, r = await fetch(`${API}/scan/${from}/${to}/${i}/${j}/${N2}`, { cache: "no-store" });
          if (me !== run) return;
          done++; tell(`Loading the segments, ${from} to ${to}: ${Math.round(100 * done / total)}%`);
          if (!r.ok) { bad++; continue; }
          const raw = await r.arrayBuffer(), Q = B * N2, a = new Uint8Array(raw, 0, Q * Q), id = new Uint16Array(raw.slice(Q * Q));
          if (me !== run) return;
          ids.set(`${i},${j}`, id);
          for (let y = 0; y < Q; y++) all.set(a.subarray(y * Q, y * Q + Q), ((i - i0) * B + y) * W * B + (j - j0) * B);
          const put = (k, v) => { S.two[k] = S.two[k].concat(cuts(v, Q, X0 + j * B * RES, Y0 - i * B * RES)); };
          put("outlines", a); put("fields", whole(a, id)); S.all = S.two[S.kind]; S.lost = chosen(); draw();
        }
      };
      await Promise.all(Array.from({ length: 6 }, work));
      if (me !== run) return;
      const now = await (await fetch(API + "/bytes")).json();
      // the years can be stepped through now; the newest cuts join when they are read
      const mark_ = (s2, late) => { S.scanned = { box: [X0 + j0 * B * RES, Y0 - (i1 + 1) * B * RES, X0 + (j1 + 1) * B * RES, Y0 - i0 * B * RES], from, to, km2: H * W * B * B * S.px / 100, sec: (performance.now() - t0) / 1000, mb: (now - was) / 1e6, s2, late }; };
      tally(); mark_(0, ""); found(); draw();
      // cuts since the last embedding year, from Sentinel-2, into the same map of cuts; in bands, to bound the memory
      const t1 = performance.now(), rows = Math.max(N2, Math.floor(400 / Math.max(1, THIS - to) / W / N2) * N2), h = B / 2; let late = "";
      if (S.last > to) for (let i = i0; i <= i1; i += rows) {
        const e = Math.min(i + rows - 1, i1);
        tell(`Segments to ${S.to} are ready: Space shows them. Still adding ${THIS}${H > rows ? `, ${Math.round(100 * (i - i0) / H)}%` : ""}`);
        const r = await fetch(`${API}/newer/${i}/${e}/${j0}/${j1}/${to}`, { cache: "no-store" });
        if (me !== run) return;
        if (!r.ok) { late = (await r.json()).error || "read failed"; continue; }
        const a = new Uint8Array(await r.arrayBuffer()), w = W * h;
        if (me !== run) return;
        for (let y = 0; y < (e - i + 1) * h; y++) for (let x = 0; x < w; x++) if (a[y * w + x]) {
          const k = ((i - i0) * B + 2 * y) * W * B + 2 * x;
          for (const n of [k, k + 1, k + W * B, k + W * B + 1]) if (all[n] < 2) all[n] = 1 + to + a[y * w + x] - from;
        }
      }
      const s2 = (performance.now() - t1) / 1000;
      // again as one, so no patch is cut at a block's edge; the pieces with the newest cuts counted in
      const full = new Uint8Array(all.length), Q = B * N2;
      for (const [k, id] of ids) {
        const [i, j] = k.split(",").map(Number), a = new Uint8Array(Q * Q), at = (y) => ((i - i0) * B + y) * W * B + (j - j0) * B;
        for (let y = 0; y < Q; y++) a.set(all.subarray(at(y), at(y) + Q), y * Q);
        const f = whole(a, id); for (let y = 0; y < Q; y++) full.set(f.subarray(y * Q, y * Q + Q), at(y));
      }
      const one = (v) => cuts(v, W * B, X0 + j0 * B * RES, Y0 - i0 * B * RES);
      S.two = { fields: one(full), outlines: one(all) }; S.all = S.two[S.kind];
      tally();
      mark_(s2, late);
      tell(bad ? `${bad} of ${total} reads failed; the totals leave them out` : late ? `Cuts since ${S.to} are not included: ${late}` : "", bad || late);
    } catch (e) { if (me === run) tell("The scan failed: " + e.message, true); }
    if (me === run) { S.scanning = 0; found(); draw(); if (S.walk !== null) walked(); }
  }
  // the cuts of the years between the slider's two ends, of the smallest size or more
  const chosen = () => S.all.filter((d) => d.year >= S.from && d.year <= S.until && d.px * S.px >= S.size);
  function tally() {
    S.lost = chosen();
    S.spots = S.lost.map((d) => ({ ha: d.px * S.px, lon: d.at[0], lat: d.at[1], shape: d })).sort((a, b) => b.ha - a.ha);
    S.ha = S.spots.reduce((a, b) => a + b.ha, 0);
  }
  // hectares a year, early years dark and late ones light; the map itself has no year colors
  function bars(R) {
    const Y = Array.from({ length: S.until - S.from + 1 }, (_, i) => S.from + i), ha = Y.map((y) => S.spots.reduce((t, s) => t + (s.shape.year === y ? s.ha : 0), 0)), top = Math.max(...ha, .01), few = Y.length <= 5;
    return `<p class='fw-sub'>Hectares cut each year</p><div class='fw-bars'>${Y.map((y, i) => `<div title='${y}: ${ha1(ha[i])} ha'><em>${few ? ha1(ha[i]) : ""}</em><i style='height:${Math.max(3, 40 * ha[i] / top)}px;background:${css(viridis(Y.length > 1 ? i / (Y.length - 1) : 1))}'></i>${few ? y : "'" + String(y).slice(2)}</div>`).join("")}</div>`;
  }
  function found() {
    const R = S.scanned;
    q("found").innerHTML = !R ? "<p class='fw-sub'>Load imagery, choose Before and After, then load the segments.</p>" :
      `<div class='fw-big'><b>${ha1(S.ha)}</b><span>hectares of forest lost<br>${S.from === S.until ? `in ${S.from}` : `${S.from} to ${S.until}`}, ${S.spots.length.toLocaleString("en-US")} cuts of ${S.size} ha or more</span></div>` +
      bars(R) +
      `<p class='fw-sub'>Largest cuts</p>` +
      `<div class='fw-spots' style='margin-top:5px'>${S.spots.slice(0, 8).map((s, i) => `<button data-i='${i}'><span>${swatch(s.shape.year)}${s.shape.year}</span><span>${ha1(s.ha)} ha</span></button>`).join("")}</div>` +
      `<p class='fw-sub'>A cut late in a year can show up in the next one. ${Math.round(R.km2)} km² scanned in ${R.sec.toFixed(0)} s.</p>`;
    card.querySelectorAll(".fw-spots button").forEach((b) => { b.onclick = () => goSpot(S.spots[+b.dataset.i], true); });
  }

  // ---- step two: the pictures of one square, and the month each cut in it began ----
  let ask = 0;
  // a click inside an outline is a click on that cut; anywhere else lets go of the one in focus
  const ground = (lon, lat) => {
    if (S.clean || S.walk !== null) return;
    if (S.sel) { if (!inside(S.sel, lon, lat)) release(); return; }
    if (!S.marks || S.base !== "plain") return;  // nothing to be seen there to click
    const s = S.spots.filter((x) => x.shape.year <= upTo() && inside(x.shape, lon, lat)).pop(); if (s) goSpot(s);  // the smallest, when one lies in another
  };
  card.addEventListener("click", (e) => { if (S.sel && !e.target.closest("button,select,label")) release(); });
  // back to every cut. The pictures on the map stay as they are
  const letGo = () => {
    if (S.finding || S.sel) { ask++; S.finding = false; q("look").disabled = false; }
    S.sel = null;
    if (S.look) { S.look = { ...S.look, shape: null, span: null, cut: S.look.cut.map(() => 0) }; timeline(); } else time.classList.remove("up");
  };
  const release = () => {
    letGo(); if (!S.scanning) tell(""); state();
    card.querySelectorAll(".fw-spots button").forEach((b) => b.classList.remove("on")); draw();
  };
  // the pictures put away, back to the base map: only when asked, with Esc, and never while they are locked
  const away = () => { ask++; S.look = S.pair = S.warm = null; clearInterval(S.poll); bar.classList.remove("load"); time.classList.remove("up"); state(); draw(); };
  const goSpot = (s, listed) => {
    if (S.clean) return;
    card.querySelectorAll(".fw-spots button").forEach((b) => b.classList.toggle("on", S.spots[+b.dataset.i] === s));
    // a click never moves or zooms the map. Only a cut picked from the list that is outside the
    // window or behind a card is slid into the open, at the same zoom
    const at = map.project([s.lon, s.lat]), w = box.clientWidth, h = box.clientHeight, wide = w > 820, c = card.getBoundingClientRect(), o = box.getBoundingClientRect();
    const hidden = at.x < 0 || at.y < 0 || at.x > w || at.y > h || (at.x < c.right - o.left + 10 && at.y > c.top - o.top - 10) || at.y > h - 140;
    if (listed && hidden) map.panTo([s.lon, s.lat], { offset: wide ? [160, -70] : [0, 0] });
    look(s.lon, s.lat, s.shape);
  };
  const read = [];  // the squares already read: a cut inside one of them needs nothing more
  async function look(lon, lat, shape) {
    const me = ++ask; S.sel = shape || null;
    const has = (o) => { if ((o.cut || 0) !== (shape?.year || 0)) return false; const e = o.west + o.n * RES, b = o.north - o.n * RES; return (shape ? shape.path : [[lon, lat]]).every(([x, y]) => x >= o.west && x <= e && y <= o.north && y >= b); };
    let o = read.find(has);
    if (!o) {
      // the last cut's dates go at once, so nothing on the page speaks for another cut; the pictures stay until the new ones are here
      S.finding = true; q("look").disabled = true; if (!S.scanning) tell(""); draw();
      time.innerHTML = `<div class='fw-th'><b>${shape ? "Finding when this was cut" : "Loading the pictures here"}<small>About 15 seconds</small></b></div><div class='fw-load'><i></i></div>`;
      time.classList.add("up");
      try {
        const r = await fetch(`${API}/watch?lon=${lon}&lat=${lat}${shape ? `&cut=${shape.year}` : ""}`); o = await r.json();
        if (me !== ask) return;
        if (!r.ok) throw new Error(o.error);
      } catch (e) {
        if (me === ask) { S.finding = false; if (S.look) timeline(); else time.classList.remove("up"); tell("Could not load the pictures: " + e.message, true); q("look").disabled = false; }
        return;
      }
      o.steps = Uint8Array.from(atob(o.step), (c) => c.charCodeAt(0)); o.seen = o.pictures.length;
      read.unshift(o); read.length = Math.min(read.length, 12);
    }
    await clouds(o); if (me !== ask) return;
    S.finding = false; q("look").disabled = false;
    const n = o.n, a = o.steps, last = new Date(), N = (last.getFullYear() - o.first) * 12 + last.getMonth() + 1, cut = new Array(N).fill(0), area = (RES * 111320) ** 2 * Math.cos(o.lat * Math.PI / 180) / 1e4;
    S.px ||= area;
    // the bars are the clicked cut alone: the pixels inside its outline, by the month they fell
    if (shape) for (let i = 0; i < a.length; i++) if (a[i] && inside(shape, o.west + (i % n + .5) * RES, o.north - (Math.floor(i / n) + .5) * RES)) cut[a[i] - 1] += area;
    S.look = { ...o, shape, cut, N, span: span(cut) }; if (fills.size > 30) fills.clear();
    S.over = overcast(); S.base = "sat";
    if (!S.locked) { S.pair = { before: lacks("before") ? null : mark(before()), after: lacks("after") ? null : mark(after()) }; S.side = S.pair.after ? "after" : "before"; S.warm = null; }
    if (!S.scanning || !o.pictures.length) tell(o.pictures.length ? "" : `None of the ${o.passes} passes here since ${o.start} is clear`, true); state(); timeline(); draw(); fill();
    if (S.locked && Math.hypot(S.pair.after.at[0] - o.lon, S.pair.after.at[1] - o.lat) > .5) tell("The locked pictures are of another place. K unlocks them", true);
  }
  // The pictures were picked for the 3 km around the cut, but the window shows far more: how much of what is on the screen
  // is under cloud in each. Read again only when the window goes past what was read.
  async function clouds(o) {
    const b = map.getBounds(), w = b.getWest(), s = b.getSouth(), e = b.getEast(), n = b.getNorth(), k = o.sky?.box, eps = (e - w) / 90;
    if (k && w >= k[0] - eps && s >= k[1] - eps && e <= k[2] + eps && n <= k[3] + eps) return;
    try {
      const r = await fetch(`${API}/sky?lon=${o.lon}&lat=${o.lat}&w=${w}&s=${s}&e=${e}&n=${n}`), g = await r.json();
      if (!r.ok) throw new Error(g.error);
      const raw = Uint8Array.from(atob(g.bits), (c) => c.charCodeAt(0)); o.sky = { ...g, at: (i) => raw[i >> 3] >> (7 - (i & 7)) & 1 };
    } catch (x) { console.error("cloud labels:", x.message); }
  }
  function overcast() {
    const g = S.look.sky, b = map.getBounds(); if (!g?.rows) return S.look.pictures.map(() => 0);
    const cell = (g.box[2] - g.box[0]) / g.cols, lim = (v, m) => Math.max(0, Math.min(m, v));
    const x0 = lim(Math.floor((b.getWest() - g.box[0]) / cell), g.cols - 1), x1 = lim(Math.ceil((b.getEast() - g.box[0]) / cell), g.cols), y0 = lim(Math.floor((g.box[3] - b.getNorth()) / cell), g.rows - 1), y1 = lim(Math.ceil((g.box[3] - b.getSouth()) / cell), g.rows);
    return S.look.pictures.map((_, i) => { let c = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) c += g.at((i * g.rows + y) * g.cols + x); return c / Math.max(1, (y1 - y0) * (x1 - x0)); });
  }
  // Few clean pictures and not many: no cloud to speak of over the window, no haze or smoke, and where the trees go bare,
  // full summer leaf
  const off = (d) => { const t = new Date(d), k = Math.abs((t - new Date(t.getFullYear(), S.look.lat < 0 ? 0 : 6, 15)) / 864e5); return Math.min(k, 365 - k); };
  const clean = (i) => { const p = S.look.pictures[i]; return S.over[i] <= .001 && (S.look.sky?.haze?.[i] || 0) <= 100 && (!S.look.goes_bare || (p.leaf && off(p.date) <= 75)); };
  // what the line offers: the cleanest picture of each month that has one, and always Before and After
  const offered = () => {
    const best = new Map(), haze = S.look.sky?.haze || [];
    S.look.pictures.forEach((p, i) => { const m = p.date.slice(0, 7), b = best.get(m); if (clean(i) && (b === undefined || haze[i] < haze[b])) best.set(m, i); });
    return [...new Set([...best.values(), ...both().map((p) => S.look.pictures.findIndex((x) => x.date === p.date)).filter((i) => i >= 0)])].sort((a, b) => a - b);
  };
  // Before and After: the least cloudy pictures either side of the clicked cut, within a year of it where there is one, in
  // leaf where the trees go bare. Without a cut, or a month for it: of the first year read, and of the newest.
  const least = (from, to, only) => {
    const all = S.look.pictures.map((p, i) => [p, i]).filter(([p, i]) => p.date >= from && p.date < to && (!only || clean(i))), leaf = all.filter(([p]) => p.leaf && p.clear >= .9);
    const pool = leaf.length ? leaf : all; if (!pool.length) return null;
    // where the trees go bare, eleven days away from midsummer cost as much as a tenth of a percent of the window under cloud: fall color hides a cut
    const cost = ([p, i]) => 300 * (1 - p.clear) + 5000 * S.over[i] + .1 * Math.max(0, S.look.sky?.haze?.[i] || 0) + (S.look.goes_bare ? .45 * off(p.date) : 0);
    return pool.reduce((m, x) => cost(x) < cost(m) ? x : m)[1];
  };
  // the first and last month in which a fair part of the cut fell
  const span = (cut) => { const sum = cut.reduce((a, b) => a + b, 0), big = cut.map((v, k) => v > .1 * sum ? k : -1).filter((k) => k >= 0); return sum > .1 && big.length ? [big[0], big[big.length - 1]] : null; };
  const month = (k) => `${S.look.first + Math.floor(k / 12)}-${String((k % 12 + 12) % 12 + 1).padStart(2, "0")}-01`;
  // without a month, the years either side of the cut's own; without a cut, the first year there is and the newest
  const before = () => { const m = S.look.span, y = S.look.shape?.year; return (m && (least(month(m[0] - 12), month(m[0]), true) ?? least(month(m[0] - 36), month(m[0]), true) ?? least(month(m[0] - 12), month(m[0])) ?? least("0", month(m[0])))) ?? (y && (least(`${y - 3}`, `${y}`, true) ?? least(`${y - 2}`, `${y}`) ?? least("0", `${y}`))) ?? least(`${S.look.start}`, `${S.look.start + 1}`, true) ?? least(`${S.look.start}`, `${S.look.start + 2}`, true) ?? least(`${S.look.start}`, `${S.look.start + 1}`) ?? 0; };
  const after = () => { const m = S.look.span, y = S.look.shape?.year; return (m && (least(month(m[1] + 1), month(m[1] + 13), true) ?? least(month(m[1] + 1), month(m[1] + 37), true) ?? least(month(m[1] + 1), month(m[1] + 13)) ?? least(month(m[1]), "9999"))) ?? (y && (least(`${y + 1}`, `${y + 4}`, true) ?? least(`${y + 1}`, `${y + 2}`) ?? least(`${y}`, "9999"))) ?? least(`${THIS}`, "9999", true) ?? least(`${THIS - 1}-05`, "9999", true) ?? least(`${THIS}`, "9999") ?? least(`${THIS - 1}`, "9999") ?? S.look.pictures.length - 1; };
  // Before and After fall back to the nearest picture there is; one from the wrong side of the cut is no Before or After
  const lacks = (v) => {
    const o = S.look, m = o.span, y = o.shape?.year; if (!o.pictures.length) return true;
    if (v === "before") return y ? o.pictures[before()].date >= (m ? month(m[0]) : `${y}`) : false;
    return y ? o.pictures[after()].date < (m ? month(m[1]) : `${y}`) : after() === before();
  };
  // Before and After are two pictures. They are chosen once, when imagery is loaded or a cut is clicked; after that only the
  // line changes them, the one that is up. Locked, not even that: they stay through everything until they are unlocked.
  const mark = (i) => S.look.pictures[i] ? { ...S.look.pictures[i], at: [S.look.lon, S.look.lat] } : null;
  const both = () => S.pair ? [S.pair.before, S.pair.after].filter(Boolean) : [];
  const show = (side) => {
    if (!S.pair) return;
    if (!S.pair[side]) { tell(`No clear picture from ${side} this cut`, true); return; }
    S.side = side; S.base = "sat"; state(); sides(); draw(); fill();
  };
  const flip = () => show(S.side === "after" ? "before" : "after");
  // the segments of what is in the window, read unless they are there already
  const segments = async () => {
    if (!S.pair?.after) { tell("Load imagery (I) and choose Before and After first", true); return; }
    const b = map.getBounds(), k = S.scanned?.box;
    if (S.scanning || (k && held() && b.getWest() >= k[0] && b.getSouth() >= k[1] && b.getEast() <= k[2] && b.getNorth() <= k[3])) return;
    await scan(true); if (S.scanned && !S.scanning && !msg.classList.contains("err")) { tell("Segments are ready. Space shows them", true); setTimeout(() => msg.textContent.startsWith("Segments are") && tell(""), 6000); }
  };
  // first or last, whichever is not up: Before and After over imagery, the first and last year of the segments
  const blink = () => {
    if (S.base !== "plain") { flip(); return; }
    const last = S.walk === null || S.walk === stops().length - 1;
    goTo(last ? 0 : stops().length - 1); if (S.scanned && S.pair?.[last ? "before" : "after"]) { S.side = last ? "before" : "after"; sides(); }
  };
  const lock = () => {
    if (!S.locked && !both().length) { tell("Load imagery first, then lock Before and After", true); return; }
    S.locked = !S.locked; if (!S.scanning) tell(""); sides();
  };
  // the pictures card: both dates, which one is up, and where each stands on the line
  function sides(at) {
    const root = time.querySelector("[data-t='ba']"); if (!root) return;
    for (const v of ["before", "after"]) {
      const p = at && v === S.side ? at : S.pair?.[v], b = root.querySelector(`[data-v='${v}']`), u = time.querySelector(`[data-u='${v}']`);
      b.disabled = !p; b.style.opacity = p ? "" : .35; b.title = p ? "" : `No clear picture from ${v} this cut`; b.querySelector("em").textContent = p ? name(p) : "none";
      u.style.display = p ? "" : "none"; u.classList.toggle("off", v !== S.side); if (p) u.style.left = S.place(p.date) + "%";
    }
    seg(root, both().length ? S.side : "");
    const l = time.querySelector("[data-t='lock']"); l.firstChild.textContent = S.locked ? "Unlock both " : "Lock both "; l.classList.toggle("on", !!S.locked);
    time.querySelector("[data-t='track']").classList.toggle("shut", !!S.locked);
  }
  function timeline() {
    const o = S.look;
    const sum = o.cut.reduce((t, v) => t + v, 0), top1 = o.cut.indexOf(Math.max(...o.cut)), prior = month(top1 - 1).slice(0, 7), leafBefore = o.looked.includes(prior), when = (k) => `${MON[k % 12]} ${o.first + Math.floor(k / 12)}`, day = (i) => o.pictures[i] ? name(o.pictures[i]) : "";
    const yr = o.shape?.year, told = !o.shape ? "Pictures here" : !o.span ? `Cut in ${yr}, month unclear` : o.span[0] === o.span[1] ? `Cut in ${when(o.span[0])}` : `Cut ${when(o.span[0])} to ${when(o.span[1])}`;
    const note = o.goes_bare && o.span && !leafBefore && top1 === o.span[0] ? "or the winter before it" : "";
    const A = Date.UTC(o.start, 0, 1), Z = Date.UTC(THIS + 1, 0, 1), X = (d) => 100 * (Date.parse(d) - A) / (Z - A);
    // a cut from before the first picture has no place on the line
    const x0 = o.span ? Math.max(0, X(month(o.span[0]))) : 0, x1 = o.span ? X(month(o.span[1] + 1)) : 0;
    const fell = x1 > x0 ? `<i style='left:${x0}%;width:${x1 - x0}%;background:${css(hue(Math.max(S.since + 1, Math.min(S.last, yr || S.last))))}'></i>` : "";
    const ticks = Array.from({ length: (THIS - o.start + 1) * 12 }, (_, k) => `<s${k % 12 ? "" : " class='y'"} style='left:${X(month(k + (o.start - o.first) * 12))}%'></s>`).join("");
    time.innerHTML = `<div class='fw-th'><b>${told}<small>${note}</small></b><div class='fw-seg' data-t='ba'><button data-v='before'>Before<em></em></button><button data-v='after'>After<em></em></button></div><kbd title='first or last'>B</kbd><button class='fw-btn' style='flex:none' data-t='lock' title='keep both pictures through scans, clicks and moves'>Lock both <kbd>K</kbd></button></div>` +
      `<div class='fw-track' data-t='track' title='Changes the picture that is up'>${ticks}${fell}<u data-u='before'></u><u data-u='after'></u></div><div class='fw-tyr'>${Array.from({ length: THIS - o.start + 1 }, (_, i) => `<span>${o.start + i}</span>`).join("")}</div>`;
    time.classList.add("up");
    time.querySelectorAll("[data-t='ba'] button").forEach((b) => { b.onclick = () => show(b.dataset.v); });
    time.querySelector("[data-t='lock']").onclick = (e) => { e.currentTarget.blur(); lock(); };
    // anywhere on the line goes to the clear picture nearest in time; while it is dragged the picture waits for the hand to rest
    const track = time.querySelector("[data-t='track']"); let hold = 0;
    const to = (e, now) => {
      const can = S.locked ? [] : choices(); if (!can.length) return;
      const r = track.getBoundingClientRect(), t = A + (e.clientX - r.left) / r.width * (Z - A);
      const i = can.reduce((m, k) => Math.abs(Date.parse(o.pictures[k].date) - t) < Math.abs(Date.parse(o.pictures[m].date) - t) ? k : m);
      clearTimeout(hold); sides(o.pictures[i]); if (now) pick(i); else hold = setTimeout(() => S.look === o && pick(i), 150);
    };
    S.place = X;
    track.onpointerdown = (e) => { track.setPointerCapture(e.pointerId); to(e); };
    track.onpointermove = (e) => { if (track.hasPointerCapture(e.pointerId)) to(e); };
    track.onpointerup = (e) => to(e, true);
    sides();
  }
  const showing = () => S.pair?.[S.side] || null;
  async function beside(p, at) {
    const b = map.getBounds(), w = b.getWest(), s = b.getSouth(), e = b.getEast(), n = b.getNorth(), k = fills.get(p.date);
    if (k && w >= k.box[0] && s >= k.box[1] && e <= k.box[2] && n <= k.box[3]) return k.answer;
    const mx = (e - w) * .1, my = (n - s) * .1, box = [w - mx, s - my, e + mx, n + my], mine = { box, tiles: k?.tiles || [] };
    fills.set(p.date, mine);  // asked once: the same window waits for this answer
    return mine.answer = (async () => {
      try {
        const r = await fetch(`${API}/around?lon=${at[0]}&lat=${at[1]}&date=${p.date}&w=${box[0]}&s=${box[1]}&e=${box[2]}&n=${box[3]}`), g = await r.json();
        if (!r.ok) throw new Error(g.error);
        mine.tiles = g.tiles; mine.open = g.open;
      } catch (x) { console.error("tiles beside the picture:", x.message); if (fills.get(p.date) === mine) fills.delete(p.date); }
      mine.done = true; draw();
    })();
  }
  // the thin bar runs until the picture fills the window; only then is the other side of the flip read
  function fill() {
    const p = showing(); if (!p || !S.mapReady) return;
    const o = S.pair, t0 = performance.now(), ends = both();
    for (const x of [p, ...ends]) beside(x, x.at);
    clearInterval(S.poll); bar.classList.add("load");
    S.poll = setInterval(() => {
      const now = showing(), k = now && fills.get(now.date), late = performance.now() - t0 > 60000;
      const mine = now ? (overlay._deck?.layerManager?.getLayers() || []).filter((l) => l.id === "s2-" + now.date || (l.id.startsWith(`fill-${now.date}-`) && l.parent === null)) : [];
      const full = !now || S.base !== "sat" || ((!k || k.done) && mine.length === 1 + (k?.tiles.length || 0) && mine.every((l) => l.getSubLayers().length && l.isLoaded));
      if (!full && !late) return;
      clearInterval(S.poll); bar.classList.remove("load"); S.full = now?.date;
      if (S.pair === o) { S.warm = true; draw(); }
    }, 200);
  }
  // what the line can put up: Before stays before After
  const choices = () => { const p = S.pair; return p ? offered().filter((i) => { const d = S.look.pictures[i].date; return S.side === "before" ? !p.after || d < p.after.date : !p.before || d > p.before.date; }) : []; };
  function pick(i) {
    if (S.locked || !S.pair || !S.look?.pictures[i]) return;
    S.pair[S.side] = mark(i); show(S.side);
  }
  // a new window has its own cloud, which decides what the line offers; Before and After stay
  map.on("moveend", () => { clearTimeout(S.wait); S.wait = setTimeout(async () => {
    fill();
    const o = S.look; if (!o) return;
    await clouds(o); if (S.look !== o) return;
    S.over = overcast();
  }, 300); });
  const step = (d) => { const now = showing()?.date, g = choices().filter((i) => d > 0 ? S.look.pictures[i].date > now : S.look.pictures[i].date < now), n = d > 0 ? g[0] : g.pop(); if (n !== undefined) pick(n); };
  function state() {
    seg(q("base"), S.base); win(); seg(q("kind"), S.kind); q("chmkey").style.display = S.base === "chm" ? "flex" : "none";
    q("pics").style.display = S.pair ? "flex" : "none";
  }
  card.querySelector("[data-t='gamma']").oninput = (e) => { S.gamma = +e.target.value; e.target.nextElementSibling.textContent = S.gamma.toFixed(1); draw(); };
  const polygons = () => { S.marks = !S.marks; state(); draw(); };  // they stay hidden until asked for again
  const setBase = (v) => { S.base = v; state(); draw(); if (v === "plain" && !S.scanned && !S.scanning) tell("No segments yet. S loads them", true); else if (msg.textContent.startsWith("No segments")) tell(""); };
  const here = () => { if (S.locked) { tell("Before and After are locked. K unlocks them", true); return; } if (S.sel) letGo(); const c = map.getCenter(); look(c.lng, c.lat); };
  q("base").querySelectorAll("button").forEach((b) => { b.onclick = () => setBase(b.dataset.v); });
  const sift = () => {
    if (!(S.scanned || S.scanning)) return;
    if (S.scanned) { tally(); found(); } else S.lost = chosen();
    if (S.sel && !S.lost.includes(S.sel)) release(); else draw();
  };
  const size = card.querySelector("[data-t='size']"), sized = () => { size.value = SIZES.indexOf(S.size); size.nextElementSibling.textContent = `${S.size} ha and up`; };
  size.oninput = () => { S.size = SIZES[+size.value]; sized(); sift(); }; size.onchange = () => size.blur(); sized();
  // the two ends of the years. Inside what was scanned a change shows at once; past it the view is read again on letting go
  const W2 = { from: card.querySelector("[data-w='from']"), until: card.querySelector("[data-w='until']") };
  function win(dragging) {
    const a = YEARS.indexOf(S.from), b = YEARS.indexOf(S.until), n = YEARS.length - 1, at = (i) => `calc(14px + (100% - 28px) * ${i / n})`;
    if (!dragging) { W2.from.value = a; W2.until.value = b; }
    const spn = q("win").querySelector(".spn"); spn.style.left = at(a); spn.style.width = `calc((100% - 28px) * ${(b - a) / n})`;
    q("win").querySelectorAll(".tks span").forEach((x, i) => x.classList.toggle("on", i >= a && i <= b));
  }
  const held = () => S.from > S.since && S.until <= S.last;  // every year asked for is in the last scan
  for (const el2 of Object.values(W2)) {
    el2.oninput = () => {  // the ends can pass each other: the lower one is always the first year
      const a = +W2.from.value, b = +W2.until.value; S.from = YEARS[Math.min(a, b)]; S.until = YEARS[Math.max(a, b)];
      win(true); if (held()) sift();
    };
    el2.onchange = () => { el2.blur(); win(); if (S.scanned && !held()) tell("Load the segments again (S) for these years", true); };
  }
  q("scan").onclick = (e) => { e.currentTarget.blur(); segments(); }; q("look").onclick = (e) => { e.currentTarget.blur(); here(); };
  q("place").onchange = (e) => { const p = D.places[+e.target.value]; e.target.blur(); map.flyTo({ center: [p[1], p[2]], zoom: p[3] ? Math.log2(box.clientWidth / 512 * 360 / p[3]) : 12, duration: 1500 }); };

  // ---- the years, one after the other: each year's segments added to the ones before ----
  function stops() {
    const end = S.pair?.after ? Math.min(S.until, +S.pair.after.date.slice(0, 4)) : S.until;
    return YEARS.filter((y) => y >= S.from && y <= end);
  }
  function walked() {
    trip.classList.toggle("up", S.walk !== null); time.classList.toggle("up", S.walk === null && !!S.look);
    trip.querySelector("[data-d='play']").firstChild.textContent = S.play ? "Pause " : "Play ";
    if (S.walk === null) { clearInterval(S.play); S.play = 0; return; }
    const at = stops()[S.walk], ha = S.spots.reduce((t, s) => t + (s.shape.year <= at ? s.ha : 0), 0);
    trip.querySelector("b").innerHTML = `${at}<small>${ha1(ha)} ha lost since ${S.from}</small>`;
  }
  const goTo = (i) => {
    if (!S.scanned) { if (!S.scanning) tell("Load the segments first (S)", true); return; }
    if (S.sel) release();
    S.base = "plain"; S.walk = Math.max(0, Math.min(stops().length - 1, i));
    state(); walked(); draw();
  };
  const stepYear = (d) => goTo(S.walk === null ? 0 : S.walk + d);
  const leave = () => { S.walk = null; walked(); draw(); };
  const play = () => {
    if (S.play) { clearInterval(S.play); S.play = 0; walked(); return; }
    goTo(S.walk === null || S.walk === stops().length - 1 ? 0 : S.walk); if (S.walk === null) return;
    S.play = setInterval(() => { if (S.walk >= stops().length - 1) { clearInterval(S.play); S.play = 0; walked(); } else stepYear(1); }, 1300); walked();
  };
  trip.querySelectorAll("button").forEach((b) => { b.onclick = () => { b.blur(); const d = b.dataset.d; if (d === "play") play(); else if (d === "end") leave(); else stepYear(+d); }; });
  q("walk").onclick = (e) => { e.currentTarget.blur(); goTo(0); };
  const kind = (v) => { S.kind = v; S.all = S.two[v]; state(); sift(); if (S.walk !== null) walked(); };
  q("kind").querySelectorAll("button").forEach((b) => { b.onclick = () => { b.blur(); kind(b.dataset.v); }; });

  // ---- the window ----
  const fit = (on) => { pane.classList.toggle("fw-fit", on); document.documentElement.classList.toggle(FIT, on); setTimeout(() => map.resize(), 40); };
  const full = () => document.fullscreenElement ? document.exitFullscreen() : (pane.requestFullscreen || pane.webkitRequestFullscreen).call(pane);
  // nothing but the map, its pictures and the outlines, for a screenshot; the keys still work
  const clean_ = (on) => { S.clean = on; pane.classList.toggle("fw-clean", on); box.classList.toggle("fw-clean", on); if (on) document.activeElement?.blur?.(); };
  // the base map's place, road and river names
  const names = () => { if (!S.mapReady) return; S.bare = !S.bare; for (const l of map.getStyle().layers) if (l.type === "symbol") map.setLayoutProperty(l.id, "visibility", S.bare ? "none" : "visible"); };
  const corner = el_("div", "maplibregl-ctrl maplibregl-ctrl-group");
  for (const [t, label, f] of [["H", "hide everything but the map, for a screenshot (H; H or Esc brings it back)", () => clean_(true)], ["L", "map labels on or off (L)", names], ["F", "full screen (F)", full], ["X", "fill the window or go back to the notebook (X)", () => fit(!pane.classList.contains("fw-fit"))]]) {
    const b = el_("button", "", `<span style="color:#e6e9ec;font:600 12px 'Instrument Sans',sans-serif">${t}</span>`); b.title = label; b.onclick = f; corner.append(b);
  }
  map.addControl({ onAdd: () => corner, onRemove: () => corner.remove() }, "top-right");
  const onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || /TEXTAREA/.test(e.composedPath()[0]?.tagName || "") || (e.composedPath()[0]?.tagName === "INPUT" && e.composedPath()[0].type !== "range")) return;
    const k = e.key.toLowerCase();
        const act = { " ": () => { document.activeElement?.blur?.(); setBase(S.base === "sat" ? "plain" : "sat"); }, "[": () => stepYear(-1), "]": () => stepYear(1), p: play, g: () => kind(S.kind === "fields" ? "outlines" : "fields"), s: segments, i: here, b: blink, v: polygons, ",": () => S.look && step(-1), ".": () => S.look && step(1), f: full, h: () => clean_(!S.clean), l: names, k: lock,
      x: () => fit(!pane.classList.contains("fw-fit")), escape: () => S.clean ? clean_(false) : S.walk !== null ? leave() : S.sel ? release() : S.pair ? S.locked || away() : fit(false) }[k];
    if (act) { e.preventDefault(); act(); }
  };
  const onFull = () => setTimeout(() => map.resize(), 40);
  window.addEventListener("keydown", onKey); document.addEventListener("fullscreenchange", onFull); window.addEventListener("resize", onFull);
  state(); found(); fit(true);
  window._fw = { goSpot, S, map, overlay };
  return () => { window.removeEventListener("keydown", onKey); document.removeEventListener("fullscreenchange", onFull); window.removeEventListener("resize", onFull); document.documentElement.classList.remove(FIT); pane.classList.remove("fw-clean"); clearInterval(S.poll); run++; ask++; clearInterval(S.play); [card, time, bar, msg, trip].forEach((x) => x.remove()); map.remove(); pool.destroy(); };
}
export default { render };
