// The forest map: a base that shows where forest is (Sentinel-2 or canopy height), the forest the yearly embeddings
// say was lost, and the Sentinel-2 pictures and dated cuts of one square. Work is asked of the notebook's process
// (scripts/live.py); every picture here is drawn by deck.gl-raster.
// Build: npm install && npm run build   (writes ../forest_watch.js, which the notebook loads)
import { MapboxOverlay } from "@deck.gl/mapbox";
import { BitmapLayer, PathLayer } from "@deck.gl/layers";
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
const LOST = [245, 166, 35], MON = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const FIT = "fw-fit-on";
const HIDE = ["notebook-actions-dropdown", "cell-actions-button", "drag-button", "expand-output-button", "fullscreen-output-button",
  "chrome-sidebar", "chrome-footer", "chrome-controls-top-right", "chrome-controls-bottom-right"];
const FONTS = "https://fonts.googleapis.com/css2?family=Instrument+Sans:wdth,wght@75..100,400..700&display=swap";
const CSS = HIDE.map((t) => `html.${FIT} [data-testid='${t}']`).join(",") + `,html.${FIT} div[class*='top-[25vh]']{display:none!important}html.${FIT}{overflow:hidden}
.fw-pane{--card:rgba(26,29,33,.8);--line:rgba(255,255,255,.12);--text:#e6e9ec;--muted:#a7b0b9;--faint:rgba(255,255,255,.18);--cool:#56b4e9;--lost:#f5a623;--sel:rgba(255,255,255,.08);--on:#15181b;position:relative}
.fw-pane.fw-fit{position:fixed!important;inset:0!important;z-index:9999;margin:0!important;padding:0!important;max-width:none!important;max-height:none!important;overflow:hidden!important;background:#0e0e0e;border:0!important;border-radius:0!important;box-shadow:none!important}
.fw-pane :not(button):not(select):focus{outline:0!important}
.fw-ui{color:var(--text);font:14px/1.45 "Instrument Sans",ui-sans-serif,system-ui,sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
.fw-ui,.fw-ui *{box-sizing:border-box}
.fw-ui button,.fw-ui select{font:inherit;color:inherit}
.fw-ui button:focus-visible,.fw-ui select:focus-visible{outline:2px solid var(--cool);outline-offset:2px}
.fw-ui kbd{font:10.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--muted);border:1px solid var(--line);border-radius:4px;padding:1px 4px}
.fw-glass{background:var(--card);backdrop-filter:blur(18px) saturate(1.15);-webkit-backdrop-filter:blur(18px) saturate(1.15);border:1px solid var(--line);border-radius:10px;box-shadow:0 6px 22px rgba(0,0,0,.35)}
.fw-card{position:absolute;left:12px;bottom:12px;z-index:10000;width:316px;max-width:calc(100% - 24px);max-height:calc(100% - 24px);overflow:auto;padding:11px 13px 12px}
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
.fw-seg button{flex:1;border:0;background:none;color:var(--muted);padding:2px 6px;border-radius:7px;cursor:pointer;font-size:12.5px;white-space:nowrap}
.fw-seg button:hover{color:var(--text)}
.fw-seg button.on{background:var(--text);color:var(--on)}
.fw-btn{height:30px;padding:0 10px;display:inline-flex;align-items:center;justify-content:center;gap:7px;cursor:pointer;white-space:nowrap;border:1px solid var(--line);background:transparent;border-radius:8px;font-size:12.5px;flex:1}
.fw-btn:hover{border-color:rgba(255,255,255,.3);background:var(--sel)}
.fw-btn:disabled{opacity:.45;cursor:default}
.fw-spots{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:9px}
.fw-spots button{display:flex;justify-content:space-between;gap:6px;border:1px solid var(--line);background:none;border-radius:7px;padding:2px 8px;cursor:pointer;font-size:12.5px}
.fw-spots button:hover,.fw-spots button.on{background:var(--sel);border-color:rgba(255,255,255,.3)}
.fw-spots i{font-style:normal;color:var(--lost)}
.fw-key{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--muted);margin-top:8px}
.fw-key i{width:34px;height:8px;border-radius:2px;flex:none}
/* the pictures card: a time line with a mark a picture, and the ground cut each month over it */
.fw-time{position:absolute;left:340px;right:12px;bottom:12px;z-index:10000;padding:11px 14px 10px;display:none;max-width:900px}
.fw-time.up{display:block}
.fw-th{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.fw-th b{font-size:20px;font-weight:600;letter-spacing:-.01em;min-width:122px}
.fw-th span{font-size:12.5px;color:var(--muted);flex:1;min-width:150px}
.fw-th .fw-seg{flex:none}
.fw-th em{font-style:normal;color:var(--text)}
.fw-th small{display:block;font-size:11px;font-weight:400;opacity:.75;white-space:nowrap}
.fw-th [data-t='ba'] button{height:auto;padding:3px 10px;line-height:1.25}
.fw-load{height:3px;margin-top:12px;border-radius:2px;background:rgba(255,255,255,.12);overflow:hidden}
.fw-load i{display:block;height:100%;width:30%;border-radius:2px;background:var(--lost);animation:fw-load 1.4s ease-in-out infinite alternate}
@keyframes fw-load{to{transform:translateX(233%)}}
@media (prefers-reduced-motion:reduce){.fw-load i{animation:none;width:100%;opacity:.5}}
.fw-gam{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--muted)}.fw-gam input{width:84px;accent-color:var(--text)}.fw-gam output{min-width:20px;color:var(--text)}
.fw-svg{display:block;width:100%;height:82px;margin-top:8px;overflow:visible}
.fw-svg text{fill:var(--muted);font-size:10.5px}
.fw-svg .p{cursor:pointer}
.fw-svg .p rect{fill:transparent}
.fw-svg .p line{stroke:rgba(230,233,236,.75);stroke-width:2}
.fw-svg .p.dim line{stroke:rgba(230,233,236,.25)}
.fw-svg .p.rad line{stroke-dasharray:3 3;stroke:rgba(230,233,236,.45)}
.fw-svg .p:hover line{stroke:#fff}
.fw-svg .p.on line{stroke:#fff;stroke-width:4}
.fw-svg .p.on path{display:block}.fw-svg .p path{display:none;fill:#fff}
@media (max-width:820px){.fw-time{left:12px;bottom:auto;top:12px}}
.fw-bar{position:absolute;left:0;right:0;top:0;height:3px;z-index:10002;overflow:hidden;pointer-events:none;opacity:0;transition:opacity .3s}
.fw-bar.busy{opacity:1}
.fw-bar i{position:absolute;top:0;height:3px;width:28%;background:linear-gradient(90deg,transparent,var(--text),transparent);animation:fw-run 1.2s ease-in-out infinite}
@keyframes fw-run{0%{left:-28%}100%{left:100%}}
.fw-msg{position:absolute;left:50%;transform:translateX(-50%);top:14px;z-index:10002;font-size:13px;padding:6px 12px;display:none;max-width:min(560px,calc(100% - 24px))}
.fw-msg.err{color:#f5c26b;user-select:text}
@media (prefers-reduced-motion:reduce){.fw-bar i{animation:none;left:0;width:100%}}
`;
const MAP_CSS = `.maplibregl-ctrl-group{border:1px solid rgba(255,255,255,.12)!important;box-shadow:0 6px 22px rgba(0,0,0,.35)!important;border-radius:10px!important;background:rgba(26,29,33,.92)!important}
.maplibregl-ctrl-group button+button{border-top-color:rgba(255,255,255,.12)!important}
.maplibregl-ctrl button .maplibregl-ctrl-icon{filter:invert(1)}
.maplibregl-ctrl-scale,.maplibregl-ctrl-attrib{background:rgba(26,29,33,.8)!important;color:#c3cad1!important;border-color:#9ba5af!important;font:11px/1.5 "Instrument Sans",ui-sans-serif,system-ui,sans-serif!important}
.maplibregl-ctrl-attrib a{color:#c3cad1!important}.maplibregl-ctrl-attrib-button{filter:invert(1)}`;

const el_ = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const css = (c) => `rgb(${c.join(",")})`;
// canopy height in meters to a green that gets lighter with height; bare ground is left clear
const GREEN = Array.from({ length: 256 }, (_, h) => { const t = Math.min(h / 30, 1); return t < .5 ? mix([14, 52, 34], [46, 139, 87], t * 2) : mix([46, 139, 87], [205, 245, 178], t * 2 - 1); });
const name = (p) => p.radar ? `${MON[+p.radar.slice(5) - 1]} ${p.radar.slice(0, 4)}, radar` : say(p.date);
const quadkey = (x, y, z) => { let q = ""; for (let i = z; i > 0; i--) q += ((x >> (i - 1)) & 1) + 2 * ((y >> (i - 1)) & 1); return q; };
const say = (iso) => { const [y, m, d] = iso.split("-"); return `${MON[m - 1]} ${+d}, ${y}`; };
const ha1 = (v) => v >= 100 ? Math.round(v).toLocaleString("en-US") : v.toFixed(1);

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
      if (area > 0 || -area / 2 >= 20) out.push({ hole: area < 0, path: soft, value, px: cells.length, at: mark(cells[cells.length >> 1]), some: cells.filter((c, i) => i % Math.ceil(cells.length / 40) === 0).map(mark) });
    }
  }
  return out;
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

  const S = { base: "sat", gamma: 1.5, marks: true, from: 2023, to: 2025, lost: [], spots: [], ha: 0, forest: 0, scanning: 0, look: null, pic: 0, mapReady: false };
  const card = el_("div", "fw-ui fw-card fw-glass", `
<div class='fw-hd'><b>Forest loss</b><select data-k='place' title='go to a place'>${D.places.map((p, i) => `<option value='${i}'${p[0] === D.start ? " selected" : ""}>${p[0]}</option>`).join("")}</select></div>
<div class='fw-row'><span class='fw-lab'>Base</span><div class='fw-seg' data-k='base'><button data-v='sat'>Satellite</button><button data-v='chm'>Canopy height</button></div><kbd>B</kbd></div>
<div class='fw-key' data-k='chmkey'><span>0 m</span><i style='width:90px;background:linear-gradient(90deg,${[1, 8, 15, 22, 30].map((h) => css(GREEN[h])).join(",")})'></i><span>30 m and up</span></div>
<div class='fw-row'><span class='fw-lab'>Lost</span><div class='fw-seg' data-k='from'>${[2017, 2020, 2023, 2024].map((y) => `<button data-v='${y}'>${y}</button>`).join("")}</div><span class='fw-lab' style='min-width:0'>to now</span></div>
<div class='fw-row'><button class='fw-btn' data-k='scan'>Scan this view <kbd>S</kbd></button><button class='fw-btn' data-k='look'>Load imagery <kbd>I</kbd></button></div>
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
  const ring = (w, n, dx, dy) => [[w, n], [w + dx, n], [w + dx, n - dy], [w, n - dy], [w, n]];
  function draw() {
    if (!S.mapReady) return;
    const pic = S.look?.pictures[S.pic], L = [];
    map.setLayoutProperty("s2", "visibility", S.base === "sat" ? "visible" : "none");
    if (S.base === "chm") L.push(...canopyLayers());
    if (pic?.radar && S.base === "sat" && S.radar?.month === pic.radar) L.push(new BitmapLayer({ id: "radar", image: S.radar.url, bounds: S.radar.bounds, _imageCoordinateSystem: "lnglat" }));
    if (pic && !pic.radar && S.base === "sat") L.push(new COGLayer({ id: "s2-" + pic.date, source: pic.href, pool, getTileData: photo, onTileUnload: drop, renderTile: (d) => ({ image: d.image, renderPipeline: [{ module: Gamma, props: { power: 1 / S.gamma } }] }), updateTriggers: { renderTile: S.gamma }, onTileError: (e) => console.error(e) }));
    const open = { getPath: (d) => d.path, widthUnits: "pixels", jointRounded: true, visible: S.marks };
    L.push(new PathLayer({ ...open, id: "lost", pickable: true, onClick: (i) => { const [lon, lat] = i.coordinate, d = i.object; goSpot(S.spots.find((x) => x.shape === d) || S.spots.find((x) => within(x.shape.path, ...d.path[0])) || { lon, lat }); return true; }, data: S.lost, getColor: (d) => [...LOST, d === S.sel ? 255 : 170], getWidth: (d) => d === S.sel ? 3.5 : 1.75, updateTriggers: { getColor: S.sel, getWidth: S.sel } }));

    overlay.setProps({ layers: L, getCursor: ({ isHovering }) => isHovering ? "pointer" : "grab", getTooltip: ({ object }) => object?.px && S.px ? `${ha1(object.px * S.px)} ha cut since ${S.from}. Click for pictures` : null });
  }
  let wait = 0;
  map.on("move", () => { cancelAnimationFrame(wait); wait = requestAnimationFrame(draw); });

  // ---- step one: scan the view with the yearly embeddings ----
  let run = 0;
  async function scan() {
    const me = ++run, b = map.getBounds();
    // every block the window touches, N2 x N2 a request, from the middle out
    const row = (y) => Math.floor((Y0 - y) / RES / B / N2) * N2, col = (x) => Math.floor((x - X0) / RES / B / N2) * N2;
    const i0 = row(b.getNorth()), i1 = row(b.getSouth()) + N2 - 1, j0 = col(b.getWest()), j1 = col(b.getEast()) + N2 - 1;
    const H = i1 - i0 + 1, W = j1 - j0 + 1, jobs = [], size = `${i0},${i1},${j0},${j1}`;
    if (H * W > 600 && S.sure !== size) {  // never cut short in silence: say what it takes, and scan it all if asked again
      S.sure = size; tell(`This view is about ${(H * W * 4.7 / 1000).toFixed(1)} GB of embeddings, around ${Math.ceil(H * W * .08 / 60)} minutes. Scan again to read it all, or zoom in.`, true); return;
    }
    const all = new Uint8Array(H * W * B * B);
    S.lost = []; S.spots = []; S.scanned = null; S.sel = null;
    for (let i = i0; i <= i1; i += N2) for (let j = j0; j <= j1; j += N2) jobs.push([i, j]);
    const mid = [(i0 + i1 - 1) / 2, (j0 + j1 - 1) / 2]; jobs.sort((p, r) => Math.hypot(p[0] - mid[0], p[1] - mid[1]) - Math.hypot(r[0] - mid[0], r[1] - mid[1]));
    const t0 = performance.now(), total = jobs.length; let done = 0, bad = 0;
    S.scanning = total; tell(`Reading ${S.from} and ${S.to} embeddings, 0%`); draw();
    try {
      const was = await (await fetch(API + "/bytes")).json();
      const work = async () => {
        for (let job; (job = jobs.shift());) {
          const [i, j] = job, r = await fetch(`${API}/scan/${S.from}/${S.to}/${i}/${j}/${N2}`, { cache: "no-store" });
          if (me !== run) return;
          done++; tell(`Reading ${S.from} and ${S.to} embeddings, ${Math.round(100 * done / total)}%`);
          if (!r.ok) { bad++; continue; }
          const a = new Uint8Array(await r.arrayBuffer());
          if (me !== run) return;
          const Q = B * N2;
          for (let y = 0; y < Q; y++) all.set(a.subarray(y * Q, y * Q + Q), ((i - i0) * B + y) * W * B + (j - j0) * B);
          const got = perimeters(a.map((v) => v === 2 ? 1 : 0), Q, Q, X0 + j * B * RES, Y0 - i * B * RES);
          if (got.length) { S.lost = S.lost.concat(got); draw(); }
        }
      };
      await Promise.all(Array.from({ length: 6 }, work));
      if (me !== run) return;
      const now = await (await fetch(API + "/bytes")).json();
      // cuts since the last embedding year, from Sentinel-2, into the same map of cuts; in bands, to bound the memory
      const t1 = performance.now(), rows = Math.max(N2, Math.floor(400 / W / N2) * N2), h = B / 2; let late = "";
      for (let i = i0; i <= i1; i += rows) {
        const e = Math.min(i + rows - 1, i1);
        tell(`Looking for cuts since ${S.to} in Sentinel-2${H > rows ? `, ${Math.round(100 * (i - i0) / H)}%` : ""}`);
        const r = await fetch(`${API}/newer/${i}/${e}/${j0}/${j1}`, { cache: "no-store" });
        if (me !== run) return;
        if (!r.ok) { late = (await r.json()).error || "read failed"; continue; }
        const a = new Uint8Array(await r.arrayBuffer()), w = W * h;
        if (me !== run) return;
        for (let y = 0; y < (e - i + 1) * h; y++) for (let x = 0; x < w; x++) if (a[y * w + x]) {
          const k = ((i - i0) * B + 2 * y) * W * B + 2 * x;
          all[k] = all[k + 1] = all[k + W * B] = all[k + W * B + 1] = 2;
        }
      }
      const s2 = (performance.now() - t1) / 1000;
      S.lost = perimeters(all.map((v) => v === 2 ? 1 : 0), W * B, H * B, X0 + j0 * B * RES, Y0 - i0 * B * RES);  // again as one, so no patch is cut at a block's edge
      spots(all, (b.getNorth() + b.getSouth()) / 2);
      S.scanned = { from: S.from, to: S.to, km2: H * W * B * B * S.px / 100, sec: (performance.now() - t0) / 1000, mb: (now - was) / 1e6, s2, late };
      tell(bad ? `${bad} of ${total} reads failed; the totals leave them out` : late ? `Cuts since ${S.to} are not included: ${late}` : "", bad || late);
    } catch (e) { if (me === run) tell("The scan failed: " + e.message, true); }
    if (me === run) { S.scanning = 0; found(); draw(); }
  }
  function spots(all, lat) {
    let forest = 0; for (const v of all) if (v) forest++;
    S.px = (RES * 111320) ** 2 * Math.cos(lat * Math.PI / 180) / 1e4; S.forest = forest * S.px;
    S.spots = S.lost.filter((d) => !d.hole).map((d) => ({ ha: d.px * S.px, lon: d.at[0], lat: d.at[1], shape: d })).sort((a, b) => b.ha - a.ha);
    S.ha = S.spots.reduce((a, b) => a + b.ha, 0);
  }
  function found() {
    const R = S.scanned;
    q("found").innerHTML = !R ? "<p class='fw-sub'>Go to a forest and scan it, or load imagery at the center of the map.</p>" :
      `<div class='fw-big'><b>${ha1(S.ha)}</b><span>hectares of forest lost<br>${R.from} to ${R.late ? R.to : "now"}, ${S.spots.length} cuts</span></div>` +
      `<div class='fw-spots'>${S.spots.slice(0, 8).map((s, i) => `<button data-i='${i}'><span>Cut ${i + 1}</span><i>${ha1(s.ha)} ha</i></button>`).join("")}</div>` +
      `<div class='fw-key'><i style='width:14px;height:11px;border:1.75px solid var(--lost);opacity:.8'></i>forest cut, ${R.from} to ${R.late ? R.to : "now"}</div>` +
      `<p class='fw-sub'>${Math.round(R.km2)} km² scanned in ${R.sec.toFixed(0)} s, ${R.mb.toFixed(0)} MB of embeddings plus Sentinel-2, no GPU. ${S.forest ? (100 * S.ha / S.forest).toFixed(1) + "% of its forest. " : ""}Click a cut to see its pictures.</p>`;
    card.querySelectorAll(".fw-spots button").forEach((b) => { b.onclick = () => goSpot(S.spots[+b.dataset.i]); });
  }

  // ---- step two: the pictures of one square, and the month each cut in it began ----
  let ask = 0;
  const within = (P, x, y) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
  const goSpot = (s) => {
    card.querySelectorAll(".fw-spots button").forEach((b) => b.classList.toggle("on", S.spots[+b.dataset.i] === s));
    const w = box.clientWidth, at = map.project([s.lon, s.lat]), wide = w > 820;
    // the map moves only when the cut is small on the screen, or under the cards or off it
    if (map.getZoom() < 13 || at.x < (wide ? 350 : 20) || at.x > w - 60 || at.y < 40 || at.y > box.clientHeight - 210)
      map.flyTo({ center: [s.lon, s.lat], zoom: Math.max(14, map.getZoom()), duration: 1200, offset: wide ? [160, -90] : [0, 0] });
    look(s.lon, s.lat, s.shape);
  };
  const read = [];  // the squares already read: a cut inside one of them needs nothing more
  async function look(lon, lat, shape) {
    const me = ++ask; S.sel = shape || null;
    const has = (o) => { const e = o.west + o.n * RES, b = o.north - o.n * RES; return (shape ? shape.path : [[lon, lat]]).every(([x, y]) => x >= o.west && x <= e && y <= o.north && y >= b); };
    let o = read.find(has);
    if (!o) {
      // the last cut's pictures and dates go at once, so nothing on the page speaks for another cut
      S.look = null; q("look").disabled = true; tell(""); draw();
      time.innerHTML = `<div class='fw-th'><b>${shape ? "Finding when this was cut" : "Loading the pictures here"}</b><span>Reading three years of Sentinel-2 around it, about 15 seconds. Other cuts close by will then open at once.</span></div><div class='fw-load'><i></i></div>`;
      time.classList.add("up");
      try {
        const r = await fetch(`${API}/watch?lon=${lon}&lat=${lat}`); o = await r.json();
        if (me !== ask) return;
        if (!r.ok) throw new Error(o.error);
      } catch (e) {
        if (me === ask) { time.classList.remove("up"); tell("Could not load the pictures: " + e.message, true); q("look").disabled = false; }
        return;
      }
      o.steps = Uint8Array.from(atob(o.step), (c) => c.charCodeAt(0)); o.seen = o.pictures.length;
      o.pictures = [...o.pictures, ...o.radar.map((m) => ({ date: m + "-15", radar: m, clear: 1, leaf: true, cloud: 0 }))].sort((a, b) => a.date < b.date ? -1 : 1);
      read.unshift(o); read.length = Math.min(read.length, 12);
    }
    q("look").disabled = false;
    const n = o.n, a = o.steps, last = new Date(), N = (last.getFullYear() - o.first) * 12 + last.getMonth() + 1, cut = new Array(N).fill(0), area = (RES * 111320) ** 2 * Math.cos(o.lat * Math.PI / 180) / 1e4;
    S.px ||= area;
    // the bars are the clicked cut alone: the pixels inside its outline, by the month they fell
    if (shape) for (let i = 0; i < a.length; i++) if (a[i] && within(shape.path, o.west + (i % n + .5) * RES, o.north - (Math.floor(i / n) + .5) * RES)) cut[a[i] - 1] += area;
    S.look = { ...o, shape, cut, N, span: span(cut) };
    S.base = "sat"; S.pic = Math.max(0, after());
    tell(o.pictures.length ? "" : `None of the ${o.passes} passes here since ${o.first - 1} is clear`, true); state(); timeline(); draw();
  }
  const good = () => S.look.pictures.map((p, i) => [p, i]).filter(([p]) => p.clear >= .9);
  // Before and After: the least cloudy pictures either side of the clicked cut, within a year of it where there is one, in
  // leaf where the trees go bare. Without a cut, or a month for it: of the first year read, and of the newest.
  const least = (from, to) => {
    const all = S.look.pictures.map((p, i) => [p, i]).filter(([p]) => p.date >= from && p.date < to), leaf = all.filter(([p]) => p.leaf && p.clear >= .9);
    const photo = (leaf.length ? leaf : all).filter(([p]) => !p.radar), pool = photo.length ? photo : all; if (!pool.length) return null;
    // where the trees go bare, a day away from midsummer costs as much as a tenth of a percent of cloud: no fall color if it can be helped
    const off = (d) => { const t = new Date(d), k = Math.abs((t - new Date(t.getFullYear(), S.look.lat < 0 ? 0 : 6, 15)) / 864e5); return Math.min(k, 365 - k); };
    const cost = ([p]) => 300 * (1 - p.clear) + p.cloud + (S.look.goes_bare ? .1 * off(p.date) : 0);
    return pool.reduce((m, x) => cost(x) < cost(m) ? x : m)[1];
  };
  const year = (n) => `${S.look.first - 1 + n}-01-01`;
  // the first and last month in which a fair part of the cut fell
  const span = (cut) => { const sum = cut.reduce((a, b) => a + b, 0), big = cut.map((v, k) => v > .1 * sum ? k : -1).filter((k) => k >= 0); return sum > .1 && big.length ? [big[0], big[big.length - 1]] : null; };
  const month = (k) => `${S.look.first + Math.floor(k / 12)}-${String((k % 12 + 12) % 12 + 1).padStart(2, "0")}-01`;
  const before = () => { const m = S.look.span; return (m && (least(month(m[0] - 12), month(m[0])) ?? least("0", month(m[0])))) ?? least(year(0), year(1)) ?? 0; };
  const after = () => { const m = S.look.span; return (m && (least(month(m[1] + 1), month(m[1] + 13)) ?? least(month(m[1]), "9999"))) ?? least(year(3), "9999") ?? least(year(2), "9999") ?? S.look.pictures.length - 1; };
  function timeline() {
    const o = S.look, W = 860, A = new Date(o.first - 1, 0, 1).getTime(), Z = new Date(o.first + 3, 0, 1).getTime(), X = (t) => (t - A) / (Z - A) * W;
    const top = Math.max(...o.cut, .5), sum = o.cut.reduce((a, b) => a + b, 0), top1 = o.cut.indexOf(Math.max(...o.cut)), prior = `${o.first + Math.floor((top1 - 1) / 12)}-${String((top1 + 11) % 12 + 1).padStart(2, "0")}`, leafBefore = o.looked.includes(prior), when = (k) => `${MON[k % 12]} ${o.first + Math.floor(k / 12)}`, day = (i) => o.pictures[i] ? name(o.pictures[i]) : ""; let g = "";
    o.cut.forEach((v, k) => { if (v < .02) return; const x = X(new Date(o.first, k, 1)), x2 = X(new Date(o.first, k + 1, 1)), h = Math.max(2, 34 * v / top); g += `<rect x='${x + 1}' y='${38 - h}' width='${x2 - x - 2}' height='${h}' rx='1.5' fill='var(--lost)'><title>${MON[k % 12]} ${o.first + Math.floor(k / 12)}: ${v.toFixed(1)} ha cut</title></rect>`; });
    for (let y = o.first - 1; y < o.first + 3; y++) g += `<line x1='${X(new Date(y, 0, 1))}' x2='${X(new Date(y, 0, 1))}' y1='0' y2='66' stroke='rgba(255,255,255,.16)'/><text x='${X(new Date(y, 0, 1)) + 4}' y='79'>${y}</text>`;
    o.pictures.forEach((p, i) => { const x = X(new Date(p.date).getTime()); g += `<g class='p${p.radar ? " rad" : ""}' data-i='${i}'><title>${p.radar ? name(p) : `${say(p.date)}, ${Math.round(100 * p.clear)}% clear`}</title><rect x='${x - 5}' y='40' width='10' height='28'/><line x1='${x}' x2='${x}' y1='46' y2='62'/><path d='M${x - 5} 71l5-6 5 6z'/></g>`; });
    const told = !o.shape ? "Pictures here" : !o.span ? "Cut, month unclear" : o.span[0] === o.span[1] ? `Cut in ${when(o.span[0])}` : `Cut ${when(o.span[0])} to ${when(o.span[1])}`;
    time.innerHTML = `<div class='fw-th'><b>${told}</b><span>${o.goes_bare && o.span && !leafBefore && top1 === o.span[0] ? "Or the winter before it. " : ""}Showing <em data-t='date'></em>. ${o.seen} clear pictures of ${o.passes} passes.${o.radar.length ? ` Dashed marks: radar, for the ${o.radar.length} months with none. Forest is bright, a fresh cut darker.` : ""}</span>` +
      `<label class='fw-gam'>Gamma <input type='range' min='1' max='2.6' step='.05' value='${S.gamma}' data-t='gamma'><output>${S.gamma.toFixed(1)}</output></label><div class='fw-seg' data-t='ba'><button data-v='before'>Before<small>${day(before())}</small></button><button data-v='after'>After<small>${day(after())}</small></button></div><kbd>&lt; &gt;</kbd><div class='fw-seg' data-t='marks'><button data-v='true'>Marks</button><button data-v='false'>Picture</button></div><kbd>V</kbd></div>` +
      `<svg class='fw-svg' viewBox='0 0 ${W} 82' preserveAspectRatio='none'>${g}</svg>`;
    time.classList.add("up");
    time.querySelector("[data-t='gamma']").oninput = (e) => { S.gamma = +e.target.value; e.target.nextElementSibling.textContent = S.gamma.toFixed(1); draw(); };
    time.querySelectorAll(".p").forEach((p) => { p.onclick = () => pick(+p.dataset.i); });
    time.querySelectorAll("[data-t='ba'] button").forEach((b) => { b.onclick = () => pick(b.dataset.v === "before" ? before() : after()); });
    time.querySelectorAll("[data-t='marks'] button").forEach((b) => { b.onclick = () => { S.marks = b.dataset.v === "true"; state(); draw(); }; });
    pick(S.pic);
  }
  function pick(i) {
    if (!S.look) return;
    if (!S.look.pictures.length) i = 0;
    S.pic = Math.max(0, Math.min(S.look.pictures.length - 1, i)); S.base = "sat";
    time.querySelector("[data-t='date']").textContent = S.look.pictures.length ? name(S.look.pictures[S.pic]) : "No clear picture";
    time.querySelectorAll(".p").forEach((p) => p.classList.toggle("on", +p.dataset.i === S.pic));
    seg(time.querySelector("[data-t='ba']"), !S.look.pictures.length ? "" : S.pic === after() ? "after" : S.pic === before() ? "before" : "");
    state(); draw(); radar();
  }
  // a month of radar for the window as it stands, read again when the window moves
  let turn = 0;
  async function radar() {
    const p = S.look?.pictures[S.pic], me = ++turn;
    if (!p?.radar || S.base !== "sat") return;
    const b = map.getBounds(), w = b.getWest(), e = b.getEast(), so = b.getSouth(), n = b.getNorth(), px = Math.min(1400, box.clientWidth), py = Math.round(px * box.clientHeight / box.clientWidth);
    tell("Reading radar for " + name(p).replace(", radar", ""));
    try {
      const r = await fetch(`${API}/radar?month=${p.radar}&w=${w}&s=${so}&e=${e}&n=${n}&px=${px}&py=${py}&lon=${S.look.lon}&lat=${S.look.lat}&since=${S.look.first - 1}-01-01`);
      if (!r.ok) throw new Error((await r.json()).error);
      const url = URL.createObjectURL(await r.blob());
      if (me !== turn) return;
      S.radar = { month: p.radar, url, bounds: [w, so, e, n] }; tell(""); draw();
    } catch (x) { if (me === turn) tell("Could not read the radar: " + x.message, true); }
  }
  map.on("moveend", () => { clearTimeout(S.wait); S.wait = setTimeout(radar, 250); });
  const step = (d) => { const g = good().map((x) => x[1]), n = d > 0 ? g.find((i) => i > S.pic) : g.filter((i) => i < S.pic).pop(); if (n !== undefined) pick(n); };
  function state() {
    seg(q("base"), S.base); seg(q("from"), S.from); q("chmkey").style.display = S.base === "chm" ? "flex" : "none";
    const m = time.querySelector("[data-t='marks']"); if (m) seg(m, S.marks);
  }
  const setBase = (v) => { S.base = v; state(); draw(); };
  const here = () => { const c = map.getCenter(); look(c.lng, c.lat); };
  q("base").querySelectorAll("button").forEach((b) => { b.onclick = () => setBase(b.dataset.v); });
  q("from").querySelectorAll("button").forEach((b) => { b.onclick = () => { S.from = +b.dataset.v; state(); }; });
  q("scan").onclick = (e) => { e.currentTarget.blur(); scan(); }; q("look").onclick = (e) => { e.currentTarget.blur(); here(); };
  q("place").onchange = (e) => { const p = D.places[+e.target.value]; e.target.blur(); map.flyTo({ center: [p[1], p[2]], zoom: 12, duration: 1500 }); };

  // ---- the window ----
  const fit = (on) => { pane.classList.toggle("fw-fit", on); document.documentElement.classList.toggle(FIT, on); setTimeout(() => map.resize(), 40); };
  const full = () => document.fullscreenElement ? document.exitFullscreen() : (pane.requestFullscreen || pane.webkitRequestFullscreen).call(pane);
  const corner = el_("div", "maplibregl-ctrl maplibregl-ctrl-group");
  for (const [t, label, f] of [["F", "full screen (F)", full], ["X", "fill the window or go back to the notebook (X)", () => fit(!pane.classList.contains("fw-fit"))]]) {
    const b = el_("button", "", `<span style="color:#e6e9ec;font:600 12px 'Instrument Sans',sans-serif">${t}</span>`); b.title = label; b.onclick = f; corner.append(b);
  }
  map.addControl({ onAdd: () => corner, onRemove: () => corner.remove() }, "top-right");
  const onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || /TEXTAREA|SELECT/.test(e.composedPath()[0]?.tagName || "") || (e.composedPath()[0]?.tagName === "INPUT" && e.composedPath()[0].type !== "range")) return;
    const k = e.key.toLowerCase();
    const act = { s: scan, i: here, b: () => setBase(S.base === "sat" ? "chm" : "sat"), v: () => { S.marks = !S.marks; state(); draw(); }, ",": () => S.look && step(-1), ".": () => S.look && step(1), f: full,
      x: () => fit(!pane.classList.contains("fw-fit")), escape: () => fit(false) }[k];
    if (act) { e.preventDefault(); act(); }
  };
  const onFull = () => setTimeout(() => map.resize(), 40);
  window.addEventListener("keydown", onKey); document.addEventListener("fullscreenchange", onFull); window.addEventListener("resize", onFull);
  state(); found(); fit(true);
  window._fw = { goSpot, S, map, overlay };
  return () => { window.removeEventListener("keydown", onKey); document.removeEventListener("fullscreenchange", onFull); window.removeEventListener("resize", onFull); document.documentElement.classList.remove(FIT); run++; ask++; [card, time, bar, msg].forEach((x) => x.remove()); map.remove(); pool.destroy(); };
}
export default { render };
