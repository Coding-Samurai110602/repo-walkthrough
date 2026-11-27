// Rate limiter + retry for Studio model calls (SPEC.md "Rate limiting", "Retries",
// "Quota-aware stopping"). Every Studio call that reaches the model goes through Limiter.run().
//
// Settings keys: studio_concurrency (default 2), studio_rpm (default 10), both clamped to >= 1.
// Retries: 3 attempts in all for network errors, 5xx and per-minute 429s. The wait is the error's
//   RetryInfo.retryDelay when it has one, otherwise 15 s, then 30 s. No retry on other 4xx.
// Storm rule: three 429s in a row (all 3 attempts of one call) count as daily_quota.
// On daily_quota: pauses the whole run and calls onQuotaPause(err). No items are marked failed,
//   no new call starts, and no retry is sent while paused.
// Timing (Phase 1b "Timing"): run(fn, timing) fills timing.gate_wait_s (waiting for a slot, an
//   RPM token or a pause) apart from timing.duration_s (in flight, retries included) and
//   timing.attempts.
//
// In production, pass setting() from web/src/firebase/index.js as opts.setting.
// In tests, pass a stub that returns the values directly (avoids Firebase import in Node tests).

import { classifyError } from "./quota.js";

const BACKOFF_MS = [15_000, 30_000];
const MAX_ATTEMPTS = 3;

// Defaults matching web/src/firebase/settings.js DEFAULTS
const SETTING_DEFAULTS = { studio_concurrency: 2, studio_rpm: 10 };

const realSleep = (ms) => new Promise(r => setTimeout(r, ms));

/** The error a 429 storm becomes: classifyError() reads quotaStorm as daily_quota. */
export function stormError(last) {
  return Object.assign(new Error(`Three 429s in a row: treated as the daily quota. Last: ${last?.message || last}`),
    { name: "QuotaStormError", quotaStorm: true, cause: last });
}

export class Limiter {
  /**
   * @param {object} _cloudModel  unused, present for symmetry; callers pass the model themselves via fn
   * @param {{onQuotaPause?: (err: Error) => void, onEvent?: (e: object) => void, signal?: AbortSignal,
   *          setting?: (key: string) => any, sleep?: (ms: number) => Promise<void>}} [opts]
   */
  constructor(_cloudModel, { onQuotaPause, onEvent, signal, setting, sleep } = {}) {
    this._onQuotaPause = onQuotaPause || (() => {});
    this.onEvent = onEvent || (() => {});
    this._signal = signal || null;
    this._setting = setting || ((key) => SETTING_DEFAULTS[key]);
    this._sleep = sleep || realSleep;
    this._active = 0;
    this._queue = [];              // {resolve, reject} waiters for a concurrency slot
    this._rpmTokens = [];          // timestamps of calls in the current minute
    this._paused = false;
    this._pausePromise = null;
    this._pauseResolve = null;
    this.callCount = 0;            // call ids for model_call events
    this.acquisitions = 0;         // slots taken (tests: replayed calls take none)
  }

  /** Current in-flight count. */
  get active() { return this._active; }

  _num(key) {
    const n = Math.floor(Number(this._setting(key)));
    return Number.isFinite(n) && n >= 1 ? n : 1;
  }

  async _waitWhilePaused() {
    while (this._paused && this._pausePromise) await this._pausePromise;
  }

  /**
   * Run one model call with retries. fn is called with no arguments; it should return a Promise.
   * @param {() => Promise<any>} fn
   * @param {{gate_wait_s?: number, duration_s?: number, attempts?: number}} [timing]  filled in
   * @returns {Promise<any>}
   */
  async run(fn, timing = {}) {
    if (this._signal?.aborted) throw this._signal.reason ?? new Error("aborted");
    const t0 = Date.now();

    await this._waitWhilePaused();

    // Take a concurrency slot. The check and the count happen in the same tick, and a finishing
    // call hands its slot straight to the next waiter, so no burst can pass the gate together.
    if (this._active < this._num("studio_concurrency")) this._active++;
    else await new Promise((resolve, reject) => { this._queue.push({ resolve, reject }); });
    this.acquisitions++;

    try {
      await this._waitForRpm();
      // A pause that began while this call waited: no new call starts.
      await this._waitWhilePaused();
      if (this._signal?.aborted) throw this._signal.reason ?? new Error("aborted");
      const t1 = Date.now();
      timing.gate_wait_s = (t1 - t0) / 1000;
      try {
        return await this._callWithRetry(fn, timing);
      } finally {
        timing.duration_s = (Date.now() - t1) / 1000;
      }
    } finally {
      this._releaseOne();
    }
  }

  async _waitForRpm() {
    const rpm = this._num("studio_rpm");
    // Token bucket over a sliding minute; re-checked after every wait.
    for (;;) {
      const now = Date.now();
      this._rpmTokens = this._rpmTokens.filter(t => t > now - 60_000);
      if (this._rpmTokens.length < rpm) { this._rpmTokens.push(now); return; }
      await this._sleep(Math.max(0, this._rpmTokens[0] + 60_000 - now + 50));
    }
  }

  async _callWithRetry(fn, timing) {
    let rateLimited = 0;
    for (let attempt = 1; ; attempt++) {
      timing.attempts = attempt;
      try {
        return await fn();
      } catch (e) {
        const { kind, retryAfterS } = classifyError(e);
        if (kind === "daily_quota") { this._pauseRun(e); throw e; }
        if (kind === "rate_limit") rateLimited++;
        else if (kind !== "server" && kind !== "network") throw e;   // other 4xx, app_check, aborted, …
        if (attempt >= MAX_ATTEMPTS) {
          if (rateLimited === MAX_ATTEMPTS) {   // storm rule
            const storm = stormError(e);
            this._pauseRun(storm);
            throw storm;
          }
          throw e;
        }
        const ms = retryAfterS != null ? retryAfterS * 1000 : BACKOFF_MS[attempt - 1];
        await this._sleep(ms);
        // A run paused meanwhile (by another call) sends nothing new, retries included.
        await this._waitWhilePaused();
        if (this._signal?.aborted) throw this._signal.reason ?? new Error("aborted");
      }
    }
  }

  _pauseRun(err) {
    if (this._paused) return;
    this._paused = true;
    this._pausePromise = new Promise(resolve => { this._pauseResolve = resolve; });
    this._onQuotaPause(err);
  }

  /** Resume after a quota pause (called by the owner if they want to continue). */
  resume() {
    if (!this._paused) return;
    this._paused = false;
    if (this._pauseResolve) { this._pauseResolve(); this._pauseResolve = null; }
    this._pausePromise = null;
  }

  /** Hand the slot to the next waiter, or free it. */
  _releaseOne() {
    const next = this._queue.shift();
    if (next) next.resolve();
    else this._active--;
  }
}
