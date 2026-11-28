// Issue 36: each module summary is written from its own files, and module tours open on code, not tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { moduleCover, tourPlan, isTestFile } from "../../src/studio/workplan.js";
import { generate } from "../../src/studio/generate.js";

const cobra = JSON.parse(gunzipSync(readFileSync(new URL("../../scanner-fixtures/cobra.map.json.gz", import.meta.url))));

test("moduleCover: cobra's (root) is its own root files, nothing from doc/, site/ or .github/", () => {
  const cover = moduleCover(cobra, "(root)");
  assert.ok(cover.length > 0);
  assert.ok(cover.every(([kind]) => kind === "file"), "the root folder is shared, so no folder note");
  const paths = cover.map(([, p]) => p);
  assert.deepEqual([...paths].sort(), [...cobra.modules["(root)"].files].sort());
  assert.ok(paths.includes("command.go"));
  assert.ok(!paths.some(p => p.includes("/")));
});

test("moduleCover: a module that owns its folder is that folder's note", () => {
  assert.deepEqual(moduleCover(cobra, "doc"), [["folder", "doc"]]);
  assert.deepEqual(moduleCover(cobra, "site"), [["folder", "site"]]);
});

test("moduleCover covers every file of every fixture module exactly once", () => {
  for (const mid of Object.keys(cobra.modules)) {
    const covered = [];
    for (const [kind, x] of moduleCover(cobra, mid)) {
      if (kind === "file") covered.push(x);
      else covered.push(...cobra.modules[mid].files.filter(p => cobra.files[p].folder === x || cobra.files[p].folder.startsWith(x + "/")));
    }
    assert.deepEqual(covered.sort(), [...cobra.modules[mid].files].sort(), mid);
  }
});

test("tourPlan: cobra's doc tour opens on the doc generators, with no test files", () => {
  assert.equal(cobra.modules.doc.tour_order[0], "doc/cmd_test.go");   // the scanner's order (frozen)
  const { stops, also } = tourPlan(cobra, "doc", 12);
  assert.ok(stops.length > 0);
  assert.ok(!stops.some(isTestFile), stops.join(", "));
  assert.ok(stops.includes("doc/md_docs.go"));
  assert.ok(also.includes("doc/cmd_test.go"), "tests are listed under 'also in this module'");
  const root = tourPlan(cobra, "(root)", 12).stops;
  assert.equal(root[0], "command.go");
  assert.ok(!root.some(isTestFile), root.join(", "));
});

test("tourPlan: a module of only tests still gets a tour of its tests", () => {
  const f = (path) => ({ path, kind: "code", explain: "full", lines: 5, module: "tests", folder: "tests" });
  const map = { files: { "tests/test_a.py": f("tests/test_a.py"), "tests/test_b.py": f("tests/test_b.py") },
                modules: { tests: { files: ["tests/test_a.py", "tests/test_b.py"], tour_order: ["tests/test_a.py", "tests/test_b.py"] } } };
  assert.deepEqual(tourPlan(map, "tests", 12).stops, ["tests/test_a.py", "tests/test_b.py"]);
});

test("isTestFile across languages", () => {
  for (const p of ["a_test.go", "pkg/test_x.py", "x_test.py", "src/a.test.ts", "b.spec.jsx", "c_spec.rb",
                   "src/test/java/FooTest.java", "FooTests.swift", "tests/util.py", "__tests__/a.js", "testdata/in.txt", "conftest.py"])
    assert.ok(isTestFile(p), p);
  for (const p of ["command.go", "doc/md_docs.go", "src/contest.py", "latest.js", "attestation.rs", "Test.md"])
    assert.ok(!isTestFile(p), p);
});

// End to end through generate(): the (root) module prompt quotes root files only, and the doc tour
// prompt starts with a generator. A recording fake answers every schema at once.
test("generate(): (root)'s module prompt has no doc/ notes; tours start with code", async () => {
  const file = (path, module, folder, extra = {}) => ({ path, language: "go", kind: "code", lines: 20, sha: path, module, folder,
    explain: "full", skip_reason: null, symbols: [], imports: [], imports_internal: [], imported_by: [], unresolved: [], entry: false, ...extra });
  const map = {
    version: 2, root_name: "mini-cobra", source: "fixture/mini", commit: "0".repeat(40),
    files: {
      "command.go": file("command.go", "(root)", ""), "command_test.go": file("command_test.go", "(root)", ""),
      "doc/cmd_test.go": file("doc/cmd_test.go", "doc", "doc", { imports_internal: ["command.go"] }),
      "doc/md_docs.go": file("doc/md_docs.go", "doc", "doc", { imports_internal: ["command.go"] }),
    },
    folders: {
      "": { path: "", parent: null, depth: 0, module: "(root)", files: ["command.go", "command_test.go"], subfolders: ["doc"] },
      "doc": { path: "doc", parent: "", depth: 1, module: "doc", files: ["doc/cmd_test.go", "doc/md_docs.go"], subfolders: [] },
    },
    modules: {
      "(root)": { files: ["command.go", "command_test.go"], folders: [""], entry_files: [], code_lines: 40, tour_order: ["command_test.go", "command.go"] },
      "doc": { files: ["doc/cmd_test.go", "doc/md_docs.go"], folders: ["doc"], entry_files: [], code_lines: 40, tour_order: ["doc/cmd_test.go", "doc/md_docs.go"] },
    },
    edges: [{ from: "doc/md_docs.go", to: "command.go" }, { from: "doc/cmd_test.go", to: "command.go" }],
    entry_points: [], readme: "", tree: "", skipped_secrets: [], skipped_binary: [], skipped_links: [], resolvers: [], import_audit: {},
  };
  const prompts = [];
  const model = {
    async generateContent(req) {
      const text = req?.contents?.[0]?.parts?.[0]?.text || String(req);
      prompts.push(text);
      const about = (/^File: (\S+)/m.exec(text)?.[1]) || ("folder " + (/^Folder: (.*)$/m.exec(text)?.[1] || "?"));
      const json = { plain: `About ${about}.`, how_it_fits: "x", technical: "x", symbols: [], gotchas: [], stops: [],
                     reasoning: "ok", supported: true, overview: { summary: "", stack: [], how_to_run: [] }, glossary: [], first_steps: [] };
      return { response: { text: () => JSON.stringify(json), inferenceSource: "in_cloud", usageMetadata: {} } };
    },
  };
  const codeFiles = new Map(Object.keys(map.files).map(p => [p, "package x\n".repeat(20)]));
  await generate(map, { model, codeFiles, setting: (k) => ({ studio_rpm: 1000, studio_concurrency: 4 })[k] });

  const modulePrompt = (id) => prompts.find(t => t.includes("Describe one module") && t.includes(`Module: ${id}\n`));
  const root = modulePrompt("(root)");
  assert.ok(root, "a module prompt for (root)");
  assert.match(root, /About command\.go\./);
  assert.doesNotMatch(root, /doc\//, "nothing from the doc module");
  assert.match(modulePrompt("doc"), /About folder doc\./);

  const tourPrompt = (id) => prompts.find(t => t.includes(`guided tour through the module "${id}"`));
  assert.match(tourPrompt("doc"), /Stop 1: doc\/md_docs\.go/);
  assert.doesNotMatch(tourPrompt("doc"), /cmd_test\.go/);
  assert.match(tourPrompt("(root)"), /Stop 1: command\.go/);
});
