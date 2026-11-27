// Production builds must contain no fakes and no dev page (SPEC.md "Interfaces (A3)": "Production
// builds never include fakes/"). Builds into a temp folder with Vite's JS API; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { WEB } from "./helpers.js";

function walk(dir) {
  return readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
}

test("vite build: no fakes, no dev page, Firebase present", { timeout: 120_000 }, async () => {
  const out = mkdtempSync(join(tmpdir(), "rw-build-"));
  try {
    await build({ root: WEB, logLevel: "silent", mode: "production", build: { outDir: out, emptyOutDir: true, sourcemap: true } });
    const files = walk(out);
    assert.ok(files.some(f => f.endsWith("index.html")), "index.html built");
    const rel = files.map(f => f.slice(out.length + 1));
    assert.ok(!rel.some(f => f.startsWith("dev/") || f.startsWith("dev-data/")), `no dev page or dev data: ${rel.join(", ")}`);
    const js = files.filter(f => f.endsWith(".js")).map(f => readFileSync(f, "utf8")).join("\n");
    assert.ok(!js.includes("__RW_FAKE__"), "no fake module in the build");
    // Minifying renames things, so also check what the source maps say went into the bundle.
    const sources = files.filter(f => f.endsWith(".js.map")).flatMap(f => JSON.parse(readFileSync(f, "utf8")).sources || []);
    assert.ok(sources.length > 0, "source maps were written");
    const leaked = sources.filter(s => /(^|\/)src\/(fakes|dev)\//.test(s));
    assert.deepEqual(leaked, [], "no file from src/fakes/ or src/dev/ in the bundle");
    assert.ok(!js.includes("loadSampleWalkthrough"), "no fake data loader in the build");
    assert.ok(js.includes("repo-walkthrough"), "the Firebase config is in the build");
    assert.ok(!/FIREBASE_APPCHECK_DEBUG_TOKEN\s*=\s*"[^"]/.test(js), "no debug token string");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("the deployed build config writes no source maps (Issue 27, item 3)", async () => {
  const cfg = (await import("../vite.config.js")).default;
  const c = typeof cfg === "function" ? cfg({ command: "build", mode: "production" }) : cfg;
  assert.equal(c.build.sourcemap, false);
});
