// Regex safety audit for the JS scanner (SPEC.md "Scanner port": every pattern runs against crafted
// 400 KB inputs within 50 ms). V8's engine backtracks like Python's, so the same attacks apply.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REGEXES as DETECT_REGEXES } from "../src/scanner/detect.js";
import { REGEXES as MASKING_REGEXES } from "../src/scanner/masking.js";
import { REGEXES as SYMBOL_REGEXES } from "../src/scanner/symbols.js";
import { REGEXES as IMPORT_REGEXES } from "../src/scanner/imports.js";
import { fnmatch } from "../src/scanner/fnmatch.js";
import { detect, detectShebang } from "../src/scanner/detect.js";
import { SECRET_PATTERNS, LOCK_PATTERNS } from "../src/scanner/tables.js";

const REGEXES = { ...DETECT_REGEXES, ...MASKING_REGEXES, ...SYMBOL_REGEXES, ...IMPORT_REGEXES };

const N = 400_000;
const INPUTS = {
  a: "a".repeat(N), dash: "-".repeat(N), under: "_".repeat(N), dots: ".".repeat(N), spaces: " ".repeat(N),
  license: "license-".repeat(N / 8), shebang: "#!/usr/bin/env " + "-a ".repeat(N / 3), mixed: "a-_".repeat(N / 3),
  nl: "a\n".repeat(N / 2), astral: "😀".repeat(N / 2),
};
// Issue 46: under full-suite load one run can go just over 50 ms, so run up to 3 times and fail
// only if the fastest is over. Catastrophic backtracking on these inputs takes seconds, not 60 ms.
const LIMIT_MS = 50, RUNS = 3;
const budget = (label, fn) => {
  let best = Infinity;
  for (let i = 0; i < RUNS && best >= LIMIT_MS; i++) {
    const t0 = performance.now(); fn(); best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < LIMIT_MS, `${label}: fastest of ${RUNS} runs took ${best.toFixed(1)} ms`);
};

test("every scanner regex stays under 50 ms on crafted 400 KB inputs", () => {
  for (const [name, re] of Object.entries(REGEXES))
    for (const [kind, s] of Object.entries(INPUTS)) budget(`${name} on ${kind}`, () => re.test(s));
});

test("detect and detectShebang stay fast on crafted names and lines", () => {
  for (const [kind, s] of Object.entries(INPUTS)) {
    budget(`detect(${kind})`, () => detect("dir/" + s));
    budget(`detectShebang(${kind})`, () => detectShebang(s));
  }
});

// Uses the same best-of-3 budget (Issue 46).
test("fnmatch is linear on long crafted names (64 KB, the zip name limit)", () => {
  const names = ["a".repeat(65_535), ".env".repeat(16_000), ".env.".repeat(13_000) + "x", "x-".repeat(32_000) + "lock"];
  for (const p of [...SECRET_PATTERNS, ...LOCK_PATTERNS, "*a*a*a*a*a*b"])
    for (const n of names) budget(`fnmatch(${n.slice(0, 8)}…, ${p})`, () => fnmatch(n, p));
});

test("fnmatch agrees with Python's on the cases that matter", () => {
  const cases = [[".env", ".env*", true], [".env.local", ".env.*", true], ["my-secret.txt", "*secret*", true],
    ["Secret.txt", "*secret*", false], ["a.lock", "*.lock", true], ["service-account-x.json", "service-account*.json", true],
    ["id_rsa.pub", "id_rsa*", true], ["envfile", ".env*", false], ["a-lock.json", "*-lock.json", true],
    ["abc", "a?c", true], ["ac", "a?c", false], ["a.b", "a?b", true], ["x.env.prod.local", "*.env.*.local", true],
    ["b", "[abc]", true], ["d", "[!abc]", true], ["a", "[!abc]", false], ["m", "[a-z]", true], ["[", "[", true],
    ["😀.key", "*.key", true], ["é", "?", true]];
  for (const [n, p, want] of cases) assert.equal(fnmatch(n, p), want, `${n} ~ ${p}`);
});
