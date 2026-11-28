// On-device wrapper (web/src/ondevice/) against a fake LanguageModel and fake models. No real AI calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOnDevice, toOnDeviceError, OnDeviceError, KINDS, RUNAWAY_WHITESPACE } from "../../src/ondevice/index.js";
import { fakeModel, makeFakeError } from "../../src/fakes/models.js";

/** A fake Chrome LanguageModel whose availability() walks through the given states. */
function fakeLM(...states) {
  const lm = { asked: [], async availability(opts) { lm.asked.push(opts); return states.length > 1 ? states.shift() : states[0]; } };
  return lm;
}
/** A model that streams the given pieces, one every `everyMs`, like generateContentStream. */
function piecesModel(pieces, { everyMs = 0, source = "on_device" } = {}) {
  const resp = (t) => ({ text: () => t, inferenceSource: source });
  return {
    calls: [],
    async generateContentStream(req) {
      this.calls.push(req);
      async function* stream() {
        for (const p of pieces) { if (everyMs) await new Promise(r => setTimeout(r, everyMs)); yield resp(p); }
      }
      return { stream: stream(), response: Promise.resolve(resp(pieces.join(""))) };
    },
  };
}
function make({ lm = fakeLM("available"), model = fakeModel({ source: "on_device" }), max = 12000, search = "", limits } = {}) {
  const made = [];
  const od = createOnDevice({
    languageModel: () => lm,
    makeModel: (params) => { made.push(params); return model; },
    maxInputChars: () => max, search: () => search, limits,
  });
  return { od, made, lm, model };
}
const kindOf = (kind) => (e) => { assert.ok(e instanceof OnDeviceError, String(e)); assert.equal(e.kind, kind); return true; };

test("availability: Chrome's states pass through, asked with the create() options", async () => {
  for (const s of ["available", "downloadable", "downloading", "unavailable"]) {
    const { od, lm } = make({ lm: fakeLM(s) });
    assert.equal(await od.availability(), s);
    assert.deepEqual(lm.asked[0].expectedInputs, [{ type: "text", languages: ["en"] }]);
    assert.deepEqual(lm.asked[0].expectedOutputs, [{ type: "text", languages: ["en"] }]);
  }
});

test("availability: unavailable with ?ondevice=off, no Prompt API, odd values or a throw", async () => {
  assert.equal(await make({ search: "?fake=data&ondevice=off" }).od.availability(), "unavailable");
  assert.equal(await createOnDevice({ languageModel: () => undefined }).availability(), "unavailable");
  assert.equal(await make({ lm: fakeLM("maybe") }).od.availability(), "unavailable");
  const throwing = { availability: async () => { throw new Error("boom"); } };
  assert.equal(await make({ lm: throwing }).od.availability(), "unavailable");
});

test("generate: streams, reports text, source from inferenceSource, timings, no JSON without a schema", async () => {
  const { od } = make({ model: fakeModel({ text: "Line 12 opens the file.", source: "on_device", chunks: 4 }) });
  const seen = [];
  const r = await od.generate({ prompt: "Explain line 12.", onText: t => seen.push(t) });
  assert.equal(r.text, "Line 12 opens the file.");
  assert.equal(r.source, "on_device");
  assert.equal(r.json, null);
  assert.ok(seen.length >= 2 && seen.at(-1) === r.text);
  assert.ok(Number.isInteger(r.ms) && Number.isInteger(r.firstMs));
});

test("generate: an answer that didn't come from the device is refused, never relabelled", async () => {
  await assert.rejects(make({ model: fakeModel({ text: "hi", source: "in_cloud" }) }).od.generate({ prompt: "q" }), kindOf(KINDS.failed));
  const noSource = { async generateContentStream() {
    return { stream: (async function* () { yield { text: () => "hi" }; })(), response: Promise.resolve({ text: () => "hi" }) }; } };
  await assert.rejects(make({ model: noSource }).od.generate({ prompt: "q" }), kindOf(KINDS.failed));
});

test("generate: system goes in initialPrompts, schema in responseConstraint, signal in both; reset after", async () => {
  let during = null;
  const schema = { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] };
  const base = fakeModel({ json: { answer: "yes" }, source: "on_device" });
  const { od, made } = make({ model: { ...base, generateContentStream: (req) => { during = structuredClone({ ...made[0], createOptions: { ...made[0].createOptions, signal: undefined }, promptOptions: { ...made[0].promptOptions, signal: undefined } }); during.signals = [made[0].createOptions.signal, made[0].promptOptions.signal]; return base.generateContentStream(req); } } });
  const r = await od.generate({ prompt: "Is it?", system: "Answer in JSON.", schema });
  assert.deepEqual(r.json, { answer: "yes" });
  assert.deepEqual(during.createOptions.initialPrompts, [{ role: "system", content: [{ type: "text", value: "Answer in JSON." }] }]);
  assert.deepEqual(during.promptOptions.responseConstraint, schema);
  assert.ok(during.signals.every(s => s instanceof AbortSignal));
  assert.equal(made.length, 1);
  assert.deepEqual(made[0].promptOptions, {});
  assert.equal(made[0].createOptions.initialPrompts, undefined);
  assert.deepEqual(base.calls[0].contents, [{ role: "user", parts: [{ text: "Is it?" }] }]);
});

test("generate: one model is built and reused across calls", async () => {
  const { od, made } = make();
  await od.generate({ prompt: "a" });
  await od.generate({ prompt: "b" });
  assert.equal(made.length, 1);
});

test("generate: too long is refused before Nano is called, counting the system text", async () => {
  const model = fakeModel({ source: "on_device" });
  const { od } = make({ model, max: 100 });
  await assert.rejects(od.generate({ prompt: "x".repeat(60), system: "y".repeat(41) }), kindOf(KINDS.too_long));
  assert.equal(model.calls.length, 0);
  await od.generate({ prompt: "x".repeat(60), system: "y".repeat(40) });
  assert.equal(model.calls.length, 1);
});

test("generate: unavailable and not_ready are refused before Nano is called", async () => {
  for (const [state, kind] of [["unavailable", KINDS.unavailable], ["downloadable", KINDS.not_ready], ["downloading", KINDS.not_ready]]) {
    const model = fakeModel({ source: "on_device" });
    const { od } = make({ lm: fakeLM(state), model });
    await assert.rejects(od.generate({ prompt: "q" }), kindOf(kind));
    assert.equal(model.calls.length, 0);
  }
  await assert.rejects(make({ search: "?ondevice=off" }).od.generate({ prompt: "q" }), kindOf(KINDS.unavailable));
});

test("generate: an empty prompt fails without calling Nano", async () => {
  const model = fakeModel({ source: "on_device" });
  await assert.rejects(make({ model }).od.generate({ prompt: "  " }), kindOf(KINDS.failed));
  assert.equal(model.calls.length, 0);
});

test("generate: Nano's errors become typed errors, at the call and mid-stream", async () => {
  const cases = [
    ["device_context_too_long", "call", KINDS.too_long],
    ["device_context_too_long", "stream", KINDS.too_long],
    ["device_unavailable", "call", KINDS.unavailable],
    ["server", "stream", KINDS.failed],
  ];
  for (const [error, errorAt, kind] of cases) {
    const { od } = make({ model: fakeModel({ source: "on_device", error, errorAt, chunks: 3, text: "abcdef" }) });
    await assert.rejects(od.generate({ prompt: "q" }), (e) => kindOf(kind)(e) && typeof e.errorName === "string" && e.errorName.length > 0);
  }
});

test("toOnDeviceError: output limit is runaway, input too large is too_long, errorName kept", () => {
  const out = toOnDeviceError(Object.assign(new Error("The response exceeded output limits and was truncated."), { name: "QuotaExceededError" }));
  assert.equal(out.kind, KINDS.runaway);
  assert.equal(out.errorName, "QuotaExceededError");
  assert.equal(toOnDeviceError(makeFakeError("device_context_too_long")).kind, KINDS.too_long);
  assert.equal(toOnDeviceError(makeFakeError("aborted")).kind, KINDS.aborted);
  assert.equal(toOnDeviceError(new Error("weird")).kind, KINDS.failed);
});

test("generate: a long run of whitespace (the #52 loop) is stopped as runaway", async () => {
  const pieces = ['{"answer": "ok', ...Array.from({ length: 50 }, () => " \t  \t ")];
  const seen = [];
  const { od } = make({ model: piecesModel(pieces) });
  await assert.rejects(od.generate({ prompt: "q", onText: t => seen.push(t) }), kindOf(KINDS.runaway));
  assert.ok(seen.at(-1).length < pieces[0].length + RUNAWAY_WHITESPACE + 10);
});

test("generate: ordinary whitespace between words is fine", async () => {
  const pieces = Array.from({ length: 100 }, (_, i) => `word${i}\n\n   `);
  const r = await make({ model: piecesModel(pieces) }).od.generate({ prompt: "q" });
  assert.equal(r.text, pieces.join(""));
});

test("generate: blank output for longer than stallMs is stopped as runaway", async () => {
  const pieces = ["Hello", ...Array.from({ length: 20 }, () => " ")];
  const { od } = make({ model: piecesModel(pieces, { everyMs: 10 }), limits: { stallMs: 60 } });
  await assert.rejects(od.generate({ prompt: "q" }), kindOf(KINDS.runaway));
});

test("generate: no first words within firstChunkMs is a timeout", async () => {
  const { od } = make({ model: fakeModel({ source: "on_device", delayMs: 200 }), limits: { firstChunkMs: 30 } });
  await assert.rejects(od.generate({ prompt: "q" }), kindOf(KINDS.timeout));
});

test("generate: an answer that keeps going past totalMs is a timeout", async () => {
  const pieces = Array.from({ length: 50 }, (_, i) => `w${i} `);
  const { od } = make({ model: piecesModel(pieces, { everyMs: 10 }), limits: { totalMs: 80 } });
  await assert.rejects(od.generate({ prompt: "q" }), kindOf(KINDS.timeout));
});

test("generate: bad JSON with a schema is bad_json", async () => {
  const { od } = make({ model: fakeModel({ text: "not json", source: "on_device" }) });
  await assert.rejects(od.generate({ prompt: "q", schema: { type: "object" } }), kindOf(KINDS.bad_json));
});

test("generate: the caller's signal stops it, before or during the answer", async () => {
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(make().od.generate({ prompt: "q", signal: ctl.signal }), kindOf(KINDS.aborted));
  const later = new AbortController();
  const { od } = make({ model: piecesModel(Array.from({ length: 50 }, () => "word "), { everyMs: 10 }) });
  setTimeout(() => later.abort(), 40);
  await assert.rejects(od.generate({ prompt: "q", signal: later.signal }), kindOf(KINDS.aborted));
});

test("generate: calls run one at a time, and a failed call doesn't block the next", async () => {
  let running = 0, most = 0;
  const base = fakeModel({ source: "on_device", delayMs: 20 });
  const model = { async generateContentStream(req) { running++; most = Math.max(most, running);
    try { const r = await base.generateContentStream(req); for await (const _ of r.stream) { /* drain */ } return { stream: (async function* () { yield { text: () => "ok" }; })(), response: Promise.resolve({ inferenceSource: "on_device" }) }; }
    finally { running--; } } };
  const { od } = make({ model });
  const results = await Promise.allSettled([od.generate({ prompt: "a" }), od.generate({ prompt: "" }), od.generate({ prompt: "c" })]);
  assert.deepEqual(results.map(r => r.status), ["fulfilled", "rejected", "fulfilled"]);
  assert.equal(most, 1);
});

test("prepare: downloads with progress, waits until available", async () => {
  const lm = fakeLM("downloadable", "downloadable", "downloading", "available");
  const progress = [];
  let init = 0;
  const model = { ...fakeModel({ source: "on_device" }), async initializeDeviceModel(cb) { init++; cb(0.25); cb(0.5); } };
  const { od } = make({ lm, model, limits: { pollMs: 1 } });
  await od.prepare(p => progress.push(p));
  assert.equal(init, 1);
  assert.deepEqual(progress, [0.25, 0.5, 1]);
});

test("prepare: already available is instant; unavailable rejects; a failed download rejects typed", async () => {
  let init = 0;
  const model = { ...fakeModel(), async initializeDeviceModel() { init++; } };
  const progress = [];
  await make({ model }).od.prepare(p => progress.push(p));
  assert.deepEqual(progress, [1]);
  assert.equal(init, 0);
  await assert.rejects(make({ lm: fakeLM("unavailable"), model }).od.prepare(), kindOf(KINDS.unavailable));
  await assert.rejects(make({ lm: fakeLM("downloadable", "unavailable"), model, limits: { pollMs: 1 } }).od.prepare(), kindOf(KINDS.unavailable));
  const failing = { async initializeDeviceModel() { throw makeFakeError("device_unavailable"); } };
  await assert.rejects(make({ lm: fakeLM("downloadable"), model: failing }).od.prepare(), kindOf(KINDS.unavailable));
});

test("prepare: the signal stops the wait", async () => {
  const model = { async initializeDeviceModel() {} };
  const ctl = new AbortController();
  const p = make({ lm: fakeLM("downloading"), model, limits: { pollMs: 5 } }).od.prepare(null, { signal: ctl.signal });
  setTimeout(() => ctl.abort(), 20);
  await assert.rejects(p, kindOf(KINDS.aborted));
});

test("the default instance loads without touching Firebase or Chrome", async () => {
  const mod = await import("../../src/ondevice/index.js");
  assert.equal(typeof mod.generate, "function");
  assert.equal(await mod.availability(), "unavailable");   // Node has no LanguageModel
});

test("generate: ?ondevice=off with a long prompt says unavailable, not too_long", async () => {
  await assert.rejects(make({ search: "?ondevice=off", max: 10 }).od.generate({ prompt: "x".repeat(50) }), kindOf(KINDS.unavailable));
});

test("generate: no new words for stallMs (without blank output) is a timeout, not runaway", async () => {
  const model = { async generateContentStream() {
    async function* stream() { yield { text: () => "Hello" }; await new Promise(r => setTimeout(r, 300)); yield { text: () => " world" }; }
    return { stream: stream(), response: Promise.resolve({ inferenceSource: "on_device" }) }; } };
  await assert.rejects(make({ model, limits: { stallMs: 40 } }).od.generate({ prompt: "q" }), kindOf(KINDS.timeout));
});

test("generate: an abort while availability() is still answering is not lost", async () => {
  const ctl = new AbortController();
  const lm = { async availability() { ctl.abort(); await new Promise(r => setTimeout(r, 10)); return "available"; } };
  const model = fakeModel({ source: "on_device" });
  await assert.rejects(make({ lm, model }).od.generate({ prompt: "q", signal: ctl.signal }), kindOf(KINDS.aborted));
  assert.equal(model.calls.length, 0);
});

test("generate: a queued call that is aborted rejects at once, without waiting for the call ahead", async () => {
  const { od } = make({ model: piecesModel(Array.from({ length: 30 }, () => "word "), { everyMs: 10 }) });
  const ahead = od.generate({ prompt: "a" });
  const ctl = new AbortController();
  const queued = od.generate({ prompt: "b", signal: ctl.signal });
  const t0 = Date.now();
  setTimeout(() => ctl.abort(), 5);
  await assert.rejects(queued, kindOf(KINDS.aborted));
  assert.ok(Date.now() - t0 < 150, `took ${Date.now() - t0} ms`);
  await ahead;
});

test("generate: a call that fails inside Nano doesn't block the next one", async () => {
  let n = 0;
  const bad = fakeModel({ source: "on_device", error: "device_context_too_long", errorAt: "stream", text: "abcdef" });
  const good = fakeModel({ source: "on_device", text: "fine" });
  const model = { generateContentStream: (req) => (n++ === 0 ? bad : good).generateContentStream(req) };
  const { od } = make({ model, limits: { settleMs: 50 } });
  const [a, b] = await Promise.allSettled([od.generate({ prompt: "a" }), od.generate({ prompt: "b" })]);
  assert.equal(a.status, "rejected");
  assert.equal(b.value.text, "fine");
});

test("prepare: an already-aborted signal rejects at once", async () => {
  const ctl = new AbortController();
  ctl.abort();
  let polls = 0;
  const lm = { async availability() { polls++; return "downloading"; } };
  await assert.rejects(make({ lm, model: { async initializeDeviceModel() {} }, limits: { pollMs: 1 } }).od.prepare(null, { signal: ctl.signal }), kindOf(KINDS.aborted));
  assert.equal(polls, 0);
});

test("prepare: the signal stops it while initializeDeviceModel is still downloading", async () => {
  const model = { initializeDeviceModel: () => new Promise(r => setTimeout(r, 1000)) };
  const ctl = new AbortController();
  const t0 = Date.now();
  const p = make({ lm: fakeLM("downloadable"), model }).od.prepare(null, { signal: ctl.signal });
  setTimeout(() => ctl.abort(), 20);
  await assert.rejects(p, kindOf(KINDS.aborted));
  assert.ok(Date.now() - t0 < 500);
});

test("prepare: if the model isn't built yet, the download starts with Chrome's create() inside the click", async () => {
  let created = 0, destroyed = 0;
  const lm = { state: "downloadable", async availability() { return lm.state; },
    async create(opts) { created++; const target = { addEventListener: (t, f) => { if (t === "downloadprogress") { f({ loaded: 0.3 }); f({ loaded: 1 }); } } };
      opts.monitor(target); lm.state = "available"; return { destroy() { destroyed++; } }; } };
  const never = new Promise(() => {});        // the SDK model never finishes building (a chunk failed to load)
  const od = createOnDevice({ languageModel: () => lm, makeModel: () => never, maxInputChars: () => 12000, search: () => "", limits: { pollMs: 1 } });
  const progress = [];
  await od.prepare(p => progress.push(p));
  assert.equal(created, 1);
  assert.equal(destroyed, 1, "the download session is closed again");
  assert.deepEqual(progress, [0.3, 1, 1]);
});
