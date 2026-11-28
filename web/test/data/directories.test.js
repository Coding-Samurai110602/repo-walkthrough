// Folder lines for the Folders page (Issue 57).
import { test } from "node:test";
import assert from "node:assert/strict";
import { oneLine, directoryLines, MAX_DIRECTORIES } from "../../src/data/directories.js";

test("oneLine keeps the first sentence, joins whitespace, and caps long text", () => {
  assert.equal(oneLine("Shell completions. Each file adds one shell."), "Shell completions.");
  assert.equal(oneLine("  Docs\n generators for man pages  "), "Docs generators for man pages");
  assert.equal(oneLine("v1.2 of the API is here. Then more."), "v1.2 of the API is here.");
  assert.equal(oneLine(""), "");
  assert.equal(oneLine(null), "");
  const long = oneLine("x".repeat(500));
  assert.equal(long.length, 240);
  assert.ok(long.endsWith("…"));
});

test("directoryLines: root first, then by path; folders without a note left out; one line each", () => {
  const out = directoryLines([
    { path: "site/content", plain: "The site's pages. More text." },
    { path: "", plain: "The library itself: commands, flags and completions." },
    { path: ".github", plain: "" },
    { path: "doc", plain: "Generators for man, markdown, reST and YAML docs." },
    { path: "doc", plain: "duplicate" },
  ]);
  assert.deepEqual(out, [
    { path: "", purpose: "The library itself: commands, flags and completions." },
    { path: "doc", purpose: "Generators for man, markdown, reST and YAML docs." },
    { path: "site/content", purpose: "The site's pages." },
  ]);
});

test("over the cap, the shallowest folders are kept (then shown by path); emoji are never cut in half", () => {
  const folders = [{ path: "", plain: "Root." }];
  for (let i = 0; i < 150; i++) folders.push({ path: `a${i}`, plain: "Top." }, { path: `a${i}/deep`, plain: "Deep." });
  const out = directoryLines(folders);
  assert.equal(out.length, MAX_DIRECTORIES);
  assert.equal(out[0].path, "");
  assert.equal(out.filter(d => d.path.includes("/")).length, MAX_DIRECTORIES - 151);
  const emoji = oneLine("😀".repeat(200));
  assert.ok(!/[\ud800-\udbff]…$/.test(emoji), "no lone high surrogate before the ellipsis");
  assert.ok(emoji.endsWith("…"));
});
