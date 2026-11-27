// The map: graph models per level, the 3D / Flat force graph (3d-force-graph 1.80.2, pinned in
// web/package.json and bundled, loaded lazily), the 2D SVG boxes fallback, legend and text lists.
// Ported from viewer/index.html (Phase 1c) with the same behaviour: Flat is the default, 2D boxes
// under reduced motion, on narrow screens, without WebGL, if the library fails, or above 150 nodes.
// The library's API was checked in node_modules/3d-force-graph/dist/3d-force-graph.d.ts (1.80.2):
// new ForceGraph3D(el, {controlType}), numDimensions, nodeVisibility, enablePointerInteraction,
// graph2ScreenCoords, cameraPosition(pos, lookAt, ms), lights(), controls(), renderer(), _destructor().
import { h, s, plural, dirname } from "./dom.js";
import { S, COL, MAX_NODES, MAX_STUBS, narrow, phone, reduceMotion, moduleOfPath } from "./state.js";
import { mapHref, fileHref } from "./links.js";

// ---------- which map: 3D when it can run, else the 2D SVG ----------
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
  import("3d-force-graph").then(done, err => { console.warn("3D map library failed to load", err); done(null); });
}
function autoMode() {
  if (reduceMotion.matches) return { mode: "2d", why: "Showing the 2D map because reduced motion is on." };
  if (phone.matches) return { mode: "2d", why: "Showing the 2D map on this narrow screen." };
  if (!hasWebGL()) return { mode: "2d", why: "Showing the 2D map: WebGL is not available in this browser." };
  if (LIB.state === "failed") return { mode: "2d", why: "Showing the 2D map: the 3D map could not be loaded." };
  if (G3.failed) return { mode: "2d", why: "Showing the 2D map: the 3D map stopped with an error." };
  if (LIB.state !== "ready") { loadLib(); return { mode: "2d", why: "Loading the 3D map…", loading: true }; }
  return { mode: "3d" };
}
export function mapMode(count) {
  if (count > MAX_NODES) return { mode: "2d", big: true, why: `This level has ${count} items, more than the ${MAX_NODES} the map draws, so it shows 2D boxes and the list.` };
  const a = autoMode();
  if (S.view === "svg" && (a.mode === "3d" || a.loading)) return { mode: "2d", why: "", chosen: true, can3d: true };
  return Object.assign({ can3d: a.mode === "3d" || !!a.loading, flat: S.view === "flat" }, a);
}
export function modeTools(mm) {
  return [
    mm.can3d ? h("div", { class: "seg", role: "group", "aria-label": "Map view" },
      [["flat", "Flat"], ["3d", "3D"], ["svg", "2D boxes"]].map(([v, label]) =>
        h("button", { type: "button", class: "btn sm", id: "view-" + v, "aria-pressed": String(S.view === v),
                      onclick: () => { S.view = v; S.render(); }, text: label }))) : null,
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
export function repoModel() {
  const g = S.data.graph;
  return {
    nodes: g.nodes.map(n => ({ id: n.id, label: shortLabel(n.id), kind: "module", empty: n.code_lines === 0,
      href: mapHref(n.id), files: n.files, lines: n.code_lines,
      stat: `${plural(n.files, "file")} · ${n.code_lines} lines`,
      tip: [n.id, `${plural(n.files, "file")} · ${n.code_lines} lines of code`] })),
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
    ? { id, kind: "stub", module: other, label: "↗ " + shortLabel(other), href: mapHref(other), stat: "another module", n: 0, tip: [other, "another module"] }
    : { id, kind: "stub", module: m, label: "↖ rest of " + shortLabel(m), href: mapHref(m), stat: "elsewhere in this module", n: 0, tip: [m, "elsewhere in this module"] };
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

// ---------- 3D map ----------
export const G3 = { ctl: null, claimed: false, failed: false };

export function destroy3D() {
  const c = G3.ctl;
  if (!c) return;
  G3.ctl = null;
  c.destroyed = true;
  cancelAnimationFrame(c.raf);
  clearTimeout(c.timer);
  if (c.ro) c.ro.disconnect();
  if (c.graph) {
    try {
      const r = c.graph.renderer();
      c.graph._destructor();                       // pauses the animation cycle and disposes the scene
      if (r && r.forceContextLoss) r.forceContextLoss();
    } catch { /* already gone */ }
  }
  c.el.remove();
}
function fail3D(err) {
  if (err) console.error("3D map failed, falling back to 2D:", err);
  G3.failed = true;
  destroy3D();
  setTimeout(() => S.render(), 0);
}

// spec: { key, kind: 'map'|'tour', flat, model, ids, links:[{source,target,kind,routeIdx:[]}], bg, onNode(id) }
export function use3D(spec) {
  if (G3.ctl && G3.ctl.key === spec.key) { G3.claimed = true; return G3.ctl; }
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

// Nodes are drawn as flat dots in an HTML overlay (one size for every node, CSS glow), not as the
// library's shaded spheres. The library draws the links, arrowheads and particles; nodeVisibility(false)
// hides its spheres but keeps them in the layout, and arrowheads still stop nodeRelSize short of the target.
function make3D(spec) {
  const byId = new Map(spec.model.nodes.map(n => [n.id, n]));
  const flat = !!spec.flat;
  const motion = !reduceMotion.matches;            // particles only when motion is welcome
  const el = h("div", { class: "g3" + (flat ? " flat" : ""), "data-g3": "starting", "data-view": flat ? "flat" : "3d" });
  const host = h("div", { class: "g3-canvas" });
  const over = h("div", { class: "g3-over", "aria-hidden": "true" });
  const tip = h("div", { class: "g3-tip", hidden: true });
  el.append(host, over, tip);
  const deg = new Map();
  for (const l of spec.links) if (l.kind !== "route") for (const k of [l.source, l.target]) deg.set(k, (deg.get(k) || 0) + 1);
  // isolated = no links at this level; they are pulled in close to the centre instead of drifting out
  const nodes = spec.ids.map(id => ({ id, iso: !deg.get(id) }));
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const R = 5;                                     // world radius used for arrow placement
  const routeIds = new Set(spec.links.filter(l => l.kind === "route").flatMap(l => [l.source, l.target]));
  const ctl = { key: spec.key, el, graph: null, ready: false, state: {}, raf: 0, timer: 0, ro: null, destroyed: false, flies: 0, tipId: null,
                sig: "", dirty: true, lastMove: 0, lastPlace: 0, placeDue: true };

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
    marks.set(n.id, { dot, lab, cls: "", x: 0, y: 0, show: false, w: 0, ldx: 10, ldy: -7, labShow: true,
                      prio: (routeIds.has(n.id) ? 2 : 0) + (stub ? -1 : 0) + Math.min(1, (deg.get(n.id) || 0) / 10) });
  }
  function showTip(id) {
    const n = byId.get(id);
    ctl.tipId = id;
    tip.replaceChildren(h("div", { class: "mono", text: n.tip[0] }), h("div", { text: n.tip[1] }));
    tip.hidden = false;
    ctl.dirty = true;
  }
  function hideTip() { ctl.tipId = null; tip.hidden = true; }

  const done = l => l.kind === "route" && l.routeIdx.some(i => i + 1 <= (ctl.state.stop || 0));
  const linkColor = l => l.kind !== "route" ? COL.link : done(l) ? COL.accent : COL.routeAhead;
  const linkWidth = l => (done(l) ? 1.6 : 0);
  const arrowLen = l => l.kind === "import" ? 5 : l.kind === "stub" ? 3.5 : done(l) ? 7 : 4;
  // stub links (to other modules) stay quiet: same teal, smaller arrow, no particles
  const particles = l => !motion ? 0 : l.kind === "import" ? 2 : done(l) ? 3 : 0;
  const particleColor = l => (l.kind === "route" ? COL.accent : COL.particle);

  function start() {
    const w = el.clientWidth, hgt = el.clientHeight;
    if (!w || !hgt) return;
    try {
      const g = ctl.graph = new LIB.ForceGraph3D(host, { controlType: "orbit" })
        .width(w).height(hgt)
        .backgroundColor(spec.bg)
        .showNavInfo(false)
        .numDimensions(flat ? 2 : 3)              // set first: changing it resets the charge strength
        .nodeRelSize(R).nodeVal(1)
        .nodeVisibility(false)                    // dots are drawn in the overlay
        .enablePointerInteraction(false)          // no raycasting needed: the overlay handles pointer events
        .enableNodeDrag(false)
        .linkColor(linkColor).linkWidth(linkWidth).linkOpacity(1)
        .linkCurvature(l => (l.kind === "route" ? 0.25 : 0))
        .linkDirectionalArrowLength(arrowLen)
        .linkDirectionalArrowRelPos(1)
        .linkDirectionalArrowResolution(12)
        .linkDirectionalArrowColor(linkColor)
        .linkDirectionalParticles(particles)
        .linkDirectionalParticleSpeed(l => (l.kind === "route" ? 0.006 : 0.0035))
        .linkDirectionalParticleWidth(l => (l.kind === "route" ? 2.6 : 1.6))
        .linkDirectionalParticleColor(particleColor)
        .linkDirectionalParticleResolution(8)
        .warmupTicks(nodes.length > 80 ? 160 : 300)
        .cooldownTicks(0)
        .onEngineStop(onReady);
      // flat colours: keep only the ambient light, at full strength, so arrows and particles are unshaded
      const amb = g.lights().find(l => l.isAmbientLight);
      if (amb) { amb.intensity = Math.PI; g.lights([amb]); }
      if (flat) { const c = g.controls(); if (c && "enableRotate" in c) c.enableRotate = false; }
      // d3-force-3d forces: route links have zero strength, so a tour never changes the layout
      const id = x => (x && typeof x === "object" ? x.id : x);
      const charge = g.d3Force("charge"), link = g.d3Force("link");
      if (charge && charge.strength) charge.strength(n => (n.iso ? -25 : -140)).distanceMax(400);
      if (link && link.distance) {
        link.distance(55);
        link.strength(l => l.kind === "route" ? 0 : 1 / Math.max(1, Math.min(deg.get(id(l.source)) || 1, deg.get(id(l.target)) || 1)));
      }
      // gravity toward the centre; much stronger for isolated nodes, so they sit beside the cluster, not at the edge
      g.d3Force("gravity", alpha => {
        for (const n of nodes) {
          const k = (n.iso ? 0.3 : 0.06) * alpha;
          n.vx -= n.x * k; n.vy -= n.y * k; if (!flat) n.vz -= (n.z || 0) * k;
        }
      });
      g.graphData({ nodes, links: spec.links.map(l => Object.assign({}, l)) });
      const canvas = g.renderer().domElement;
      canvas.setAttribute("aria-hidden", "true");
      canvas.addEventListener("webglcontextlost", () => { if (!ctl.destroyed) fail3D("WebGL context lost"); });
    } catch (err) { fail3D(err); return; }
    ctl.raf = requestAnimationFrame(tickOverlay);
  }
  function onReady() {
    if (ctl.ready || ctl.fitting || ctl.destroyed) return;
    // the engine also "stops" once before our data is laid out; wait for real positions
    if (!nodes.length || !nodes.every(n => Number.isFinite(n.x) && Number.isFinite(n.y))) return;
    ctl.fitting = true;
    ctl.timer = setTimeout(() => {
      if (ctl.destroyed) return;
      for (const m of marks.values()) m.w = m.lab.offsetWidth || 7 * m.lab.textContent.length;   // one layout read
      ctl.ready = true;
      fitAll();                                  // start zoomed out on the whole map
      el.setAttribute("data-g3", "ready");
      if (spec.kind === "tour") ctl.timer = setTimeout(() => fly(ctl.state.current, 1200), 600);
    }, 50);
  }
  // Camera basis from the current view: d points from the target back to the camera, r right, u up.
  function basis() {
    const g = ctl.graph, cam = g.camera(), cp = g.cameraPosition();
    let d = [cp.x - cp.lookAt.x, cp.y - cp.lookAt.y, cp.z - cp.lookAt.z];
    let len = Math.hypot(...d) || 1; d = d.map(v => v / len);
    const f = d.map(v => -v), up = [cam.up.x, cam.up.y, cam.up.z];
    let r = [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]];
    len = Math.hypot(...r);
    r = len > 1e-6 ? r.map(v => v / len) : [1, 0, 0];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const W = g.width(), H = g.height();
    const vt = Math.tan((cam.fov || 50) * Math.PI / 360), ht = vt * (W / H);
    // the panel covers the right half of a tour: the usable view is the left half
    const left = spec.kind === "tour" && W >= 640;
    return { d, r, u, vt, ht: left ? ht / 2 : ht, htFull: ht, left };
  }
  // Put point p in the middle of the usable view (the left half on a tour), at distance dist.
  function frameAt(p, dist, ms) {
    const { d, r, htFull, left } = basis();
    const shift = left ? 0.5 * dist * htFull : 0;   // aim right of p so p sits in the left half
    const pz = p.z || 0;
    const target = { x: p.x + r[0] * shift, y: p.y + r[1] * shift, z: pz + r[2] * shift };
    const pos = { x: target.x + d[0] * dist, y: target.y + d[1] * dist, z: target.z + d[2] * dist };
    ctl.graph.cameraPosition(pos, target, reduceMotion.matches ? 0 : ms);
  }
  // The whole map, solved from node positions in camera space: the nearest distance at which every dot,
  // plus room for its label, fits.
  function fitAll() {
    const { d, r, u, vt, ht } = basis();
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const P = nodes.map(n => [n.x, n.y, n.z || 0]);
    const px = P.map(v => dot(v, r)), py = P.map(v => dot(v, u)), pz = P.map(v => dot(v, d));
    const cx = (Math.min(...px) + Math.max(...px)) / 2, cy = (Math.min(...py) + Math.max(...py)) / 2;
    const cz = pz.reduce((a, b) => a + b, 0) / pz.length;
    const c = { x: r[0] * cx + u[0] * cy + d[0] * cz, y: r[1] * cx + u[1] * cy + d[1] * cz, z: r[2] * cx + u[2] * cy + d[2] * cz };
    const mx = 0.8, my = 0.86;                    // keep a margin, wider on the right for labels
    let D = 120;
    for (let i = 0; i < P.length; i++) {
      const dz = pz[i] - cz;
      D = Math.max(D, dz + (Math.abs(px[i] - cx) + R) / (mx * ht), dz + (Math.abs(py[i] - cy) + R) / (my * vt));
    }
    frameAt(c, D, 0);
  }
  function fly(id, ms) {
    if (!ctl.ready || ctl.destroyed || !id) return false;
    const n = nodeMap.get(id);
    if (!n || !Number.isFinite(n.x)) return false;
    frameAt(n, 260, ms);                         // close enough to read, far enough to see its neighbours
    ctl.flies += 1;
    el.setAttribute("data-fly", id);
    el.setAttribute("data-flies", String(ctl.flies));
    return true;
  }
  // Label placement: each label takes the spot around its dot that crosses the fewest link lines and
  // overlaps no other label or dot. Runs only when the view has moved (throttled), never per frame.
  const CANDS = [[10, -7], [-10, -7, 1], [0, -22, 0.5], [0, 8, 0.5], [8, -19], [8, 5], [-8, -19, 1], [-8, 5, 1]];
  function placeLabels() {
    const W = ctl.graph.width(), H = ctl.graph.height();
    const segsL = [];
    for (const l of ctl.graph.graphData().links) {
      const a = marks.get(l.source && l.source.id), b = marks.get(l.target && l.target.id);
      if (a && b && a.show && b.show) segsL.push([a.x, a.y, b.x, b.y]);
    }
    const shown = [...marks.entries()].filter(([, m]) => m.show);
    const order = shown.slice().sort((a, b) => {
      const st = ctl.state, pa = (a[0] === st.current || a[0] === st.selected ? 10 : 0) + a[1].prio, pb = (b[0] === st.current || b[0] === st.selected ? 10 : 0) + b[1].prio;
      return pb - pa;
    });
    const placed = [];
    let crossings = 0, hidden = 0;
    for (const [id, m] of order) {
      const w = m.w, hh = 14, important = id === ctl.state.current || id === ctl.state.selected || m.prio >= 2;
      let best = null;
      for (let i = 0; i < CANDS.length; i++) {
        const c = CANDS[i];
        const dx = c.length > 2 ? c[0] - w * c[2] : c[0];
        const r = { x: m.x + dx, y: m.y + c[1], w, h: hh };
        let score = i * 0.3, cross = 0;
        for (const sgm of segsL) if (segHitsRect(sgm[0], sgm[1], sgm[2], sgm[3], r)) { score += 10; cross += 1; }
        for (const p of placed) if (rectsOverlap(r, p)) score += 30;
        for (const [oid, o] of shown) if (oid !== id && Math.abs(o.x - m.x) < w + 24 && o.x > r.x - 6 && o.x < r.x + w + 6 && o.y > r.y - 6 && o.y < r.y + hh + 6) score += 8;
        if (r.x < 0 || r.y < 0 || r.x + w > W || r.y + hh > H) score += 4;
        if (!best || score < best.score) best = { score, r, dx, dy: c[1], cross };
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
    const cam = g.camera();
    const W = g.width(), H = g.height(), st = ctl.state;
    // skip all overlay work while the camera and the state are unchanged (no per-frame DOM writes)
    const sig = [cam.position.x, cam.position.y, cam.position.z, cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w, W, H]
      .map(v => v.toFixed(3)).join(",");
    const moved = sig !== ctl.sig;
    if (moved) { ctl.sig = sig; ctl.lastMove = now; ctl.placeDue = true; }
    const placeNow = ctl.placeDue && (now - ctl.lastPlace > 180 || now - ctl.lastMove > 60);
    if (!moved && !ctl.dirty && !placeNow) return;
    ctl.dirty = false;
    const fwd = cam.position.clone(); cam.getWorldDirection(fwd);
    for (const [id, m] of marks) {
      const n = nodeMap.get(id);
      if (!Number.isFinite(n.x)) continue;
      const nz = n.z || 0;
      const depth = (n.x - cam.position.x) * fwd.x + (n.y - cam.position.y) * fwd.y + (nz - cam.position.z) * fwd.z;
      const p = g.graph2ScreenCoords(n.x, n.y, nz);
      m.show = depth > 0 && p.x > -20 && p.x < W + 20 && p.y > -20 && p.y < H + 20;
      m.x = Math.round(p.x); m.y = Math.round(p.y); m.depth = depth;
    }
    if (placeNow) { placeLabels(); ctl.lastPlace = now; ctl.placeDue = moved; }
    for (const [id, m] of marks) {
      m.dot.style.display = m.show ? "" : "none";
      m.lab.style.display = m.show && m.labShow ? "" : "none";
      if (!m.show) continue;
      m.dot.style.transform = `translate(${m.x}px, ${m.y}px)`;
      m.dot.style.zIndex = String(Math.max(1, 100000 - Math.round(m.depth)));
      if (m.labShow) m.lab.style.transform = `translate(${m.x + m.ldx}px, ${m.y + m.ldy}px)`;
      const info = byId.get(id);
      const cur = spec.kind === "tour" && id === st.current;
      const cls = "g3-dot" + (info.kind === "stub" ? " stub" : "") + (info.empty ? " empty" : "") + (cur ? " cur" + (st.failed ? " failed" : "") : "") +
                  (!cur && st.visited && st.visited.has(id) ? " vis" : "") + (id === st.selected ? " sel" : "");
      if (cls !== m.cls) {
        m.cls = cls; m.dot.className = cls;
        m.lab.className = "g3-name" + (info.kind === "stub" ? " stub" : "") + (cur ? " cur" + (st.failed ? " failed" : "") : "") + (id === st.selected ? " sel" : "");
      }
      if (ctl.tipId === id) tip.style.transform = `translate(${Math.min(m.x + 14, W - 220)}px, ${m.y + 12}px)`;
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
        if (spec.kind === "tour" && !fly(ctl.state.current, 0) && !ctl.flies && ctl.ready) fitAll();
      });
      ctl.ro.observe(el);
    }
  };
  // state: tour { stop, current, visited:Set, failed } / map { selected }
  ctl.setState = st => {
    const prev = ctl.state.current;
    ctl.state = st;
    ctl.dirty = true; ctl.placeDue = true;
    if (!ctl.graph) return;
    // new accessor functions make the library restyle the links without touching the layout
    ctl.graph.linkColor(l => linkColor(l)).linkWidth(l => linkWidth(l))
             .linkDirectionalArrowColor(l => linkColor(l)).linkDirectionalArrowLength(l => arrowLen(l))
             .linkDirectionalParticles(l => particles(l)).linkDirectionalParticleColor(l => particleColor(l));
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

function edgePath(a, b) {
  if (b.y > a.y + 1) {
    const y1 = a.y + a.h, y2 = b.y - 2, dy = (y2 - y1) / 2;
    return `M${a.cx},${y1} C${a.cx},${y1 + dy} ${b.cx},${y2 - dy} ${b.cx},${y2}`;
  }
  if (b.y < a.y - 1) {
    const x1 = a.x + a.w, x2 = b.x + b.w + 2, bend = Math.max(x1, x2) + 34;
    return `M${x1},${a.cy} C${bend},${a.cy} ${bend},${b.cy} ${x2},${b.cy}`;
  }
  const right = b.x > a.x;
  const x1 = right ? a.x + a.w : a.x, x2 = right ? b.x - 2 : b.x + b.w + 2;
  return `M${x1},${a.cy} C${(x1 + x2) / 2},${a.cy - 26} ${(x1 + x2) / 2},${b.cy - 26} ${x2},${b.cy}`;
}

let svgSeq = 0;
// opts: { model, ids, maxCols, current, failed, visited:Set, route:[[from,to,done]], label, linked }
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
  // fixed-size arrowheads (user units), so they read clearly on thin import lines and thick route lines alike
  const marker = (id, color, size) => s("marker", { id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: size, markerHeight: size,
                                                    markerUnits: "userSpaceOnUse", orient: "auto-start-reverse" },
    s("path", { d: "M0,0 L10,5 L0,10 z", fill: color }));
  const edgeCol = COL.link;
  svg.appendChild(s("defs", null, marker(uid + "-g", edgeCol, 10), marker(uid + "-b", COL.accent, 13), marker(uid + "-a", COL.routeAhead, 11)));
  const ge = s("g", { fill: "none" });
  for (const e of lay.edges) {
    const a = lay.boxes.get(e.from), b = lay.boxes.get(e.to);
    ge.appendChild(s("path", { d: edgePath(a, b), stroke: edgeCol, "stroke-width": e.kind === "stub" ? 1 : 1.4,
                               "stroke-dasharray": e.kind === "stub" ? "3 3" : null, "marker-end": `url(#${uid}-g)` }));
  }
  svg.appendChild(ge);
  if (opts.route) {
    const gr = s("g", { fill: "none" });
    for (const [f, t, done] of opts.route) {
      const a = lay.boxes.get(f), b = lay.boxes.get(t);
      if (!a || !b) continue;
      gr.appendChild(s("path", { d: edgePath(a, b), stroke: done ? COL.accent : COL.routeAhead, "stroke-width": done ? 2.6 : 1.6,
        "stroke-dasharray": done ? null : "5 5", "marker-end": `url(#${uid}-${done ? "b" : "a"})` }));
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
    const fill = stub ? "#161D21" : curFailed ? "#1D262B" : cur ? COL.fill : vis ? "#22314A" : "#1D262B";
    const stroke = curFailed ? COL.warn : cur || vis ? COL.accent : "#8E9A95";
    const ink = cur && !curFailed ? "#FFFFFF" : "#E6EAE8";
    const sub = curFailed ? COL.warn : cur ? "#FFFFFF" : vis ? "#C9D1CD" : "#8E9A95";
    const what = `${n.tip[0]}: ${n.tip[1]}` + (cur ? (curFailed ? " (current stop, not verified)" : " (current stop)") : vis ? " (visited)" : "");
    const body = [
      s("title", { text: what }),
      s("rect", { x: b.x, y: b.y, width: b.w, height: b.h, rx: 10, fill, stroke, "stroke-width": cur || vis ? 2 : 1.2,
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
      out.push(n.href ? h("a", { href: n.href, text: n.kind === "stub" ? n.module : n.label }) : (n.kind === "stub" ? n.module : n.label));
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
        return h("li", null, h("a", { class: "item", href: n.href, text: n.module === opts.module ? "elsewhere in " + n.module : n.module }),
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
    h("li", null, sw("mod"), o.dot || "module"),
    h("li", null, sw("imp"), "uses (imports)"),
    o.stubs ? h("li", null, sw("stub"), "another module (links shown quietly)") : null,
    tour ? [
      h("li", null, sw("rt"), "blue route: the tour's path, in stop order"),
      h("li", null, sw("cur"), "current stop"),
      h("li", null, sw("vis"), "visited stop"),
      h("li", null, sw("nv"), "not verified")] : null);
}

/** A map level: the view switch, the map (3D/Flat or 2D boxes), the legend and the list.
 *  o: { key, model, ids, label, dot, onNode, list:{title,module}, hint, count, tools } */
export function mapBlock(o) {
  const real = o.ids.filter(id => !o.model.nodes.find(n => n.id === id && n.kind === "stub")).length;
  const mm = o.ids.length ? mapMode(real) : { mode: "2d" };
  const stubs = o.model.nodes.some(n => n.kind === "stub" && o.ids.includes(n.id));
  let mapEl, hint = null;
  if (mm.mode === "3d") {
    const ctl = use3D({ key: o.key + ":" + (mm.flat ? "flat" : "3d"), kind: "map", flat: mm.flat, model: o.model, ids: o.ids,
                        links: graphLinks(o.model, o.ids), bg: "#161D21", onNode: o.onNode });
    mapEl = h("div", { class: "stage map-stage" }, ctl.el);
    hint = h("p", { class: "stat", style: "margin:8px 0 0", text: (mm.flat ? "Scroll to zoom, drag to pan." : "Drag to rotate, scroll to zoom, right-drag to pan.") +
      " " + (o.hint || "Point at a dot for details. The list below has the same details.") });
  } else {
    const cols = narrow.matches ? 2 : real > 40 ? 6 : 4;
    const svg = drawMap({ model: o.model, ids: o.ids, maxCols: cols, label: o.label, linked: true });
    mapEl = h("div", { class: "map-wrap" + (mm.big ? " map-scroll" : "") }, svg);
  }
  return [
    h("div", { class: "map-tools" }, o.tools, modeTools(mm), o.count ? h("span", { class: "stat", text: o.count }) : null),
    mapEl, mapLegend(false, mm.mode !== "3d", { dot: o.dot, stubs }), hint,
    levelList(o.model, o.ids, { open: !!mm.big, title: o.list && o.list.title, module: o.list && o.list.module }),
  ];
}
