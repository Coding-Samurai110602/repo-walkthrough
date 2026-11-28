// Pure layout helpers for the map's force graph (map.js): node size by lines of code, the tour path
// (stops in stop order along an arc, or a serpentine for long tours), the collision force that keeps
// nodes and their labels apart, and the "fill the frame" step for small graphs. No DOM, no library:
// tested in web/test/viewer/layout.test.js.

/** World radius of a node: 3.5 for an empty node or a stub, up to 10 for the largest at this level.
 *  Area grows with lines of code (radius by square root), so one big file doesn't dwarf the rest. */
export function nodeRadius(lines, maxLines) {
  const n = Number(lines) > 0 ? Number(lines) : 0, m = Number(maxLines) > 0 ? Number(maxLines) : 0;
  if (!n || !m) return 3.5;
  return 3.5 + 6.5 * Math.sqrt(Math.min(1, n / m));
}

/** k points for the tour stops, in stop order, `gap` apart, centred on (0, 0). Up to 9 stops sit on a
 *  shallow arc; longer tours fold into rows that alternate direction (a serpentine), so consecutive
 *  stops are always neighbours and the route never crosses itself. y grows upward (world space). */
export function tourPath(k, gap = 80) {
  const n = Math.max(0, Math.floor(k));
  if (!n) return [];
  if (n <= 9) {
    const span = (n - 1) * gap, sag = Math.min(0.22 * span, 2.2 * gap);
    const pts = Array.from({ length: n }, (_, i) => {
      const t = n === 1 ? 0.5 : i / (n - 1);
      return { x: -span / 2 + t * span, y: sag * Math.sin(Math.PI * t) };
    });
    const ys = pts.map(p => p.y), mid = (Math.min(...ys) + Math.max(...ys)) / 2;
    for (const p of pts) p.y -= mid;
    return pts;
  }
  const cols = Math.ceil(Math.sqrt(n * 1.8));          // wider than tall: the stage is landscape
  const rows = Math.ceil(n / cols), rowGap = gap * 1.15;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols), c = i % cols;
    const col = r % 2 === 0 ? c : cols - 1 - c;       // alternate direction each row
    pts.push({ x: (col - (cols - 1) / 2) * gap, y: ((rows - 1) / 2 - r) * rowGap });
  }
  return pts;
}

/** The first appearance of each id, in order: a tour's route through the map. */
export function routeOrder(ids) {
  const seen = new Set(), out = [];
  for (const id of ids) if (id != null && !seen.has(id)) { seen.add(id); out.push(id); }
  return out;
}

/** Angle (radians) of the main axis of a 2D point cloud (principal component). 0 for fewer than 2 points. */
export function principalAngle(pts) {
  if (pts.length < 2) return 0;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= pts.length; my /= pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  return 0.5 * Math.atan2(2 * sxy, sxx - syy);
}

/** Bounding box of points, with each point's radius. */
export function bounds(pts, rad = () => 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    const r = rad(p);
    x0 = Math.min(x0, p.x - r); x1 = Math.max(x1, p.x + r); y0 = Math.min(y0, p.y - r); y1 = Math.max(y1, p.y + r);
  }
  return pts.length ? { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 } : { x0: 0, y0: 0, x1: 0, y1: 0, w: 0, h: 0, cx: 0, cy: 0 };
}

/** Fill the frame: rotate a flat layout so its long axis runs along the stage's long side, stretch it
 *  (at most `stretch` times) toward the stage's aspect ratio, then scale it out (never in, at most `cap`
 *  times) until it spans `width` x `height` world units. Mutates x/y (and z when present); nodes with
 *  fx/fy are left where they are. Returns the uniform factor. */
export function fillFrame(nodes, { width, height, cap = 4, rotate = true, stretch = 1.6 }) {
  const free = nodes.filter(n => n.fx == null && n.fy == null);
  if (free.length < 2 || !(width > 0) || !(height > 0)) return 1;
  const c = bounds(free);
  if (rotate) {
    const a = principalAngle(free) - (width >= height ? 0 : Math.PI / 2);
    const cos = Math.cos(-a), sin = Math.sin(-a);
    for (const n of free) {
      const dx = n.x - c.cx, dy = n.y - c.cy;
      n.x = c.cx + dx * cos - dy * sin; n.y = c.cy + dx * sin + dy * cos;
    }
  }
  if (rotate && stretch > 1) {                         // a round blob in a wide stage: widen it (flat only)
    const a = bounds(free), want = width / height, have = Math.max(a.w, 1) / Math.max(a.h, 1);
    const sx = want > have ? Math.min(stretch, want / have) : 1, sy = want < have ? Math.min(stretch, have / want) : 1;
    if (sx > 1.01 || sy > 1.01) for (const n of free) { n.x = a.cx + (n.x - a.cx) * sx; n.y = a.cy + (n.y - a.cy) * sy; }
  }
  const b = bounds(free);
  const f = Math.max(1, Math.min(cap, width / Math.max(b.w, 1), height / Math.max(b.h, 1)));
  if (f > 1.01) for (const n of free) {
    n.x = b.cx + (n.x - b.cx) * f; n.y = b.cy + (n.y - b.cy) * f;
    if (Number.isFinite(n.z)) n.z *= f;
  }
  return f;
}

/** A d3-force-3d style force: pushes overlapping nodes apart. `rad(n)` is the room a node needs
 *  (its radius plus space for its label). O(n²), fine for the 150-node cap. Set `.nodes = [...]`
 *  before ticking; works in 2D and 3D (z is used when the nodes have it). */
export function collideForce(rad, strength = 0.7) {
  const force = alpha => {
    const ns = force.nodes;
    for (let i = 0; i < ns.length; i++) {
      const a = ns[i], ra = rad(a);
      for (let j = i + 1; j < ns.length; j++) {
        const b = ns[j], min = ra + rad(b);
        let dx = b.x - a.x, dy = b.y - a.y;
        const dz = Number.isFinite(a.z) && Number.isFinite(b.z) ? b.z - a.z : 0;
        let d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= min * min) continue;
        if (d2 === 0) { dx = (i - j) * 0.01 || 0.01; dy = 0.013; d2 = dx * dx + dy * dy; }   // same spot: nudge apart deterministically
        const d = Math.sqrt(d2), push = (min - d) / d * strength * Math.max(alpha, 0.2) * 0.5;
        const pa = a.fx != null ? 0 : b.fx != null ? 2 : 1, pb = 2 - pa;   // a pinned node never moves
        a.vx -= dx * push * pa; a.vy -= dy * push * pa;
        b.vx += dx * push * pb; b.vy += dy * push * pb;
        if (dz) { a.vz -= dz * push * pa; b.vz += dz * push * pb; }
      }
    }
  };
  force.nodes = [];
  return force;
}

/** Glow travelling along a link: brightness 0..1 at position t (0 = source, 1 = target) and time s
 *  (seconds). One soft pulse per `period` seconds, offset per link so they don't march in step. */
export function glowAt(t, s, offset = 0, period = 3.2) {
  const phase = ((s + offset) % period) / period;       // 0..1
  const head = phase * 1.5 - 0.25;                       // the pulse enters before 0 and leaves after 1
  const d = (t - head) / 0.12;
  return Math.exp(-d * d);
}

/** A stable small number from a string (FNV-1a), for per-node and per-link offsets. */
export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
