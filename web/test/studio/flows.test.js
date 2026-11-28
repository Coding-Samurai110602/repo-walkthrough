// The flows phase (Issue 25 item 4): tools, plan filtering, de-duplication, refs by code, checks,
// the one retry, the quota pause. Scripted fake models only; no real AI calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixtureMap } from "../helpers.js";
import { flowCandidates, MAX_FLOW_CANDIDATES } from "../../src/studio/flows.js";
import { makeTracerTools, keepPlanned, jaccard, MAX_FLOWS, MAX_TOOL_ROUNDS, READ_MAX_LINES, TRACER_TOOLS } from "../../src/studio/flows.js";
import { generate } from "../../src/studio/generate.js";
import { makeFakeError } from "../../src/fakes/models.js";

const file = (path, module, extra = {}) => ({ path, language: "go", kind: "code", lines: 30, sha: path, module, folder: path.includes("/") ? path.split("/")[0] : "",
  explain: "full", skip_reason: null, symbols: [], imports: [], imports_internal: [], imported_by: [], unresolved: [], entry: false, ...extra });
function miniMap() {
  return {
    version: 2, root_name: "mini", source: "fixture/mini", commit: "0".repeat(40),
    files: {
      "main.go": file("main.go", "(root)", { entry: true, imports_internal: ["cmd/run.go"],
        symbols: [{ name: "main", kind: "function", line: 3, end_line: 9, parent: null, exact: true }] }),
      "cmd/run.go": file("cmd/run.go", "cmd", { imported_by: ["main.go"],
        symbols: [{ name: "Run", kind: "function", line: 5, end_line: 20, parent: null, exact: true }] }),
      "go.sum": file("go.sum", "(root)", { kind: "config", explain: "skip", skip_reason: "lock file" }),
    },
    folders: {
      "": { path: "", parent: null, depth: 0, module: "(root)", files: ["main.go", "go.sum"], subfolders: ["cmd"] },
      cmd: { path: "cmd", parent: "", depth: 1, module: "cmd", files: ["cmd/run.go"], subfolders: [] },
    },
    modules: {
      "(root)": { id: "(root)", files: ["go.sum", "main.go"], folders: [""], entry_files: ["main.go"], code_lines: 30, depends_on: ["cmd"], tour_order: ["main.go", "go.sum"] },
      cmd: { id: "cmd", files: ["cmd/run.go"], folders: ["cmd"], entry_files: [], code_lines: 30, depends_on: [], tour_order: ["cmd/run.go"] },
    },
    edges: [{ from: "main.go", to: "cmd/run.go" }],
    entry_points: ["main.go"], readme: "", tree: "", skipped_secrets: [], skipped_binary: [], skipped_links: [], resolvers: [], import_audit: {},
  };
}
const codeFiles = new Map([
  ["main.go", Array.from({ length: 30 }, (_, i) => (i === 4 ? "  cmd.Run(os.Args)" : `// main line ${i + 1}`)).join("\n") + "\n"],
  ["cmd/run.go", Array.from({ length: 30 }, (_, i) => (i === 4 ? "func Run(args []string) error {" : `// run line ${i + 1}`)).join("\n") + "\n"],
  ["go.sum", "x\n"],
]);

test("tracer tools: read, search and describe the in-memory repo; never throw", () => {
  const t = makeTracerTools(miniMap(), codeFiles);
  assert.equal(t.run("list_dir", {}), "cmd/\ngo.sum\nmain.go");
  assert.match(t.run("read_file", { path: "cmd/run.go", start_line: 5, end_line: 6 }), /^ {4}5 {2}func Run\(args \[\]string\) error \{\n {4}6 {2}\/\/ run line 6$/);
  assert.match(t.run("read_file", { path: "main.go" }), /30 {2}\/\/ main line 30$/);
  assert.match(t.run("read_file", { path: ".env" }), /^Error: .* not a file in the repo map/);
  assert.match(t.run("read_file", { path: "main.go", start_line: 99 }), /past the end/);
  assert.equal(t.run("grep", { text: "Run(" }), "main.go:5: cmd.Run(os.Args)\ncmd/run.go:5: func Run(args []string) error {");
  assert.match(t.run("grep", { text: "(.*)*$" }), /^No file/, "the text is literal, never a regex");
  assert.match(t.run("grep", { text: "Run(", path_prefix: "cmd" }), /^cmd\/run\.go:5/);
  assert.match(t.run("file_info", { path: "cmd/run.go" }), /module cmd\][\s\S]*imported by: main\.go[\s\S]*function Run \(lines 5-20\)/);
  assert.match(t.run("file_info", { path: "cmd/run.go" }), /^You already called file_info/, "repeat guard");
  assert.match(t.run("rm", { path: "/" }), /^Error: there is no tool/);
  assert.match(t.run("read_file", null), /^Error/);
  const names = TRACER_TOOLS[0].functionDeclarations.map(d => d.name);
  assert.deepEqual(names, ["list_dir", "read_file", "grep", "file_info"]);
});

test("read_file stops at READ_MAX_LINES and says where to continue", () => {
  const long = new Map([["big.go", Array.from({ length: 450 }, (_, i) => `l${i + 1}`).join("\n")]]);
  const map = { files: { "big.go": file("big.go", "(root)", { lines: 450 }) } };
  const out = makeTracerTools(map, long).run("read_file", { path: "big.go" });
  assert.equal(out.split("\n").length, READ_MAX_LINES + 1);
  assert.match(out, /ask for 201-450 next/);
});

test("keepPlanned: entry file must be in the map, titles unique, at most MAX_FLOWS", () => {
  const map = miniMap();
  const planned = [
    { title: "How does a command run?", entry_file: "main.go" },
    { title: "How does a command run?", entry_file: "cmd/run.go" },
    { title: "Made up", entry_file: "nowhere.go" },
    ...Array.from({ length: 10 }, (_, i) => ({ title: `Flow ${i}`, entry_file: "./cmd/run.go" })),
  ];
  const { flows, notes } = keepPlanned(map, planned);
  assert.equal(flows.length, MAX_FLOWS);
  assert.deepEqual(flows[0], { title: "How does a command run?", entry: "main.go" });
  assert.equal(flows[1].entry, "cmd/run.go");
  assert.deepEqual(notes, ["1 left out: entry file not in the repo", "1 left out: title missing or repeated", "3 over the cap of 8 left out"]);
  assert.equal(jaccard(new Set(["a", "b"]), new Set(["b", "c"])), 1 / 3);
  assert.equal(jaccard(new Set(), new Set()), 0);
});

// ---------------------------------------------------------------- end to end through generate()

const textOf = (req) => (req.contents || []).map(c => (c.parts || []).map(p => p.text || "").join("")).join("\n");
const reply = (parts) => ({ response: { candidates: [{ content: { role: "model", parts } }], inferenceSource: "in_cloud",
  text: () => parts.map(p => p.text || "").join(""), usageMetadata: {} } });
const json = (o) => reply([{ text: JSON.stringify(o) }]);
const universal = { plain: "About it.", how_it_fits: "x", technical: "x", symbols: [], gotchas: [], stops: [],
  overview: { summary: "s", stack: [], how_to_run: [] }, glossary: [], first_steps: [] };

function scripted({ plan, drafts, verdict = () => true, tracerError = null }) {
  const log = { tracerRounds: 0, tools: [], checks: 0, draftCalls: 0, fixes: 0 };
  return {
    log,
    model: "fake-studio",
    async generateContent(req) {
      const t = textOf(req);
      if (req.tools) {   // a tracer round
        if (tracerError) throw tracerError;
        log.tracerRounds++;
        if (/failed a check/.test(t)) log.fixes++;
        assert.equal(req.tools, TRACER_TOOLS);
        assert.match(String(req.systemInstruction), /You trace one path/);
        const answered = req.contents.filter(c => c.role === "user" && c.parts.some(p => p.functionResponse));
        if (!answered.length) return reply([{ functionCall: { name: "read_file", args: { path: "cmd/run.go", start_line: 1, end_line: 20 } } }]);
        log.tools.push(answered.at(-1).parts[0].functionResponse.response.result.slice(0, 40));
        return reply([{ text: `trace for: ${/Question: (.*)/.exec(t)[1]}` }]);
      }
      if (t.startsWith("Here is the map of a repository")) return json(plan);
      if (t.startsWith("Turn this trace")) { log.draftCalls++; return json(drafts(/tour "(.*)"/.exec(t)[1], log)); }
      if (t.startsWith("A walkthrough of a codebase makes this claim")) { log.checks++; return json({ reasoning: "r", supported: verdict(t, log) }); }
      return json(universal);
    },
  };
}
const settings = (k) => ({ studio_rpm: 10_000, studio_concurrency: 4 })[k];
const stop = (o) => ({ title: "t", explanation: "e", technical: "x", symbol: "", start_line: 1, end_line: 5, ...o });

test("generate(): flows are planned, traced with tools, refs filled by code, duplicates dropped", async () => {
  const fake = scripted({
    plan: { reasoning: "r", flows: [
      { title: "How does a command run?", entry_file: "main.go" },
      { title: "What happens to the args?", entry_file: "main.go" },   // same stop files: a duplicate
      { title: "Invented", entry_file: "nope.go" },
    ] },
    drafts: () => ({ summary: "From main to Run.", stops: [
      stop({ file: "main.go", symbol: "main", start_line: 99, end_line: 120 }),   // symbol wins over bad lines
      stop({ file: "cmd/run.go", symbol: "NotInMap", start_line: 5, end_line: 9 }),   // tracer's own lines, checked
      stop({ file: "missing.go", symbol: "x" }),                                       // no such file: dropped
    ] }),
  });
  const { index } = await generate(miniMap(), { model: fake, codeFiles, setting: settings });
  assert.equal(index.flows.length, 1);
  const f = index.flows[0];
  assert.equal(f.kind, "flow");
  assert.equal(f.title, "How does a command run?");
  assert.equal(f.summary, "From main to Run.");
  assert.deepEqual(f.stops.map(s => s.ref), [{ file: "main.go", start_line: 3, end_line: 9 }, { file: "cmd/run.go", start_line: 5, end_line: 9 }]);
  assert.deepEqual(f.stops.map(s => [s.symbol, s.module, s.check]), [["main", "(root)", "passed"], [null, "cmd", "passed"]]);
  assert.equal(index.stats.flows, 1);
  assert.ok(fake.log.tools.every(r => r.startsWith("    1  // run line 1")), "the tool result went back to the model");
  assert.ok(index.unsupported.some(u => /^Flows: 1 left out: entry file not in the repo/.test(u)));
  assert.ok(index.unsupported.some(u => /^Flow 'How does a command run\?', stop 3 \(missing\.go.*dropped, missing\.go is not a file/.test(u)));
  assert.ok(!index.unsupported.some(u => /What happens to the args/.test(u)), "a duplicate is not an unsupported claim");
});

test("generate(): a failed stop gets one retry; still failed stays amber and is listed", async () => {
  const fake = scripted({
    plan: { reasoning: "r", flows: [{ title: "How does a command run?", entry_file: "main.go" }] },
    drafts: (_, log) => ({ summary: `draft ${log.draftCalls}`, stops: [stop({ file: "cmd/run.go", symbol: "Run" })] }),
    verdict: () => false,
  });
  const { index } = await generate(miniMap(), { model: fake, codeFiles, setting: settings });
  assert.equal(fake.log.fixes >= 1, true, "the retry tracer was told which stops failed");
  assert.equal(fake.log.draftCalls, 2);
  const f = index.flows[0];
  assert.equal(f.summary, "draft 2", "the retried draft replaces the first");
  assert.equal(f.stops[0].check, "failed");
  assert.ok(f.stops[0].check_reason);
  assert.ok(index.unsupported.some(u => /^Flow 'How does a command run\?', stop 1/.test(u)));
  assert.ok(index.stats.unsupported_stops >= 1);
});

test("generate(): a plan with no flows, or a failed plan, leaves index.flows empty and the run finishes", async () => {
  const none = scripted({ plan: { reasoning: "single path inside one module", flows: [] }, drafts: () => ({}) });
  const r1 = await generate(miniMap(), { model: none, codeFiles, setting: settings });
  assert.deepEqual(r1.index.flows, []);
  assert.equal(none.log.tracerRounds, 0);
  const bad = scripted({ plan: { reasoning: "missing the list" }, drafts: () => ({}) });
  const r2 = await generate(miniMap(), { model: bad, codeFiles, setting: settings });
  assert.deepEqual(r2.index.flows, []);
  assert.ok(r2.index.unsupported.some(u => /^Flows: skipped, planning failed/.test(u)));
  const off = scripted({ plan: { reasoning: "r", flows: [{ title: "x", entry_file: "main.go" }] }, drafts: () => ({}) });
  await generate(miniMap(), { model: off, codeFiles, setting: settings, flows: false });
  assert.equal(off.log.tracerRounds, 0, "flows: false skips the phase");
});

test("generate(): a daily-quota error in a tracer pauses the run instead of dropping the flow", async () => {
  const fake = scripted({ plan: { reasoning: "r", flows: [{ title: "How does a command run?", entry_file: "main.go" }] },
                          drafts: () => ({}), tracerError: makeFakeError("daily_quota") });
  let paused = null;
  const run = generate(miniMap(), { model: fake, codeFiles, setting: settings, onQuotaPause: (e, evt) => { paused = evt; } });
  await assert.rejects(run, e => e?.quotaStorm === true || /quota|429|RESOURCE_EXHAUSTED/i.test(String(e?.message)) || paused !== null);
  assert.ok(paused, "run_paused was reported");
  assert.equal(paused.reason, "daily_quota");
});

test("a tracer that never stops calling tools gets one tool-free write-up at the step limit", async () => {
  let rounds = 0, writeups = 0;
  const model = {
    model: "fake",
    async generateContent(req) {
      const t = textOf(req);
      if (req.tools) { rounds++; return reply([{ functionCall: { name: "grep", args: { text: `x${rounds}` } } }]); }
      if (t.startsWith("You have used all the steps")) { writeups++; assert.match(t, /\[you called\] grep/); return reply([{ text: "partial trace" }]); }
      if (t.startsWith("Here is the map")) return json({ reasoning: "r", flows: [{ title: "Loop?", entry_file: "main.go" }] });
      if (t.startsWith("Turn this trace")) return json({ summary: "s", stops: [stop({ file: "main.go", symbol: "main" })] });
      if (t.startsWith("A walkthrough")) return json({ reasoning: "r", supported: true });
      return json(universal);
    },
  };
  const { index } = await generate(miniMap(), { model, codeFiles, setting: settings });
  assert.equal(rounds, MAX_TOOL_ROUNDS);
  assert.equal(writeups, 1);
  assert.equal(index.flows.length, 1);
});

test("a model-chosen path that names an Object.prototype key is never a file", async () => {
  const map = miniMap();
  assert.deepEqual(keepPlanned(map, [{ title: "x", entry_file: "constructor" }, { title: "y", entry_file: "__proto__" }]).flows, []);
  const t = makeTracerTools(map, codeFiles);
  assert.match(t.run("file_info", { path: "constructor" }), /^Error: .* not in the repo map/);
  assert.match(t.run("read_file", { path: "toString" }), /^Error: .* not a file in the repo map/);
  const fake = scripted({
    plan: { reasoning: "r", flows: [{ title: "How does a command run?", entry_file: "main.go" }] },
    drafts: () => ({ summary: "s", stops: [stop({ file: "main.go", symbol: "main" }), stop({ file: "constructor", symbol: "", start_line: 1, end_line: 2 })] }),
  });
  const { index } = await generate(map, { model: fake, codeFiles, setting: settings });
  assert.deepEqual(index.flows[0].stops.map(s => s.ref.file), ["main.go"], "the fake path is dropped, not kept as a failed stop");
  assert.ok(index.unsupported.some(u => /stop 2 \(constructor:1-2\): dropped/.test(u)));
});

test("a retry that fails keeps the checked first trace", async () => {
  let tracerCalls = 0;
  const base = scripted({
    plan: { reasoning: "r", flows: [{ title: "How does a command run?", entry_file: "main.go" }] },
    drafts: () => ({ summary: "first", stops: [stop({ file: "cmd/run.go", symbol: "Run" })] }),
    verdict: () => false,
  });
  const model = { model: "fake", async generateContent(req) {
    if (req.tools && /failed a check/.test(textOf(req))) { tracerCalls++; throw makeFakeError("app_check"); }
    return base.generateContent(req);
  } };
  const { index } = await generate(miniMap(), { model, codeFiles, setting: settings });
  assert.equal(tracerCalls, 1);
  assert.equal(index.flows.length, 1);
  assert.equal(index.flows[0].summary, "first");
  assert.equal(index.flows[0].stops[0].check, "failed");
  assert.ok(index.unsupported.some(u => /the retry failed; kept the first trace/.test(u)));
});

test("generate(): the duplicate check uses files the code resolved, not the model's unchecked paths (Issue 45)", async () => {
  const fake = scripted({
    plan: { reasoning: "r", flows: [
      { title: "How does a command run?", entry_file: "main.go" },
      { title: "Same path, padded", entry_file: "main.go" },
    ] },
    drafts: (title) => title === "How does a command run?"
      ? { summary: "s", stops: [stop({ file: "main.go", symbol: "main" }), stop({ file: "cmd/run.go", symbol: "Run" })] }
      // The same two files (one written "/./main.go") plus two that aren't in the repo. Counting the
      // unchecked paths gives 2/4 = 0.5, not a duplicate; counting the resolved files gives 1.
      : { summary: "s", stops: [stop({ file: "/./main.go", symbol: "main" }), stop({ file: "cmd/run.go", symbol: "Run" }),
                                stop({ file: "ghost1.go", symbol: "x" }), stop({ file: "ghost2.go", symbol: "y" })] },
  });
  const { index } = await generate(miniMap(), { model: fake, codeFiles, setting: settings });
  assert.deepEqual(index.flows.map(f => f.title), ["How does a command run?"]);
  assert.ok(!index.unsupported.some(u => /ghost/.test(u)), "the duplicate is dropped before its stops are checked");
});

// ---------------------------------------------------------------- Issue 56: libraries with no entry points

test("flowCandidates on cobra (a library, no entry points): most-imported code first, no tests, paths as in the map", () => {
  const map = fixtureMap("cobra");
  assert.deepEqual(map.entry_points, []);
  const c = flowCandidates(map);
  assert.ok(c.length > 0 && c.length <= MAX_FLOW_CANDIDATES);
  assert.deepEqual(c.slice(0, 3).map(x => x.path), ["command.go", "cobra.go", "doc/man_docs.go"]);
  assert.match(c[0].why, /^imported by 11 files$/);
  for (const x of c) {
    assert.ok(Object.hasOwn(map.files, x.path), x.path);
    assert.ok(!/_test\.go$/.test(x.path), `no tests: ${x.path}`);
    assert.notEqual(map.files[x.path].language, "text");
  }
  assert.ok(!c.some(x => x.path === "Makefile"));
});

test("keepPlanned: a guessed path is matched by file name (a candidate first), else left out, and each case is logged", () => {
  const map = fixtureMap("cobra");
  const candidates = flowCandidates(map);
  const { flows, notes, logs } = keepPlanned(map, [
    { title: "How does Execute run a command?", entry_file: "cobra/command.go" },   // cobra's own guess style
    { title: "How are man pages made?", entry_file: "docs/man_docs.go" },
    { title: "Invented", entry_file: "cmd/cobra/main.go" },
  ], MAX_FLOWS, candidates);
  assert.deepEqual(flows, [{ title: "How does Execute run a command?", entry: "command.go" },
                           { title: "How are man pages made?", entry: "doc/man_docs.go" }]);
  assert.deepEqual(notes, ["1 left out: entry file not in the repo"]);
  assert.equal(logs.length, 3);
  assert.match(logs[0], /"cobra\/command\.go" is not in the repo; using command\.go \(same file name\)/);
  assert.match(logs[2], /"cmd\/cobra\/main\.go" is not in the repo; left out/);
  // a guess never lands on a file a flow can't start at (a test, text): "docs/README.md" is left out
  const readme = keepPlanned(map, [{ title: "r", entry_file: "docs/README.md" }], MAX_FLOWS, candidates);
  assert.deepEqual(readme.flows, []);
  // two files with that name and neither (or both) in the list: ambiguous, left out
  const code = (path) => ({ path, kind: "code", language: "go" });
  const two = { files: { "a/x.go": code("a/x.go"), "b/x.go": code("b/x.go") } };
  const r = keepPlanned(two, [{ title: "t", entry_file: "c/x.go" }]);
  assert.deepEqual(r.flows, []);
  assert.match(r.logs[0], /2 files are named x\.go/);
});

test("generate() on the cobra map: the planner sees the candidate list and cobra gets a flow", async () => {
  const map = fixtureMap("cobra");
  const cobraCode = new Map(Object.values(map.files).filter(f => f.lines > 0)
    .map(f => [f.path, Array.from({ length: f.lines }, (_, i) => `// ${f.path} line ${i + 1}`).join("\n")]));
  let planPrompt = "";
  const fake = scripted({
    plan: { reasoning: "a library: the public API's main path", flows: [{ title: "What happens when a program calls Execute?", entry_file: "spf13/cobra/command.go" }] },
    drafts: () => ({ summary: "From Execute to the command's Run.", stops: [stop({ file: "command.go" }), stop({ file: "args.go" })] }),
  });
  const gen = fake.generateContent.bind(fake);
  fake.generateContent = (req) => { const t = textOf(req); if (t.startsWith("Here is the map of a repository")) planPrompt = t; return gen(req); };
  const logs = [];
  const { index } = await generate(map, { model: fake, codeFiles: cobraCode, setting: settings,
    onEvent: (e) => { if (e.type === "log") logs.push(e.message); } });
  assert.match(planPrompt, /Files a flow may start at \(choose entry_file only from this list, copied exactly\):\n- command\.go \(module \(root\); imported by 11 files\)/);
  assert.equal(index.flows.length, 1);
  assert.equal(index.flows[0].stops[0].ref.file, "command.go");
  // Issue 57: every folder's note reaches index.directories (the Folders page), root first
  assert.equal(index.directories.length, Object.keys(map.folders).length);
  assert.equal(index.directories.length, 8);
  assert.deepEqual(index.directories[0], { path: "", purpose: "About it." });
  assert.ok(index.directories.some(d => d.path === "doc"));
  assert.ok(!index.unsupported.some(u => /^Flows: .*left out/.test(u)), index.unsupported.join("\n"));
  assert.ok(logs.some(l => /"spf13\/cobra\/command\.go" is not in the repo; using command\.go \(same file name\)/.test(l)),
    logs.filter(l => /flow/.test(l)).join("\n"));
});

test("flowCandidates lists every entry point the prompt names, even past the cap of 20", () => {
  const files = {};
  const entry_points = [];
  for (let i = 0; i < 30; i++) { const p = `cmd/t${i}/main.go`; files[p] = { path: p, kind: "code", language: "go", module: `cmd/t${i}`, lines: 10 }; entry_points.push(p); }
  files["lib/core.go"] = { path: "lib/core.go", kind: "code", language: "go", module: "lib", lines: 500, imported_by: ["x"] };
  const c = flowCandidates({ files, entry_points, modules: {} });
  assert.equal(c.filter(x => x.why === "entry point").length, 30);
});
