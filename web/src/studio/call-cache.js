// A reply cache around the Studio's cloud model, keyed by a hash of the whole request, the model
// and NOTES_VERSION (SPEC.md "Caching", "Quota-aware stopping": "Every finished item is already
// in the cache").
//
// generate()'s callStructured asks cachedReply() BEFORE the Limiter, so a replayed call takes no
// concurrency slot and no RPM token, and calls storeReply() only for replies that parsed and
// validated, so a bad reply stays a failed call that a later run retries (W07b rule).
// Resume re-runs generate() through this wrapper: only the calls not in the cache reach the model.
// "Publish what's done" runs it with `offline: true`: a miss throws NotGeneratedError (kind
// "other", never retried) before the Limiter, generate() drops just that item, and
// missingItems() lists what is missing.
// Pure apart from crypto.subtle (browser and Node 24).
import { NOTES_VERSION } from "../ai/prompts.js";
import { assertCloudOnly } from "../ai/cloud-only.js";

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export class NotGeneratedError extends Error {
  constructor() { super("not generated before the daily quota ran out"); this.name = "NotGeneratedError"; }
}

/**
 * @param {{model?: string, generateContent: Function}} model
 * @param {{cache: {get: (k: string) => Promise<any>, set: (k: string, v: any) => Promise<any>}, offline?: boolean}} opts
 */
export function instrumentModel(model, { cache, offline = false }) {
  assertCloudOnly(model);   // the wrapper hides the model, so check it here too
  const name = model.model || "unknown";
  const keyOf = async (request) => `call:${NOTES_VERSION}:${name}:${await sha256Hex(JSON.stringify(request))}`;
  const wrapped = {
    model: name,
    misses: 0,
    /** The stored reply {text, source} for this request, or null. Offline: a miss throws. */
    async cachedReply(request) {
      let hit;
      try { hit = await cache.get(await keyOf(request)); } catch { hit = undefined; }
      if (hit && typeof hit.text === "string") return hit;
      if (offline) { wrapped.misses++; throw new NotGeneratedError(); }
      return null;
    },
    /** Store a reply that parsed and validated. A failed write is only a lost cache entry. */
    async storeReply(request, text, source) {
      try { await cache.set(await keyOf(request), { text, source }); } catch { /* not cached */ }
    },
    async generateContent(request) {
      if (offline) { wrapped.misses++; throw new NotGeneratedError(); }
      return model.generateContent(request);
    },
  };
  return wrapped;
}

/**
 * Every item a partial walkthrough is missing, one `unsupported` entry each (for "Publish what's
 * done"): file, folder and module notes left empty, modules with no tour, and the overview.
 * @param {{index: object, parts: Map<string, object>}} result
 * @returns {string[]}
 */
export function missingItems(result) {
  const why = "not generated before the daily quota ran out";
  const out = [];
  for (const part of result.parts.values()) {
    for (const f of part.files || []) {
      if (f.explained !== "skipped" && !String(f.plain || "").trim()) out.push(`file ${f.path}: ${why}`);
    }
    for (const d of part.folders || []) {
      if (!String(d.plain || "").trim()) out.push(`folder ${d.path || "(root)"}: ${why}`);
    }
  }
  for (const m of result.index.modules || []) {
    if (!String(m.plain || "").trim()) out.push(`module ${m.module}: ${why}`);
    const part = [...result.parts.values()].find(p => p.module === m.module);
    const hasTourFiles = (part?.files || []).some(f => f.explained !== "skipped");
    if (hasTourFiles && !part?.tour) out.push(`tour of ${m.module}: ${why}`);
  }
  if (!String(result.index.overview?.summary || "").trim()) out.push(`overview: ${why}`);
  return out;
}
