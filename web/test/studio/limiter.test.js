// The Limiter gate (SPEC.md "Rate limiting", "Quota-aware stopping"): never more than
// studio_concurrency calls in flight, even when hundreds arrive in one tick, and no new call
// starts once a daily-quota error has paused the run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Limiter } from "../../src/ai/limiter.js";
import { makeFakeError } from "../../src/fakes/models.js";
import { classifyError } from "../../src/ai/quota.js";

const tick = (ms = 1) => new Promise(r => setTimeout(r, ms));

test("a burst of 200 calls never exceeds studio_concurrency", async () => {
  const lim = new Limiter(null, { setting: k => ({ studio_concurrency: 2, studio_rpm: 100000 })[k] });
  let inFlight = 0, peak = 0;
  await Promise.all(Array.from({ length: 200 }, () => lim.run(async () => {
    inFlight++; peak = Math.max(peak, inFlight);
    await tick();
    inFlight--;
    return 1;
  })));
  assert.equal(peak, 2);
  assert.equal(lim.active, 0);
});

test("after a daily-quota error no new call starts; resume() lets them through", async () => {
  let paused = 0, started = 0;
  const lim = new Limiter(null, { onQuotaPause: () => paused++, setting: k => ({ studio_concurrency: 2, studio_rpm: 100000 })[k] });
  const first = lim.run(async () => { started++; throw makeFakeError("daily_quota"); });
  const rest = Array.from({ length: 50 }, () => lim.run(async () => { started++; return 1; }));
  await assert.rejects(first);
  await tick(20);
  assert.equal(paused, 1);
  const before = started;
  assert.ok(before <= 2, `at most the calls already in flight ran (${before})`);
  lim.resume();
  await Promise.all(rest);
  assert.equal(started, 51);
});

const T = "type.googleapis.com/google.rpc.";
const err429 = (retryDelay) => Object.assign(new Error("[429 ] quota"), { code: "fetch-error",
  customErrorData: { status: 429, errorDetails: [{ "@type": T + "QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel" }] },
    ...(retryDelay ? [{ "@type": T + "RetryInfo", retryDelay }] : [])] } });

function recorder() { const waits = []; return { waits, sleep: async (ms) => { waits.push(ms); } }; }
const fast = (k) => ({ studio_concurrency: 2, studio_rpm: 100000 })[k];

test("3 attempts in all; waits 15 s then 30 s without RetryInfo", async () => {
  const r = recorder();
  const lim = new Limiter(null, { setting: fast, sleep: r.sleep });
  let n = 0;
  await assert.rejects(lim.run(async () => { n++; throw makeFakeError("server"); }));
  assert.equal(n, 3);
  assert.deepEqual(r.waits, [15_000, 30_000]);
});

test("RetryInfo.retryDelay is used when present", async () => {
  const r = recorder();
  const lim = new Limiter(null, { setting: fast, sleep: r.sleep });
  let n = 0;
  const out = await lim.run(async () => { if (++n < 3) throw err429("7s"); return "ok"; });
  assert.equal(out, "ok");
  assert.deepEqual(r.waits, [7000, 7000]);
});

test("storm rule: three 429s in a row pause the run as daily_quota", async () => {
  const r = recorder();
  let paused = null;
  const lim = new Limiter(null, { setting: fast, sleep: r.sleep, onQuotaPause: (e) => { paused = e; } });
  await assert.rejects(lim.run(async () => { throw err429("1s"); }), e => classifyError(e).kind === "daily_quota");
  assert.ok(paused && classifyError(paused).kind === "daily_quota");
  // and nothing new starts until resume()
  let started = false;
  const next = lim.run(async () => { started = true; });
  await tick(10);
  assert.equal(started, false);
  lim.resume();
  await next;
  assert.equal(started, true);
});

test("a retry waits while another call has paused the run", async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const lim = new Limiter(null, { setting: fast, sleep: () => gate, onQuotaPause: () => {} });
  let attempts = 0;
  const a = lim.run(async () => { attempts++; if (attempts === 1) throw makeFakeError("server"); return "ok"; });
  await tick(5);                        // a is sleeping before its retry
  await assert.rejects(lim.run(async () => { throw makeFakeError("daily_quota"); }));
  release();
  await tick(10);
  assert.equal(attempts, 1, "no retry sent while paused");
  lim.resume();
  assert.equal(await a, "ok");
  assert.equal(attempts, 2);
});

test("concurrency and rpm settings below 1 are clamped to 1", async () => {
  const lim = new Limiter(null, { setting: k => ({ studio_concurrency: 0, studio_rpm: 100000 })[k] });
  let inFlight = 0, peak = 0;
  await Promise.all(Array.from({ length: 5 }, () => lim.run(async () => { inFlight++; peak = Math.max(peak, inFlight); await tick(); inFlight--; })));
  assert.equal(peak, 1);
  const r = recorder();
  const lim2 = new Limiter(null, { setting: k => ({ studio_concurrency: 2, studio_rpm: -5 })[k], sleep: r.sleep });
  await lim2.run(async () => 1);
  assert.deepEqual(r.waits, [], "the first call under rpm 1 does not wait");
});

test("timing: gate wait is recorded apart from time in flight", async () => {
  const lim = new Limiter(null, { setting: k => ({ studio_concurrency: 1, studio_rpm: 100000 })[k] });
  const t1 = {}, t2 = {};
  await Promise.all([lim.run(() => tick(40), t1), lim.run(() => tick(5), t2)]);
  assert.ok(t2.gate_wait_s >= 0.03, `second call waited for the slot (${t2.gate_wait_s})`);
  assert.ok(t1.duration_s >= 0.03 && t2.duration_s < t2.gate_wait_s + 0.05);
  assert.equal(t1.attempts, 1);
});
