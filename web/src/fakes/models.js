// FAKE GenerativeModel for tests (SPEC.md "Interfaces (A3)", fakes table). No real AI calls in tests.
// Mirrors @firebase/ai 3.1.0 where it matters:
//   - generateContent() resolves to {response} with text(), inferenceSource and usageMetadata;
//   - generateContentStream() resolves to {stream, response}; chunks carry usageMetadata (the last
//     one), but the aggregated response does NOT (the SDK drops it), so callers must use usageOf();
//   - errors have the SDK's shapes, so classifyError() sees them as it would see real ones.
export const __RW_FAKE__ = "models";

const T = "type.googleapis.com/google.rpc.";
/** An error shaped like the real one for a classifyError() kind. */
export function makeFakeError(kind) {
  const fetchErr = (status, message, errorDetails = []) =>
    Object.assign(new Error(message), { name: "FirebaseError", code: "fetch-error", customErrorData: { status, statusText: "", errorDetails } });
  switch (kind) {
    case "daily_quota": return fetchErr(429, "[429 ] You exceeded your current quota, please check your plan and billing details.", [
      { "@type": T + "QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] },
      { "@type": T + "RetryInfo", retryDelay: "60s" }]);
    case "rate_limit": return fetchErr(429, "[429 ] You exceeded your current quota, please check your plan and billing details.", [
      { "@type": T + "QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] },
      { "@type": T + "RetryInfo", retryDelay: "41s" }]);
    case "app_check": return fetchErr(403, "[403 ] App Check token is invalid.");
    case "server": return fetchErr(503, "[503 ] The model is overloaded.");
    case "not_enabled": return Object.assign(new Error("The Firebase AI SDK requires the Firebase AI API to be enabled."), { name: "FirebaseError", code: "api-not-enabled" });
    case "network": return Object.assign(new Error("Error fetching from https://firebasevertexai.googleapis.com/v1beta/...: Failed to fetch"), { name: "FirebaseError", code: "error" });
    case "device_unavailable": return Object.assign(new Error("Local LanguageModel API not available in this environment."), { name: "FirebaseError", code: "api-not-enabled" });
    case "device_context_too_long": return Object.assign(new Error("The input is too large."), { name: "QuotaExceededError" });
    case "device_output_limit": return Object.assign(new Error("The response exceeded output limits and was truncated."), { name: "QuotaExceededError" });
    case "aborted": return Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
    default: return new Error(`fake error: ${kind}`);
  }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * @param {object} [o]
 * @param {string} [o.text]            reply text (default: a short canned sentence)
 * @param {object} [o.json]            reply as JSON (overrides text with JSON.stringify(json))
 * @param {"in_cloud"|"on_device"} [o.source]
 * @param {number} [o.delayMs]         before the first byte
 * @param {number} [o.chunks]          how many stream chunks to split the reply into
 * @param {string|null} [o.error]      a classifyError kind to throw
 * @param {"call"|"stream"} [o.errorAt] throw when called, or mid-stream after the first chunk
 * @param {{promptTokenCount: number, candidatesTokenCount: number}|null} [o.usage]
 */
export function fakeModel(o = {}) {
  const opt = { text: "This is a fake answer.", source: "in_cloud", delayMs: 0, chunks: 3, error: null,
                errorAt: "call", usage: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 }, ...o };
  const reply = opt.json !== undefined ? JSON.stringify(opt.json) : opt.text;
  const usage = opt.source === "on_device" ? null : opt.usage;   // Nano reports no usage
  const calls = [];
  const resp = (text, withUsage) => ({
    text: () => text, inferenceSource: opt.source,
    candidates: [{ content: { role: "model", parts: [{ text }] } }],
    ...(withUsage && usage ? { usageMetadata: usage } : {}),
  });
  return {
    calls,
    async generateContent(request) {
      calls.push(request);
      await sleep(opt.delayMs);
      if (opt.error) throw makeFakeError(opt.error);
      return { response: resp(reply, true) };
    },
    async generateContentStream(request) {
      calls.push(request);
      await sleep(opt.delayMs);
      if (opt.error && opt.errorAt === "call") throw makeFakeError(opt.error);
      const n = Math.max(1, opt.chunks), size = Math.ceil(reply.length / n) || 1;
      const pieces = [];
      for (let i = 0; i < reply.length; i += size) pieces.push(reply.slice(i, i + size));
      if (!pieces.length) pieces.push("");
      let fail;
      const failed = new Promise((_, reject) => { fail = reject; });
      failed.catch(() => {});
      const midError = opt.error && opt.errorAt === "stream" ? makeFakeError(opt.error) : null;
      async function* stream() {
        for (let i = 0; i < pieces.length; i++) {
          if (midError && i === 1) throw midError;
          yield resp(pieces[i], i === pieces.length - 1);
        }
      }
      // Like the SDK, response settles on its own (it aggregates from its own copy of the stream),
      // so a caller that only awaits response sees the mid-stream error too.
      if (midError) setTimeout(() => fail(midError), 0);
      const response = midError ? failed : Promise.resolve(resp(reply, false));
      return { stream: stream(), response };
    },
  };
}
