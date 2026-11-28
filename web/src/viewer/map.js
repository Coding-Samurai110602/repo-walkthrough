// The map: graph models per level, the force graph (3d-force-graph 1.80.2, pinned in web/package.json
// and bundled, loaded lazily), the 2D SVG boxes fallback, legend and text lists. Ported from
// viewer/index.html (Phase 1c). Issue 39: Flat and 3D are one graph with a "3D" switch (Flat is the
// default; 3D turns slowly until touched, never under reduced motion). 2D boxes under reduced motion,
// on narrow screens, without WebGL, if the library fails, or above 150 nodes, as before.
// The library's API was checked in node_modules/3d-force-graph/dist/3d-force-graph.d.ts and
// three-forcegraph/dist/three-forcegraph.d.ts (1.80.2): new ForceGraph3D(el, {controlType}),
// numDimensions, nodeVal, nodeRelSize, nodeVisibility, linkWidth, linkColor, linkCurvature,
// linkPositionUpdate, linkDirectionalArrowLength / RelPos / Color / Resolution, linkDirectionalParticles,
// d3Force, d3ReheatSimulation, warmupTicks, cooldownTicks, onEngineStop, enablePointerInteraction,
// graph2ScreenCoords, cameraPosition(pos, lookAt, ms), lights(), controls(), renderer(), _destructor().
import { h, s, plural, dirname } from "./dom.js";
import { S, COL, MAX_NODES, MAX_STUBS, narrow, phone, reduceMotion, moduleOfPath } from "./state.js";
import { mapHref, fileHref } from "./links.js";
import { nodeRadius, tourPath, fillFrame, collideForce, glowAt, hashStr } from "./layout.js";
import { hexToRgb, rgbToHex } from "./colour.js";
import { moduleLabel, ROOT_MODULE } from "./labels.js";

// ---------- which map: the graph when it can run, else the 2D SVG ----------
const LIB = { state: "idle", ForceGraph3D: null };   // idle | loading | ready | failed
let webgl = null;
function hasWebGL() {
  if (webgl === null) {
    try {
      const c = document.createElement("canvas");
      const gl = c.getContext("webgl2") || c.getContext("webgl");
      webgl = !!gl;
      const lose = gl && gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();   // free the probe context
    } catch { webgl = false; }
  }
  return webgl;
}
function loadLib() {
  if (LIB.state !== "idle") return;
  LIB.state = "loading";
  const timer = setTimeout(() => done(null), 15000);
  function done(mod) {
    if (LIB.state !== "loading") return;
    clearTimeout(timer);
    LIB.ForceGraph3D = mod && typeof mod.default === "function" ? mod.default : null;
    LIB.state = LIB.ForceGraph3D ? "ready" : "failed";
    S.render();
  }
  import("3d-force-graph").then(done, err => { console.warn("Graph map library failed to load", err); done(null); });
}
function autoMode() {
  if (reduceMotion.matches) return { mode: "2d", why: "Showing 2D boxes because reduced motion is on." };
  if (phone.matches) return { mode: "2d", why: "Showing 2D boxes on this narrow screen." };
  if (!hasWebGL()) return { mode: "2d", why: "Showing 2D boxes: WebGL is not available in this browser." };
  if (LIB.state === "failed") return { mode: "2d", why: "Showing 2D boxes: the graph could not be loaded." };
  if (G3.failed) return { mode: "2d", why: "Showing 2D boxes: the graph stopped with an error." };
  if (LIB.state !== "ready") { loadLib(); return { mode: "2d", why: "Loading the graph…", loading: true }; }
  return { mode: "graph" };
}
/** mode: 'graph' (the force graph, Flat or 3D by S.depth) or '2d' (boxes). */
export function mapMode(count) {
  if (count > MAX_NODES) return { mode: "2d", big: true, why: `This level has ${count} items, more than the ${MAX_NODES} the map draws, so it shows 2D boxes and the list.` };
  const a = autoMode();
  if (S.view === "svg" && (a.mode === "graph" || a.loading)) return { mode: "2d", why: "", chosen: true, canGraph: true };
  return Object.assign({ canGraph: a.mode === "graph" || !!a.loading, depth: !!S.depth }, a);
}
export function modeTools(mm) {
  const graph = mm.mode === "graph";
  return [
    mm.canGraph ? h("div", { class: "seg", role: "group", "aria-label": "Map view" },
      [["graph", "Graph"], ["svg", "2D boxes"]].map(([v, label]) =>
        h("button", { type: "button", class: "btn sm", id: "view-" + v, "aria-pressed": String(v === "svg" ? S.view === "svg" : S.view !== "svg"),
                      onclick: () => { S.view = v; S.render(); }, text: label }))) : null,
    graph ? h("button", { type: "button", class: "switch", id: "view-3d", role: "switch", "aria-checked": String(!!S.depth),
                          onclick: () => { S.depth = !S.depth; S.render(); } },
      h("span", { class: "switch-track", "aria-hidden": "true" }, h("span", { class: "switch-thumb" })), "3D") : null,
    graph ? h("button", { type: "button", class: "btn sm", id: "map-fit", onclick: () => { if (G3.ctl) G3.ctl.fit(); }, text: "Fit to view" }) : null,
    mm.why ? h("span", { class: "stat", text: mm.why }) : null,
  ];
}

// ---------- graph models: what a map level draws ----------
// model: { nodes: [{ id, label, kind: module|folder|file|stub, empty, href, stat, tip: [title, detail] }],
//          edges: [{ from, to, count, kind: import|stub }] }
function shortLabel(id) {
  const seg = id.split("/").filter(Boolean);
  const t = seg.length ? seg[seg.length - 1] : id;
  return t.length > 21 ? t.slice(0, 20) + "…" : t;
}
/** A module's short map label: "(root)" shows as "Top level" (display only; the node id stays "(root)"). */
const moduleShort = m => (m === ROOT_MODULE ? moduleLabel(m) : shortLabel(m));
export function repoModel() {
  const g = S.data.graph;
  return {
    nodes: g.nodes.map(n => ({ id: n.id, label: moduleShort(n.id), kind: "module", empty: n.code_lines === 0,
      href: mapHref(n.id), files: n.files, lines: n.code_lines,
      stat: `${plural(n.files, "file")} · ${n.code_lines} lines`,
      tip: [moduleLabel(n.id), `${plural(n.files, "file")} · ${n.code_lines} lines of code`] })),
    edges: g.edges.filter(e => e.from !== e.to).map(e => ({ from: e.from, to: e.to, count: e.count, kind: "import" })),
  };
}
/** The folder a module's drill-down starts at: the module's own folder, "" for (root), else the files' common folder. */
export function moduleRoot(part, m) {
  if (part.folderMap.has(m) || part.files.some(f => f.path.startsWith(m + "/"))) return m;
  if (m === "(root)") return "";
  const dirs = part.files.map(f => dirname(f.path).split("/"));
  if (!dirs.length) return "";
  let n = dirs[0].length;
  for (const d of dirs) { let i = 0; while (i < n && i < d.length && d[i] === dirs[0][i]) i++; n = i; }
  return dirs[0].slice(0, n).join("/");
}
export function isFolderIn(part, root, folder) {
  if (folder === root) return true;
  if (root !== "" && !folder.startsWith(root + "/")) return false;
  return part.folderMap.has(folder) || part.files.some(f => f.path.startsWith(folder + "/"));
}
function fileNode(f) {
  const skipped = f.explained === "skipped";
  const detail = `${f.lines} lines${f.language ? " · " + f.language : ""}` +
    (skipped ? " · not explained" + (f.skip_reason ? " (" + f.skip_reason + ")" : "") : f.symbols.length ? " · " + plural(f.symbols.length, "symbol") : "");
  return { id: f.path, label: shortLabel(f.path), kind: "file", empty: skipped, href: fileHref(f.path),
           lines: f.lines, stat: `${f.lines} lines`, tip: [f.path, detail] };
}
function stubNode(id, m, other) {
  return other
    ? { id, kind: "stub", module: other, label: "↗ " + moduleShort(other), href: mapHref(other), stat: "another module", n: 0, tip: [moduleLabel(other), "another module"] }
    : { id, kind: "stub", module: m, label: "↖ rest of " + moduleShort(m), href: mapHref(m), stat: "elsewhere in this module", n: 0, tip: [moduleLabel(m), "elsewhere in this module"] };
}
/** One drill-down level: the children of `at` (folders and direct files), file edges aggregated to them.
 *  Edges to other modules become quiet stubs (one per module); their files are never pulled in. */
export function levelModel(m, part, at) {
  const kids = new Map(), stubs = new Map();
  const childOf = p => {
    if (dirname(p) === at) return p;
    if (at === "" || p.startsWith(at + "/")) return (at === "" ? "" : at + "/") + (at === "" ? p : p.slice(at.length + 1)).split("/")[0];
    return null;
  };
  for (const f of part.files) {
    const c = childOf(f.path);
    if (c == null) continue;
    if (c === f.path) { kids.set(c, fileNode(f)); continue; }
    let n = kids.get(c);
    if (!n) { n = { id: c, label: shortLabel(c) + "/", kind: "folder", href: mapHref(m, c), files: 0, lines: 0 }; kids.set(c, n); }
    n.files += 1; n.lines += f.lines;
  }
  for (const fo of part.folders) {        // listed folders with no files of their own still show
    if (fo.path !== at && fo.parent === at && !kids.has(fo.path) && isFolderIn(part, at, fo.path))
      kids.set(fo.path, { id: fo.path, label: shortLabel(fo.path) + "/", kind: "folder", href: mapHref(m, fo.path), files: 0, lines: 0 });
  }
  for (const n of kids.values()) if (n.kind === "folder") {
    n.empty = !n.files;
    n.stat = `${plural(n.files, "file")} · ${n.lines} lines`;
    n.tip = [n.id + "/", n.stat];
  }
  const stub = other => {
    const id = other ? "ext:" + other : "mod:" + m;
    if (!stubs.has(id)) stubs.set(id, stubNode(id, m, other));
    return stubs.get(id);
  };
  const note = part.folderMap.get(at);   // subfolders that belong to other modules (the scanner lists them here)
  for (const sf of note ? note.subfolders : []) {
    if (kids.has(sf)) continue;
    const om = S.moduleIds.includes(sf) ? sf : moduleOfPath(sf + "/x");
    if (om && om !== m) { const st = stub(om); st.sub = true; }
  }
  const agg = new Map();
  // an edge end at this level: a child id, or [other module | null for "elsewhere in this module"] for a stub
  const end = (p, ext) => {
    if (part.fileMap.has(p)) { const c = childOf(p); return c != null ? c : [null]; }
    const om = ext || moduleOfPath(p);
    return om && om !== m ? [om] : undefined;
  };
  for (const e of part.edges) {
    let a = end(e.from, part.fileMap.has(e.from) ? "" : e.ext), b = end(e.to, part.fileMap.has(e.to) ? "" : e.ext);
    const sa = Array.isArray(a), sb = Array.isArray(b);
    if (a === undefined || b === undefined || (sa && sb) || a === b) continue;
    if (sa) { const st = stub(a[0]); st.n += 1; a = st.id; }
    if (sb) { const st = stub(b[0]); st.n += 1; b = st.id; }
    const k = a + "\u0000" + b;
    const x = agg.get(k) || { from: a, to: b, count: 0, kind: sa || sb ? "stub" : "import" };
    x.count += 1; agg.set(k, x);
  }
  for (const st of stubs.values()) {
    st.tip = [st.tip[0], (st.module === m ? "elsewhere in this module" : "another module") +
      (st.n ? ` · ${plural(st.n, "import")} across` : "") + (st.sub ? " · a subfolder here" : "")];
  }
  const ranked = [...stubs.values()].sort((a, b) => (b.n - a.n) || a.id.localeCompare(b.id));
  const drawn = new Set(ranked.slice(0, MAX_STUBS).map(x => x.id));
  const order = [...kids.values()].sort((a, b) => (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind === "folder" ? -1 : 1));
  return { nodes: order.concat(ranked), edges: [...agg.values()], drawnStubs: drawn, at };
}
/** A module tour's map: the module's files, file to file. Above the cap, the tour's files and their neighbours. */
export function moduleFilesModel(m, part, stopFiles) {
  let files = part.files;
  const inMod = new Set(files.map(f => f.path));
  let edges = part.edges.filter(e => inMod.has(e.from) && inMod.has(e.to));
  if (files.length > MAX_NODES) {
    const keep = new Set(stopFiles.filter(p => inMod.has(p)));
    const deg = new Map();
    for (const e of edges) for (const p of [e.from, e.to]) deg.set(p, (deg.get(p) || 0) + 1);
    for (const e of edges) if (keep.size < MAX_NODES && (keep.has(e.from) || keep.has(e.to))) { keep.add(e.from); keep.add(e.to); }
    for (const f of files.slice().sort((a, b) => (deg.get(b.path) || 0) - (deg.get(a.path) || 0))) { if (keep.size >= MAX_NODES) break; keep.add(f.path); }
    files = files.filter(f => keep.has(f.path));
    edges = edges.filter(e => keep.has(e.from) && keep.has(e.to));
  }
  return { nodes: files.map(fileNode), edges: edges.map(e => ({ from: e.from, to: e.to, count: 1, kind: "import" })), trimmed: part.files.length - files.length };
}

// ---------- the force graph: one graph, Flat or 3D (the "3D" switch) ----------
export const G3 = { ctl: null, claimed: false, failed: false };

export function destroy3D() {
  const c = G3.ctl;
  if (!c) return;
  G3.ctl = null;
  c.destroyed = true;
  cancelAnimationFrame(c.raf);
  clearTimeout(c.timer);
  clearTimeout(c.spinTimer);
  if (c.ro) c.ro.disconnect();
  if (c.graph) {
    try {
      const r = c.graph.renderer();
      c.graph._destructor();                       // pauses the animation cycle, disposes the scene and the controls
      if (r && r.forceContextLoss) r.forceContextLoss();
    } catch { /* already gone */ }
  }
  c.el.remove();
}
function fail3D(err) {
  if (err) console.error("Graph map failed, falling back to 2D boxes:", err);
  G3.failed = true;
  destroy3D();
  setTimeout(() => S.render(), 0);
}

// spec: { key, kind: 'map'|'tour', depth, model, ids, links:[{source,target,kind,routeIdx:[]}], bg, onNode(id), path:[ids in stop order] }
// The key leaves out Flat/3D: the switch turns the same graph (same nodes, same positions) in place.
export function use3D(spec) {
  if (G3.ctl && G3.ctl.key === spec.key) { G3.claimed = true; G3.ctl.setDepth(!!spec.depth); return G3.ctl; }
  destroy3D();
  G3.ctl = make3D(spec);
  G3.claimed = true;
  return G3.ctl;
}

// Liang-Barsky: does segment (x1,y1)-(x2,y2) cross rectangle r?
function segHitsRect(x1, y1, x2, y2, r) {
  let t0 = 0, t1 = 1;
  const dx = x2 - x1, dy = y2 - y1;
  const p = [-dx, dx, -dy, dy], q = [x1 - r.x, r.x + r.w - x1, y1 - r.y, r.y + r.h - y1];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const t = q[i] / p[i];
    if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
const rectsOverlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const circleHitsRect = (cx, cy, rr, r) => {
  const nx = Math.max(r.x, Math.min(cx, r.x + r.w)), ny = Math.max(r.y, Math.min(cy, r.y + r.h));
  return (cx - nx) ** 2 + (cy - ny) ** 2 < rr * rr;
};
// sRGB 0..255 to the linear 0..1 values WebGL vertex colours expect (the renderer encodes to sRGB on output)
const toLinear = rgb => rgb.map(v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });

const PPU_MAX = 2.6;    // at most 2.6 px per world unit when fitting: sparse maps fill the frame by spreading out, not by zooming in
const PPU_READ = 2.3;   // the zoom a tour flies in to
const DOT_BASE = 32;    // .g3-dot is 64px wide and scaled down to each node's on-screen radius (scaling down stays sharp)

// Nodes are flat dots in an HTML overlay (CSS glow, pointer events, tooltips), sized every frame to the
// node's world radius on screen. The library lays out the nodes and draws the links and arrowheads:
// nodeVisibility(false) hides its spheres, nodeVal gives each node its radius (radius = cbrt(nodeVal) *
// nodeRelSize), and linkDirectionalArrowRelPos(1) puts each small arrowhead's tip on the target's edge.
// Links are the library's thin THREE.Line (linkWidth 0); linkPositionUpdate gives each one more points
// and per-vertex colours: dim at the source, bright at the target, with a soft glow travelling from
// source to target (no glow under reduced motion). No particles.
function make3D(spec) {
  const byId = new Map(spec.model.nodes.map(n => [n.id, n]));
  let dims = spec.depth ? 3 : 2;
  const motion = () => !reduceMotion.matches;
  const el = h("div", { class: "g3", "data-g3": "starting", "data-view": dims === 3 ? "3d" : "flat" });
  const host = h("div", { class: "g3-canvas" });
  const over = h("div", { class: "g3-over", "aria-hidden": "true" });
  const tip = h("div", { class: "g3-tip", hidden: true });
  el.append(host, over, tip);
  const deg = new Map();
  for (const l of spec.links) if (l.kind !== "route") for (const k of [l.source, l.target]) deg.set(k, (deg.get(k) || 0) + 1);
  const maxLines = Math.max(0, ...spec.ids.map(id => (byId.get(id) && byId.get(id).lines) || 0));
  // isolated = no links at this level; they are pulled in close to the centre instead of drifting out
  const nodes = spec.ids.map(id => {
    const info = byId.get(id);
    return { id, iso: !deg.get(id), r: info.kind === "stub" ? 3.5 : nodeRadius(info.lines, maxLines) };
  });
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  // A tour's stops sit in stop order along an arc (or a serpentine for long tours), pinned, so the route
  // reads left to right with no loops; the other nodes settle around them.
  const path = (spec.path || []).filter(id => nodeMap.has(id));
  tourPath(path.length, 84).forEach((p, i) => { const n = nodeMap.get(path[i]); n.fx = n.x = p.x; n.fy = n.y = p.y; });
  const routeIds = new Set(spec.links.filter(l => l.kind === "route").flatMap(l => [l.source, l.target]));
  const ctl = { key: spec.key, el, graph: null, ready: false, state: {}, raf: 0, timer: 0, spinTimer: 0, ro: null, destroyed: false, flies: 0, tipId: null,
                sig: "", dirty: true, lastMove: 0, lastPlace: 0, placeDue: true, phase: "layout", userMoved: false };

  const marks = new Map();
  for (const n of nodes) {
    const info = byId.get(n.id);
    const stub = info.kind === "stub";
    const dot = h("span", { class: "g3-dot" + (stub ? " stub" : "") });
    const lab = h("span", { class: "g3-name" + (stub ? " stub" : ""), text: info.label });
    dot.addEventListener("pointerenter", () => showTip(n.id));
    dot.addEventListener("pointerleave", () => { if (ctl.tipId === n.id) hideTip(); });
    dot.addEventListener("click", () => { showTip(n.id); if (spec.onNode) spec.onNode(n.id); });
    over.appendChild(dot); over.appendChild(lab);
    marks.set(n.id, { dot, lab, cls: "", x: 0, y: 0, rpx: 5, show: false, w: 0, ldx: 10, ldy: -8, labShow: true,
                      prio: (routeIds.has(n.id) ? 2 : 0) + (stub ? -1 : 0) + Math.min(1, (deg.get(n.id) || 0) / 10) + n.r / 20 });
  }
  function showTip(id) {
    const n = byId.get(id);
    ctl.tipId = id;
    tip.replaceChildren(h("div", { class: "mono", text: n.tip[0] }), h("div", { text: n.tip[1] }));
    tip.hidden = false;
    ctl.dirty = true;
  }
  function hideTip() { ctl.tipId = null; tip.hidden = true; }

  // ---- link and arrow styles (COL in state.js: the same palette as the 2D boxes) ----
  const lin = k => toLinear(hexToRgb(COL[k]));
  const L = { bg: toLinear(hexToRgb(spec.bg)), impA: lin("linkDim"), impB: lin("link"), impG: lin("glow"),
              rtA: lin("routeDim"), rtB: lin("route"), rtG: lin("routeGlow"), ahA: lin("routeAheadDim"), ahB: lin("routeAhead") };
  const done = l => l.kind === "route" && l.routeIdx.some(i => i + 1 <= (ctl.state.stop || 0));
  // a: source colour, b: target colour, g: glow colour, glow: its strength, fade: 1 = full, less = toward the background
  function style(l) {
    if (l.kind === "route") return done(l) ? { a: L.rtA, b: L.rtB, g: L.rtG, glow: 0.9, fade: 1 } : { a: L.ahA, b: L.ahB, g: null, glow: 0, fade: 1 };
    const fade = spec.kind === "tour" ? 0.45 : l.kind === "stub" ? 0.7 : 1;   // on a tour the route leads; links to other modules stay quiet
    return { a: L.impA, b: L.impB, g: L.impG, glow: l.kind === "stub" ? 0.45 : 0.75, fade };
  }
  const srgb = v => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
  const arrowColor = l => { const st = style(l); return rgbToHex(st.b.map((v, i) => srgb(L.bg[i] + (v - L.bg[i]) * st.fade))); };
  const arrowLen = l => (l.kind === "route" ? (done(l) ? 5 : 4.2) : l.kind === "stub" ? 3.4 : 4.6);

  const lines = new Map();                          // link -> { line, N, st, off }
  function paint(e, s) {
    const C = e.line.geometry.getAttribute("color");
    if (!C) return;
    const { a, b, g, glow, fade } = e.st, arr = C.array, bg = L.bg, N = e.N;
    for (let i = 0; i <= N; i++) {
      const t = i / N, k = g && glow && s != null ? glow * glowAt(t, s, e.off) : 0;
      for (let c = 0; c < 3; c++) {
        let v = a[c] + (b[c] - a[c]) * t;           // dim at the source, bright at the target
        if (k) v += (g[c] - v) * k;                  // the travelling glow
        arr[i * 3 + c] = bg[c] + (v - bg[c]) * fade;
      }
    }
    C.needsUpdate = true;
  }
  function placeLink(line, pos, link) {
    const geo = line.geometry;
    const N = link.__curve ? 28 : 18;
    let P = geo.getAttribute("position");
    if (!P || P.count !== N + 1) {
      const Attr = P.constructor;                    // THREE.BufferAttribute, taken from the library's own line (no second copy of three)
      geo.setAttribute("position", P = new Attr(new Float32Array((N + 1) * 3), 3));
      geo.setAttribute("color", new Attr(new Float32Array((N + 1) * 3), 3));
    }
    if (!line.material.vertexColors) { line.material.vertexColors = true; line.material.needsUpdate = true; }
    const s = pos.start, t = pos.end;
    for (let i = 0; i <= N; i++) {
      const f = i / N;
      if (link.__curve) { const p = link.__curve.getPoint(f); P.setXYZ(i, p.x, p.y, p.z); }
      else P.setXYZ(i, s.x + (t.x - s.x) * f, (s.y || 0) + ((t.y || 0) - (s.y || 0)) * f, (s.z || 0) + ((t.z || 0) - (s.z || 0)) * f);
    }
    P.needsUpdate = true;
    geo.computeBoundingSphere();
    let e = lines.get(link);
    if (!e) lines.set(link, e = { line, N, st: style(link), off: (hashStr(String(link.source && link.source.id) + ">" + String(link.target && link.target.id)) % 1000) / 1000 * 3.2 });
    e.line = line; e.N = N;
    paint(e, motion() ? performance.now() / 1000 : null);
    return true;                                     // we placed it: the library skips its own update
  }
  function restyle() {
    for (const [link, e] of lines) { e.st = style(link); paint(e, motion() ? performance.now() / 1000 : null); }
  }

  // ---- forces ----
  const rOf = x => (x && typeof x === "object" ? x.r : (nodeMap.get(x) || {}).r) || 4;
  const idOf = x => (x && typeof x === "object" ? x.id : x);
  function applyForces() {
    const g = ctl.graph;
    // d3-force-3d forces: route links have zero strength, so a tour never changes the layout
    const charge = g.d3Force("charge"), link = g.d3Force("link");
    if (charge && charge.strength) charge.strength(n => (n.iso ? -45 : -200)).distanceMax(520);
    if (link && link.distance) {
      link.distance(l => 44 + rOf(l.source) + rOf(l.target));
      link.strength(l => l.kind === "route" ? 0 : 1 / Math.max(1, Math.min(deg.get(idOf(l.source)) || 1, deg.get(idOf(l.target)) || 1)));
    }
    // gravity toward the centre; much stronger for isolated nodes, so they sit beside the cluster, not at the edge
    g.d3Force("gravity", alpha => {
      for (const n of nodes) {
        const k = (n.iso ? 0.25 : 0.05) * alpha;
        n.vx -= n.x * k; n.vy -= n.y * k; if (dims === 3) n.vz -= (n.z || 0) * k;
      }
    });
    // keep dots apart, with room for a label beside each
    const col = collideForce(n => n.r + 18);
    col.nodes = nodes;
    g.d3Force("collide", col);
  }
  function applyControls() {
    const c = ctl.graph.controls();
    if (!c || !("enableRotate" in c)) return;
    const flat = dims === 2;
    c.enableRotate = !flat;
    // OrbitControls (three, bundled with 3d-force-graph): THREE.MOUSE ROTATE 0 / DOLLY 1 / PAN 2, THREE.TOUCH ROTATE 0 / PAN 1 / DOLLY_PAN 2
    if (c.mouseButtons) c.mouseButtons = { LEFT: flat ? 2 : 0, MIDDLE: 1, RIGHT: 2 };
    if (c.touches) c.touches = { ONE: flat ? 1 : 0, TWO: 2 };
    c.autoRotateSpeed = 1.1;                         // one turn in about 55 s
    c.autoRotate = false;                            // started by spin() once the camera has settled
  }
  // 3D turns slowly by itself so its depth shows at once; any touch stops it; never under reduced motion
  function spin(afterMs) {
    clearTimeout(ctl.spinTimer);
    ctl.spinTimer = setTimeout(() => {
      const c = ctl.graph && ctl.graph.controls();
      if (c && !ctl.destroyed) c.autoRotate = dims === 3 && motion() && !ctl.userMoved;
      el.setAttribute("data-spin", String(!!(c && c.autoRotate)));
    }, afterMs);
  }
  function stopSpin() {
    ctl.userMoved = true;
    clearTimeout(ctl.spinTimer);
    const c = ctl.graph && ctl.graph.controls();
    if (c) c.autoRotate = false;
    el.setAttribute("data-spin", "false");
  }

  function start() {
    const w = el.clientWidth, hgt = el.clientHeight;
    if (!w || !hgt) return;
    try {
      const g = ctl.graph = new LIB.ForceGraph3D(host, { controlType: "orbit" })
        .width(w).height(hgt)
        .backgroundColor(spec.bg)
        .showNavInfo(false)
        .numDimensions(dims)                      // set first: changing it resets the charge strength
        .nodeRelSize(1).nodeVal(n => n.r * n.r * n.r)
        .nodeVisibility(false)                    // dots are drawn in the overlay
        .enablePointerInteraction(false)          // no raycasting needed: the overlay handles pointer events
        .enableNodeDrag(false)
        .linkColor(() => "#ffffff").linkWidth(0).linkOpacity(1)   // one white line material; vertex colours do the rest
        .linkCurvature(l => (l.kind === "route" ? 0.12 : 0))   // a slight bend keeps a route hop apart from an import line on the same pair
        .linkPositionUpdate(placeLink)
        .linkDirectionalArrowLength(arrowLen)
        .linkDirectionalArrowRelPos(1)            // tip on the target node's edge (its radius from nodeVal)
        .linkDirectionalArrowResolution(12)
        .linkDirectionalArrowColor(arrowColor)
        .linkDirectionalParticles(0)
        .warmupTicks(nodes.length > 80 ? 220 : 320)
        .cooldownTicks(0)
        .onEngineStop(onStop);
      // flat colours: keep only the ambient light, at full strength, so the arrowheads are unshaded
      const amb = g.lights().find(l => l.isAmbientLight);
      if (amb) { amb.intensity = Math.PI; g.lights([amb]); }
      applyControls();
      const c = g.controls();
      if (c && c.addEventListener) c.addEventListener("start", stopSpin);   // a drag or a scroll on the canvas
      el.addEventListener("pointerdown", stopSpin, true);
      applyForces();
      g.graphData({ nodes, links: spec.links.map(l => Object.assign({}, l)) });
      const canvas = g.renderer().domElement;
      canvas.setAttribute("aria-hidden", "true");
      canvas.addEventListener("webglcontextlost", () => { if (!ctl.destroyed) fail3D("WebGL context lost"); });
    } catch (err) { fail3D(err); return; }
    ctl.raf = requestAnimationFrame(tickOverlay);
  }
  // The engine stops twice per layout: once after the warm-up ticks (then the map is spread to fill the
  // frame), and once after d3ReheatSimulation, which with cooldownTicks(0) runs no tick, only the pass
  // that moves lines and arrowheads to the new spots.
  function onStop() {
    if (ctl.destroyed) return;
    // the engine also "stops" once before our data is laid out; wait for real positions
    if (!nodes.length || !nodes.every(n => Number.isFinite(n.x) && Number.isFinite(n.y))) return;
    if (ctl.phase === "layout") {
      ctl.phase = "post";
      if (spec.kind === "map") {
        const W = ctl.graph.width(), H = ctl.graph.height();
        fillFrame(nodes, { width: 0.7 * W / PPU_MAX, height: 0.66 * H / PPU_MAX, rotate: dims === 2 });
      }
      ctl.graph.d3ReheatSimulation();
      return;
    }
    if (ctl.phase !== "post") return;
    ctl.phase = "done";
    el.setAttribute("data-phase", "done");
    if (!ctl.ready) {
      ctl.timer = setTimeout(() => {
        if (ctl.destroyed) return;
        for (const m of marks.values()) m.w = m.lab.offsetWidth || 7 * m.lab.textContent.length;   // one layout read
        ctl.ready = true;
        fitAll(0);                                 // start zoomed out on the whole map
        el.setAttribute("data-g3", "ready");
        if (spec.kind === "tour") ctl.timer = setTimeout(() => fly(ctl.state.current, 1200), 600);
        spin(spec.kind === "tour" ? 2000 : 300);
      }, 50);
    } else {                                       // after the switch: frame the new layout
      const ms = motion() ? 700 : 0;
      if (spec.kind === "tour" && ctl.state.current) fly(ctl.state.current, ms); else fitAll(ms);
      spin(ms + 100);
    }
    ctl.dirty = true; ctl.placeDue = true;
  }
  // Camera basis: d points from the target back to the camera, r right, u up. `dir` overrides d
  // (Flat looks straight down the z axis; 3D from a little above).
  function basis(dir) {
    const g = ctl.graph, cam = g.camera(), cp = g.cameraPosition();
    let d = dir || [cp.x - cp.lookAt.x, cp.y - cp.lookAt.y, cp.z - cp.lookAt.z];
    let len = Math.hypot(...d) || 1; d = d.map(v => v / len);
    const f = d.map(v => -v), up = dir ? [0, 1, 0] : [cam.up.x, cam.up.y, cam.up.z];
    let r = [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]];
    len = Math.hypot(...r);
    r = len > 1e-6 ? r.map(v => v / len) : [1, 0, 0];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const W = g.width(), H = g.height();
    const vt = Math.tan((cam.fov || 50) * Math.PI / 360), ht = vt * (W / H);
    const left = spec.kind === "tour" && panelOverlays(W);   // the stop panel covers the right half: use the left half
    return { d, r, u, vt, ht: left ? ht / 2 : ht, htFull: ht, left, H };
  }
  function panelOverlays(W) {
    const p = el.parentElement && el.parentElement.querySelector(".float-panel");
    return !!p && W >= 640 && getComputedStyle(p).position === "absolute";
  }
  const ELEV = 0.32;                               // 3D looks at the graph from about 18 degrees above
  const viewDir = () => (dims === 3 ? [0, Math.sin(ELEV), Math.cos(ELEV)] : [0, 0, 1]);
  // Put point p in the middle of the usable view (the left half on a tour), at distance dist.
  function frameAt(p, dist, ms, dir) {
    const { d, r, htFull, left } = basis(dir);
    const shift = left ? 0.5 * dist * htFull : 0;   // aim right of p so p sits in the left half
    const pz = p.z || 0;
    const target = { x: p.x + r[0] * shift, y: p.y + r[1] * shift, z: pz + r[2] * shift };
    const pos = { x: target.x + d[0] * dist, y: target.y + d[1] * dist, z: target.z + d[2] * dist };
    ctl.graph.cameraPosition(pos, target, reduceMotion.matches ? 0 : ms);
  }
  // The whole map, solved from node positions in camera space: the nearest distance at which every dot,
  // plus room for its label, fits; never closer than PPU_MAX allows, so a sparse map isn't blown up.
  function fitAll(ms = 0) {
    const dir = viewDir();
    const { d, r, u, vt, ht, H } = basis(dir);
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const P = nodes.map(n => [n.x, n.y, n.z || 0]);
    const px = P.map(v => dot(v, r)), py = P.map(v => dot(v, u)), pz = P.map(v => dot(v, d));
    const cx = (Math.min(...px) + Math.max(...px)) / 2, cy = (Math.min(...py) + Math.max(...py)) / 2;
    const cz = pz.reduce((a, b) => a + b, 0) / pz.length;
    const c = { x: r[0] * cx + u[0] * cy + d[0] * cz, y: r[1] * cx + u[1] * cy + d[1] * cz, z: r[2] * cx + u[2] * cy + d[2] * cz };
    const mx = 0.8, my = 0.84;                    // keep a margin for labels
    let D = H / (2 * vt * PPU_MAX);
    if (dims === 3) {
      // 3D turns about the vertical axis through c: fit the circle each node sweeps (its distance from that
      // axis), plus a little for perspective, so no node swings out of view as it turns
      let Rh = 0, Ry = 0;
      for (let i = 0; i < P.length; i++) {
        const rr = nodes[i].r + 6, rh = Math.hypot(P[i][0] - c.x, P[i][2] - c.z);
        Rh = Math.max(Rh, rh + rr);
        Ry = Math.max(Ry, Math.abs(P[i][1] - c.y) * Math.cos(ELEV) + rh * Math.sin(ELEV) + rr);   // seen from ELEV above
      }
      D = Math.max(D, 0.35 * Rh + Rh / (mx * ht), 0.35 * Rh + Ry / (my * vt));
    } else {
      for (let i = 0; i < P.length; i++) {
        const dz = pz[i] - cz, rr = nodes[i].r + 6;
        D = Math.max(D, dz + (Math.abs(px[i] - cx) + rr) / (mx * ht), dz + (Math.abs(py[i] - cy) + rr) / (my * vt));
      }
    }
    frameAt(c, D, ms, dir);
  }
  function fly(id, ms) {
    if (!ctl.ready || ctl.destroyed || !id) return false;
    const n = nodeMap.get(id);
    if (!n || !Number.isFinite(n.x)) return false;
    const { vt, H } = basis();
    frameAt(n, H / (2 * vt * PPU_READ), ms, viewDir());   // close enough to read, far enough to see its neighbours
    ctl.flies += 1;
    el.setAttribute("data-fly", id);
    el.setAttribute("data-flies", String(ctl.flies));
    return true;
  }
  // Label placement: each label takes the spot around its dot that crosses the fewest link lines and
  // overlaps no other label or dot. Runs only when the view has moved (throttled), never per frame.
  function cands(rp, w) {
    const k = rp * 0.72;
    return [[rp + 5, -8], [-rp - 5 - w, -8], [-w / 2, -rp - 18], [-w / 2, rp + 3],
            [k + 3, -k - 15], [k + 3, k], [-k - 3 - w, -k - 15], [-k - 3 - w, k]];
  }
  function placeLabels() {
    const W = ctl.graph.width(), H = ctl.graph.height();
    const segsL = [];
    for (const l of ctl.graph.graphData().links) {
      const a = marks.get(l.source && l.source.id), b = marks.get(l.target && l.target.id);
      if (a && b && a.show && b.show) segsL.push([a.x, a.y, b.x, b.y]);
    }
    const shown = [...marks.entries()].filter(([, m]) => m.show);
    const st = ctl.state;
    const rank = ([id, m]) => (id === st.current || id === st.selected ? 10 : 0) + m.prio;
    const order = shown.slice().sort((a, b) => rank(b) - rank(a));
    const placed = [];
    let crossings = 0, hidden = 0;
    for (const [id, m] of order) {
      const w = m.w, hh = 15, important = id === st.current || id === st.selected || m.prio >= 2;
      let best = null;
      const cs = cands(m.rpx, w);
      for (let i = 0; i < cs.length; i++) {
        const r = { x: m.x + cs[i][0], y: m.y + cs[i][1], w, h: hh };
        let score = i * 0.3, cross = 0;
        for (const sgm of segsL) if (segHitsRect(sgm[0], sgm[1], sgm[2], sgm[3], r)) { score += 10; cross += 1; }
        const pad = { x: r.x - 3, y: r.y - 2, w: r.w + 6, h: r.h + 4 };   // labels never touch: a label that does is ambiguous
        for (const p of placed) if (rectsOverlap(pad, p)) score += 30;
        for (const [oid, o] of shown) if (oid !== id && circleHitsRect(o.x, o.y, o.rpx + 4, r)) score += 20;
        if (r.x < 4 || r.y < 2 || r.x + w > W - 4 || r.y + hh > H - 2) score += 25;   // clipped by the frame: try the other side
        if (!best || score < best.score) best = { score, r, dx: cs[i][0], dy: cs[i][1], cross };
      }
      const hide = best.score >= 30 && !important;   // would sit on another label: leave it to the tooltip
      m.labShow = !hide;
      if (hide) { hidden += 1; continue; }
      m.ldx = best.dx; m.ldy = best.dy;
      placed.push(best.r);
      crossings += best.cross;
    }
    el.setAttribute("data-label-crossings", String(crossings));
    el.setAttribute("data-labels-hidden", String(hidden));
    el.setAttribute("data-labels-placed", String(placed.length));
  }
  function tickOverlay(now) {
    if (ctl.destroyed) return;
    ctl.raf = requestAnimationFrame(tickOverlay);
    const g = ctl.graph;
    if (!g || !ctl.ready) return;
    if (motion()) { const s = now / 1000; for (const e of lines.values()) if (e.st.glow) paint(e, s); }
    const cam = g.camera();
    const W = g.width(), H = g.height(), st = ctl.state;
    // skip the overlay work while the camera and the state are unchanged (no per-frame DOM writes)
    const sig = [cam.position.x, cam.position.y, cam.position.z, cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w, W, H]
      .map(v => v.toFixed(3)).join(",");
    const moved = sig !== ctl.sig;
    if (moved) { ctl.sig = sig; ctl.lastMove = now; ctl.placeDue = true; }
    const placeNow = ctl.placeDue && (now - ctl.lastPlace > 180 || now - ctl.lastMove > 60);
    if (!moved && !ctl.dirty && !placeNow) return;
    ctl.dirty = false;
    const fwd = cam.position.clone(); cam.getWorldDirection(fwd);
    const vt = Math.tan((cam.fov || 50) * Math.PI / 360);
    for (const [id, m] of marks) {
      const n = nodeMap.get(id);
      if (!Number.isFinite(n.x)) continue;
      const nz = n.z || 0;
      const depth = (n.x - cam.position.x) * fwd.x + (n.y - cam.position.y) * fwd.y + (nz - cam.position.z) * fwd.z;
      const p = g.graph2ScreenCoords(n.x, n.y, nz);
      m.show = depth > 0 && p.x > -20 && p.x < W + 20 && p.y > -20 && p.y < H + 20;
      m.x = Math.round(p.x); m.y = Math.round(p.y); m.depth = depth;
      m.rpx = depth > 0 ? Math.max(2.5, Math.min(30, n.r * H / (2 * depth * vt))) : 0;   // the node's radius on screen
    }
    let dmin = Infinity, dmax = -Infinity;
    for (const m of marks.values()) if (m.show) { dmin = Math.min(dmin, m.depth); dmax = Math.max(dmax, m.depth); }
    if (placeNow) { placeLabels(); ctl.lastPlace = now; ctl.placeDue = moved; }
    for (const [id, m] of marks) {
      m.dot.style.display = m.show ? "" : "none";
      m.lab.style.display = m.show && m.labShow ? "" : "none";
      if (!m.show) continue;
      m.dot.style.transform = `translate(${m.x}px, ${m.y}px) scale(${(m.rpx / DOT_BASE).toFixed(3)})`;
      m.dot.style.zIndex = String(Math.max(1, 100000 - Math.round(m.depth)));
      // 3D: farther nodes fade a little, so depth reads even in a still frame (labels stay AA: >= .7 of 12.0:1)
      const fade = dims === 3 && dmax > dmin ? (1 - 0.3 * (m.depth - dmin) / (dmax - dmin)).toFixed(2) : "";
      if (fade !== m.fade) { m.fade = fade; m.dot.style.opacity = fade; m.lab.style.opacity = fade; }
      if (m.labShow) m.lab.style.transform = `translate(${m.x + m.ldx}px, ${m.y + m.ldy}px)`;
      const info = byId.get(id);
      const cur = spec.kind === "tour" && id === st.current;
      const cls = "g3-dot" + (info.kind === "stub" ? " stub" : "") + (info.empty ? " empty" : "") + (info.kind === "folder" ? " folder" : "") +
                  (cur ? " cur" + (st.failed ? " failed" : "") : "") +
                  (!cur && st.visited && st.visited.has(id) ? " vis" : "") + (id === st.selected ? " sel" : "");
      if (cls !== m.cls) {
        m.cls = cls; m.dot.className = cls;
        m.lab.className = "g3-name" + (info.kind === "stub" ? " stub" : "") + (cur ? " cur" + (st.failed ? " failed" : "") : "") + (id === st.selected ? " sel" : "");
      }
      if (ctl.tipId === id) tip.style.transform = `translate(${Math.min(m.x + m.rpx + 8, W - 220)}px, ${m.y + m.rpx + 6}px)`;
    }
  }
  ctl.attached = () => {
    if (!ctl.graph && !ctl.destroyed) start();
    if (!ctl.ro && window.ResizeObserver) {
      ctl.ro = new ResizeObserver(() => {
        if (!ctl.graph || ctl.destroyed) return;
        const w = el.clientWidth, hgt = el.clientHeight;
        if (!w || !hgt || (w === ctl.graph.width() && hgt === ctl.graph.height())) return;
        ctl.graph.width(w).height(hgt);
        if (!ctl.ready) return;
        if (spec.kind === "tour") { if (!fly(ctl.state.current, 0) && !ctl.flies) fitAll(0); }
        else fitAll(0);
      });
      ctl.ro.observe(el);
    }
  };
  ctl.fit = () => { if (ctl.ready) fitAll(motion() ? 600 : 0); };
  // The "3D" switch: the same nodes, now free to move in depth (or flattened back), laid out again from
  // where they are, then framed. 3D starts turning slowly once the camera settles.
  ctl.setDepth = on => {
    const want = on ? 3 : 2;
    if (want === dims) return;
    dims = want;
    el.setAttribute("data-view", on ? "3d" : "flat");
    if (!ctl.graph || ctl.destroyed) return;     // start() reads dims
    ctl.userMoved = false;
    stopSpin(); ctl.userMoved = false;
    if (on) for (const n of nodes) n.z = ((hashStr(n.id) % 1000) / 1000 - 0.5) * 160;   // a deterministic nudge into depth
    ctl.phase = "layout";
    ctl.graph.numDimensions(dims);
    applyForces();                                 // numDimensions reset the charge strength
    applyControls();
  };
  // state: tour { stop, current, visited:Set, failed } / map { selected }
  ctl.setState = st => {
    const prev = ctl.state.current;
    ctl.state = st;
    ctl.dirty = true; ctl.placeDue = true;
    if (!ctl.graph) return;
    restyle();
    // new accessor functions make the library restyle the arrowheads without touching the layout
    ctl.graph.linkDirectionalArrowColor(l => arrowColor(l)).linkDirectionalArrowLength(l => arrowLen(l));
    // a stop with no mapped node keeps the previous framing
    if (spec.kind === "tour" && st.current && st.current !== prev) fly(st.current, 1200);
  };
  return ctl;
}

// ---------- 2D map layout: layered by dependency, deterministic ----------
function layoutGraph(ids, rawEdges, maxCols) {
  const BW = 176, BH = 52, GX = 22, GY = 46, PAD = 18;
  const idx = new Map(ids.map((id, i) => [id, i]));
  const out = new Map(ids.map(id => [id, []]));
  const inn = new Map(ids.map(id => [id, []]));
  const edges = [], seen = new Set();
  for (const e of rawEdges) {
    const k = e.from + "\u0000" + e.to;
    if (e.from === e.to || !idx.has(e.from) || !idx.has(e.to) || seen.has(k)) continue;
    seen.add(k); edges.push(e); out.get(e.from).push(e.to); inn.get(e.to).push(e.from);
  }
  const state = new Map(), back = new Set();
  const dfs = u => {
    state.set(u, 1);
    for (const v of out.get(u)) {
      if (state.get(v) === 1) back.add(u + "\u0000" + v);
      else if (!state.get(v)) dfs(v);
    }
    state.set(u, 2);
  };
  for (const id of ids) if (!inn.get(id).length && !state.get(id)) dfs(id);
  for (const id of ids) if (!state.get(id)) dfs(id);
  const layer = new Map();
  const L = u => {
    if (layer.has(u)) return layer.get(u);
    let m = 0;
    for (const v of out.get(u)) if (!back.has(u + "\u0000" + v)) m = Math.max(m, L(v) + 1);
    layer.set(u, m); return m;
  };
  const connected = ids.filter(id => out.get(id).length || inn.get(id).length);
  const isolated = ids.filter(id => !out.get(id).length && !inn.get(id).length);
  let maxL = 0;
  for (const id of connected) maxL = Math.max(maxL, L(id));
  const layers = [];
  for (let i = 0; i <= maxL; i++) layers.push([]);
  for (const id of connected) layers[maxL - layer.get(id)].push(id);
  const pos = new Map();
  const rows = [];
  for (const ly of layers) {
    if (!ly.length) continue;
    const bary = id => {
      const nb = out.get(id).concat(inn.get(id)).filter(n => pos.has(n));
      return nb.length ? nb.reduce((a, n) => a + pos.get(n), 0) / nb.length : Infinity;
    };
    ly.sort((a, b) => (bary(a) - bary(b)) || (idx.get(a) - idx.get(b)));
    for (let i = 0; i < ly.length; i += maxCols) {
      const chunk = ly.slice(i, i + maxCols);
      const off = (maxCols - chunk.length) / 2;
      chunk.forEach((id, j) => pos.set(id, off + j));
      rows.push({ ids: chunk });
    }
  }
  for (let i = 0; i < isolated.length; i += maxCols)
    rows.push({ ids: isolated.slice(i, i + maxCols), isolated: true, first: i === 0 });
  const cols = Math.max(1, Math.min(maxCols, Math.max(0, ...rows.map(r => r.ids.length))));
  const W = PAD * 2 + cols * BW + (cols - 1) * GX;
  const boxes = new Map();
  let y = PAD;
  for (const row of rows) {
    if (row.isolated && row.first && connected.length) { y += 10; row.labelY = y + 4; y += 16; }
    const rw = row.ids.length * BW + (row.ids.length - 1) * GX;
    let x = (W - rw) / 2;
    for (const id of row.ids) { boxes.set(id, { x, y, w: BW, h: BH, cx: x + BW / 2, cy: y + BH / 2 }); x += BW + GX; }
    y += BH + GY;
  }
  const H = rows.length ? y - GY + PAD : PAD * 2;
  return { W, H, boxes, edges, rows, back };
}

// An edge between two boxes, ending on the target box's border (where the arrowhead's tip sits).
// Returns the path and its two ends, for the dim-to-bright gradient along it.
function edgePath(a, b) {
  if (b.y > a.y + 1) {
    const y1 = a.y + a.h, y2 = b.y, dy = (y2 - y1) / 2;
    return { d: `M${a.cx},${y1} C${a.cx},${y1 + dy} ${b.cx},${y2 - dy} ${b.cx},${y2}`, x1: a.cx, y1, x2: b.cx, y2 };
  }
  if (b.y < a.y - 1) {
    const x1 = a.x + a.w, x2 = b.x + b.w, bend = Math.max(x1, x2) + 34;
    return { d: `M${x1},${a.cy} C${bend},${a.cy} ${bend},${b.cy} ${x2},${b.cy}`, x1, y1: a.cy, x2, y2: b.cy };
  }
  const right = b.x > a.x;
  const x1 = right ? a.x + a.w : a.x, x2 = right ? b.x : b.x + b.w;
  return { d: `M${x1},${a.cy} C${(x1 + x2) / 2},${a.cy - 26} ${(x1 + x2) / 2},${b.cy - 26} ${x2},${b.cy}`, x1, y1: a.cy, x2, y2: b.cy };
}

let svgSeq = 0;
// opts: { model, ids, maxCols, current, failed, visited:Set, route:[[from,to,done]], label, linked }
// Same palette as the graph: neutral node outlines, thin teal import lines fading in from the source,
// small arrowheads touching the target box, the tour route in blue (bright once walked, dim ahead).
export function drawMap(opts) {
  const byId = new Map(opts.model.nodes.map(n => [n.id, n]));
  const lay = layoutGraph(opts.ids, opts.model.edges, opts.maxCols);
  const uid = "m" + (++svgSeq);
  const extra = 44;
  const linked = !!opts.linked;
  // boxes that open a page are real links; the svg is then a group of links rather than a picture
  const svg = s("svg", { class: "map-svg", viewBox: `0 0 ${lay.W + extra} ${lay.H}`, role: linked ? "group" : "img",
                         style: `max-width:${lay.W + extra}px`, "aria-labelledby": uid + "-t" });
  svg.appendChild(s("title", { id: uid + "-t", text: opts.label }));
  // small fixed-size arrowheads (user units) whose tip (refX 10) sits exactly on the path's end
  const marker = (id, color, size) => s("marker", { id, viewBox: "0 0 10 10", refX: 10, refY: 5, markerWidth: size, markerHeight: size,
                                                    markerUnits: "userSpaceOnUse", orient: "auto-start-reverse" },
    s("path", { d: "M0,1 L10,5 L0,9 z", fill: color }));
  const defs = s("defs", null, marker(uid + "-g", COL.link, 7), marker(uid + "-b", COL.route, 8), marker(uid + "-a", COL.routeAhead, 7));
  svg.appendChild(defs);
  let gid = 0;
  const gradient = (p, from, to) => {
    const id = `${uid}-lg${++gid}`;
    defs.appendChild(s("linearGradient", { id, gradientUnits: "userSpaceOnUse", x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 },
      s("stop", { offset: "0", "stop-color": from }), s("stop", { offset: "1", "stop-color": to })));
    return `url(#${id})`;
  };
  const ge = s("g", { fill: "none" });
  for (const e of lay.edges) {
    const p = edgePath(lay.boxes.get(e.from), lay.boxes.get(e.to));
    ge.appendChild(s("path", { d: p.d, stroke: gradient(p, COL.linkDim, COL.link), "stroke-width": e.kind === "stub" ? 1 : 1.25,
                               "stroke-dasharray": e.kind === "stub" ? "3 3" : null, "marker-end": `url(#${uid}-g)` }));
  }
  svg.appendChild(ge);
  if (opts.route) {
    const gr = s("g", { fill: "none" });
    for (const [f, t, done] of opts.route) {
      const a = lay.boxes.get(f), b = lay.boxes.get(t);
      if (!a || !b) continue;
      const p = edgePath(a, b);
      gr.appendChild(s("path", { d: p.d, stroke: done ? gradient(p, COL.routeDim, COL.route) : gradient(p, COL.routeAheadDim, COL.routeAhead),
        "stroke-width": done ? 1.6 : 1.2, "stroke-dasharray": done ? null : "4 4", "marker-end": `url(#${uid}-${done ? "b" : "a"})` }));
    }
    svg.appendChild(gr);
  }
  for (const row of lay.rows) {
    if (row.labelY) svg.appendChild(s("text", { class: "rowlabel", x: 18, y: row.labelY, text: "NOT LINKED BY IMPORTS" }));
  }
  for (const [id, b] of lay.boxes) {
    const n = byId.get(id) || { label: id, stat: "", tip: [id, ""] };
    const stub = n.kind === "stub";
    const cur = opts.current === id, vis = opts.visited && opts.visited.has(id);
    const curFailed = cur && opts.failed;
    const fill = stub ? COL.stubFill : curFailed ? COL.boxFill : cur ? COL.fill : vis ? COL.visFill : COL.boxFill;
    const stroke = curFailed ? COL.warn : cur || vis ? COL.accent : n.empty ? COL.nodeEmpty : COL.node;
    const ink = cur && !curFailed ? "#FFFFFF" : COL.boxText;
    const sub = curFailed ? COL.warn : cur ? "#FFFFFF" : vis ? "#C9D1CD" : COL.boxSub;
    const what = `${n.tip[0]}: ${n.tip[1]}` + (cur ? (curFailed ? " (current stop, not verified)" : " (current stop)") : vis ? " (visited)" : "");
    const body = [
      s("title", { text: what }),
      s("rect", { x: b.x, y: b.y, width: b.w, height: b.h, rx: 10, fill, stroke, "stroke-width": cur || vis ? 2 : 1.4,
                  "stroke-dasharray": curFailed || stub ? "5 3" : null }),
      s("text", { class: "nlabel", x: b.cx, y: b.y + 22, "text-anchor": "middle", fill: ink, "font-style": stub ? "italic" : null, text: n.label }),
      s("text", { class: "nstat", x: b.cx, y: b.y + 39, "text-anchor": "middle", fill: sub, text: n.stat || "" })];
    svg.appendChild(linked && n.href ? s("a", { href: n.href, "aria-label": what }, body) : s("g", null, body));
  }
  return svg;
}

// The same information as the map level, as links (for keyboards and screen readers, and above the cap).
export function levelList(model, ids, opts) {
  const byId = new Map(model.nodes.map(n => [n.id, n]));
  const shown = new Set(ids);
  const outs = new Map(), ins = new Map();
  for (const e of model.edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    (outs.get(e.from) || outs.set(e.from, []).get(e.from)).push(e);
    (ins.get(e.to) || ins.set(e.to, []).get(e.to)).push(e);
  }
  const linkList = (es, side) => {
    const out = [];
    es.forEach((e, i) => {
      const n = byId.get(e[side]);
      if (i) out.push(", ");
      out.push(n.href ? h("a", { href: n.href, text: n.kind === "stub" ? moduleLabel(n.module) : n.label }) : (n.kind === "stub" ? moduleLabel(n.module) : n.label));
      if (e.count > 1) out.push(` (${e.count})`);
    });
    return out;
  };
  const kindWord = { module: "module", folder: "folder", file: "file" };
  const real = model.nodes.filter(n => n.kind !== "stub" && shown.has(n.id));
  const stubs = model.nodes.filter(n => n.kind === "stub");
  const item = n => {
    const o = outs.get(n.id) || [], i = ins.get(n.id) || [];
    return h("li", null,
      n.href ? h("a", { class: "item", href: n.href, text: n.kind === "folder" ? n.id + "/" : n.id }) : h("span", { class: "path", text: n.id }),
      h("span", { class: "stat", text: ` ${kindWord[n.kind] || ""}${n.tip ? " · " + n.tip[1] : ""}` }),
      h("div", { class: "rel" },
        o.length ? ["uses ", linkList(o, "to")] : "uses nothing at this level",
        "; ", i.length ? ["used by ", linkList(i, "from")] : "used by nothing at this level"));
  };
  return h("details", { class: "lvl-wrap", style: "margin-top:14px", open: !!opts.open },
    h("summary", { text: `${opts.title || "This level as a list"} (${plural(real.length, "item")}${stubs.length ? ", " + plural(stubs.length, "link") + " to other modules" : ""})` }),
    h("ul", { class: "lvl" }, real.map(item)),
    stubs.length ? [h("p", { class: "label", text: "Links to other modules" }),
      h("ul", { class: "lvl" }, stubs.map(n => {
        const o = outs.get(n.id) || [], i = ins.get(n.id) || [];
        return h("li", null, h("a", { class: "item", href: n.href, text: n.module === opts.module ? "elsewhere in " + moduleLabel(n.module) : moduleLabel(n.module) }),
          h("span", { class: "stat", text: " · " + n.tip[1] }),
          h("div", { class: "rel" }, i.length ? ["used from here by ", linkList(i, "from")] : null,
            i.length && o.length ? "; " : null, o.length ? ["uses ", linkList(o, "to"), " here"] : null));
      }))] : null);
}

/** Import edges, then the tour route as separate links (kind 'route'), so the route never recolours an import
 *  arrow; routeIdx = the tour hops (stop i -> stop i+1) a route link carries. */
export function graphLinks(model, ids, routePairs) {
  const shown = new Set(ids), out = [], seen = new Set(), routes = new Map();
  for (const e of model.edges) {
    const k = e.from + "\u0000" + e.to;
    if (e.from === e.to || !shown.has(e.from) || !shown.has(e.to) || seen.has(k)) continue;
    seen.add(k); out.push({ source: e.from, target: e.to, kind: e.kind === "stub" ? "stub" : "import", routeIdx: [] });
  }
  for (const [a, b, i] of routePairs || []) {
    if (!shown.has(a) || !shown.has(b)) continue;
    const k = a + "\u0000" + b;
    if (routes.has(k)) { routes.get(k).routeIdx.push(i); continue; }
    const r = { source: a, target: b, kind: "route", routeIdx: [i] };
    routes.set(k, r); out.push(r);
  }
  return out;
}

/** Legend for every map mode: the swatches are decoration, the words carry the meaning. */
export function mapLegend(tour, boxes, o = {}) {
  const sw = cls => h("i", { class: "sw " + cls + (boxes ? " box" : ""), "aria-hidden": "true" });
  return h("ul", { class: "legend", "aria-label": "Map legend" },
    h("li", null, sw("mod"), o.dot || "module", boxes ? null : " (size: lines of code)"),
    h("li", null, sw("imp"), "uses (imports), pointing at what it uses"),
    o.stubs ? h("li", null, sw("stub"), "another module (links shown quietly)") : null,
    tour ? [
      h("li", null, sw("rt"), "blue route: the tour's path, in stop order"),
      h("li", null, sw("cur"), "current stop"),
      h("li", null, sw("vis"), "visited stop"),
      h("li", null, sw("nv"), "not verified")] : null);
}

/** A map level: the view switch, the map (graph or 2D boxes), the legend and the list.
 *  o: { key, model, ids, label, dot, onNode, list:{title,module}, hint, count, tools } */
export function mapBlock(o) {
  const real = o.ids.filter(id => !o.model.nodes.find(n => n.id === id && n.kind === "stub")).length;
  const mm = o.ids.length ? mapMode(real) : { mode: "2d" };
  const stubs = o.model.nodes.some(n => n.kind === "stub" && o.ids.includes(n.id));
  let mapEl, hint = null;
  if (mm.mode === "graph") {
    const ctl = use3D({ key: o.key, kind: "map", depth: mm.depth, model: o.model, ids: o.ids,
                        links: graphLinks(o.model, o.ids), bg: "#161D21", onNode: o.onNode });
    // a sparse level gets a shorter stage, so it fills the frame instead of floating in it
    mapEl = h("div", { class: "stage map-stage" + (o.ids.length <= 6 ? " few" : "") }, ctl.el);
    hint = h("p", { class: "stat", style: "margin:8px 0 0", text: (mm.depth ? "Drag to turn, scroll to zoom, right-drag to pan. It turns slowly until you touch it." : "Scroll to zoom, drag to pan.") +
      " " + (o.hint || "Point at a dot for details. The list below has the same details.") });
  } else {
    const cols = narrow.matches ? 2 : real > 40 ? 6 : 4;
    const svg = drawMap({ model: o.model, ids: o.ids, maxCols: cols, label: o.label, linked: true });
    mapEl = h("div", { class: "map-wrap" + (mm.big ? " map-scroll" : "") }, svg);
  }
  return [
    h("div", { class: "map-tools" }, o.tools, modeTools(mm), o.count ? h("span", { class: "stat", text: o.count }) : null),
    mapEl, mapLegend(false, mm.mode !== "graph", { dot: o.dot, stubs }), hint,
    levelList(o.model, o.ids, { open: !!mm.big, title: o.list && o.list.title, module: o.list && o.list.module }),
  ];
}
