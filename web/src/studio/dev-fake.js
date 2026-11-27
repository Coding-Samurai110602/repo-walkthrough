// DEV ONLY: a fake GenerativeModel for the Studio page (?fake=models). The page imports this file
// only inside `if (import.meta.env.DEV)`, so production builds drop it (test/build.test.js checks
// the marker below). It answers every structured call with a minimal object that fits the
// request's responseSchema, so the whole pipeline runs with no AI calls and no quota.
// ?fake=models&quota_after=N throws a real-shaped daily-quota 429 (QuotaFailure ...PerDay...)
// from call N+1 on, to try the pause UI; ?fake_delay=ms slows every call down.
import { makeFakeError } from "../fakes/models.js";

export const __RW_FAKE__ = "studio-dev-model";

const EMPTY_KEYS = new Set(["file", "symbol", "path"]);

function fill(schema, key) {
  if (!schema || typeof schema !== "object") return null;
  switch (schema.type) {
    case "object": {
      const out = {};
      for (const [k, v] of Object.entries(schema.properties || {})) {
        if ((schema.required || []).includes(k) || v.type !== "integer") out[k] = fill(v, k);
      }
      return out;
    }
    case "array": return [0, 1, 2].map(() => fill(schema.items, key));
    case "integer": case "number": return 1;
    case "boolean": return key === "supported" ? true : false;
    case "string":
      if (EMPTY_KEYS.has(key)) return "";
      if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
      return `Fake ${key || "text"}: this part reads the input and passes it on.`;
    default: return null;
  }
}

/** @param {{quotaAfter?: number|null, delayMs?: number}} [o] */
export function devFakeModel({ quotaAfter = null, delayMs = 30 } = {}) {
  let n = 0;
  return {
    model: "fake-studio-model",
    /** Pretend midnight Pacific has passed: Resume then goes through. */
    resetQuota() { quotaAfter = null; },
    async generateContent(request) {
      const nth = ++n;   // counted when the call starts, as the real quota counts requests
      await new Promise(r => setTimeout(r, delayMs));
      if (quotaAfter != null && nth > quotaAfter) throw makeFakeError("daily_quota");
      const schema = request?.generationConfig?.responseSchema;
      const text = JSON.stringify(fill(schema, "") ?? {});
      return { response: { text: () => text, inferenceSource: "in_cloud",
                           usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40, totalTokenCount: 160 } } };
    },
  };
}
