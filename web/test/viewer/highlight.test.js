// Syntax highlighting (web/src/viewer/highlight.js): the language mapping, the token-to-span builder,
// and Shiki itself (pinned 4.6.0, Oniguruma engine) on real snippets, with no HTML anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WEB } from "../helpers.js";
import { shikiLang, lineSpans, highlightLines } from "../../src/viewer/highlight.js";
import { contrast, over } from "../../src/viewer/colour.js";

const BGS = ["#0A0E10", over("#5B8CFF", 0.12, "#0A0E10")];   // code.js CODE_BACKGROUNDS

test("the scanner's language picks the grammar; extensions refine JSX, TSX and CSS dialects", () => {
  assert.equal(shikiLang("go", "a/b.go"), "go");
  assert.equal(shikiLang("python", "x.py"), "python");
  assert.equal(shikiLang("typescript", "src/App.tsx"), "tsx");
  assert.equal(shikiLang("typescript", "src/a.ts"), "typescript");
  assert.equal(shikiLang("javascript", "c.JSX"), "jsx");
  assert.equal(shikiLang("css", "s.scss"), "scss");
  assert.equal(shikiLang("shell", "run.sh"), "shellscript");
  assert.equal(shikiLang("dockerfile", "Dockerfile"), "docker");
  assert.equal(shikiLang("makefile", "Makefile"), "make");
  assert.equal(shikiLang("protobuf", "a.proto"), "proto");
  for (const none of ["plaintext", "text", "notebook", "", null, undefined, "constructor", "__proto__"]) assert.equal(shikiLang(none, "x"), null, String(none));
});

test("token spans: text kept as text, colours checked and lifted to 4.5:1, same styles merged", () => {
  const spans = lineSpans([
    { content: "func", color: "#569CD6" }, { content: " ", color: "#D4D4D4" }, { content: "Go", color: "#D4D4D4" },
    { content: "<b>x</b>", color: "red;background:url(x)" }, { content: "", color: "#FFFFFF" },
    { content: "// c", color: "#6A9955", fontStyle: 1 }, { content: "t", color: "#646695", fontStyle: 2 },
  ], BGS);
  assert.deepEqual(spans.map(s => s.text), ["func", " Go<b>x</b>", "// c", "t"]);
  assert.equal(spans[0].color, "#569CD6");
  assert.equal(spans[1].color, "#D4D4D4", "a bad colour falls back to the default text colour");
  assert.equal(spans[2].italic, true);
  assert.equal(spans[3].bold, true);
  for (const s of spans) for (const bg of BGS) assert.ok(contrast(s.color, bg) >= 4.5, `${s.color} on ${bg}`);
  assert.deepEqual(lineSpans(null, BGS), []);
});

test("Shiki highlights Go like VS Code Dark+: keywords, functions, types, strings, numbers, comments", { timeout: 30_000 }, async () => {
  const src = ["package main", "", "import \"fmt\"", "", "// Greet says hi", "func Greet(name string) int {", "\tfmt.Println(\"hi\", name, 42)", "\treturn 1", "}"];
  const r = await highlightLines(src, { language: "go", path: "main.go", from: 1, to: src.length, backgrounds: BGS });
  assert.ok(r && r.lines.length === src.length);
  const colourOf = (line, text) => (r.lines[line].find(s => s.text.includes(text)) || {}).color;
  assert.equal(colourOf(5, "func"), "#569CD6", "keyword");
  assert.equal(colourOf(5, "Greet"), "#DCDCAA", "function");
  assert.equal(colourOf(5, "string"), "#4EC9B0", "type");
  assert.equal(colourOf(6, "\"hi\""), "#CE9178", "string");
  assert.equal(colourOf(6, "42"), "#B5CEA8", "number");
  assert.equal(colourOf(4, "Greet says"), "#6A9955", "comment");
  for (let i = 0; i < src.length; i++) assert.equal(r.lines[i].map(s => s.text).join(""), src[i], "the text is unchanged");
  for (const line of r.lines) for (const s of line) for (const bg of BGS) assert.ok(contrast(s.color, bg) >= 4.5);
});

test("a long Go struct full of comments tokenises fast (the JS regex engine froze on this; Oniguruma doesn't)", { timeout: 30_000 }, async () => {
  const body = ["type Command struct {", "\t// Use is the one-line usage message.", "\t//   [ ] identifies an optional argument. Arguments that are not enclosed in brackets are required.",
    "\t//   |   indicates mutually exclusive information. You can use the argument to the left of the separator or the",
    "\t// Example: add [-F file | -D dir]... [-f format] profile", "\tUse string", "", "\tAliases []string", "\tRun func(cmd *Command, args []string)"];
  const src = ["package cobra", ""];
  for (let i = 0; i < 120; i++) src.push(...body.map(l => l.replace("Command", "Command" + i)), "}", "");
  const t0 = Date.now();
  const r = await highlightLines(src, { language: "go", path: "command.go", from: 1, to: src.length, backgrounds: BGS });
  assert.ok(r && r.lines.length === src.length);
  assert.ok(Date.now() - t0 < 10_000, `took ${Date.now() - t0} ms`);
});

test("no grammar or a file too big: plain text (null), never an error", async () => {
  assert.equal(await highlightLines(["hello"], { language: "plaintext", path: "a.txt", from: 1, to: 1, backgrounds: BGS }), null);
  assert.equal(await highlightLines(["x".repeat(500_000)], { language: "go", path: "a.go", from: 1, to: 1, backgrounds: BGS }), null);
});

test("highlighting never goes through HTML: no codeToHtml / codeToHast / innerHTML in the viewer", () => {
  for (const f of ["highlight.js", "code.js"]) {
    const src = readFileSync(join(WEB, "src/viewer", f), "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(src, /codeToHtml|codeToHast|innerHTML|outerHTML|insertAdjacentHTML/, f);
  }
});
