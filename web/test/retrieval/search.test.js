// Layer 2 (web/src/retrieval/search.js): BM25 keyword search over notes and names. No AI, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSearchIndex, tokenize, stem, DEFAULT_LIMIT, TEXT_CHARS, MAX_WORD } from "../../src/retrieval/search.js";
import { makeToolbox } from "../../src/answerer/tools.js";
import { buildStructureIndex } from "../../src/retrieval/structure.js";
import { makeWalkthroughData } from "../../src/fakes/walkthrough-data.js";
import { fixtureWalkthrough, sampleWalkthrough } from "../helpers.js";

/** A small walkthrough with real-looking notes, in two modules. */
function notesWalkthrough() {
  const parts = {
    api: { module: "api", folders: [{ path: "api", plain: "The HTTP layer." }], files: [
      { path: "api/routes.py", language: "python", lines: 120, plain: "Defines the HTTP routes.", how_it_fits: "", technical: "",
        note: { text: "Ask Priya before changing the rate limiter here.", author: "Priya", at: "2026-11-20" },
        symbols: [
          { name: "handle_query", kind: "function", parent: null, ref: { file: "api/routes.py", start_line: 40, end_line: 80 },
            plain: "Answers a question by retrieving passages and calling the model.", technical: "" },
          { name: "health", kind: "function", parent: null, ref: { file: "api/routes.py", start_line: 90, end_line: 95 },
            plain: "Reports that the server is up.", technical: "" },
        ], imports: [], imported_by: [] },
    ], tour: { kind: "module", module: "api", title: "Tour of api", summary: "", stops: [
      { title: "Where questions arrive", explanation: "Every question enters through handle_query.", technical: "",
        ref: { file: "api/routes.py", start_line: 40, end_line: 80 }, symbol: "handle_query", module: "api",
        note: { text: "The retry wrapper was added after an outage.", author: "Priya" } },
    ] } },
    db: { module: "db", folders: [], files: [
      { path: "db/vector_store.py", language: "python", lines: 200, plain: "Stores embeddings for retrieval.", how_it_fits: "", technical: "",
        symbols: [
          { name: "VectorStore", kind: "class", parent: null, ref: { file: "db/vector_store.py", start_line: 10, end_line: 150 },
            plain: "Keeps chunk embeddings and finds the nearest ones.", technical: "Uses cosine similarity." },
          { name: "search", kind: "method", parent: "VectorStore", ref: { file: "db/vector_store.py", start_line: 60, end_line: 90 },
            plain: "Returns the passages closest to a question embedding.", technical: "" },
        ], imports: [], imported_by: [] },
    ], tour: null },
  };
  const index = {
    repo: "demo", commit: "a".repeat(40),
    overview: { summary: "A research assistant that answers questions over documents.", stack: ["FastAPI", "Chroma"], how_to_run: ["make run"] },
    first_steps: [{ task: "Run the tests", where: "tests/" }],
    glossary: [{ term: "RAG", meaning: "Retrieval-augmented generation: look things up, then answer.", ref: { file: "api/routes.py", start_line: 40, end_line: 80 } }],
    modules: [
      { module: "api", plain: "Serves the HTTP API.", how_it_fits: "Front door.", technical: "" },
      { module: "db", plain: "Persistence for embeddings.", how_it_fits: "", technical: "", note: { text: "Migrating to pgvector next quarter.", author: "Sam" } },
    ],
    flows: [{ kind: "flow", module: null, title: "How a question is answered", summary: "", stops: [
      { title: "Embedding lookup", explanation: "The question embedding is compared with stored chunks.", technical: "",
        ref: { file: "db/vector_store.py", start_line: 60, end_line: 90 }, symbol: "search", module: "db" },
    ] }],
    graph: { nodes: [], edges: [] },
    parts: [{ module: "api", file: "api" }, { module: "db", file: "db" }],
  };
  return makeWalkthroughData(index, async (f) => parts[f], { id: "notes-demo" });
}

test("tokenize splits camelCase, snake_case, paths and keeps the compound", () => {
  const t = tokenize("ExecuteC find_symbol api/routes.py HTTPServer");
  for (const w of ["executec", "execute", "find_symbol", "find", "symbol", "api/routes.py", "routes", "py", "http", "server"]) {
    assert.ok(t.includes(stem(w)), w);
  }
  assert.deepEqual(tokenize("the of and"), []);
  assert.deepEqual(tokenize(""), []);
  assert.deepEqual(tokenize(null), []);
  assert.deepEqual(tokenize("imports importing imported"), ["import", "import", "import"]);
});

test("finds a symbol by a word that is only in its note", async () => {
  const s = await buildSearchIndex(notesWalkthrough());
  const hits = s.search("nearest embeddings");
  assert.equal(hits[0].kind, "symbol");
  assert.equal(hits[0].title, "VectorStore");
  assert.deepEqual(hits[0].ref, { file: "db/vector_store.py", start_line: 10, end_line: 150 });
  assert.equal(hits[0].module, "db");
  assert.equal(s.search("passages closest")[0].title, "VectorStore.search");
});

test("finds symbols by parts of their names", async () => {
  const s = await buildSearchIndex(notesWalkthrough());
  assert.ok(s.search("vector").some(h => h.title === "VectorStore"));
  assert.ok(s.search("handle").some(h => h.title === "handle_query"));
  assert.ok(s.search("handle_query").some(h => h.title === "handle_query"));
});

test("filters by module and by kind", async () => {
  const s = await buildSearchIndex(notesWalkthrough());
  const all = s.search("question", { limit: 50 });
  assert.ok(all.some(h => h.module === "api") && all.some(h => h.module === "db"));
  assert.ok(s.search("question", { module: "db", limit: 50 }).every(h => h.module === "db"));
  assert.ok(s.search("question", { kinds: ["stop"], limit: 50 }).every(h => h.kind === "stop"));
  assert.ok(s.search("question", { kinds: ["symbol", "file"], module: "api" }).every(h => h.module === "api" && ["symbol", "file"].includes(h.kind)));
  assert.deepEqual(s.search("question", { kinds: ["glossary"], module: "db" }), []);
});

test("every kind is indexed: overview, module, folder, file, symbol, stop, glossary, note", async () => {
  const s = await buildSearchIndex(notesWalkthrough());
  const find = (q, kind) => s.search(q, { kinds: [kind], limit: 20 });
  assert.equal(find("research assistant", "overview")[0].id, "overview");
  assert.ok(find("FastAPI", "overview").length);
  assert.ok(find("tests", "overview").length, "first steps are part of the overview");
  assert.equal(find("front door", "module")[0].module, "api");
  assert.equal(find("HTTP layer", "folder")[0].title, "api");
  assert.equal(find("routes", "file")[0].title, "api/routes.py");
  assert.equal(find("server up", "symbol")[0].title, "health");
  assert.equal(find("questions arrive", "stop")[0].ref.start_line, 40);
  assert.equal(find("embedding lookup", "stop")[0].module, "db", "flow stops are indexed with their module");
  assert.ok(find("retrieval augmented", "glossary")[0].ref);
  const notes = find("pgvector rate limiter outage", "note");
  assert.equal(notes.length, 3, "module, file and stop notes");
  assert.ok(notes.some(n => n.ref && n.ref.start_line === 40), "a stop note carries the stop's ref");
});

test("hits have the SearchHit shape, text at most 400 characters", async () => {
  const long = "word ".repeat(300);
  const index = { repo: "x", overview: { summary: long }, modules: [], glossary: [], flows: [], graph: { edges: [] }, parts: [] };
  const s = await buildSearchIndex(makeWalkthroughData(index, async () => ({}), { id: "x" }));
  const [h] = s.search("word");
  assert.deepEqual(Object.keys(h).sort(), ["id", "kind", "module", "ref", "score", "text", "title"]);
  assert.ok(h.text.length <= TEXT_CHARS);
  assert.equal(typeof h.score, "number");
});

test("limit defaults to 8; results are best first; empty or stop-word queries find nothing", async () => {
  const s = await buildSearchIndex(fixtureWalkthrough("cobra"));
  const hits = s.search("command");
  assert.equal(hits.length, DEFAULT_LIMIT);
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i - 1].score >= hits[i].score);
  assert.equal(s.search("command", { limit: 3 }).length, 3);
  assert.deepEqual(s.search(""), []);
  assert.deepEqual(s.search("the and of"), []);
  assert.deepEqual(s.search("zzzqqqxxnotaword"), []);
});

test("a name in the title ranks above the same word in passing", async () => {
  const s = await buildSearchIndex(notesWalkthrough());
  // "health" is the name of api/routes.py#health, and only a passing word in the overview below
  const hits = s.search("question", { limit: 20 });
  assert.ok(hits.length >= 3);
  const data = notesWalkthrough();
  data.index.overview.summary += " It also has a health check.";
  const s2 = await buildSearchIndex(data);
  const h = s2.search("health", { limit: 5 });
  assert.ok(h.length >= 2, "the word is in two documents");
  assert.equal(h[0].title, "health");
});

test("a word repeated in a title counts once", async () => {
  const index = { repo: "x", overview: { summary: "" }, glossary: [], flows: [], graph: { edges: [] },
    modules: [{ module: "completion completion completion", plain: "" }, { module: "completion", plain: "" }], parts: [] };
  const s = await buildSearchIndex(makeWalkthroughData(index, async () => ({}), { id: "x" }));
  const hits = s.search("completion", { kinds: ["module"] });
  assert.equal(hits.length, 2);
  assert.equal(hits[0].score, hits[1].score, "repeating the word in the title earns nothing extra");
});

test("results are copies: changing one doesn't change the index", async () => {
  const s = await buildSearchIndex(notesWalkthrough());
  const [h] = s.search("nearest embeddings");
  h.ref.start_line = 999;
  assert.equal(s.search("nearest embeddings")[0].ref.start_line, 10);
  const saved = s.save();
  saved.terms[0][1][1] = 1e9;
  assert.equal(s.search("nearest embeddings")[0].ref.start_line, 10);
  assert.deepEqual(s.search("question"), (await buildSearchIndex(notesWalkthrough())).search("question"));
});

test("offline reuse: a save is reused for the same notes and gives the same answers", async () => {
  const s = await buildSearchIndex(notesWalkthrough());
  assert.equal(s.reused, false);
  const saved = JSON.parse(JSON.stringify(s.save()));
  const back = await buildSearchIndex(notesWalkthrough(), { saved });
  assert.equal(back.reused, true);
  for (const q of ["nearest embeddings", "question", "rate limiter", "handle_query", "vector"]) {
    assert.deepEqual(back.search(q, { limit: 20 }), s.search(q, { limit: 20 }), q);
  }
  assert.deepEqual(back.search("question", { module: "db" }), s.search("question", { module: "db" }));
});

test("offline reuse: a save from other notes (a creator edit) is not reused", async () => {
  const before = await buildSearchIndex(notesWalkthrough());
  const saved = before.save();
  const edited = notesWalkthrough();
  edited.index.modules[1].note = null;            // the creator deleted the pgvector note and republished
  const after = await buildSearchIndex(edited, { saved });
  assert.equal(after.reused, false);
  assert.deepEqual(after.search("pgvector", { kinds: ["note"] }), []);
  assert.equal(before.search("pgvector", { kinds: ["note"] }).length, 1);
});

test("offline reuse: damaged saves are rebuilt, never trusted and never thrown", async () => {
  const s = await buildSearchIndex(notesWalkthrough());
  const good = s.save();
  const bad = [
    null, {}, 7, { ...good, version: "old" }, { ...good, fingerprint: "x" }, { ...good, lengths: [] },
    { ...good, terms: [1] }, { ...good, terms: [["xx", [999, 1]]] }, { ...good, terms: [["xx", [0, "a"]]] },
    { ...good, terms: [["xx", [0]]] }, { ...good, lengths: good.lengths.map(() => "z") }, { ...good, terms: "nope" },
    { ...good, terms: [["xx", [0, 1]], ["xx", [1, 1]]] },
  ];
  for (const saved of bad) {
    const idx = await buildSearchIndex(notesWalkthrough(), { saved });
    assert.equal(idx.reused, false, JSON.stringify(saved)?.slice(0, 80));
    assert.deepEqual(idx.search("nearest embeddings"), s.search("nearest embeddings"));
  }
});

test("works when the network is gone: building and searching never fetch", async () => {
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async () => { fetched++; throw new TypeError("Failed to fetch"); };
  try {
    const data = await sampleWalkthrough();     // loaded from disk; the fetch stub would catch any network use
    const s = await buildSearchIndex(data);
    assert.ok(s.search("vector store").length > 0);
    assert.equal(fetched, 0);
  } finally { globalThis.fetch = realFetch; }
});

test("a part that fails to load (offline, not saved) loses only that part", async () => {
  const data = notesWalkthrough();
  const part = data.part;
  data.part = (m) => (m === "db" ? Promise.reject(new Error("offline")) : part(m));
  data.allParts = () => Promise.reject(new Error("offline"));
  const s = await buildSearchIndex(data);
  assert.ok(s.search("handle_query").length > 0, "the api part is indexed");
  assert.deepEqual(s.search("nearest embeddings", { kinds: ["symbol"] }), []);
  assert.ok(s.search("pgvector").length > 0, "index-level notes still work");
});

test("bad entries are skipped, not fatal: null stops, folders, files, symbols, notes", async () => {
  const index = { repo: "x", overview: null, glossary: [null, { term: "" }], directories: [null],
    modules: [null, { module: "m", note: "not an object" }],
    flows: [null, { title: "F", stops: [null, { title: "ok stop", explanation: "kept here" }] }],
    graph: { edges: [] }, parts: [{ module: "m", file: "m" }] };
  const part = { module: "m", folders: [null], files: [null, { path: "a.js", symbols: [null, { name: "" }], note: { text: null } }],
                 tour: { title: "T", stops: [null] } };
  const s = await buildSearchIndex(makeWalkthroughData(index, async () => part, { id: "x" }));
  assert.equal(s.search("kept")[0].title, "ok stop");
  assert.ok(s.search("a.js").length > 0);
});

test("stops from tours with the same title are all kept", async () => {
  const data = notesWalkthrough();
  data.index.flows.push({ kind: "flow", title: "How a question is answered", stops: [
    { title: "Second flow stop", explanation: "bravo appears only here", ref: { file: "api/routes.py", start_line: 1, end_line: 2 } }] });
  data.index.flows.push({ kind: "flow", title: "Tour of api", stops: [
    { title: "Flow named like the module tour", explanation: "charlie appears only here" }] });
  const s = await buildSearchIndex(data);
  assert.equal(s.search("bravo").length, 1);
  assert.equal(s.search("charlie").length, 1);
  assert.equal(s.search("questions arrive", { kinds: ["stop"] })[0].ref.start_line, 40);
});

test("readable fields are searchable: directory guide, tour summary, note author, entry files", async () => {
  const data = notesWalkthrough();
  data.index.directories = [{ path: "scripts/", purpose: "One-off quokka migration scripts." }];
  data.index.flows[0].summary = "Follows a question through the zebra pipeline.";
  data.index.modules[0].entry_files = ["api/server_main.py"];
  const s = await buildSearchIndex(data);
  assert.equal(s.search("quokka")[0].kind, "overview");
  assert.equal(s.search("zebra")[0].kind, "stop");
  assert.ok(s.search("Sam", { kinds: ["note"] }).some(h => h.text.includes("pgvector")));
  assert.ok(s.search("Priya", { kinds: ["note"] }).length >= 2);
  assert.equal(s.search("server_main", { kinds: ["module"] })[0].module, "api");
});

test("a stop with an empty module falls back to its tour's module", async () => {
  const data = notesWalkthrough();
  data.index.flows.push({ kind: "flow", module: "db", title: "DB flow", stops: [{ title: "Empty module", explanation: "delta here", module: "" }] });
  const s = await buildSearchIndex(data);
  assert.equal(s.search("delta")[0].module, "db");
  const loose = notesWalkthrough();
  loose.index.flows.push({ kind: "flow", module: null, title: "Loose", stops: [{ title: "Nowhere", explanation: "echo here", module: "" }] });
  assert.equal((await buildSearchIndex(loose)).search("echo")[0].module, null);
});

test("stemming: usual forms of a word meet", () => {
  const groups = [["import", "imports", "imported", "importing"], ["cache", "cached", "caching", "caches"],
    ["parse", "parsed", "parsing", "parses"], ["create", "created", "creates"], ["query", "queries"],
    ["entry", "entries"], ["cookie", "cookies"], ["alias", "aliases"], ["class", "classes"], ["box", "boxes"]];
  for (const g of groups) assert.equal(new Set(g.map(stem)).size, 1, g.join(" "));
  assert.equal(stem("speed"), "speed");
  assert.equal(stem("status"), "status");
  assert.equal(stem("v2"), "v2");
});

test("unicode: marks, composed and decomposed letters, long words", () => {
  assert.ok(tokenize("हिन्दी पाठ").length === 2);
  assert.deepEqual(tokenize("cafe\u0301"), tokenize("café"));
  assert.ok(tokenize("x".repeat(100_000)).every(w => w.length <= MAX_WORD));
});

test("limit accepts a numeric string, like the fake", async () => {
  const s = await buildSearchIndex(fixtureWalkthrough("cobra"));
  assert.equal(s.search("command", { limit: "3" }).length, 3);
});

test("drop-in for the fake in the Layer 3 toolbox", async () => {
  const data = fixtureWalkthrough("cobra");
  const tb = await makeToolbox({ data, structure: await buildStructureIndex(data), search: await buildSearchIndex(data) });
  const out = String(await tb.runTool("search_notes", { query: "completion" }));
  assert.ok(out.length > 0 && !/^Error/i.test(out), out.slice(0, 120));
});

test("the sample: finds files, symbols and stops by their words", async () => {
  const s = await buildSearchIndex(await sampleWalkthrough());
  assert.ok(s.size > 100);
  assert.ok(s.search("vector store", { kinds: ["file"] }).some(h => h.title.endsWith("vector_store.py")));
  assert.ok(s.search("build graph", { kinds: ["symbol"] }).some(h => h.title === "build_graph"));
  assert.ok(s.search("placeholder", { kinds: ["stop"] }).length > 0);
});

test("Django: builds in under 3 s and answers a symbol name in under 100 ms", async () => {
  const data = fixtureWalkthrough("django");
  await data.allParts();
  const t0 = performance.now();
  const s = await buildSearchIndex(data);
  const built = performance.now() - t0;
  assert.ok(built < 3000, `built in ${built.toFixed(0)} ms`);
  const t1 = performance.now();
  const hits = s.search("QuerySet");
  assert.ok(performance.now() - t1 < 100);
  assert.equal(hits[0].title, "QuerySet");
});

test("a term that looks like an object key is just a word, also after a save", async () => {
  const index = { repo: "x", overview: { summary: "constructor toString hasOwnProperty __proto__" }, modules: [], glossary: [], flows: [], graph: { edges: [] }, parts: [] };
  const data = () => makeWalkthroughData(index, async () => ({}), { id: "x" });
  const s = await buildSearchIndex(data());
  assert.equal(s.search("constructor").length, 1);
  const back = await buildSearchIndex(data(), { saved: JSON.parse(JSON.stringify(s.save())) });
  assert.equal(back.reused, true);
  assert.equal(back.search("tostring").length, 1);
  assert.equal(back.search("proto").length, 1);
});
