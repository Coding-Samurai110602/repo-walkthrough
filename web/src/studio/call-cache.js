// Wraps the Studio's cloud model so every structured call is (1) logged with its inferenceSource
// and token use, and (2) cached by a hash of the whole request, the model and NOTES_VERSION
// (SPEC.md "Caching", "Quota-aware stopping": "Every finished item is already in the cache").
//
// Resume re-runs generate() through this wrapper: every call that finished before the daily
// quota ran out is answered from the cache, so only the missing items cost quota.
// "Publish what's done" runs it with `offline: true`: a cache miss fails that one call (kind
// "other", never retried), generate() drops just that item, and `misses` counts what is missing.
// Only replies that parse as JSON are cached, so a bad reply stays a failed call (W07b rule).
// Pure apart from crypto.subtle (browser and Node 24): tested in test/studio/call-cache.test.js.
import { NOTES_VERSION } from "../ai/prompts.js";
import { usageOf } from "../ai/usage.js";

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export class NotGeneratedError extends Error {
  constructor() { super("not generated before the daily quota ran out"); this.name = "NotGeneratedError"; }
}

/**
 * @param {{model?: string, generateContent: Function}} model
 * @param {{cache: {get: (k: string) => Promise<any>, set: (k: string, v: any) => Promise<any>},
 *          onCall?: (c: {source: string, tokens: number, cached: boolean}) => void,
 *          offline?: boolean}} opts
 */
export function instrumentModel(model, { cache, onCall = () => {}, offline = false }) {
  const name = model.model || "unknown";
  const wrapped = {
    model: name,
    misses: 0,
    async generateContent(request) {
      const key = `call:${NOTES_VERSION}:${name}:${await sha256Hex(JSON.stringify(request))}`;
      let hit;
      try { hit = await cache.get(key); } catch { hit = undefined; }
      if (hit && typeof hit.text === "string") {
        onCall({ source: hit.source || "in_cloud", tokens: 0, cached: true });
        return { response: { text: () => hit.text, inferenceSource: hit.source || "in_cloud" } };
      }
      if (offline) { wrapped.misses++; throw new NotGeneratedError(); }
      const result = await model.generateContent(request);
      const resp = result.response;
      const source = resp.inferenceSource || "in_cloud";
      const usage = usageOf(result);
      onCall({ source, tokens: (usage?.input || 0) + (usage?.output || 0), cached: false });
      let text = "";
      try { text = resp.text(); JSON.parse(text); await cache.set(key, { text, source }); } catch { /* not cached */ }
      return result;
    },
  };
  return wrapped;
}
