// Creator edits, the call cache (Resume / Publish what's done) and the pause notice.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  emptyEdits, moveStop, removeStop, resetStops, setNote, applyEdits, currentOrder,
  stopKey, fileKey, moduleKey, toDraft, fromDraft,
  currentFlowOrder, moveFlowStop, removeFlowStop, resetFlowStops, flowStopKey,
} from "../../src/studio/edits.js";
import { instrumentModel, NotGeneratedError, missingItems } from "../../src/studio/call-cache.js";
import { pauseMessage, msToPacificMidnight, formatWait } from "../../src/studio/pause.js";
import { classifyError } from "../../src/ai/quota.js";
import { makeFakeError } from "../../src/fakes/models.js";

const stop = (t) => ({ title: t, explanation: "e", technical: "", ref: { file: "a.js", start_line: 1, end_line: 2 }, symbol: null, module: "m", check: "supported", check_reason: null });
function result() {
  const part = { schema_version: 2, module: "m", folders: [], files: [{ path: "a.js", plain: "p" }], tour: { kind: "module", module: "m", title: "Tour", summary: "", stops: [stop("A"), stop("B"), stop("C")], also_in_module: [] }, file_edges: [] };
  const index = { modules: [{ module: "m", tour_stops: 3 }], unsupported: ["m: C — not found"], source: "o/r", commit: "c" };
  return { index, parts: new Map([["walkthrough.part-001.json", part]]) };
}

describe("edits", () => {
  test("move, remove, reset", () => {
    let e = emptyEdits();
    e = moveStop(e, "m", 3, 2, 0);
    assert.deepEqual(currentOrder(e, "m", 3), [2, 0, 1]);
    e = removeStop(e, "m", 3, 1);
    assert.deepEqual(currentOrder(e, "m", 3), [2, 1]);
    e = resetStops(e, "m");
    assert.deepEqual(currentOrder(e, "m", 3), [0, 1, 2]);
    assert.equal(moveStop(e, "m", 3, 0, 0), e, "no-op returns the same edits");
  });
  test("applyEdits writes notes as {text, author, at}, reorders, and does not touch the input", () => {
    const r = result();
    let e = emptyEdits();
    e = moveStop(e, "m", 3, 2, 0);
    e = removeStop(e, "m", 3, 2);           // removes B (order was C, A, B)
    e = setNote(e, stopKey("m", 2), "  Start here.  ");
    e = setNote(e, fileKey("a.js"), "Entry point.");
    e = setNote(e, moduleKey("m"), "Core.");
    e = setNote(e, moduleKey("m"), "Core module.");
    const out = applyEdits(r, e, { author: "Ada", at: "2026-11-27T00:00:00Z" });
    const p = out.parts.get("walkthrough.part-001.json");
    assert.deepEqual(p.tour.stops.map(s => s.title), ["C", "A"]);
    assert.deepEqual(p.tour.stops[0].note, { text: "Start here.", author: "Ada", at: "2026-11-27T00:00:00Z" });
    assert.equal(p.tour.stops[1].note, undefined);
    assert.equal(p.files[0].note.text, "Entry point.");
    assert.equal(out.index.modules[0].note.text, "Core module.");
    assert.equal(out.index.modules[0].tour_stops, 2);
    assert.deepEqual(out.index.unsupported, ["m: C — not found"], "C is kept, so its claim stays listed");
    assert.equal(r.parts.get("walkthrough.part-001.json").tour.stops.length, 3, "input unchanged");
  });
  test("removing a failed stop drops only its own unsupported entry and updates the stat", () => {
    const r = result();
    const st = r.parts.get("walkthrough.part-001.json").tour.stops;
    // B and C both failed with the same title text; only C is removed.
    st[1] = { ...stop("C"), check: "failed", check_reason: "not found" };
    st[2] = { ...stop("C"), check: "failed", check_reason: "not found" };
    r.index.unsupported = ["m: C — not found", "m: C — not found", "other: X — y"];
    r.index.stats = { unsupported_stops: 2 };
    let e = removeStop(emptyEdits(), "m", 3, 2);
    e = setNote(setNote(e, fileKey("a.js"), "x"), fileKey("a.js"), "   ");
    const out = applyEdits(r, e, { author: "A", at: "t" });
    assert.deepEqual(out.index.unsupported, ["m: C — not found", "other: X — y"]);
    assert.equal(out.index.stats.unsupported_stops, 1);
    assert.equal(out.parts.get("walkthrough.part-001.json").files[0].note, undefined);
  });
  test("removing a supported stop leaves unsupported alone", () => {
    const out = applyEdits(result(), removeStop(emptyEdits(), "m", 3, 2), { author: "A", at: "t" });
    assert.deepEqual(out.index.unsupported, ["m: C — not found"]);
  });
  test("drafts round-trip through structuredClone (as IndexedDB stores them)", () => {
    const r = result();
    const e = setNote(emptyEdits(), moduleKey("m"), "n");
    const back = fromDraft(structuredClone(toDraft("o/r@c", { source: "o/r", ref: "main", commit: "c" }, r, e)));
    assert.deepEqual(back.edits, e);
    assert.deepEqual([...back.result.parts.keys()], ["walkthrough.part-001.json"]);
    assert.equal(back.meta.ref, "main");
    assert.equal(fromDraft({ nope: 1 }), null);
  });
});

describe("call cache", () => {
  const mapCache = () => { const m = new Map(); return { m, get: async k => m.get(k), set: async (k, v) => { m.set(k, v); } }; };
  const req = (t) => ({ contents: [{ role: "user", parts: [{ text: t }] }], generationConfig: { responseMimeType: "application/json" } });
  test("stores and replays a reply by request; the model name stays visible", async () => {
    const base = { model: "m1", async generateContent() { throw new Error("not called"); } };
    const cache = mapCache();
    const w = instrumentModel(base, { cache });
    assert.equal(w.model, "m1", "the model name stays visible for generate()'s cache keys");
    assert.equal(await w.cachedReply(req("x")), null);
    await w.storeReply(req("x"), '{"a":1}', "in_cloud");
    assert.deepEqual(await w.cachedReply(req("x")), { text: '{"a":1}', source: "in_cloud" });
    assert.equal(await w.cachedReply(req("y")), null);
    assert.ok([...cache.m.keys()][0].startsWith("call:v"), "key carries NOTES_VERSION");
  });
  test("offline: a miss throws a non-quota error and is counted", async () => {
    const base = { model: "m1", async generateContent() { throw new Error("must not be called"); } };
    const w = instrumentModel(base, { cache: mapCache(), offline: true });
    await assert.rejects(() => w.cachedReply(req("y")), NotGeneratedError);
    await assert.rejects(() => w.generateContent(req("y")), NotGeneratedError);
    assert.equal(w.misses, 2);
    assert.notEqual(classifyError(new NotGeneratedError()).kind, "daily_quota");
  });
  test("a daily-quota 429 passes through unchanged so the Limiter pauses", async () => {
    const base = { model: "m1", async generateContent() { throw makeFakeError("daily_quota"); } };
    const w = instrumentModel(base, { cache: mapCache() });
    await assert.rejects(() => w.generateContent(req("z")), e => classifyError(e).kind === "daily_quota");
  });
  test("missingItems lists one entry per missing item", () => {
    const parts = new Map([["p1", { module: "m", folders: [{ path: "", plain: "" }, { path: "a", plain: "ok" }],
      files: [{ path: "a/x.js", explained: "full", plain: "" }, { path: "a/y.js", explained: "full", plain: "ok" }, { path: "z.lock", explained: "skipped", plain: "" }],
      tour: null }]]);
    const index = { modules: [{ module: "m", plain: "" }], overview: { summary: "" } };
    const out = missingItems({ index, parts });
    assert.deepEqual(out.map(s => s.split(":")[0]), ["file a/x.js", "folder (root)", "module m", "tour of m", "overview"]);
  });
});

describe("pause notice", () => {
  test("wording and reset time", () => {
    // 2026-11-27 19:48 UTC = 11:48 PST -> 12 h 12 min to midnight Pacific
    const now = new Date("2026-11-27T19:48:00Z");
    assert.equal(msToPacificMidnight(now), (12 * 60 + 12) * 60_000);
    assert.equal(pauseMessage(214, 380, now),
      "Gemini's free daily quota for this project is used up. 214 of 380 items are done and saved. The quota resets at midnight Pacific (in 12 h 12 min).");
    assert.equal(formatWait(5 * 60_000), "5 min");
  });
});

describe("flow edits (Issue 45 item 3)", () => {
  const fstop = (t, file, check = "passed", reason = null) =>
    ({ title: t, explanation: "e", technical: "", ref: { file, start_line: 1, end_line: 2 }, symbol: null, module: "m", check, check_reason: reason });
  function withFlows() {
    const r = result();
    r.index.flows = [
      { kind: "flow", title: "How does X run?", summary: "", stops: [fstop("A", "a.js"), fstop("B", "b.js", "failed", "not in code"), fstop("C", "c.js")] },
      { kind: "flow", title: "Second", summary: "", stops: [fstop("D", "d.js")] },
    ];
    // stop 3 in the message: an earlier stop's reference failed and was dropped, so n is not its position
    r.index.unsupported.push("Flow 'How does X run?', stop 3 (b.js:1-2): not in code");
    r.index.stats = { flows: 2, unsupported_stops: 2 };
    return r;
  }
  test("move, remove, reset, kept apart from module orders", () => {
    let e = emptyEdits();
    e = moveFlowStop(e, 0, 3, 2, 0);
    assert.deepEqual(currentFlowOrder(e, 0, 3), [2, 0, 1]);
    assert.deepEqual(currentOrder(e, "0", 3), [0, 1, 2], "a module called '0' is not the first flow");
    e = removeFlowStop(e, 0, 3, 1);
    assert.deepEqual(currentFlowOrder(e, 0, 3), [2, 1]);
    e = resetFlowStops(e, 0);
    assert.deepEqual(currentFlowOrder(e, 0, 3), [0, 1, 2]);
  });
  test("applyEdits reorders flow stops, writes notes, drops a removed failed stop's entry, counts emptied flows", () => {
    const r = withFlows();
    let e = emptyEdits();
    e = removeFlowStop(e, 0, 3, 1);                       // B, the failed one
    e = moveFlowStop(e, 0, 3, 1, 0);                      // C first
    e = setNote(e, flowStopKey(0, 2), "Look here.");
    e = removeFlowStop(e, 1, 1, 0);                       // empties "Second"
    const out = applyEdits(r, e, { author: "Ada", at: "2026-11-27T00:00:00Z" });
    assert.deepEqual(out.index.flows[0].stops.map(s => s.title), ["C", "A"]);
    assert.deepEqual(out.index.flows[0].stops[0].note, { text: "Look here.", author: "Ada", at: "2026-11-27T00:00:00Z" });
    assert.equal(out.index.flows[0].stops[1].note, undefined);
    assert.equal(out.index.flows[1].stops.length, 0, "an emptied flow keeps its place");
    assert.equal(out.index.stats.flows, 1);
    assert.deepEqual(out.index.unsupported, ["m: C — not found"]);
    assert.equal(out.index.stats.unsupported_stops, 1);
    assert.equal(r.index.flows[0].stops.length, 3, "input untouched");
  });
  test("a repeated failed stop: removing the second drops the second entry, not the first", () => {
    const r = result();
    r.index.flows = [{ kind: "flow", title: "F", summary: "", stops: [
      fstop("X", "x.js", "failed", "no"), fstop("A", "a.js"), fstop("X", "x.js", "failed", "no")] }];
    r.index.unsupported = ["Flow 'F', stop 1 (x.js:1-2): no", "Flow 'F', stop 3 (x.js:1-2): no"];
    r.index.stats = { flows: 1, unsupported_stops: 2 };
    const out = applyEdits(r, removeFlowStop(emptyEdits(), 0, 3, 2));
    assert.deepEqual(out.index.unsupported, ["Flow 'F', stop 1 (x.js:1-2): no"]);
    assert.equal(out.index.stats.unsupported_stops, 1);
  });
  test("drafts keep flow orders; old drafts without them still load", () => {
    const e = moveFlowStop(emptyEdits(), 0, 3, 0, 2);
    const back = fromDraft(structuredClone(toDraft("k", {}, withFlows(), e)));
    assert.deepEqual(currentFlowOrder(back.edits, 0, 3), [1, 2, 0]);
    const old = fromDraft({ index: {}, parts: [], edits: { order: {}, notes: {} } });
    assert.deepEqual(old.edits.flowOrder, {});
  });
});
