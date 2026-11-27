// Layer 3 tools over the fake Layers 1-2 and the cobra fixture. No AI calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cobraLayers } from "./layers.js";
import { makeToolbox, toolsParam, FUNCTION_DECLARATIONS, READ_MAX_LINES, READ_CHAR_BUDGET } from "../../src/answerer/tools.js";

const box = async () => makeToolbox(await cobraLayers());

test("declarations: one FunctionDeclarationsTool with the ten tools and plain object schemas", () => {
  const tools = toolsParam();
  assert.equal(tools.length, 1);
  assert.deepEqual(tools[0].functionDeclarations.map(d => d.name),
    ["find_symbol", "imports_of", "importers_of", "module_of", "module_imports", "module_importers",
     "import_path", "file_facts", "search_notes", "read_lines"]);
  for (const d of FUNCTION_DECLARATIONS) {
    assert.match(d.name, /^[a-z_]{1,64}$/);
    assert.ok(d.description.length > 10);
    assert.equal(d.parameters.type, "object");
    for (const r of d.parameters.required) assert.ok(r in d.parameters.properties, `${d.name}.${r}`);
  }
});

test("find_symbol: hits with file and range; unknown name and unknown file are readable errors", async () => {
  const { runTool } = await box();
  const ok = await runTool("find_symbol", { name: "ExecuteC" });
  assert.match(ok, /Command\.ExecuteC \(method\) in command\.go:1084-1170/);
  assert.match(await runTool("find_symbol", { name: "Command.ExecuteC" }), /command\.go:1084-1170/);
  assert.match(await runTool("find_symbol", { name: "NoSuchThing" }), /^No symbol named NoSuchThing/);
  assert.match(await runTool("find_symbol", { name: "ExecuteC", file: "nope.go" }), /^Error: nope\.go is not in this walkthrough/);
  assert.match(await runTool("find_symbol", {}), /^Error: find_symbol needs a name/);
});

test("imports_of / importers_of / module_of: happy paths and the file-not-found hint", async () => {
  const { runTool } = await box();
  assert.match(await runTool("imports_of", { path: "doc/man_docs.go" }), /imports 2 repository file\(s\):\n- cobra\.go\n- command\.go/);
  assert.match(await runTool("imports_of", { path: "args.go" }), /imports no other repository files/);
  assert.match(await runTool("importers_of", { path: "./command.go" }), /file\(s\) import command\.go:\n- doc\/cmd_test\.go/);
  assert.match(await runTool("importers_of", { path: "args.go" }), /No repository file imports args\.go/);
  assert.equal(await runTool("module_of", { path: "doc/md_docs.go" }), "doc/md_docs.go is in module doc.");
  const err = await runTool("module_of", { path: "src/labeler.yml" });
  assert.match(err, /^Error: src\/labeler\.yml is not in this walkthrough\. Files with that name: \.github\/labeler\.yml, \.github\/workflows\/labeler\.yml\./);
  assert.match(await runTool("imports_of", { path: "zzz_nothing_like_it.qq" }), /Use search_notes or find_symbol/);
});

test("module_imports / module_importers: counts, and unknown modules list the real ones", async () => {
  const { runTool } = await box();
  assert.match(await runTool("module_imports", { module: "doc" }), /Module doc imports from:\n- \(root\) \(13 import lines\)/);
  assert.match(await runTool("module_importers", { module: "(root)" }), /- doc \(13 import lines\)/);
  assert.match(await runTool("module_imports", { module: "site" }), /imports from no other module/);
  assert.match(await runTool("module_importers", { module: "doc" }), /No other module imports from doc/);
  assert.match(await runTool("module_imports", { module: "src" }), /^Error: src is not a module in this walkthrough\. Modules: .*\(root\)/);
});

test("import_path: file and module level, no chain, unknown ends", async () => {
  const { runTool } = await box();
  assert.equal(await runTool("import_path", { from: "doc/man_docs.go", to: "command.go" }),
    "Import chain (1 step(s)): doc/man_docs.go -> command.go");
  assert.match(await runTool("import_path", { from: "doc", to: "(root)", level: "module" }), /doc -> \(root\)/);
  assert.match(await runTool("import_path", { from: "command.go", to: "doc/man_docs.go" }), /^No import chain from command\.go to doc\/man_docs\.go/);
  assert.match(await runTool("import_path", { from: "command.go", to: "x.go" }), /^Error: x\.go is not in this walkthrough/);
  assert.match(await runTool("import_path", { from: "doc", to: "nope", level: "module" }), /^Error: nope is not a module/);
});

test("file_facts: module, lines, symbols with ranges, imports; unknown file", async () => {
  const { runTool } = await box();
  const f = await runTool("file_facts", { path: "doc/man_docs.go" });
  assert.match(f, /^doc\/man_docs\.go: module doc, go, 246 lines/);
  assert.match(f, /genMan \(function\) doc\/man_docs\.go:202-246/);
  assert.match(f, /Imports:\n- cobra\.go\n- command\.go/);
  assert.match(f, /Imported by:\n- doc\/man_examples_test\.go/);
  assert.match(await runTool("file_facts", { path: "missing.go" }), /^Error: missing\.go is not in this walkthrough/);
});

test("search_notes: finds symbol names, honours module and limit; no match and unknown module", async () => {
  const { runTool } = await box();
  const r = await runTool("search_notes", { query: "GenManTreeFromOpts", limit: 3 });
  assert.match(r, /\[symbol\] GenManTreeFromOpts \(doc\/man_docs\.go:48-80\) · module doc/);
  assert.ok(r.split("\n").filter(l => l.startsWith("- ")).length <= 3);
  assert.match(await runTool("search_notes", { query: "GenManTreeFromOpts", module: "(root)" }), /^No notes match/);
  assert.match(await runTool("search_notes", { query: "x", module: "nope" }), /^Error: nope is not a module/);
  assert.match(await runTool("search_notes", { query: "  " }), /^Error: search_notes needs a query/);
});

test("read_lines: numbered 1-based inclusive lines at the commit", async () => {
  const { runTool } = await box();
  const r = await runTool("read_lines", { file: "command.go", start: 1084, end: 1086 });
  assert.equal(r, "command.go:1084-1086\n1084  // command.go line 1084\n1085  // command.go line 1085\n1086  // command.go line 1086");
  assert.equal(await runTool("read_lines", { file: "command.go", start: "5", end: "5" }), "command.go:5-5\n5  // command.go line 5");
});

test("read_lines: bounds are clamped or refused with a readable reason", async () => {
  const { runTool } = await box();
  assert.match(await runTool("read_lines", { file: "command.go", start: 0, end: 3 }), /^Error: start must be 1 or more/);
  assert.match(await runTool("read_lines", { file: "command.go", start: 10, end: 9 }), /^Error: end \(9\) is before start \(10\)/);
  assert.match(await runTool("read_lines", { file: "command.go", start: 2073, end: 2080 }), /^Error: command\.go has 2072 lines; start 2073 is past the end/);
  const clamped = await runTool("read_lines", { file: "doc/md_docs.go", start: 157, end: 400 });
  assert.match(clamped, /^doc\/md_docs\.go:157-158\n157 .*\n158 .*\n\(doc\/md_docs\.go has 158 lines; showing up to line 158\.\)$/);
  const capped = await runTool("read_lines", { file: "command.go", start: 1, end: 1000 });
  assert.match(capped, new RegExp(`^command\\.go:1-${READ_MAX_LINES}\\n`));
  assert.match(capped, /At most 200 lines per call/);
  assert.match(await runTool("read_lines", { file: "command.go", start: 1.5, end: 3 }), /^Error: read_lines needs whole-number/);
});

test("read_lines: refuses files outside the walkthrough, and says when code isn't available", async () => {
  const { runTool } = await box();
  assert.match(await runTool("read_lines", { file: "../../etc/passwd", start: 1, end: 3 }), /^Error: \.\.\/\.\.\/etc\/passwd is not in this walkthrough/);
  assert.match(await runTool("read_lines", { file: "https://example.com/x.go", start: 1, end: 3 }), /is not in this walkthrough/);
  // cobra.go is in the walkthrough, but the fixture has no text for it (fileText -> null).
  assert.match(await runTool("read_lines", { file: "cobra.go", start: 1, end: 3 }), /^Error: the code of cobra\.go is not available right now/);
});

test("read_lines: the overall character budget stops further reading", async () => {
  const { runTool, state } = await box();
  let last = "";
  let partial = false;
  for (let i = 0; i < 40 && !last.startsWith("Error"); i++) {
    last = await runTool("read_lines", { file: "command.go", start: 1, end: 200 });
    if (/Reading budget reached; stopped after line \d+/.test(last)) partial = true;
  }
  assert.ok(partial, "one call is cut short at the budget");
  assert.match(last, /^Error: the reading budget for this question is used up/);
  assert.ok(state.readChars <= READ_CHAR_BUDGET);
});

test("tools never raise: unknown tools, bad args and a throwing layer become error strings", async () => {
  const layers = await cobraLayers();
  layers.structure = { ...layers.structure, importsOf() { throw new Error("index exploded"); } };
  const { runTool } = await makeToolbox(layers);
  assert.match(await runTool("rm_rf", {}), /^Error: there is no tool named rm_rf\. Tools: find_symbol/);
  assert.match(await runTool("toString", {}), /^Error: there is no tool named toString/);
  assert.match(await runTool("imports_of", { path: "command.go" }), /^Error: imports_of failed: index exploded/);
  assert.match(await runTool("file_facts", null), /^Error: \(empty path\) is not in this walkthrough/);
});
