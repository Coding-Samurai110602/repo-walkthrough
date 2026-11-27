// End to end with no network and no AI: the committed crafted.zip -> scanOptions -> scan ->
// generate() through the call cache with a fake model that hits the daily quota, then Resume and
// "Publish what's done" (SPEC.md "Quota-aware stopping": one quota error never fails hundreds
// of items; Resume re-runs from the cache).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WEB } from "../helpers.js";
import { repoFromZip } from "../../src/acquire/zip.js";
import { scan } from "../../src/scanner/scan.js";
import { scanOptions } from "../../src/studio/scan-opts.js";
import { generate } from "../../src/studio/generate.js";
import { instrumentModel } from "../../src/studio/call-cache.js";
import { devFakeModel } from "../../src/studio/dev-fake.js";
import { classifyError } from "../../src/ai/quota.js";

const setting = (k) => ({ studio_concurrency: 2, studio_rpm: 0 })[k];
const memCache = () => { const m = new Map(); return { m, get: async k => m.get(k), set: async (k, v) => { m.set(k, v); } }; };

async function scanned() {
  const acquired = { ...repoFromZip(new Uint8Array(readFileSync(join(WEB, "scanner-fixtures", "crafted.zip")))), route: "zip" };
  const dec = new TextDecoder();
  const codeFiles = new Map([...acquired.files].filter(([, b]) => b != null).map(([p, b]) => [p, dec.decode(b)]));
  const opts = scanOptions({ owner: "crafted", repo: "crafted", resolved: { ref: "feature/x", kind: "branch" }, acquired });
  return { map: await scan(acquired.files, opts), codeFiles, opts };
}

test("scan carries source/ref/commit into the map and the generated index", async () => {
  const { map, codeFiles, opts } = await scanned();
  assert.deepEqual([map.source, map.ref, map.commit], ["crafted/crafted", "feature/x", "c".repeat(40)]);
  const model = instrumentModel(devFakeModel({ delayMs: 0 }), { cache: memCache() });
  const { index } = await generate(map, { model, codeFiles, setting });
  assert.deepEqual([index.source, index.ref, index.commit], [opts.source, opts.ref, opts.commit]);
});

test("daily quota pauses; Resume finishes from the cache; nothing is marked failed", { timeout: 60_000 }, async () => {
  const { map, codeFiles } = await scanned();
  const cache = memCache();

  // Full run with no quota, to know how many calls a whole run takes.
  const full = memCache();
  let fullCalls = 0;
  const whole = await generate(map, { model: instrumentModel(devFakeModel({ delayMs: 0 }), { cache: full, onCall: c => { if (!c.cached) fullCalls++; } }), codeFiles, setting });
  assert.ok(fullCalls > 6, `crafted needs more than 6 calls (got ${fullCalls})`);

  // Run 1: the quota runs out after 6 calls.
  let paused = 0;
  const q = devFakeModel({ delayMs: 0, quotaAfter: 6 });
  await assert.rejects(
    () => generate(map, { model: instrumentModel(q, { cache }), codeFiles, setting, onQuotaPause: () => { paused++; } }),
    e => classifyError(e).kind === "daily_quota");
  assert.equal(paused, 1, "one pause, not one failure per item");
  const saved = cache.m.size;
  assert.ok(saved >= 1 && saved <= 6, `finished calls are cached (${saved})`);

  // Publish what's done: offline, from the cache only.
  const off = instrumentModel(devFakeModel({ delayMs: 0, quotaAfter: 0 }), { cache, offline: true });
  const partial = await generate(map, { model: off, codeFiles, setting });
  assert.ok(off.misses > 0);
  assert.ok(partial.index.modules.length > 0, "a partial walkthrough still has its modules");

  // Resume (the quota has reset): only the calls not in the cache reach the model.
  let resumed = 0, hits = 0;
  const r = instrumentModel(devFakeModel({ delayMs: 0 }), { cache, onCall: c => { if (c.cached) hits++; else resumed++; } });
  const done = await generate(map, { model: r, codeFiles, setting });
  assert.equal(hits, saved, "every saved call is answered from the cache");
  assert.equal(resumed + hits, fullCalls, "Resume makes only the missing calls");
  assert.equal(done.index.stats.files_skipped, whole.index.stats.files_skipped, "no file is dropped that a whole run keeps");
  assert.deepEqual(done.index.modules.map(m => m.tour_stops), whole.index.modules.map(m => m.tour_stops));
});

test("a daily quota hit inside a module tour rejects generate() instead of hanging", { timeout: 30_000 }, async () => {
  const { map, codeFiles } = await scanned();
  // Count the calls before the first module_tours call, then run out exactly there.
  let before = 0, phase = "";
  await generate(map, { model: devFakeModel({ delayMs: 0 }), codeFiles, setting,
    onProgress: (p) => { phase = p.phase; } }).catch(() => {});
  const counting = devFakeModel({ delayMs: 0 });
  const orig = counting.generateContent.bind(counting);
  let n = 0; let inTours = false;
  counting.generateContent = (r) => { if (!inTours) before = ++n; return orig(r); };
  await generate(map, { model: counting, codeFiles, setting, onProgress: (p) => { if (p.phase === "module_tours") inTours = true; } });
  assert.ok(phase && before > 0);
  let paused = 0;
  await assert.rejects(
    () => generate(map, { model: devFakeModel({ delayMs: 0, quotaAfter: before }), codeFiles, setting, onQuotaPause: () => paused++ }),
    e => classifyError(e).kind === "daily_quota");
  assert.equal(paused, 1);
});
