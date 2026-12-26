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
const CHM = "https://data.source.coop/tge-labs/meta-chm-v2/";
const RES = 8.983111749910169e-05, X0 = -180, Y0 = 83.68570533713473, B = 256, N2 = 2;
const THIS = new Date().getFullYear(), MON = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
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
.fw-seg button{flex:1;border:0;background:none;color:var(--muted);padding:2px 6px;border-radius:7px;cursor:pointer;font-size:12.5px;white-space:nowrap}.fw-seg[data-k='from']{min-width:0;gap:1px}.fw-seg[data-k='from'] button{padding:2px 0;font-size:12px}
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
.fw-tyr{display:flex;font-size:12px;color:var(--muted)}.fw-tyr span{flex:1}
.fw-load{height:3px;margin-top:12px;border-radius:2px;background:rgba(255,255,255,.12);overflow:hidden}
.fw-load i{display:block;height:100%;width:30%;border-radius:2px;background:var(--text);animation:fw-load 1.4s ease-in-out infinite alternate}
@keyframes fw-load{to{transform:translateX(233%)}}
@media (prefers-reduced-motion:reduce){.fw-load i{animation:none;width:100%;opacity:.5}}
.fw-gam{flex:1;display:flex;align-items:center;gap:7px;font-size:12px;color:var(--muted)}.fw-gam input{flex:1;min-width:0;accent-color:var(--text)}.fw-gam output{min-width:20px;color:var(--text)}
@media (max-width:820px){.fw-time{left:12px;bottom:auto;top:12px}}
.fw-bar{position:absolute;left:0;right:0;top:0;height:3px;z-index:10002;overflow:hidden;pointer-events:none;opacity:0;transition:opacity .3s}
.fw-bar.busy{opacity:1}
.fw-bar i{position:absolute;top:0;height:3px;width:28%;background:linear-gradient(90deg,transparent,var(--text),transparent);animation:fw-run 1.2s ease-in-out infinite}
@keyframes fw-run{0%{left:-28%}100%{left:100%}}
.fw-msg{position:absolute;left:50%;transform:translateX(-50%);top:14px;z-index:10002;font-size:13px;padding:6px 12px;display:none;max-width:min(560px,calc(100% - 24px))}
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

  const S = { base: "sat", gamma: 1.5, marks: true, from: 2023, since: 2023, to: 2025, lost: [], spots: [], ha: 0, forest: 0, scanning: 0, look: null, pic: 0, mapReady: false };
  const card = el_("div", "fw-ui fw-card fw-glass", `
<div class='fw-hd'><b>Forest loss</b><select data-k='place' title='go to a place'>${D.places.map((p, i) => `<option value='${i}'${p[0] === D.start ? " selected" : ""}>${p[0]}</option>`).join("")}</select></div>
<div class='fw-row'><span class='fw-lab'>Base</span><div class='fw-seg' data-k='base'><button data-v='sat'>Satellite</button><button data-v='chm'>Canopy height</button></div><kbd>B</kbd></div>
<div class='fw-key' data-k='chmkey'><span>0 m</span><i style='width:90px;background:linear-gradient(90deg,${[1, 8, 15, 22, 30].map((h) => css(GREEN[h])).join(",")})'></i><span>30 m and up</span></div>
<div class='fw-row'><span class='fw-lab'>Lost</span><div class='fw-seg' data-k='from'>${[2018, 2019, 2020, 2021, 2022, 2023, 2024].map((y) => `<button data-v='${y}'>${y}</button>`).join("")}</div><span class='fw-lab' style='min-width:0;white-space:nowrap'>to now</span></div>
<div class='fw-row'><button class='fw-btn' data-k='scan'>Scan this view <kbd>S</kbd></button><button class='fw-btn' data-k='look'>Load imagery <kbd>I</kbd></button></div>
<div class='fw-row' data-k='pics' style='display:none'><label class='fw-gam'>Gamma <input type='range' min='1' max='2.6' step='.05' value='${S.gamma}' data-t='gamma'><output>${S.gamma.toFixed(1)}</output></label><button class='fw-btn' style='flex:none' data-k='marks' title='hide or show the outline'>Hide <kbd>V</kbd></button></div>
<div data-k='found'></div>`);
  const time = el_("div", "fw-ui fw-time fw-glass");
  const bar = el_("div", "fw-bar", "<i></i>"), msg = el_("div", "fw-ui fw-msg fw-glass");
  pane.append(card, time, bar, msg);
  const q = (k) => card.querySelector(`[data-k='${k}']`);
  const tell = (t, err) => { msg.textContent = t || ""; msg.classList.toggle("err", !!err); msg.style.display = t ? "block" : "none"; bar.classList.toggle("busy", !!t && !err); };
  const seg = (root, v) => root.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === String(v)));

  const p0 = D.places.find((p) => p[0] === D.start) || D.places[0];
  const map = new maplibregl.Map({ container: box, style: STYLE, center: [p0[1], p0[2]], zoom: 12, attributionControl: false });
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "Sentinel-2 cloudless 2025 by EOX (modified Copernicus data) | Canopy height v2: Meta | AlphaEarth Foundations: Google" }), "top-right");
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
  const Gamma = { name: "gamma", fs: "uniform gammaUniforms {\n  float power;\n} gamma;\n", inject: { "fs:DECKGL_FILTER_COLOR": "color.rgb = pow(max(color.rgb, 0.0), vec3(gamma.power));" },
    uniformTypes: { power: "f32" }, getUniforms: (p) => ({ power: p.power ?? 1 }) };
  const photo = async (image, o) => {
    const { array: a } = await image.fetchTile(o.x, o.y, { pool: o.pool, signal: o.signal, boundless: false });
    const n = a.width * a.height, px = new Uint8ClampedArray(n * 4), apart = a.layout === "band-separate", c = a.count;
    for (let i = 0, k = 0; i < n; i++, k += 4) { for (let j = 0; j < 3; j++) px[k + j] = apart ? a.bands[j][i] : a.data[i * c + j]; px[k + 3] = px[k] | px[k + 1] | px[k + 2] ? 255 : 0; }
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
  // One color a year, from the year after the scan's first to this one; the month is told on a click
  const hue = (y) => viridis(THIS - S.since > 1 ? (y - S.since - 1) / (THIS - S.since - 1) : 1);
  const swatch = (y) => `<i class='fw-sw' style='border-color:${css(hue(y))}'></i>`;
  const ring = (w, n, dx, dy) => [[w, n], [w + dx, n], [w + dx, n - dy], [w, n - dy], [w, n]];
  function draw() {
    if (!S.mapReady) return;
    const pic = S.look?.pictures[S.pic], L = [];
    map.setLayoutProperty("s2", "visibility", S.base === "sat" ? "visible" : "none");
    if (S.base === "chm") L.push(...canopyLayers());
    if (pic && S.base === "sat") L.push(new COGLayer({ id: "s2-" + pic.date, source: pic.href, pool, getTileData: photo, onTileUnload: drop, renderTile: (d) => ({ image: d.image, renderPipeline: [{ module: Gamma, props: { power: 1 / S.gamma } }] }), updateTriggers: { renderTile: S.gamma }, onTileError: (e) => console.error(e) }));
    // only the outline is drawn; the inside is there to be clicked, with nothing over the picture
    const shown = S.sel ? [S.sel] : S.lost;
    if (!S.drawn || S.drawn.of !== shown[0] || S.drawn.n !== shown.length || S.drawn.list !== S.lost) S.drawn = { id: (S.drawn?.id || 0) + 1, of: shown[0], n: shown.length, list: S.lost, batch: shown.length ? table(shown, hue) : null, shown };
    if (S.drawn.batch) L.push(new GeoArrowPolygonLayer({ id: `lost-${S.drawn.id}`, /* a layer a table: swapped data is checked against the old rows */ data: S.drawn.batch, getPolygon: S.drawn.batch.getChildAt(0).data[0], filled: true, stroked: true, getFillColor: [0, 0, 0, 0], getLineColor: S.drawn.batch.getChildAt(2).data[0],
      getLineWidth: 16, lineWidthUnits: "meters", lineWidthMinPixels: .4, lineWidthMaxPixels: 1.5, lineJointRounded: true, visible: S.marks, pickable: true, earcutWorkerUrl: null,
      onClick: (i) => { const d = S.drawn.shown[i.index]; if (!S.sel && d) goSpot(S.spots.find((x) => x.shape === d) || { lon: i.coordinate[0], lat: i.coordinate[1], shape: d }); return true; } }));

    overlay.setProps({ layers: L, onClick: (i) => { if (!i.object && i.coordinate) ground(...i.coordinate); }, getCursor: ({ isHovering }) => isHovering ? "pointer" : "grab", getTooltip: ({ object, index }) => { const d = !S.clean && object && !S.sel && S.drawn?.shown[index]; return d && S.px ? `${d.year}, ${ha1(d.px * S.px)} ha` : null; } });
  }
  let wait = 0;
  map.on("move", () => { cancelAnimationFrame(wait); wait = requestAnimationFrame(draw); });

  // ---- step one: scan the view with the yearly embeddings ----
  let run = 0;
  async function scan() {
    const me = ++run, b = map.getBounds(), from = S.from - 1; // the button is the first year of cuts: it takes the embeddings of the year before to see them
    try { S.to = Math.max(...await (await fetch(API + "/years")).json()); } catch (e) { tell("The scan failed: " + e.message, true); return; }
    if (me !== run) return;
    const to = S.to;
    // every block the window touches, N2 x N2 a request, from the middle out
    const row = (y) => Math.floor((Y0 - y) / RES / B / N2) * N2, col = (x) => Math.floor((x - X0) / RES / B / N2) * N2;
    const i0 = row(b.getNorth()), i1 = row(b.getSouth()) + N2 - 1, j0 = col(b.getWest()), j1 = col(b.getEast()) + N2 - 1;
    const H = i1 - i0 + 1, W = j1 - j0 + 1, jobs = [], size = `${i0},${i1},${j0},${j1}`;
    if (H * W > 600 && S.sure !== size) {  // never cut short in silence: say what it takes, and scan it all if asked again
      S.sure = size; tell(`This view is ${(H * W * 4.7 / 1000).toFixed(1)} to ${(H * W * 2.35 * (to - from + 1) / 1000).toFixed(1)} GB of embeddings, around ${Math.ceil(H * W * .08 / 60)} to ${Math.ceil(H * W * .04 * (to - from + 1) / 60)} minutes. Scan again to read it all, or zoom in.`, true); return;
    }
    const all = new Uint8Array(H * W * B * B);
    S.lost = []; S.spots = []; S.scanned = null; S.sel = null; S.since = from;
    const cuts = (a, W, west, north) => features(perimeters(settle(a.map((v) => v > 1 ? v : 0), W), W, a.length / W, west, north), from).sort((p, r) => p.year - r.year);
    for (let i = i0; i <= i1; i += N2) for (let j = j0; j <= j1; j += N2) jobs.push([i, j]);
    const mid = [(i0 + i1 - 1) / 2, (j0 + j1 - 1) / 2]; jobs.sort((p, r) => Math.hypot(p[0] - mid[0], p[1] - mid[1]) - Math.hypot(r[0] - mid[0], r[1] - mid[1]));
    const t0 = performance.now(), total = jobs.length; let done = 0, bad = 0;
    S.scanning = total; tell(`Reading ${from} to ${to} embeddings, 0%`); draw();
    try {
      const was = await (await fetch(API + "/bytes")).json();
      const work = async () => {
        for (let job; (job = jobs.shift());) {
          const [i, j] = job, r = await fetch(`${API}/scan/${from}/${to}/${i}/${j}/${N2}`, { cache: "no-store" });
          if (me !== run) return;
          done++; tell(`Reading ${from} to ${to} embeddings, ${Math.round(100 * done / total)}%`);
          if (!r.ok) { bad++; continue; }
          const a = new Uint8Array(await r.arrayBuffer());
          if (me !== run) return;
          const Q = B * N2;
          for (let y = 0; y < Q; y++) all.set(a.subarray(y * Q, y * Q + Q), ((i - i0) * B + y) * W * B + (j - j0) * B);
          const got = cuts(a, Q, X0 + j * B * RES, Y0 - i * B * RES);
          if (got.length) { S.lost = S.lost.concat(got); draw(); }
        }
      };
      await Promise.all(Array.from({ length: 6 }, work));
      if (me !== run) return;
      const now = await (await fetch(API + "/bytes")).json();
      // cuts since the last embedding year, from Sentinel-2, into the same map of cuts; in bands, to bound the memory
      const t1 = performance.now(), rows = Math.max(N2, Math.floor(400 / Math.max(1, THIS - to) / W / N2) * N2), h = B / 2; let late = "";
      for (let i = i0; i <= i1; i += rows) {
        const e = Math.min(i + rows - 1, i1);
        tell(`Looking for cuts since ${S.to} in Sentinel-2${H > rows ? `, ${Math.round(100 * (i - i0) / H)}%` : ""}`);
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
      S.lost = cuts(all, W * B, X0 + j0 * B * RES, Y0 - i0 * B * RES);  // again as one, so no patch is cut at a block's edge
      spots(all, (b.getNorth() + b.getSouth()) / 2);
      S.scanned = { from, to, km2: H * W * B * B * S.px / 100, sec: (performance.now() - t0) / 1000, mb: (now - was) / 1e6, s2, late };
      tell(bad ? `${bad} of ${total} reads failed; the totals leave them out` : late ? `Cuts since ${S.to} are not included: ${late}` : "", bad || late);
    } catch (e) { if (me === run) tell("The scan failed: " + e.message, true); }
    if (me === run) { S.scanning = 0; found(); draw(); }
  }
  function spots(all, lat) {
    let forest = 0; for (const v of all) if (v) forest++;
    S.px = (RES * 111320) ** 2 * Math.cos(lat * Math.PI / 180) / 1e4; S.forest = forest * S.px;
    S.spots = S.lost.map((d) => ({ ha: d.px * S.px, lon: d.at[0], lat: d.at[1], shape: d })).sort((a, b) => b.ha - a.ha);
    S.ha = S.spots.reduce((a, b) => a + b.ha, 0);
  }
  // hectares a year, each bar in its year's color on the map
  function bars(R) {
    const Y = Array.from({ length: (R.late ? R.to : THIS) - R.from }, (_, i) => R.from + 1 + i), ha = Y.map((y) => S.spots.reduce((t, s) => t + (s.shape.year === y ? s.ha : 0), 0)), top = Math.max(...ha, .01), few = Y.length <= 5;
    return `<p class='fw-sub'>Hectares cut each year</p><div class='fw-bars'>${Y.map((y, i) => `<div title='${y}: ${ha1(ha[i])} ha'><em>${few ? ha1(ha[i]) : ""}</em><i style='height:${Math.max(3, 40 * ha[i] / top)}px;background:${css(hue(y))}'></i>${few ? y : "'" + String(y).slice(2)}</div>`).join("")}</div>`;
  }
  function found() {
    const R = S.scanned;
    q("found").innerHTML = !R ? "<p class='fw-sub'>Go to a forest and scan it, or load imagery at the center of the map.</p>" :
      `<div class='fw-big'><b>${ha1(S.ha)}</b><span>hectares of forest lost<br>${R.from + 1} to ${R.late ? R.to : "now"}, ${S.spots.length} cuts</span></div>` +
      bars(R) +
      `<p class='fw-sub'>Largest cuts. Click one here or on the map for its month and pictures.</p>` +
      `<div class='fw-spots' style='margin-top:5px'>${S.spots.slice(0, 8).map((s, i) => `<button data-i='${i}'><span>${swatch(s.shape.year)}${s.shape.year}</span><span>${ha1(s.ha)} ha</span></button>`).join("")}</div>` +
      `<p class='fw-sub'>A cut late in a year can show up in the next one. ${Math.round(R.km2)} km² scanned in ${R.sec.toFixed(0)} s.</p>`;
    card.querySelectorAll(".fw-spots button").forEach((b) => { b.onclick = () => goSpot(S.spots[+b.dataset.i], true); });
  }

  // ---- step two: the pictures of one square, and the month each cut in it began ----
  let ask = 0;
  // a click inside an outline is a click on that cut; anywhere else lets go of the one in focus
  const ground = (lon, lat) => {
    if (S.clean) return;
    if (S.sel) { if (!inside(S.sel, lon, lat)) release(); return; }
    const s = S.spots.filter((x) => inside(x.shape, lon, lat)).pop(); if (s) goSpot(s);  // the smallest, when one lies in another
  };
  card.addEventListener("click", (e) => { if (S.sel && !e.target.closest("button,select,label")) release(); });
  // back to every cut, with the pictures put away
  const release = () => {
    ask++; S.sel = S.look = null; time.classList.remove("up"); q("look").disabled = false; if (!S.scanning) tell(""); S.marks = true; state();
    card.querySelectorAll(".fw-spots button").forEach((b) => b.classList.remove("on")); draw();
  };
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
      // the last cut's pictures and dates go at once, so nothing on the page speaks for another cut
      S.look = null; q("look").disabled = true; if (!S.scanning) tell(""); draw();
      time.innerHTML = `<div class='fw-th'><b>${shape ? "Finding when this was cut" : "Loading the pictures here"}<small>About 15 seconds</small></b></div><div class='fw-load'><i></i></div>`;
      time.classList.add("up");
      try {
        const r = await fetch(`${API}/watch?lon=${lon}&lat=${lat}${shape ? `&cut=${shape.year}` : ""}`); o = await r.json();
        if (me !== ask) return;
        if (!r.ok) throw new Error(o.error);
      } catch (e) {
        if (me === ask) { time.classList.remove("up"); tell("Could not load the pictures: " + e.message, true); q("look").disabled = false; }
        return;
      }
      o.steps = Uint8Array.from(atob(o.step), (c) => c.charCodeAt(0)); o.seen = o.pictures.length;
      read.unshift(o); read.length = Math.min(read.length, 12);
    }
    await clouds(o); if (me !== ask) return;
    q("look").disabled = false;
    const n = o.n, a = o.steps, last = new Date(), N = (last.getFullYear() - o.first) * 12 + last.getMonth() + 1, cut = new Array(N).fill(0), area = (RES * 111320) ** 2 * Math.cos(o.lat * Math.PI / 180) / 1e4;
    S.px ||= area;
    // the bars are the clicked cut alone: the pixels inside its outline, by the month they fell
    if (shape) for (let i = 0; i < a.length; i++) if (a[i] && inside(shape, o.west + (i % n + .5) * RES, o.north - (Math.floor(i / n) + .5) * RES)) cut[a[i] - 1] += area;
    S.look = { ...o, shape, cut, N, span: span(cut) };
    S.over = overcast(); S.base = "sat"; S.pic = Math.max(0, after());
    if (!S.scanning || !o.pictures.length) tell(o.pictures.length ? "" : `None of the ${o.passes} passes here since ${o.start} is clear`, true); state(); timeline(); draw();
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
    return [...new Set([...best.values(), before(), after()])].sort((a, b) => a - b);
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
  const before = () => { const m = S.look.span, y = S.look.shape?.year; return (m && (least(month(m[0] - 12), month(m[0]), true) ?? least(month(m[0] - 36), month(m[0]), true) ?? least(month(m[0] - 12), month(m[0])) ?? least("0", month(m[0])))) ?? (y && (least(`${y - 3}`, `${y}`, true) ?? least(`${y - 2}`, `${y}`) ?? least("0", `${y}`))) ?? least(`${S.look.start}`, `${S.look.start + 2}`, true) ?? least(`${S.look.start}`, `${S.look.start + 1}`) ?? 0; };
  const after = () => { const m = S.look.span, y = S.look.shape?.year; return (m && (least(month(m[1] + 1), month(m[1] + 13), true) ?? least(month(m[1] + 1), month(m[1] + 37), true) ?? least(month(m[1] + 1), month(m[1] + 13)) ?? least(month(m[1]), "9999"))) ?? (y && (least(`${y + 1}`, `${y + 4}`, true) ?? least(`${y + 1}`, `${y + 2}`) ?? least(`${y}`, "9999"))) ?? least(`${THIS - 1}-05`, "9999", true) ?? least(`${THIS}`, "9999") ?? least(`${THIS - 1}`, "9999") ?? S.look.pictures.length - 1; };
  // Before and After fall back to the nearest picture there is; one from the wrong side of the cut is no Before or After
  const lacks = (v) => {
    const o = S.look, m = o.span, y = o.shape?.year; if (!o.pictures.length) return true;
    if (v === "before") return y ? o.pictures[before()].date >= (m ? month(m[0]) : `${y}`) : false;
    return y ? o.pictures[after()].date < (m ? month(m[1]) : `${y}`) : after() === before();
  };
  const sides = () => {
    const root = time.querySelector("[data-t='ba']"); if (!root) return;
    root.querySelectorAll("button").forEach((b) => { const no = lacks(b.dataset.v); b.disabled = no; b.style.opacity = no ? .35 : ""; b.title = no ? `No clear picture from ${b.dataset.v} this cut` : ""; });
    seg(root, !lacks("after") && S.pic === after() ? "after" : !lacks("before") && S.pic === before() ? "before" : "");
  };
  const flip = () => {
    if (!S.look?.pictures.length) return;
    const v = !lacks("after") && S.pic === after() ? "before" : lacks("after") && S.pic === before() ? "after" : S.pic === before() ? "after" : lacks("after") ? "before" : "after";
    if (lacks(v)) tell(`No clear picture from ${v} this cut`, true); else pick(v === "before" ? before() : after());
  };
  function timeline() {
    const o = S.look;
    const sum = o.cut.reduce((t, v) => t + v, 0), top1 = o.cut.indexOf(Math.max(...o.cut)), prior = month(top1 - 1).slice(0, 7), leafBefore = o.looked.includes(prior), when = (k) => `${MON[k % 12]} ${o.first + Math.floor(k / 12)}`, day = (i) => o.pictures[i] ? name(o.pictures[i]) : "";
    const yr = o.shape?.year, told = !o.shape ? "Pictures here" : !o.span ? `Cut in ${yr}, month unclear` : o.span[0] === o.span[1] ? `Cut in ${when(o.span[0])}` : `Cut ${when(o.span[0])} to ${when(o.span[1])}`;
    const note = o.goes_bare && o.span && !leafBefore && top1 === o.span[0] ? "or the winter before it" : "";
    const A = Date.UTC(o.start, 0, 1), Z = Date.UTC(THIS + 1, 0, 1), X = (d) => 100 * (Date.parse(d) - A) / (Z - A);
    // a cut from before the first picture has no place on the line
    const x0 = o.span ? Math.max(0, X(month(o.span[0]))) : 0, x1 = o.span ? X(month(o.span[1] + 1)) : 0;
    const fell = x1 > x0 ? `<i style='left:${x0}%;width:${x1 - x0}%;background:${css(hue(Math.max(S.since + 1, Math.min(THIS, yr || THIS))))}'></i>` : "";
    const ticks = Array.from({ length: (THIS - o.start + 1) * 12 }, (_, k) => `<s${k % 12 ? "" : " class='y'"} style='left:${X(month(k + (o.start - o.first) * 12))}%'></s>`).join("");
    time.innerHTML = `<div class='fw-th'><b>${told}<small>${note}</small></b><b style='text-align:center'><span data-t='date'></span></b><div class='fw-seg' data-t='ba'><button data-v='before'>Before</button><button data-v='after'>After</button></div><kbd>Space</kbd></div>` +
      `<div class='fw-track' data-t='track' title='Drag, or click anywhere'>${ticks}${fell}<u></u></div><div class='fw-tyr'>${Array.from({ length: THIS - o.start + 1 }, (_, i) => `<span>${o.start + i}</span>`).join("")}</div>`;
    time.classList.add("up");
    time.querySelectorAll("[data-t='ba'] button").forEach((b) => { b.onclick = () => pick(b.dataset.v === "before" ? before() : after()); });
    // anywhere on the line goes to the clear picture nearest in time; while it is dragged the picture waits for the hand to rest
    const track = time.querySelector("[data-t='track']"); let hold = 0;
    const to = (e, now) => {
      if (!o.pictures.length) return;
      const r = track.getBoundingClientRect(), t = A + (e.clientX - r.left) / r.width * (Z - A);
      const i = offered().reduce((m, k) => Math.abs(Date.parse(o.pictures[k].date) - t) < Math.abs(Date.parse(o.pictures[m].date) - t) ? k : m);
      clearTimeout(hold); handle(i); if (now) pick(i); else hold = setTimeout(() => S.look === o && pick(i), 150);
    };
    S.place = X;
    track.onpointerdown = (e) => { track.setPointerCapture(e.pointerId); to(e); };
    track.onpointermove = (e) => { if (track.hasPointerCapture(e.pointerId)) to(e); };
    track.onpointerup = (e) => to(e, true);
    pick(S.pic);
  }
  function handle(i) {
    const p = S.look.pictures[i], u = time.querySelector(".fw-track u"); u.style.display = p ? "" : "none";
    if (p) u.style.left = S.place(p.date) + "%";
    time.querySelector("[data-t='date']").innerHTML = p ? name(p) : "No clear picture";
  }
  function pick(i) {
    if (!S.look) return;
    if (!S.look.pictures.length) i = 0;
    S.pic = Math.max(0, Math.min(S.look.pictures.length - 1, i)); S.base = "sat";
    handle(S.pic);
    sides();
    state(); draw();
  }
  // a new window has its own cloud: Before, After and the line choose again, and the picture on the screen stays
  map.on("moveend", () => { clearTimeout(S.wait); S.wait = setTimeout(async () => {
    const o = S.look; if (!o) return;
    await clouds(o); if (S.look !== o) return;
    S.over = overcast(); sides();
  }, 300); });
  const step = (d) => { const g = offered(), n = d > 0 ? g.find((i) => i > S.pic) : g.filter((i) => i < S.pic).pop(); if (n !== undefined) pick(n); };
  function state() {
    seg(q("base"), S.base); seg(q("from"), S.from); q("chmkey").style.display = S.base === "chm" ? "flex" : "none";
    q("pics").style.display = S.look ? "flex" : "none"; q("marks").firstChild.textContent = S.marks ? "Hide " : "Show ";
  }
  card.querySelector("[data-t='gamma']").oninput = (e) => { S.gamma = +e.target.value; e.target.nextElementSibling.textContent = S.gamma.toFixed(1); draw(); };
  q("marks").onclick = (e) => { e.currentTarget.blur(); S.marks = !S.marks; state(); draw(); };
  const setBase = (v) => { S.base = v; state(); draw(); };
  const here = () => { const c = map.getCenter(); look(c.lng, c.lat); };
  q("base").querySelectorAll("button").forEach((b) => { b.onclick = () => setBase(b.dataset.v); });
  q("from").querySelectorAll("button").forEach((b) => { b.onclick = () => { S.from = +b.dataset.v; state(); }; });
  q("scan").onclick = (e) => { e.currentTarget.blur(); scan(); }; q("look").onclick = (e) => { e.currentTarget.blur(); here(); };
  q("place").onchange = (e) => { const p = D.places[+e.target.value]; e.target.blur(); map.flyTo({ center: [p[1], p[2]], zoom: 12, duration: 1500 }); };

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
    if (e.metaKey || e.ctrlKey || e.altKey || /TEXTAREA|SELECT/.test(e.composedPath()[0]?.tagName || "") || (e.composedPath()[0]?.tagName === "INPUT" && e.composedPath()[0].type !== "range")) return;
    const k = e.key.toLowerCase();
    if (k === " " && !S.look) return;
    const act = { " ": () => { document.activeElement?.blur?.(); flip(); }, s: scan, i: here, b: () => setBase(S.base === "sat" ? "chm" : "sat"), v: () => { S.marks = !S.marks; state(); draw(); }, ",": () => S.look && step(-1), ".": () => S.look && step(1), f: full, h: () => clean_(!S.clean), l: names,
      x: () => fit(!pane.classList.contains("fw-fit")), escape: () => S.clean ? clean_(false) : S.sel ? release() : fit(false) }[k];
    if (act) { e.preventDefault(); act(); }
  };
  const onFull = () => setTimeout(() => map.resize(), 40);
  window.addEventListener("keydown", onKey); document.addEventListener("fullscreenchange", onFull); window.addEventListener("resize", onFull);
  state(); found(); fit(true);
  window._fw = { goSpot, S, map, overlay };
  return () => { window.removeEventListener("keydown", onKey); document.removeEventListener("fullscreenchange", onFull); window.removeEventListener("resize", onFull); document.documentElement.classList.remove(FIT); pane.classList.remove("fw-clean"); run++; ask++; [card, time, bar, msg].forEach((x) => x.remove()); map.remove(); pool.destroy(); };
}
export default { render };
