// The map's pure layout helpers (web/src/viewer/layout.js): node size, the tour path, routeOrder,
// filling the frame, the collision force and the travelling glow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeRadius, tourPath, routeOrder, principalAngle, fillFrame, collideForce, glowAt, bounds, hashStr } from "../../src/viewer/layout.js";

test("node radius grows with lines of code, within 3.5..10", () => {
  assert.equal(nodeRadius(0, 100), 3.5);
  assert.equal(nodeRadius(undefined, 100), 3.5);
  assert.equal(nodeRadius(50, 0), 3.5);
  assert.equal(nodeRadius(100, 100), 10);
  assert.equal(nodeRadius(500, 100), 10, "capped at the level's largest");
  let prev = 0;
  for (const n of [1, 5, 20, 50, 80, 100]) { const r = nodeRadius(n, 100); assert.ok(r > prev, String(n)); prev = r; }
});

// does segment p1-p2 cross segment p3-p4 (proper crossing, shared ends ignored)?
function crosses(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

test("tour path: one point per stop, in order, centred, and the route never crosses itself", () => {
  assert.deepEqual(tourPath(0), []);
  assert.equal(tourPath(1).length, 1);
  for (let k = 2; k <= 40; k++) {
    const pts = tourPath(k, 80);
    assert.equal(pts.length, k);
    const b = bounds(pts);
    assert.ok(Math.abs(b.cx) < 1e-6 && Math.abs(b.cy) < 1e-6, `centred for ${k}`);
    for (let i = 0; i + 1 < k; i++) {
      const d = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      assert.ok(d >= 79 && d <= 130, `stop ${i} to ${i + 1} is a neighbour (${d.toFixed(1)}) for ${k}`);
      for (let j = i + 2; j + 1 < k; j++) assert.ok(!crosses(pts[i], pts[i + 1], pts[j], pts[j + 1]), `hops ${i} and ${j} cross for ${k}`);
    }
    if (k <= 9) for (let i = 0; i + 1 < k; i++) assert.ok(pts[i + 1].x > pts[i].x, "an arc reads left to right");
    else assert.ok(b.w > b.h, "a long tour folds into a landscape serpentine");
  }
});

test("routeOrder keeps the first visit of each node, in stop order", () => {
  assert.deepEqual(routeOrder(["a", null, "b", "a", "c", "b", undefined]), ["a", "b", "c"]);
});

test("fillFrame turns a layout to the stage's long side, widens it and scales it up, never down", () => {
  const vertical = [{ x: 0, y: -10 }, { x: 0, y: 10 }, { x: 1, y: 0 }];
  assert.ok(Math.abs(Math.abs(principalAngle(vertical)) - Math.PI / 2) < 0.1);
  const f = fillFrame(vertical, { width: 400, height: 200 });
  const b = bounds(vertical);
  assert.ok(b.w > b.h, "now horizontal");
  assert.ok(f > 1 && b.w <= 400.5 && b.h <= 200.5, `scaled to fit (${f}, ${b.w}x${b.h})`);
  const big = [{ x: -1000, y: 0 }, { x: 1000, y: 5 }, { x: 0, y: 300 }];
  assert.equal(fillFrame(big, { width: 400, height: 200, rotate: false }), 1, "never shrinks");
  const pinned = [{ x: 0, y: 0, fx: 0, fy: 0 }, { x: 5, y: 0 }, { x: -5, y: 1 }];
  fillFrame(pinned, { width: 400, height: 200 });
  assert.deepEqual([pinned[0].x, pinned[0].y], [0, 0], "pinned nodes stay put");
  const one = [{ x: 3, y: 4 }];
  assert.equal(fillFrame(one, { width: 400, height: 200 }), 1);
  assert.deepEqual(one[0], { x: 3, y: 4 });
});

test("the collision force pushes overlapping nodes apart and never moves a pinned one", () => {
  const nodes = [{ x: 0, y: 0, vx: 0, vy: 0 }, { x: 1, y: 0, vx: 0, vy: 0 }, { x: 100, y: 0, vx: 0, vy: 0 }];
  const f = collideForce(() => 10);
  f.nodes = nodes;
  f(1);
  assert.ok(nodes[0].vx < 0 && nodes[1].vx > 0, "the overlapping pair moves apart");
  assert.equal(nodes[2].vx, 0, "a far node is untouched");
  const withPin = [{ x: 0, y: 0, vx: 0, vy: 0, fx: 0, fy: 0 }, { x: 0, y: 0, vx: 0, vy: 0 }];
  f.nodes = withPin;
  f(1);
  assert.equal(withPin[0].vx, 0); assert.equal(withPin[0].vy, 0);
  assert.ok(Math.hypot(withPin[1].vx, withPin[1].vy) > 0, "two nodes on one spot are nudged apart");
});

test("the glow runs from source to target over time, and stays in 0..1", () => {
  const peak = s => { let best = 0, at = 0; for (let t = 0; t <= 1; t += 0.01) { const g = glowAt(t, s); if (g > best) { best = g; at = t; } } return at; };
  assert.ok(peak(1.0) < peak(1.6) && peak(1.6) < peak(2.2), "the bright spot moves toward the target");
  for (let s = 0; s < 7; s += 0.37) for (let t = 0; t <= 1; t += 0.1) { const g = glowAt(t, s, 0.5); assert.ok(g >= 0 && g <= 1); }
  assert.equal(hashStr("a>b"), hashStr("a>b"));
  assert.notEqual(hashStr("a>b"), hashStr("b>a"));
});
