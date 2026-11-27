// The Limiter gate (SPEC.md "Rate limiting", "Quota-aware stopping"): never more than
// studio_concurrency calls in flight, even when hundreds arrive in one tick, and no new call
// starts once a daily-quota error has paused the run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Limiter } from "../../src/ai/limiter.js";
import { makeFakeError } from "../../src/fakes/models.js";

const tick = (ms = 1) => new Promise(r => setTimeout(r, ms));

test("a burst of 200 calls never exceeds studio_concurrency", async () => {
  const lim = new Limiter(null, { setting: k => ({ studio_concurrency: 2, studio_rpm: 0 })[k] });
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
  const lim = new Limiter(null, { onQuotaPause: () => paused++, setting: k => ({ studio_concurrency: 2, studio_rpm: 0 })[k] });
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
