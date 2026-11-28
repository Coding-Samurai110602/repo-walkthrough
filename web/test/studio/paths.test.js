// The shared repo-path normaliser (Issue 45 item 2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { repoPath } from "../../src/studio/paths.js";

test("repoPath strips any mix of leading '/' and './', and trailing '/'", () => {
  for (const [input, want] of [
    ["src/a.js", "src/a.js"], ["./src/a.js", "src/a.js"], ["/src/a.js", "src/a.js"], ["/./src/a.js", "src/a.js"],
    ["././/src/a.js", "src/a.js"], ["  src/dir/  ", "src/dir"], ["src/dir///", "src/dir"], [".github/x.yml", ".github/x.yml"],
    ["../a.js", "../a.js"], ["/", ""], ["", ""], [null, ""], [undefined, ""], [42, "42"],
  ]) assert.equal(repoPath(input), want, JSON.stringify(input));
});

test("repoPath is linear on a long run of slashes", () => {
  const s = "/".repeat(200_000) + "a" + "/".repeat(200_000) + "b";
  const t0 = performance.now();
  assert.equal(repoPath(s), "a" + "/".repeat(200_000) + "b");
  assert.ok(performance.now() - t0 < 200);
});
