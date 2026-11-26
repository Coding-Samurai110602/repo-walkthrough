// The fakes must behave like the interfaces in SPEC.md "Interfaces (A3)", because both halves of
// the team build against them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixtureMap, fixtureWalkthrough, sampleWalkthrough } from "./helpers.js";
import { buildStructureIndex } from "../src/fakes/structure.js";
import { buildSearchIndex } from "../src/fakes/search.js";
import { answerWithTools, configureFakeAnswerer } from "../src/fakes/answerer.js";
import { getLocation, onLocation, setFakeLocation } from "../src/fakes/location.js";
import { fakesRequested } from "../src/fakes/use.js";
import { AnswerError } from "../src/ai/errors.js";
import { checkCitation } from "../src/ai/grounding.js";

const FIXTURES = ["cobra", "django", "research-assistant-rag", "taxonomy", "libuv"];

for (const name of FIXTURES) {
  test(`walkthroughFromMap(${name}) keeps every file, symbol and edge of the map`, async () => {
    const map = fixtureMap(name);
    const data = fixtureWalkthrough(name);
    const parts = await data.allParts();
    const files = parts.flatMap(p => p.files);
    assert.equal(files.length, Object.keys(map.files).length);
    assert.equal(parts.length, Object.keys(map.modules).length);
    assert.equal(data.index.parts.length, parts.length);
    const symbols = files.reduce((n, f) => n + f.symbols.length, 0);
    const mapSymbols = Object.values(map.files).reduce((n, f) => n + f.symbols.length, 0);
    assert.equal(symbols, mapSymbols, "A3 rule: every scanner symbol for every file");
    for (const f of files) {
      assert.deepEqual(f.imports, map.files[f.path].imports_internal);
      for (const s of f.symbols) assert.ok(s.ref.start_line >= 1 && s.ref.end_line >= s.ref.start_line);
    }
    const crossEdges = map.edges.filter(e => map.files[e.from].module !== map.files[e.to].module).length;
    assert.equal(data.index.graph.edges.reduce((n, e) => n + e.count, 0), crossEdges);
    assert.ok(data.index.commit.length >= 40);
    for (const p of parts) for (const st of p.tour?.stops || [])
      assert.equal((await checkCitation(st.ref, data)).verified, true, `tour stop ref ${st.ref.file}:${st.ref.start_line}`);
  });
}

test("the sample loads with its 14 modules and lazily cached parts", async () => {
  const data = await sampleWalkthrough();
  assert.equal(data.id, "sample");
  assert.equal(data.index.modules.length, 14);
  const a = await data.part(data.index.parts[0].module);
  assert.equal(a, await data.part(data.index.parts[0].module), "parts are cached");
  await assert.rejects(data.part("no/such/module"));
  assert.equal(await data.fileText("README.md"), null, "no network unless asked");
});

test("fake Layer 1 answers every method on cobra", async () => {
  const s = await buildStructureIndex(fixtureWalkthrough("cobra"));
  const hits = s.findSymbol("Command");
  assert.ok(hits.length >= 1 && hits[0].name === "Command" && hits[0].file === "command.go");
  assert.equal(s.findSymbol("command")[0].name, "Command", "case-insensitive tier");
  assert.equal(s.moduleOf("command.go"), "(root)");
  assert.ok(s.importersOf("command.go").length > 0);
  const from = s.importersOf("command.go")[0];
  assert.deepEqual(s.importPath(from, "command.go"), [from, "command.go"]);
  assert.equal(s.importPath("command.go", "no/such.go"), null);
  assert.equal(s.importPath("no/such.go", "no/such.go"), null, "unknown start");
  assert.deepEqual(s.importPath("doc", "(root)", "module"), ["doc", "(root)"]);
  assert.ok(s.findSymbol("Nope.Command").length === 0, "a dotted name keeps its parent in every tier");
  assert.ok(s.moduleImports("doc").some(e => e.to === "(root)"));
  assert.ok(s.moduleImporters("(root)").some(e => e.from === "doc"));
  const facts = s.fileFacts("command.go");
  assert.equal(facts.path, "command.go");
  assert.ok(facts.symbols.length > 10);
  assert.equal(s.fileFacts("missing.go"), null);
});

test("fake Layer 2 finds by note text, filters by module and kind", async () => {
  const data = await sampleWalkthrough();
  const search = await buildSearchIndex(data);
  const hits = search.search("placeholder sample", { limit: 5 });
  assert.ok(hits.length > 0 && hits.length <= 5);
  for (const h of hits) assert.ok(h.text.length <= 400);
  const files = search.search("test api", { kinds: ["file"] });
  assert.ok(files.every(h => h.kind === "file"));
  const mod = data.index.modules[0].module;
  assert.ok(search.search("placeholder", { module: mod }).every(h => h.module === mod));
  assert.deepEqual(search.search(""), []);
});

test("fake answerer cites real lines, and fails on request", async () => {
  const data = await sampleWalkthrough();
  configureFakeAnswerer({ delayMs: 5, fail: null });
  const loc = { ...getLocation(), file: "tests/test_api.py" };
  const a = await answerWithTools("what does this test?", loc, { data });
  assert.equal(a.source, "in_cloud");
  assert.equal(a.citations[0].file, "tests/test_api.py");
  assert.equal((await checkCitation(a.citations[0], data)).verified, true);
  configureFakeAnswerer({ fail: "daily_quota" });
  await assert.rejects(answerWithTools("x", loc, { data }), e => e instanceof AnswerError && e.kind === "daily_quota");
  configureFakeAnswerer({ fail: null, delayMs: 200 });
  const ac = new AbortController();
  const p = answerWithTools("x", loc, { data, signal: ac.signal });
  ac.abort();
  await assert.rejects(p, e => e instanceof AnswerError && e.kind === "aborted");
  const done = new AbortController(); done.abort();
  await assert.rejects(answerWithTools("x", loc, { data, signal: done.signal }), e => e.kind === "aborted");
  configureFakeAnswerer({ delayMs: 800 });
});

test("fake location notifies and resets", () => {
  const seen = [];
  const off = onLocation(l => seen.push(l.view));
  setFakeLocation({ view: "file", file: "a.py", visible: { start: 1, end: 9 } });
  assert.equal(getLocation().file, "a.py");
  setFakeLocation({ reset: true });
  assert.equal(getLocation().file, null);
  off();
  setFakeLocation({ view: "tour" });
  assert.deepEqual(seen, ["map", "file", "map"]);
  setFakeLocation({ reset: true });
});

test("the fake switch is off outside Vite dev", () => {
  assert.equal(fakesRequested("?fake=data,location").size, 0);
});
