// ReaderLocation (SPEC.md "Interfaces (A3)" §3): shape, onLocation's immediate call and unsubscribe,
// and the location each route publishes. Pure modules only: no DOM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { getLocation, onLocation, setLocation, replaceLocation } from "../../src/viewer/location.js";
import { getLocation as fakeGet } from "../../src/fakes/location.js";
import { parseRoute, locationFor } from "../../src/viewer/route.js";
import { fileRangeHref } from "../../src/viewer/links.js";

const KEYS = ["commit", "file", "folder", "module", "repo", "symbol", "tour", "view", "visible", "walkthrough"];

test("ReaderLocation has exactly the SPEC's fields, like the fake the chat was built against", () => {
  replaceLocation({});
  assert.deepEqual(Object.keys(getLocation()).sort(), KEYS);
  assert.deepEqual(Object.keys(fakeGet()).sort(), KEYS);
  assert.equal(getLocation().view, "map");
  assert.equal(getLocation().visible, null);
});

test("onLocation calls now, on every change, and stops after unsubscribe", () => {
  replaceLocation({ walkthrough: "w1", repo: "o/r", commit: "c".repeat(40) });
  const seen = [];
  const off = onLocation(l => seen.push(l));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].walkthrough, "w1");
  setLocation({ view: "file", file: "a.py" });
  setLocation({ visible: { start: 3, end: 40 } });
  assert.equal(seen.length, 3);
  assert.deepEqual(seen[2].visible, { start: 3, end: 40 });
  setLocation({ visible: { start: 3, end: 40 } });          // no change: no call
  assert.equal(seen.length, 3);
  assert.equal(typeof off, "function");
  off();
  setLocation({ file: "b.py" });
  assert.equal(seen.length, 3);
  off();                                                   // twice is harmless
});

test("a listener can't change the viewer's location, and a throwing listener doesn't break others", () => {
  replaceLocation({ view: "file", visible: { start: 1, end: 2 } });
  const got = [];
  const a = onLocation(l => { l.visible.start = 999; l.view = "map"; });
  const b = onLocation(() => { throw new Error("boom"); });
  const c = onLocation(l => got.push(l));
  setLocation({ file: "x.py" });
  assert.equal(getLocation().visible.start, 1);
  assert.equal(getLocation().view, "file");
  assert.equal(got.length, 2);
  a(); b(); c();
});

test("unknown keys are ignored; replaceLocation resets what isn't given", () => {
  replaceLocation({ view: "tour", module: "src", tour: { kind: "flow", module: null, flow: 0, title: "T", stop: 1, of: 3 } });
  setLocation({ bogus: 1 });
  assert.ok(!("bogus" in getLocation()));
  replaceLocation({ view: "module", module: "lib" });
  assert.equal(getLocation().tour, null);
  assert.equal(getLocation().module, "lib");
});

const ctx = { moduleIds: ["src/api", "src", "(root)"], flows: [{ stops: [1, 2, 3] }, { stops: [1] }], hasModule: id => ["src/api", "src", "(root)"].includes(id) };
const base = { walkthrough: "w1", repo: "o/r", commit: "a".repeat(40) };

test("routes publish the right view, module, folder and file", () => {
  const map = locationFor(parseRoute("#map", ctx), base);
  assert.equal(map.view, "map");
  assert.equal(map.module, null);
  const mod = locationFor(parseRoute("#map/src/api", ctx), base);
  assert.deepEqual([mod.view, mod.module, mod.folder], ["module", "src/api", null]);
  const folder = locationFor(parseRoute("#map/src/api/v1/routes", ctx), base);
  assert.deepEqual([folder.view, folder.module, folder.folder], ["folder", "src/api", "v1/routes"]);
  const page = locationFor(parseRoute("#module/src", ctx), base);
  assert.deepEqual([page.view, page.module], ["module", "src"]);
  const r = parseRoute("#file/src/api/routes.py/handle_query", ctx);
  assert.equal(r.sec, "file");
  const file = locationFor(r, base, { module: "src/api", file: "src/api/routes.py", symbol: "handle_query", folder: "src/api" });
  assert.deepEqual([file.view, file.file, file.symbol], ["file", "src/api/routes.py", "handle_query"]);
  for (const l of [map, mod, folder, page, file]) {
    assert.equal(l.walkthrough, "w1"); assert.equal(l.repo, "o/r"); assert.equal(l.commit, base.commit);
    assert.ok(!("visible" in l), "visible comes from the code panel, not the route");
  }
});

test("file route with a line range: #file/<path>:<start>-<end>", () => {
  const r = parseRoute("#file/src/api/command.go:812-830", ctx);
  assert.equal(r.sec, "file");
  assert.deepEqual(r.segs, ["src", "api", "command.go"]);
  assert.deepEqual(r.lines, { start: 812, end: 830 });

  // reversed order normalises to start ≤ end
  const rev = parseRoute("#file/src/api/command.go:830-812", ctx);
  assert.deepEqual(rev.lines, { start: 812, end: 830 });

  // :0 clamps to 1
  const zero = parseRoute("#file/main.go:0-5", ctx);
  assert.deepEqual(zero.lines, { start: 1, end: 5 });

  // single-segment path
  const r2 = parseRoute("#file/main.go:1-10", ctx);
  assert.deepEqual(r2.segs, ["main.go"]);
  assert.deepEqual(r2.lines, { start: 1, end: 10 });

  // plain file route: no lines field
  const plain = parseRoute("#file/src/api/command.go", ctx);
  assert.equal(plain.sec, "file");
  assert.equal(plain.lines, undefined);

  // symbol route still works (colon only appears at end when digits follow the dash)
  const sym = parseRoute("#file/src/api/routes.py/handle_query", ctx);
  assert.equal(sym.sec, "file");
  assert.deepEqual(sym.segs, ["src", "api", "routes.py", "handle_query"]);
  assert.equal(sym.lines, undefined);
});

test("fileRangeHref: produces #file/<path>:<start>-<end>, round-trips through parseRoute", () => {
  assert.equal(fileRangeHref("src/api/command.go", 812, 830), "#file/src/api/command.go:812-830");

  // path with special characters round-trips
  const href = fileRangeHref("src/my file.go", 1, 10);
  assert.ok(href.startsWith("#file/"), "must be a file hash");
  const r = parseRoute(href, ctx);
  assert.equal(r.sec, "file");
  assert.deepEqual(r.lines, { start: 1, end: 10 });
  assert.equal(r.segs.join("/"), "src/my file.go");

  // path with brackets round-trips
  const href2 = fileRangeHref("src/[id]/route.ts", 5, 15);
  const r2 = parseRoute(href2, ctx);
  assert.deepEqual(r2.lines, { start: 5, end: 15 });
  assert.equal(r2.segs.join("/"), "src/[id]/route.ts");
});

test("tour locations: kind, module, flow index, title, 1-based stop and count", () => {
  const r = parseRoute("#tour/flow/0/2", ctx);
  assert.deepEqual([r.kind, r.tour, r.stop], ["flow", 0, 2]);
  const l = locationFor(r, base, { tour: { title: "Query path", of: 3 }, stopModule: "src/api", stopFile: "src/api/routes.py", stopSymbol: "handle" });
  assert.equal(l.view, "tour");
  assert.deepEqual(l.tour, { kind: "flow", module: null, flow: 0, title: "Query path", stop: 3, of: 3 });
  assert.deepEqual([l.module, l.file, l.symbol], ["src/api", "src/api/routes.py", "handle"]);

  const m = parseRoute("#tour/module/src/api/0", ctx);
  const ml = locationFor(m, base, { tour: { title: "Tour of src/api", of: 5 }, stopFile: "src/api/a.py" });
  assert.deepEqual(ml.tour, { kind: "module", module: "src/api", flow: null, title: "Tour of src/api", stop: 1, of: 5 });
  assert.equal(ml.module, "src/api");

  assert.equal(parseRoute("#tour/flow/0/99", ctx).stop, 2, "stop clamps to the tour");
  assert.equal(parseRoute("#tour/flow/9/0", ctx).sec, "missing", "no such flow");
  assert.equal(parseRoute("#tour/module/nope/1", ctx).sec, "missing");
  assert.equal(parseRoute("#%E0%A4%A", ctx).sec, "overview", "bad escapes fall back");
});

test("flow is the index in index.flows even when an earlier flow with no stops is dropped", async () => {
  const { normaliseIndex } = await import("../../src/viewer/normalise.js");
  const { sampleWalkthrough } = await import("../helpers.js");
  const index = structuredClone((await sampleWalkthrough()).index);
  index.flows = [{ kind: "flow", title: "Empty", summary: "", stops: [] }, ...index.flows];
  const n = normaliseIndex(index);
  assert.equal(n.flows.length, index.flows.length - 1);
  assert.equal(n.flows[0].index, 1);
  assert.equal(n.flows[0].title, index.flows[1].title);
  const c = { moduleIds: [], flows: n.flows, hasModule: () => false };
  const r = parseRoute("#tour/flow/1/0", c);
  assert.deepEqual([r.sec, r.tour], ["tour", 1]);
  assert.equal(parseRoute("#tour/flow/0/0", c).sec, "missing", "the empty flow has no tour");
  const l = locationFor(r, base, { tour: { title: n.flows[0].title, of: n.flows[0].stops.length } });
  assert.equal(l.tour.flow, 1);
  assert.equal(index.flows[l.tour.flow].title, l.tour.title);
});
