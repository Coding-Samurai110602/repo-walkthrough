// Error classification for every AI call (SPEC.md "Interfaces (A3)" §9 and "Quota-aware stopping").
// Based on @firebase/ai 3.1.0's error shapes: HTTP errors are AIError code "fetch-error" with
// customErrorData {status, statusText, errorDetails}; a 403 SERVICE_DISABLED is "api-not-enabled";
// a failed fetch is code "error" ("Error fetching from ..."); ONLY_ON_DEVICE with Nano unavailable
// throws "api-not-enabled" ("Local LanguageModel API not available") or "unsupported".
// daily_quota is a heuristic (the docs don't document per-day identifiers): a 429 whose
// QuotaFailure has a quotaId containing "PerDay". The message text alone is not enough.
// Nano throws QuotaExceededError (DOMException code 22) both for a prompt over its input limit ("The
// input is too large.") and for an answer that ran past its output limit ("The response exceeded output
// limits and was truncated."); only the message tells them apart (Issue 52, findings 2 and 3).
// App Check failures come back as 403, or as 401 "Firebase App Check token is invalid." when the
// browser's debug token isn't registered (Safari in Issue 52).

/**
 * @param {unknown} e
 * @returns {{kind: string, status: number|null, retryAfterS: number|null, quotaIds: string[], message: string}}
 */
export function classifyError(e) {
  const err = /** @type {any} */ (e) || {};
  const data = err.customErrorData || {};
  const details = Array.isArray(data.errorDetails) ? data.errorDetails : [];
  const status = Number.isInteger(data.status) ? data.status : null;
  const msg = String(err.message || err || "");
  const quotaIds = [];
  let retryAfterS = null;
  for (const d of details) {
    const t = String(d?.["@type"] || "");
    if (t.endsWith("RetryInfo") && d.retryDelay) {
      const s = parseFloat(String(d.retryDelay));
      if (Number.isFinite(s)) retryAfterS = s;
    }
    if (t.endsWith("QuotaFailure")) for (const v of d.violations || []) quotaIds.push(String(v?.quotaId || ""));
  }
  const out = (kind) => ({ kind, status, retryAfterS, quotaIds, message: msg.slice(0, 500) });

  // The SDK's own 180 s request timeout also aborts, with "Timeout has expired." (index.esm.js);
  // that is a slow server to retry, not a user cancel, and not the reader being offline (Issue 29 L1).
  // The Limiter's storm rule: three 429s in a row after their retry waits count as daily quota.
  if (err.quotaStorm === true) return out("daily_quota");
  if (err.name === "AbortError") return out(/Timeout has expired/i.test(msg) ? "server" : "aborted");
  if (status === 429 || /RESOURCE_EXHAUSTED/.test(msg))
    return out(quotaIds.some(q => /PerDay/i.test(q)) ? "daily_quota" : "rate_limit");
  if (err.code === "api-not-enabled" && /Local LanguageModel/i.test(msg)) return out("device_unavailable");
  if (err.code === "unsupported" || err.name === "NotSupportedError") return out("device_unavailable");
  if (err.name === "QuotaExceededError")
    return out(/output limit|truncated/i.test(msg) ? "device_output_limit" : "device_context_too_long");
  if (err.code === "api-not-enabled") return out("not_enabled");
  if ((status === 401 || status === 403) && /app.?check/i.test(msg)) return out("app_check");
  if (status !== null && status >= 500) return out("server");
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (offline || err.name === "TypeError" || (err.code === "error" && /Error fetching from/.test(msg))) return out("network");
  return out("other");
}
