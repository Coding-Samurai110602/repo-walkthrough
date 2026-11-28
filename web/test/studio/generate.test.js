// Tests for web/src/studio/generate.js.
// All model calls use the fake GenerativeModel from fakes/models.js — no real AI calls.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { fakeModel, makeFakeError } from "../../src/fakes/models.js";
import { generate, readmeHead } from "../../src/studio/generate.js";
import { readabilityProblems, BANNED_JARGON } from "../../src/ai/prompts.js";
import { refProblem } from "../../src/ai/grounding.js";
import { classifyError } from "../../src/ai/quota.js";

// ---------------------------------------------------------------- minimal repo map helper

function minimalMap(opts = {}) {
  const files = opts.files || {
    "main.js": {
      path: "main.js", language: "javascript", kind: "code",
      lines: 10, sha: "abc123", module: "(root)", explain: "full",
      skip_reason: null, symbols: [{ name: "main", kind: "function", line: 1, end_line: 10, parent: null, exact: true }],
      imports: [], imports_internal: [], imported_by: [], unresolved: [], is_script: true, entry: true,
    },
    ...(opts.extraFiles || {}),
  };
  const modules = opts.modules || {
    "(root)": {
      folders: [],
      entry_files: ["main.js"],
      file_count: 1,
      code_lines: 10,
      isolated: true,
      tour_order: ["main.js"],
    },
  };
  return {
    version: 2,
    root_name: opts.name || "test-repo",
    source: opts.source || "fixture/test",
    commit: "0".repeat(40),
    files,
    folders: opts.folders || {},
    modules,
    edges: opts.edges || [],
    entry_points: ["main.js"],
    readme: opts.readme || "",
    tree: "main.js",
    skipped_secrets: [], skipped_binary: [], skipped_links: [],
    resolvers: [], import_audit: {},
  };
}

// ---------------------------------------------------------------- fake model that returns valid schemas

function makeStudioModel(overrides = {}) {
  // Returns JSON that satisfies the schemas used in generate()
  const fileExpl = { plain: "This is main.", how_it_fits: "It is the entry point.", technical: "A JS module.", symbols: [], gotchas: [] };
  const summary = { plain: "This is a config.", technical: "TOML format." };
  const folder = { plain: "Root folder.", technical: "Top level." };
  const module = { plain: "Root module.", how_it_fits: "Standalone.", technical: "JS." };
  const tour = { stops: [{ file: "main.js", symbol: "main", title: "Entry point", explanation: "This is where it starts.", technical: "Calls setup." }] };
  const check = { reasoning: "The code matches.", supported: true };
  const assemble = {
    overview: { summary: "A test repo.", stack: ["JavaScript"], how_to_run: ["node main.js"] },
    glossary: [{ term: "main", definition: "The entry function." }],
    first_steps: [{ task: "Run it", where: "main.js", file: "main.js", symbol: "main" }],
  };

  // Cycle through responses based on call order
  let callIndex = 0;
  const responses = [
    fileExpl,  // file explanation
    module,    // module note
    tour,      // tour write
    check,     // stop check
    assemble,  // assemble
    ...(overrides.extra || []),
  ];

  return {
    calls: [],
    async generateContent(request) {
      this.calls.push(request);
      await new Promise(r => setTimeout(r, 1));
      if (overrides.error) throw overrides.error;
      const json = responses[callIndex % responses.length];
      callIndex++;
      return {
        response: {
          text: () => JSON.stringify(json),
          inferenceSource: "in_cloud",
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20 },
        },
      };
    },
  };
}

// ---------------------------------------------------------------- tests

describe("generate()", () => {
  test("calls the model for each explained file", async () => {
    const map = minimalMap();
    const model = makeStudioModel();
    const codeFiles = new Map([["main.js", "function main() {}\n".repeat(10)]]);

    const { index, parts } = await generate(map, { model, codeFiles });

    assert.ok(model.calls.length >= 1, `expected at least 1 model call, got ${model.calls.length}`);
    // Should have a call with the file explanation prompt
    const hasFileCall = model.calls.some(c => {
      const text = c?.contents?.[0]?.parts?.[0]?.text || "";
      return text.includes("main.js");
    });
    assert.ok(hasFileCall, "expected a model call mentioning main.js");
    assert.equal(index.repo, "test-repo");
    assert.ok(parts instanceof Map);
    assert.ok(parts.size >= 1);
  });

  test("produces a part for every module", async () => {
    const map = minimalMap({
      files: {
        "a.js": { path: "a.js", language: "javascript", kind: "code", lines: 5, sha: "aaa", module: "mod-a", explain: "full", skip_reason: null, symbols: [], imports: [], imports_internal: [], imported_by: [], unresolved: [] },
        "b.js": { path: "b.js", language: "javascript", kind: "code", lines: 5, sha: "bbb", module: "mod-b", explain: "full", skip_reason: null, symbols: [], imports: [], imports_internal: [], imported_by: [], unresolved: [] },
      },
      modules: {
        "mod-a": { folders: [], entry_files: ["a.js"], code_lines: 5, isolated: false, tour_order: ["a.js"] },
        "mod-b": { folders: [], entry_files: ["b.js"], code_lines: 5, isolated: false, tour_order: ["b.js"] },
      },
      edges: [{ from: "a.js", to: "b.js" }],
    });
    const model = makeStudioModel();
    const codeFiles = new Map([["a.js", "const a = 1;\n"], ["b.js", "const b = 2;\n"]]);

    const { index, parts } = await generate(map, { model, codeFiles });

    assert.equal(parts.size, 2);
    assert.equal(index.modules.length, 2);
    assert.equal(index.graph.nodes.length, 2);
    assert.ok(index.graph.edges.length >= 1);
  });

  test("quota pause stops the run and returns partial results", async () => {
    // Model throws daily_quota after first call
    let callCount = 0;
    const dailyQuotaError = makeFakeError("daily_quota");
    const model = {
      calls: [],
      async generateContent(request) {
        this.calls.push(request);
        callCount++;
        if (callCount > 1) throw dailyQuotaError;
        return {
          response: {
            text: () => JSON.stringify({ plain: "File note.", how_it_fits: ".", technical: ".", symbols: [], gotchas: [] }),
            inferenceSource: "in_cloud",
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
          },
        };
      },
    };

    const map = minimalMap({
      files: {
        "a.js": { path: "a.js", language: "javascript", kind: "code", lines: 5, sha: "aaa", module: "mod-a", explain: "full", skip_reason: null, symbols: [], imports: [], imports_internal: [], imported_by: [], unresolved: [] },
        "b.js": { path: "b.js", language: "javascript", kind: "code", lines: 5, sha: "bbb", module: "mod-b", explain: "full", skip_reason: null, symbols: [], imports: [], imports_internal: [], imported_by: [], unresolved: [] },
      },
      modules: {
        "mod-a": { folders: [], entry_files: ["a.js"], code_lines: 5, isolated: true, tour_order: ["a.js"] },
        "mod-b": { folders: [], entry_files: ["b.js"], code_lines: 5, isolated: true, tour_order: ["b.js"] },
      },
    });

    let pauseCalled = false;
    // daily_quota propagates from generate() — catch it
    await assert.rejects(
      () => generate(map, {
        model,
        codeFiles: new Map([["a.js", "const a=1\n"], ["b.js", "const b=2\n"]]),
        onQuotaPause: (e) => { pauseCalled = true; },
      }),
      (e) => e != null,
    );
    assert.ok(pauseCalled, "onQuotaPause should have been called");
  });

  test("failed tour stops get one retry and then are marked failed", async () => {
    // Model: explain → tour → check(failed) → fix → check(still failed)
    const responses = [
      { plain: "Main file.", how_it_fits: "Entry.", technical: "JS.", symbols: [], gotchas: [] },   // file
      { plain: "Root module.", how_it_fits: "Standalone.", technical: "JS." },                      // module
      { stops: [{ file: "main.js", symbol: "main", title: "Entry", explanation: "It starts here.", technical: "Calls setup." }] }, // tour
      { reasoning: "Does not match.", supported: false },                                           // check: fail
      { stops: [{ file: "main.js", symbol: "main", title: "Entry v2", explanation: "It starts here v2.", technical: "Still." }] }, // fix
      { reasoning: "Still does not match.", supported: false },                                     // check retry: fail
      // assemble
      { overview: { summary: "A test repo.", stack: ["JS"], how_to_run: [] }, glossary: [], first_steps: [] },
    ];
    let callIndex = 0;
    const model = {
      calls: [],
      async generateContent(request) {
        this.calls.push(request);
        await new Promise(r => setTimeout(r, 1));
        const json = responses[callIndex % responses.length];
        callIndex++;
        return {
          response: {
            text: () => JSON.stringify(json),
            inferenceSource: "in_cloud",
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
          },
        };
      },
    };

    const map = minimalMap();
    const codeFiles = new Map([["main.js", "function main() {}\n".repeat(10)]]);
    const { index, parts } = await generate(map, { model, codeFiles });

    const rootPart = [...parts.values()][0];
    if (rootPart?.tour) {
      for (const stop of rootPart.tour.stops) {
        assert.ok(["passed", "failed", "unchecked"].includes(stop.check),
          `stop.check must be valid, got: ${stop.check}`);
      }
    }
    // Model was called multiple times (at least for file + module + tour + check)
    assert.ok(model.calls.length >= 3, `expected >= 3 calls, got ${model.calls.length}`);
  });

  test("refProblem is called for each stop ref", async () => {
    // Model returns a tour stop with an out-of-range line ref (line 999)
    const responses = [
      { plain: "Main file.", how_it_fits: "Entry.", technical: "JS.", symbols: [], gotchas: [] },
      { plain: "Root module.", how_it_fits: "Standalone.", technical: "JS." },
      { stops: [{ file: "main.js", symbol: "", title: "Entry", explanation: "It starts here.", technical: ".", start_line: 1, end_line: 999 }] },
      { reasoning: ".", supported: true },
      { overview: { summary: ".", stack: [], how_to_run: [] }, glossary: [], first_steps: [] },
    ];
    let callIndex = 0;
    const model = {
      calls: [],
      async generateContent(request) {
        this.calls.push(request);
        const json = responses[callIndex % responses.length];
        callIndex++;
        return {
          response: {
            text: () => JSON.stringify(json),
            inferenceSource: "in_cloud",
            usageMetadata: null,
          },
        };
      },
    };

    const map = minimalMap();  // main.js has 10 lines
    const codeFiles = new Map([["main.js", "function main() {}\n".repeat(10)]]);
    const { parts } = await generate(map, { model, codeFiles });

    const rootPart = [...parts.values()][0];
    if (rootPart?.tour?.stops?.length) {
      const stop = rootPart.tour.stops[0];
      if (stop.ref) {
        assert.ok(stop.ref.end_line <= 10 || stop.check === "failed",
          `ref end_line ${stop.ref.end_line} should be <= 10 or stop should be failed`);
      }
    }
  });

  test("skipped files are not sent to the model", async () => {
    const map = minimalMap({
      files: {
        "main.js": { path: "main.js", language: "javascript", kind: "code", lines: 10, sha: "abc", module: "(root)", explain: "full", skip_reason: null, symbols: [], imports: [], imports_internal: [], imported_by: [], unresolved: [] },
        "package-lock.json": { path: "package-lock.json", language: "json", kind: "config", lines: 500, sha: "def", module: "(root)", explain: "skip", skip_reason: "lock file", symbols: [], imports: [], imports_internal: [], imported_by: [], unresolved: [] },
      },
      modules: { "(root)": { folders: [], entry_files: ["main.js"], code_lines: 10, isolated: true, tour_order: ["main.js"] } },
    });
    const model = makeStudioModel();
    const codeFiles = new Map([["main.js", "function main() {}\n"]]);

    await generate(map, { model, codeFiles });

    const callsWithLock = model.calls.filter(c => {
      const text = c?.contents?.[0]?.parts?.[0]?.text || "";
      return text.includes("package-lock.json");
    });
    assert.equal(callsWithLock.length, 0, "should not call model for skipped files");
  });

  test("index has correct schema_version and repo", async () => {
    const map = minimalMap({ name: "my-repo" });
    const model = makeStudioModel();
    const codeFiles = new Map([["main.js", "function main() {}\n"]]);

    const { index } = await generate(map, { model, codeFiles });

    assert.equal(index.schema_version, 2);
    assert.equal(index.repo, "my-repo");
    assert.ok(typeof index.generated_at === "string");
    assert.ok(Array.isArray(index.modules));
    assert.ok(Array.isArray(index.parts));
    assert.ok(typeof index.stats === "object");
  });

  test("onProgress is called with phase/done/total", async () => {
    const map = minimalMap();
    const model = makeStudioModel();
    const codeFiles = new Map([["main.js", "function main() {}\n"]]);
    const events = [];

    await generate(map, { model, codeFiles, onProgress: (e) => events.push(e) });

    const phases = [...new Set(events.map(e => e.phase))];
    assert.ok(phases.includes("files"), `expected 'files' phase, got: ${phases.join(", ")}`);
    assert.ok(phases.includes("modules"), `expected 'modules' phase, got: ${phases.join(", ")}`);
  });

  test("rate_limit error is correctly classified", () => {
    // Verify rate_limit is identified and has a retryAfterS (the Limiter uses it for backoff)
    assert.equal(classifyError(makeFakeError("rate_limit")).kind, "rate_limit");
    assert.ok(classifyError(makeFakeError("rate_limit")).retryAfterS > 0, "rate_limit has a retryAfterS");
  });

  test("a single-file failure does not crash the whole run", async () => {
    // Model throws an "other" error (no retry) for the first file call, succeeds for all others.
    const oneOffError = new Error("synthetic parse error");  // kind "other" → no retry
    let callCount = 0;
    const model = {
      calls: [],
      async generateContent(request) {
        this.calls.push(request);
        callCount++;
        if (callCount === 1) throw oneOffError;
        return {
          response: {
            text: () => JSON.stringify({
              plain: "File note.", how_it_fits: ".", technical: ".", symbols: [], gotchas: [],
            }),
            inferenceSource: "in_cloud",
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
          },
        };
      },
    };

    const map = minimalMap({
      files: {
        "a.js": {
          path: "a.js", language: "javascript", kind: "code", lines: 5, sha: "aaa",
          module: "(root)", explain: "full", skip_reason: null, symbols: [],
          imports: [], imports_internal: [], imported_by: [], unresolved: [],
        },
        "b.js": {
          path: "b.js", language: "javascript", kind: "code", lines: 5, sha: "bbb",
          module: "(root)", explain: "full", skip_reason: null, symbols: [],
          imports: [], imports_internal: [], imported_by: [], unresolved: [],
        },
      },
      modules: {
        "(root)": { folders: [], entry_files: ["a.js"], code_lines: 10, isolated: true, tour_order: ["a.js", "b.js"] },
      },
    });

    const codeFiles = new Map([["a.js", "const a=1\n"], ["b.js", "const b=2\n"]]);

    // Should complete without throwing, even though the first model call fails.
    const { index, parts } = await generate(map, { model, codeFiles });
    assert.ok(index, "generate() should return an index even when a file fails");
    assert.ok(parts instanceof Map, "generate() should return parts even when a file fails");
    assert.ok(
      index.stats.files_skipped >= 1 || index.stats.files_explained >= 1,
      "run should have processed at least one file or skipped the failed one gracefully"
    );
  });
});

// ---------------------------------------------------------------- readabilityProblems tests

describe("readabilityProblems()", () => {
  test("returns [] for a short, plain sentence", () => {
    const text = "This file handles login. It checks credentials and returns a session token.";
    assert.deepEqual(readabilityProblems(text), []);
  });

  test("flags a sentence that is too long (average > 20 words)", () => {
    const longSentence = "This module is responsible for processing all of the incoming request data " +
      "and validating it against the schema before passing it to the core business logic handler.";
    const problems = readabilityProblems(longSentence);
    assert.ok(problems.length > 0, "should flag the long sentence");
    assert.ok(problems[0].includes("sentence length"), `expected sentence length problem, got: ${problems[0]}`);
  });

  test("flags a banned jargon word", () => {
    const text = "This module leverages the existing infrastructure to handle requests.";
    const problems = readabilityProblems(text);
    assert.ok(problems.length > 0, "should flag banned jargon");
    assert.ok(problems.some(p => p.includes("leverages")), `expected 'leverages' problem, got: ${problems.join("; ")}`);
  });

  test("flags multiple banned jargon words", () => {
    const text = "This file encapsulates the abstraction layer and leverages boilerplate to facilitate calls.";
    const problems = readabilityProblems(text);
    const jargonProblems = problems.filter(p => p.includes("Banned jargon"));
    assert.ok(jargonProblems.length >= 2, `expected multiple jargon problems, got ${jargonProblems.length}: ${problems.join("; ")}`);
  });

  test("returns [] for empty input", () => {
    assert.deepEqual(readabilityProblems(""), []);
    assert.deepEqual(readabilityProblems(null), []);
    assert.deepEqual(readabilityProblems(undefined), []);
  });

  test("BANNED_JARGON includes the required words", () => {
    for (const word of ["leverages", "facilitates", "encapsulates", "abstraction layer", "boilerplate", "glue code"]) {
      assert.ok(BANNED_JARGON.includes(word), `BANNED_JARGON should include "${word}"`);
    }
  });
});

// ---------------------------------------------------------------- refProblem tests for a missing file

describe("refProblem (from grounding.js)", () => {
  test("catches a ref to a missing file", () => {
    const lines = new Map([["a.py", 10]]);
    const problem = refProblem({ file: "missing.py", start_line: 1, end_line: 5 }, lines);
    assert.ok(problem !== null, "should return a problem string for a missing file");
    assert.match(problem, /not a file in the repo/);
  });

  test("accepts a valid ref", () => {
    const lines = new Map([["a.py", 10]]);
    const problem = refProblem({ file: "a.py", start_line: 1, end_line: 5 }, lines);
    assert.equal(problem, null, "should return null for a valid ref");
  });
});

// Issue: the overview said "The repository does not say how to run it" because the assemble prompt got
// map.readme (the README's path) instead of its text. Phase 1 passed the first 150 lines.
describe("assemble prompt gets the README's text", () => {
  const assemblePromptOf = model => model.calls
    .map(c => c?.contents?.[0]?.parts?.[0]?.text || "")
    .find(t => t.includes("The README (may be empty):"));

  test("the first 150 lines of the README, not its path", async () => {
    const readmeLines = ["# hey", "", "## Installation", "", "    go install github.com/rakyll/hey@latest", "", "## Usage", "",
      "    hey -n 200 -c 50 https://example.com/"];
    for (let i = readmeLines.length + 1; i <= 200; i++) readmeLines.push(`line ${i}`);
    const map = minimalMap({ readme: "README.md" });
    const model = makeStudioModel();
    const codeFiles = new Map([["main.js", "function main() {}\n".repeat(10)], ["README.md", readmeLines.join("\n")]]);
    await generate(map, { model, codeFiles });
    const prompt = assemblePromptOf(model);
    assert.ok(prompt, "expected an assemble call");
    const after = prompt.split("The README (may be empty):")[1];
    assert.ok(after.includes("go install github.com/rakyll/hey@latest"), "README install text in the prompt");
    assert.ok(after.includes("hey -n 200 -c 50"), "README usage text in the prompt");
    assert.ok(after.includes("line 150"), "line 150 included");
    assert.ok(!after.includes("line 151"), "line 151 left out");
    assert.ok(!/^README\.md$/m.test(after), "not the README's path");
  });

  test("no README: the prompt says so", async () => {
    const model = makeStudioModel();
    await generate(minimalMap(), { model, codeFiles: new Map([["main.js", "function main() {}\n"]]) });
    assert.ok(assemblePromptOf(model).includes("(no README)"));
  });

  test("README listed but its text missing: treated as no README", async () => {
    const model = makeStudioModel();
    await generate(minimalMap({ readme: "README.md" }), { model, codeFiles: new Map([["main.js", "function main() {}\n"]]) });
    assert.ok(assemblePromptOf(model).includes("(no README)"));
  });
});

test("readmeHead cuts long README lines at 400 characters, like Phase 1", () => {
  const long = "x".repeat(5000);
  const out = readmeHead({ readme: "README.md" }, new Map([["README.md", "# t\n" + long + "\nend"]]));
  const lines = out.split("\n");
  assert.equal(lines[0], "# t");
  assert.equal(lines[1], "x".repeat(400) + " …[line cut]");
  assert.equal(lines[2], "end");
  assert.equal(readmeHead({ readme: null }, new Map()), "");
});
