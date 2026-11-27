// Rate limiter + retry for Studio model calls (SPEC.md "Phase 1c", "Quota-aware stopping").
// Every Studio call goes through Limiter.run(), which respects concurrency and RPM limits from
// Remote Config, retries 429s and 5xx errors, and pauses the whole run on daily_quota.
//
// Settings keys: studio_concurrency (default 2), studio_rpm (default 10).
// On rate_limit 429: waits retryAfterS from classifyError, max 3 retries.
// On network/server 5xx: exponential back-off (15s, 30s, 60s), max 3 retries.
// On daily_quota: pauses the whole run, calls onQuotaPause(err). No items are marked failed.
// Never retries app_check or aborted.
//
// In production, pass setting() from web/src/firebase/index.js as opts.setting.
// In tests, pass a stub that returns the defaults directly (avoids Firebase import in Node tests).

import { classifyError } from "./quota.js";

const BACKOFF_MS = [15_000, 30_000, 60_000];

// Defaults matching web/src/firebase/settings.js DEFAULTS
const SETTING_DEFAULTS = { studio_concurrency: 2, studio_rpm: 10 };

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

export class Limiter {
  /**
   * @param {object} _cloudModel  unused, present for symmetry; callers pass the model themselves via fn
   * @param {{onQuotaPause?: (err: Error) => void, signal?: AbortSignal, setting?: (key: string) => any}} [opts]
   *
   * opts.setting: a function that returns a Remote Config value by key. In production, pass
   *   setting() from web/src/firebase/index.js. In tests, pass a stub returning defaults.
   *   If omitted, falls back to built-in defaults (studio_concurrency: 2, studio_rpm: 10).
   */
  constructor(_cloudModel, { onQuotaPause, signal, setting } = {}) {
    this._onQuotaPause = onQuotaPause || (() => {});
    this._signal = signal || null;
    this._setting = setting || ((key) => SETTING_DEFAULTS[key]);
    this._active = 0;
    this._queue = [];              // {resolve, reject} waiters for concurrency slot
    this._rpmTokens = [];          // timestamps of calls in the current minute
    this._paused = false;
    this._pausePromise = null;
    this._pauseResolve = null;
  }

  /** Current in-flight count. */
  get active() { return this._active; }

  /**
   * Run one model call with retries. fn is called with no arguments; it should return a Promise.
   * @param {() => Promise<any>} fn
   * @returns {Promise<any>}
   */
  async run(fn) {
    if (this._signal?.aborted) throw this._signal.reason ?? new Error("aborted");

    // Wait for a quota pause to lift.
    while (this._paused && this._pausePromise) await this._pausePromise;

    // Take a concurrency slot. The check and the count happen in the same tick, and a finishing
    // call hands its slot straight to the next waiter, so no burst can pass the gate together.
    const concurrency = this._setting("studio_concurrency");
    if (this._active < concurrency) this._active++;
    else await new Promise((resolve, reject) => { this._queue.push({ resolve, reject }); });

    try {
      await this._waitForRpm();
      // A pause that began while this call waited: no new call starts (SPEC "Quota-aware stopping").
      while (this._paused && this._pausePromise) await this._pausePromise;
      if (this._signal?.aborted) throw this._signal.reason ?? new Error("aborted");
      return await this._callWithRetry(fn);
    } finally {
      this._releaseOne();
    }
  }

  async _waitForRpm() {
    const rpm = this._setting("studio_rpm");
    if (!rpm || rpm <= 0) return;
    // Token bucket over a sliding minute; re-checked after every wait.
    for (;;) {
      const now = Date.now();
      this._rpmTokens = this._rpmTokens.filter(t => t > now - 60_000);
      if (this._rpmTokens.length < rpm) { this._rpmTokens.push(now); return; }
      await sleep(Math.max(0, this._rpmTokens[0] + 60_000 - now + 50));
    }
  }

  async _callWithRetry(fn) {
    let attempt = 0;
    while (true) {
      try {
        return await fn();
      } catch (e) {
        const { kind, retryAfterS } = classifyError(e);

        // These are never retried.
        if (kind === "app_check" || kind === "aborted" || kind === "not_enabled" ||
            kind === "device_unavailable" || kind === "device_context_too_long") {
          throw e;
        }

        // Daily quota: pause the whole run. The error propagates to the caller so the run can stop.
        if (kind === "daily_quota") {
          this._pauseRun(e);
          throw e;
        }

        if (attempt >= 3) throw e;
        attempt++;

        if (kind === "rate_limit") {
          const ms = (retryAfterS != null ? retryAfterS : 60) * 1_000;
          await sleep(ms);
        } else if (kind === "server" || kind === "network") {
          await sleep(BACKOFF_MS[attempt - 1] ?? 60_000);
        } else {
          // "other" — do not retry
          throw e;
        }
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
