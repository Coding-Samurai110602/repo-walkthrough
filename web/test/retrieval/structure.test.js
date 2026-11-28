// Layer 1 (web/src/retrieval/structure.js) on the cobra and Django fixtures and the committed sample,
// read from disk with no network. The fake in web/src/fakes/structure.js is the shape reference.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStructureIndex, normPath, MAX_SYMBOL_HITS, MAX_HOPS } from "../../src/retrieval/structure.js";
import { buildStructureIndex as buildFake } from "../../src/fakes/structure.js";
import { makeWalkthroughData } from "../../src/fakes/walkthrough-data.js";
import { fixtureWalkthrough, sampleWalkthrough } from "../helpers.js";

const cobraData = fixtureWalkthrough("cobra");
const cobra = buildStructureIndex(cobraData);
const sorted = (xs) => [...xs].sort();

/** A tiny hand-made walkthrough, for cases the fixtures don't have. */
function tiny(files, edges = []) {
  const byModule = new Map();
  for (const f of files) {
    if (!byModule.has(f.module)) byModule.set(f.module, []);
    byModule.get(f.module).push({ path: f.path, language: "js", lines: f.lines ?? 10, explained: "full",
      symbols: f.symbols || [], imports: f.imports || [], imported_by: f.imported_by || [] });
  }
  const mods = [...byModule.keys()];
  const index = { modules: mods.map(m => ({ module: m })), graph: { nodes: mods.map(id => ({ id })), edges },
                  parts: mods.map(m => ({ module: m, file: m })) };
  return makeWalkthroughData(index, async (m) => ({ module: m, files: byModule.get(m) }), { id: "tiny" });
}
const sym = (name, file, line, extra = {}) => ({ name, kind: "function", parent: null,
  ref: { file, start_line: line, end_line: line + 2 }, plain: "", ...extra });

test("findSymbol: exact name, with the scanner's ref, file and module", async () => {
  const s = await cobra;
  const hits = s.findSymbol("ExecuteC");
  assert.ok(hits.length >= 1);
  const h = hits[0];
  assert.equal(h.name, "ExecuteC");
  assert.equal(h.file, "command.go");
  assert.equal(h.module, "(root)");
  assert.equal(h.parent, "Command");
  assert.equal(h.ref.file, "command.go");
  assert.ok(h.ref.start_line >= 1 && h.ref.end_line >= h.ref.start_line);
  assert.deepEqual(Object.keys(h).sort(), ["file", "kind", "module", "name", "parent", "plain", "ref"]);
});

test("findSymbol: Parent.name, case-insensitive, and how people write names", async () => {
  const s = await cobra;
  const exact = s.findSymbol("ExecuteC")[0];
  for (const q of ["Command.ExecuteC", "executec", "ExecuteC()", "  `ExecuteC`  ", "func ExecuteC", "command.executec"]) {
    const hits = s.findSymbol(q);
    assert.ok(hits.some(h => h.file === exact.file && h.ref.start_line === exact.ref.start_line), q);
  }
  assert.deepEqual(s.findSymbol("NoSuchSymbolAnywhere"), []);
  assert.deepEqual(s.findSymbol(""), []);
  assert.deepEqual(s.findSymbol(null), []);
});

test("findSymbol: exact matches come before case-insensitive ones", async () => {
  const s = await buildStructureIndex(tiny([
    { path: "a.js", module: "m", symbols: [sym("parse", "a.js", 1)] },
    { path: "b.js", module: "m", symbols: [sym("Parse", "b.js", 5)] },
    { path: "c.js", module: "m", symbols: [sym("parse", "c.js", 9, { parent: "Parser" })] },
  ]));
  assert.deepEqual(s.findSymbol("Parse").map(h => h.file), ["b.js", "a.js", "c.js"]);
  assert.deepEqual(s.findSymbol("Parser.parse").map(h => h.file), ["c.js"]);
  assert.deepEqual(s.findSymbol("parse").map(h => h.file), ["a.js", "c.js", "b.js"]);
});

test("findSymbol: file and kind filters, at most 20 hits", async () => {
  const s = await cobra;
  const all = s.findSymbol("string");
  assert.ok(all.length > 1, "cobra has several symbols named string");
  const one = all[1].file;
  assert.ok(s.findSymbol("string", { file: one }).every(h => h.file === one));
  assert.ok(s.findSymbol("string", { file: "./" + one }).length >= 1);
  assert.deepEqual(s.findSymbol("ExecuteC", { kind: "no-such-kind" }), []);
  const many = await buildStructureIndex(tiny(Array.from({ length: 30 }, (_, i) =>
    ({ path: `f${i}.js`, module: "m", symbols: [sym("run", `f${i}.js`, 1)] }))));
  assert.equal(many.findSymbol("run").length, MAX_SYMBOL_HITS);
});

test("importsOf / importersOf agree with the data, take messy paths, and are copies", async () => {
  const s = await cobra;
  const parts = await cobraData.allParts();
  const f = parts.flatMap(p => p.files).find(x => x.imports.length);
  assert.deepEqual(s.importsOf(f.path), f.imports);
  assert.deepEqual(s.importsOf("./" + f.path + "/"), f.imports);
  for (const to of f.imports) assert.ok(s.importersOf(to).includes(f.path));
  const got = s.importsOf(f.path);
  got.push("junk");
  assert.ok(!s.importsOf(f.path).includes("junk"));
  assert.deepEqual(s.importsOf("nope.go"), []);
  assert.deepEqual(s.importersOf("nope.go"), []);
});

test("importersOf is completed from import edges when imported_by is missing", async () => {
  const s = await buildStructureIndex(tiny([
    { path: "a.js", module: "m", imports: ["b.js"] },
    { path: "b.js", module: "m" },
  ]));
  assert.deepEqual(s.importersOf("b.js"), ["a.js"]);
});

test("moduleOf, moduleImports and moduleImporters follow the module graph", async () => {
  const s = await cobra;
  assert.equal(s.moduleOf("command.go"), "(root)");
  assert.equal(s.moduleOf("doc/cmd_test.go"), "doc");
  assert.equal(s.moduleOf("missing.go"), null);
  const edges = cobraData.index.graph.edges;
  for (const e of edges) {
    assert.ok(s.moduleImports(e.from).some(x => x.to === e.to && x.count === e.count));
    assert.ok(s.moduleImporters(e.to).some(x => x.from === e.from && x.count === e.count));
  }
  assert.deepEqual(s.moduleImports("no-module"), []);
  const out = s.moduleImports(edges[0].from);
  out[0].count = -1;
  assert.notEqual(s.moduleImports(edges[0].from)[0].count, -1);
});

test("moduleImports is sorted by count, most first", async () => {
  const s = await buildStructureIndex(tiny([{ path: "a.js", module: "a" }, { path: "b.js", module: "b" }, { path: "c.js", module: "c" }],
    [{ from: "a", to: "b", count: 1 }, { from: "a", to: "c", count: 5 }]));
  assert.deepEqual(s.moduleImports("a"), [{ to: "c", count: 5 }, { to: "b", count: 1 }]);
  assert.deepEqual(s.moduleImporters("c"), [{ from: "a", count: 5 }]);
});

test("importPath: shortest chain with both ends, null when there is none", async () => {
  const s = await cobra;
  const chain = s.importPath("doc/cmd_test.go", "command.go");
  assert.deepEqual(chain, ["doc/cmd_test.go", "command.go"]);
  assert.equal(s.importPath("command.go", "doc/cmd_test.go"), null);   // nothing in (root) imports doc
  assert.deepEqual(s.importPath("command.go", "command.go"), ["command.go"]);
  assert.equal(s.importPath("missing.go", "command.go"), null);
  assert.deepEqual(s.importPath("doc", "(root)", "module"), ["doc", "(root)"]);
  assert.equal(s.importPath("(root)", "doc", "module"), null);
  assert.equal(s.importPath("doc", "no-module", "module"), null);
});

test("importPath: picks the shortest route and stops at 12 hops", async () => {
  const chainFiles = Array.from({ length: 15 }, (_, i) => ({ path: `n${i}.js`, module: "m", imports: i < 14 ? [`n${i + 1}.js`] : [] }));
  chainFiles[0].imports.push("n2.js");   // shortcut n0 → n2
  const s = await buildStructureIndex(tiny(chainFiles));
  assert.deepEqual(s.importPath("n0.js", "n3.js"), ["n0.js", "n2.js", "n3.js"]);
  const far = s.importPath("n0.js", "n13.js");
  assert.equal(far.length - 1, MAX_HOPS);          // 12 hops thanks to the shortcut: allowed
  assert.equal(s.importPath("n0.js", "n14.js"), null);   // 13 hops: over the limit
});

test("importPath handles import cycles", async () => {
  const s = await buildStructureIndex(tiny([
    { path: "a.js", module: "m", imports: ["b.js"] }, { path: "b.js", module: "m", imports: ["a.js"] }, { path: "c.js", module: "m" },
  ]));
  assert.deepEqual(s.importPath("b.js", "a.js"), ["b.js", "a.js"]);
  assert.equal(s.importPath("a.js", "c.js"), null);
});

test("fileFacts: the file's facts, symbols as SymbolHits, null for unknown files", async () => {
  const s = await cobra;
  const ff = s.fileFacts("command.go");
  assert.equal(ff.path, "command.go");
  assert.equal(ff.module, "(root)");
  assert.equal(ff.language, "go");
  assert.ok(ff.lines > 1000);
  assert.ok(ff.symbols.some(h => h.name === "ExecuteC" && h.file === "command.go"));
  assert.deepEqual(sorted(ff.imported_by), sorted(s.importersOf("command.go")));
  assert.deepEqual(ff.imports, s.importsOf("command.go"));
  assert.equal(s.fileFacts("nope.go"), null);
  assert.equal(s.fileFacts("./command.go").path, "command.go");
});

test("agrees with the fake on cobra (the shape reference)", async () => {
  const s = await cobra;
  const f = await buildFake(cobraData);
  const parts = await cobraData.allParts();
  for (const file of parts.flatMap(p => p.files).slice(0, 25)) {
    assert.deepEqual(sorted(s.importsOf(file.path)), sorted(f.importsOf(file.path)), file.path);
    assert.deepEqual(sorted(s.importersOf(file.path)), sorted(f.importersOf(file.path)), file.path);
    assert.equal(s.moduleOf(file.path), f.moduleOf(file.path));
    for (const sy of file.symbols.slice(0, 3)) {
      const mine = s.findSymbol(sy.name).map(h => `${h.file}:${h.ref.start_line}`);
      const theirs = f.findSymbol(sy.name).map(h => `${h.file}:${h.ref.start_line}`);
      assert.deepEqual(sorted(mine), sorted(theirs), sy.name);
    }
  }
  assert.deepEqual(s.importPath("doc/cmd_test.go", "command.go"), f.importPath("doc/cmd_test.go", "command.go"));
});

test("Django (5,650 files) builds in under 2 s and answers", async () => {
  const data = fixtureWalkthrough("django");
  await data.allParts();                // loading the fixture isn't Layer 1's time
  const t0 = performance.now();
  const s = await buildStructureIndex(data);
  const ms = performance.now() - t0;
  assert.ok(ms < 2000, `built in ${ms.toFixed(0)} ms`);
  assert.ok(s.findSymbol("QuerySet").some(h => h.file === "django/db/models/query.py"));
  assert.equal(s.moduleOf("django/db/models/query.py") !== null, true);
  const imp = s.importsOf("django/db/models/query.py");
  assert.ok(imp.length > 0);
  assert.ok(s.importersOf(imp[0]).includes("django/db/models/query.py"));
  const chain = s.importPath("django/db/models/query.py", imp[0]);
  assert.deepEqual(chain, ["django/db/models/query.py", imp[0]]);
  const mod = s.moduleOf("django/db/models/query.py");
  assert.ok(Array.isArray(s.moduleImports(mod)) && Array.isArray(s.moduleImporters(mod)));
  assert.equal(s.fileFacts("django/db/models/query.py").language, "python");
});

test("the committed sample builds, with notes on symbols", async () => {
  const data = await sampleWalkthrough();
  const s = await buildStructureIndex(data);
  const withPlain = [];
  for (const p of await data.allParts()) for (const f of p.files) for (const sy of f.symbols) if (sy.plain) withPlain.push([f.path, sy]);
  assert.ok(withPlain.length > 0, "the sample has symbol notes");
  for (const [path, sy] of withPlain) assert.ok(s.findSymbol(sy.name, { file: path }).some(h => h.plain === sy.plain), sy.name);
});

test("module methods on the sample's graph: every edge, and multi-hop module chains", async () => {
  const data = await sampleWalkthrough();
  const s = await buildStructureIndex(data);
  const edges = data.index.graph.edges.filter(e => e.from !== e.to);
  assert.ok(edges.length >= 10, "the sample has a real module graph");
  const out = new Map();
  for (const e of edges) {
    assert.ok(s.moduleImports(e.from).some(x => x.to === e.to && x.count === e.count));
    assert.ok(s.moduleImporters(e.to).some(x => x.from === e.from && x.count === e.count));
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e.to);
  }
  for (const [m, list] of out) {
    const counts = s.moduleImports(m).map(x => x.count);
    assert.deepEqual(counts, [...counts].sort((a, b) => b - a), m);
    assert.equal(s.moduleImports(m).length, new Set(list).size);
  }
  // every chain importPath returns at module level walks real edges, ends included, and is shortest
  const ids = [...new Set(edges.flatMap(e => [e.from, e.to]))];
  let multi = 0;
  for (const a of ids) for (const b of ids) {
    const chain = s.importPath(a, b, "module");
    if (!chain) continue;
    assert.equal(chain[0], a); assert.equal(chain.at(-1), b);
    for (let i = 0; i + 1 < chain.length; i++) assert.ok(out.get(chain[i])?.includes(chain[i + 1]), chain.join(" > "));
    if (chain.length > 2) { multi++; assert.ok(!out.get(a)?.includes(b), "a direct edge would be shorter"); }
  }
  assert.ok(multi > 0, "at least one multi-hop module chain");
});

test("module-level importPath: cycles, null, and the 12-hop cap", async () => {
  const n = 15;
  const files = Array.from({ length: n }, (_, i) => ({ path: `m${i}/x.js`, module: `m${i}` }));
  const edges = Array.from({ length: n - 1 }, (_, i) => ({ from: `m${i}`, to: `m${i + 1}`, count: 1 }));
  edges.push({ from: "m1", to: "m0", count: 1 });           // a cycle
  const s = await buildStructureIndex(tiny(files, edges));
  assert.deepEqual(s.importPath("m1", "m0", "module"), ["m1", "m0"]);
  assert.equal(s.importPath("m0", "m12", "module").length - 1, 12);
  assert.equal(s.importPath("m0", "m13", "module"), null);  // 13 hops
  assert.equal(s.importPath("m5", "m2", "module"), null);   // edges only go forward from m2
});

test("every symbol in cobra and cJSON is found by its own name, however odd the name", async () => {
  for (const name of ["cobra", "cJSON"]) {
    const data = fixtureWalkthrough(name);
    const s = await buildStructureIndex(data);
    let n = 0;
    for (const p of await data.allParts()) for (const f of p.files) for (const sy of f.symbols) {
      const hits = s.findSymbol(sy.name, { file: f.path });
      if (hits.length === MAX_SYMBOL_HITS) continue;   // a name used 20+ times in one file: capped by design
      assert.ok(hits.some(h => h.ref.start_line === sy.ref.start_line && h.name === sy.name), `${name}: ${f.path} ${JSON.stringify(sy.name)}`);
      n++;
    }
    assert.ok(n > 100, `${name} has symbols`);
  }
});

test("findSymbol: Parent.name beats a case-insensitive match; top-level beats methods in a tier", async () => {
  const s = await buildStructureIndex(tiny([
    { path: "a.js", module: "m", symbols: [sym("Parse", "a.js", 1, { parent: "parser" })] },
    { path: "b.js", module: "m", symbols: [sym("parse", "b.js", 1, { parent: "Parser" })] },
    { path: "c.js", module: "m", symbols: [sym("run", "c.js", 1, { parent: "Job" })] },
    { path: "d.js", module: "m", symbols: [sym("run", "d.js", 1)] },
  ]));
  assert.deepEqual(s.findSymbol("Parser.parse").map(h => h.file), ["b.js", "a.js"]);
  assert.deepEqual(s.findSymbol("run").map(h => h.file), ["d.js", "c.js"]);
});

test("findSymbol: a package-qualified name falls back to the last part", async () => {
  const s = await cobra;
  assert.ok(s.findSymbol("cobra.ExecuteC").some(h => h.name === "ExecuteC"));
  const dj = await buildStructureIndex(fixtureWalkthrough("django"));
  assert.ok(dj.findSymbol("models.QuerySet").some(h => h.file === "django/db/models/query.py"));
});

test("a symbol without a ref keeps ref null, never a made-up line", async () => {
  const s = await buildStructureIndex(tiny([{ path: "a.js", module: "m", symbols: [{ name: "lost", kind: "function", parent: null }] }]));
  assert.equal(s.findSymbol("lost")[0].ref, null);
  assert.equal(s.fileFacts("a.js").symbols[0].ref, null);
});

test("a path listed in two parts keeps the last copy", async () => {
  const s = await buildStructureIndex(tiny([
    { path: "dup.js", module: "first", symbols: [sym("one", "dup.js", 1)] },
    { path: "dup.js", module: "second", symbols: [sym("two", "dup.js", 1)] },
  ]));
  assert.equal(s.moduleOf("dup.js"), "second");
  assert.deepEqual(s.findSymbol("one"), []);
  assert.equal(s.findSymbol("two")[0].module, "second");
});

test("Django: multi-hop file chains and no chain", async () => {
  const data = fixtureWalkthrough("django");
  const s = await buildStructureIndex(data);
  const parts = await data.allParts();
  const paths = parts.flatMap(p => p.files.map(f => f.path));
  let multi = null;
  for (const a of paths.slice(0, 400)) {
    for (const mid of s.importsOf(a)) for (const b of s.importsOf(mid)) {
      if (b !== a && !s.importsOf(a).includes(b)) { multi = [a, b]; break; }
    }
    if (multi) break;
  }
  assert.ok(multi, "found a two-hop pair");
  const chain = s.importPath(...multi);
  assert.equal(chain.length, 3);
  assert.ok(s.importsOf(chain[0]).includes(chain[1]) && s.importsOf(chain[1]).includes(chain[2]));
  const leaf = paths.find(p => s.importsOf(p).length === 0 && s.importersOf(p).length > 0);
  assert.equal(s.importPath(leaf, s.importersOf(leaf)[0]), null);
});

test("normPath matches checkCitation's rules", () => {
  assert.equal(normPath("./a/b.go"), "a/b.go");
  assert.equal(normPath("/a/b.go/"), "a/b.go");
  assert.equal(normPath("././a.go"), "a.go");
  assert.equal(normPath("  a.go "), "a.go");
  assert.equal(normPath(null), "");
});
