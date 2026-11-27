// web/src/data/load.js — the WalkthroughData loader with its dependencies injected
// (SPEC.md "Interfaces (A3)" §2, "Firestore data", "Viewer (reader)" offline copy).
// Pure: no Firebase, no IndexedDB, no fakes. web/src/data/index.js wires the real ones in;
// tests pass a fake readDoc, an in-memory store and a fake fetchText.
//
//   deps.readDoc(segments: string[]) -> Promise<object|null>   document data, null when missing;
//                                       throws {code} as FirestoreError does ('permission-denied', 'unavailable', …)
//   deps.store                          offline copy, see memoryStore() for the shape
//   deps.fetchText(url) -> Promise<string|null>                 raw file text, null on 404 / error
//   deps.online() -> boolean                                    navigator.onLine
//   deps.now() -> Date
//
// Firestore layout (SPEC.md "Firestore data"):
//   walkthroughs/{id}                    parent: {owner_name, visibility, status, source, commit, blobs: [{name, chunks}], …}
//   walkthroughs/{id}/blobs/{name}~{k}   {name, k, data}: one UTF-8 JSON text cut into chunks, joined in k order

/** @typedef {object} WalkthroughData   SPEC.md "Interfaces (A3)" §2 (shape fixed; extras go in walkthroughMeta)
 * @property {string} id                     link id, or "sample" / "fixture:<name>"
 * @property {object} index                  Data v2 index
 * @property {(module: string) => Promise<object>} part   one module's Part; cached; works offline once saved
 * @property {() => Promise<object[]>} allParts            every Part, loaded once and cached
 * @property {(path: string) => Promise<string | null>} fileText
 *           code at index.commit (raw.githubusercontent.com, or the offline copy); null if unavailable
 * @property {boolean} offline              true when served from the saved copy */

/** The one message a reader sees for a refused, missing or unreadable walkthrough. */
export const NOT_AVAILABLE = "This walkthrough is private or doesn't exist.";
export const DAMAGED = "This walkthrough's data is damaged or in a format this viewer can't read.";
export const OFFLINE_NO_COPY = "You're offline, and this walkthrough hasn't been saved on this device yet.";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;           // publish.js makes 20-char auto-IDs; ids published earlier are 22 and still load
const BLOB_NAME_RE = /^[A-Za-z0-9._-]{1,120}$/;   // never a "/" (it would change the document path)
const MAX_CHUNKS = 64;                            // 64 × 900 KB, far past any real part
const READ_TIMEOUT_MS = 12_000;

/** An error whose message is safe to show to the reader. `kind`: missing | damaged | offline. */
export class WalkthroughError extends Error {
  constructor(kind, message) { super(message); this.name = "WalkthroughError"; this.kind = kind; this.userFacing = true; }
}

const isObj = x => !!x && typeof x === "object" && !Array.isArray(x);
const REFUSED = new Set(["permission-denied", "not-found", "unauthenticated", "invalid-argument"]);
/** True when the error means "no such document for you", not "can't reach the server". */
export function isRefusal(err) { return !!err && REFUSED.has(err.code); }

/** A repo path that may go into a raw URL: relative, "/" only, no empty, "." or ".." segment. */
export function safePath(p) {
  return typeof p === "string" && p !== "" && p.length < 1024 && !p.includes("\\") && !p.includes("\0") &&
    p.split("/").every(x => x !== "" && x !== "." && x !== "..");
}
const SOURCE_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const COMMIT_RE = /^(?:[0-9a-f]{7,40}|[0-9a-f]{64})$/;

/** raw.githubusercontent.com URL for a file at the walkthrough's commit (never a branch), or null. */
export function rawUrl(index, path) {
  if (!isObj(index) || !SOURCE_RE.test(String(index.source)) || !COMMIT_RE.test(String(index.commit)) || !safePath(path)) return null;
  return `https://raw.githubusercontent.com/${index.source}/${index.commit}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** Throws WalkthroughError("damaged") unless `index` has the Data v2 index shape the viewer relies on. */
export function validateIndex(index) {
  const ok = isObj(index) && Number(index.schema_version) === 2 &&
    typeof index.repo === "string" && typeof index.source === "string" && typeof index.commit === "string" &&
    isObj(index.graph) && Array.isArray(index.graph.nodes) && Array.isArray(index.graph.edges) &&
    Array.isArray(index.modules) && Array.isArray(index.flows) && Array.isArray(index.parts) &&
    index.parts.every(p => isObj(p) && typeof p.module === "string" && typeof p.file === "string") &&
    (index.overview == null || isObj(index.overview));
  if (!ok) throw new WalkthroughError("damaged", DAMAGED);
  return index;
}

/** Throws WalkthroughError("damaged") unless `part` is a Data v2 part for `module`. */
export function validatePart(part, module) {
  const ok = isObj(part) && Number(part.schema_version) === 2 && part.module === module &&
    Array.isArray(part.files) && part.files.every(f => isObj(f) && typeof f.path === "string") &&
    (part.folders == null || Array.isArray(part.folders)) &&
    (part.file_edges == null || Array.isArray(part.file_edges)) &&
    (part.tour == null || (isObj(part.tour) && Array.isArray(part.tour.stops)));
  if (!ok) throw new WalkthroughError("damaged", DAMAGED);
  return part;
}

/** The blob list from the parent document, as a Map name -> chunks. Invalid entries are dropped. */
function blobList(parent) {
  const out = new Map();
  for (const b of Array.isArray(parent.blobs) ? parent.blobs : []) {
    if (!isObj(b) || !BLOB_NAME_RE.test(String(b.name))) continue;
    const n = Number(b.chunks);
    if (Number.isInteger(n) && n >= 1 && n <= MAX_CHUNKS) out.set(b.name, n);
  }
  return out;
}

/** The blob that holds a module's part: the index's file name, or "part-NNN" (SPEC.md), whichever exists. */
export function partBlobName(blobs, file) {
  const m = /^(?:.*\.)?part-(\d{3,4})(?:\.json)?$/.exec(String(file));
  for (const c of [file, m && `part-${m[1]}`, m && `walkthrough.part-${m[1]}.json`]) if (c && blobs.has(c)) return c;
  return null;
}

function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error("timeout"), { code: "unavailable" })), ms); })])
    .finally(() => clearTimeout(t));
}

/** Read one blob's chunks k = 0..n-1, check each, join them in order and parse the JSON. */
export async function readBlob(readDoc, id, name, chunks) {
  const docs = await Promise.all(Array.from({ length: chunks }, (_, k) =>
    withTimeout(readDoc(["walkthroughs", id, "blobs", `${name}~${k}`]), READ_TIMEOUT_MS)));
  const texts = docs.map((d, k) => {
    if (!isObj(d) || typeof d.data !== "string") throw new WalkthroughError("damaged", DAMAGED);
    if ((d.k != null && Number(d.k) !== k) || (d.name != null && d.name !== name)) throw new WalkthroughError("damaged", DAMAGED);
    return d.data;
  });
  try { return JSON.parse(texts.join("")); } catch { throw new WalkthroughError("damaged", DAMAGED); }
}

/** A stamp for one published version: a saved copy with another stamp is stale. */
function stampOf(parent, index) {
  const u = parent.updated_at;
  const t = u && typeof u.toMillis === "function" ? u.toMillis() : u && typeof u.seconds === "number" ? u.seconds * 1000 : String(u ?? "");
  return [index.commit, index.generated_at || "", t].join("|");
}

/** Notes metadata the viewer shows but WalkthroughData doesn't carry (kept off the interface shape). */
const META = new WeakMap();
/** @returns {{ownerName: string, savedAt: string|null}} */
export function walkthroughMeta(data) { return META.get(data) || { ownerName: "", savedAt: null }; }

function cleanName(x) { return typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, 80) : ""; }

/**
 * Load walkthroughs/{id}: the parent, the index blob, then parts on demand. Falls back to the saved
 * copy when the server can't be reached. Errors are WalkthroughError with a reader-safe message.
 * @returns {Promise<object>} WalkthroughData (SPEC.md "Interfaces (A3)" §2)
 */
export async function loadWalkthroughWith(id, deps) {
  const { readDoc, store, fetchText, online = () => true, now = () => new Date() } = deps;
  if (typeof id !== "string" || !ID_RE.test(id)) throw new WalkthroughError("missing", NOT_AVAILABLE);

  let parent = null, index = null, netErr = null;
  if (online()) {
    try {
      parent = await withTimeout(readDoc(["walkthroughs", id]), READ_TIMEOUT_MS);
      if (!isObj(parent)) { await forget(store, id); throw new WalkthroughError("missing", NOT_AVAILABLE); }
      const blobs = blobList(parent);
      const indexName = ["index", "walkthrough.index.json"].find(n => blobs.has(n));
      if (!indexName) throw new WalkthroughError("damaged", DAMAGED);
      index = validateIndex(await readBlob(readDoc, id, indexName, blobs.get(indexName)));
      return await onlineData(id, parent, blobs, index, { readDoc, store, fetchText, now });
    } catch (err) {
      if (err instanceof WalkthroughError) throw err;
      if (isRefusal(err)) { await forget(store, id); throw new WalkthroughError("missing", NOT_AVAILABLE); }
      netErr = err;                      // network / unavailable: try the saved copy
    }
  }
  const saved = store ? await store.getIndex(id).catch(() => null) : null;
  if (saved && isObj(saved.index)) {
    try { validateIndex(saved.index); } catch { throw new WalkthroughError("damaged", DAMAGED); }
    return offlineData(id, saved, store);
  }
  if (netErr || !online()) throw new WalkthroughError("offline", OFFLINE_NO_COPY);
  throw new WalkthroughError("missing", NOT_AVAILABLE);
}

/** The server says this reader may not have it (refused, or gone): drop the saved copy too, so a reader
 *  whose access was revoked or whose link was unpublished loses the offline copy. Network failures never get here. */
async function forget(store, id) {
  if (store) await store.remove(id).catch(() => {});
}

async function onlineData(id, parent, blobs, index, { readDoc, store, fetchText, now }) {
  const stamp = stampOf(parent, index);
  const ownerName = cleanName(parent.owner_name);
  if (store) {
    try {
      const prev = await store.getIndex(id);
      if (prev && prev.stamp !== stamp) await store.clear(id);     // a new version: drop the stale parts and files
      await store.putIndex(id, { index, stamp, ownerName, savedAt: now().toISOString() });
    } catch { /* the offline copy is best effort */ }
  }
  // index.parts[i].blob ("part-NNN", written by publish) wins; else the Phase 1c file name or its digits
  const blobOf = new Map(index.parts.map(p => [p.module,
    typeof p.blob === "string" && blobs.has(p.blob) ? p.blob : partBlobName(blobs, p.file)]));
  const parts = new Map();
  const part = (module) => {
    if (!parts.has(module)) {
      const p = (async () => {
        const name = blobOf.get(module) || null;
        if (!name) throw new WalkthroughError("damaged", DAMAGED);
        let data;
        try {
          data = validatePart(await readBlob(readDoc, id, name, blobs.get(name)), module);
        } catch (err) {
          if (err instanceof WalkthroughError) throw err;
          const saved = store ? await store.getPart(id, module, stamp).catch(() => null) : null;   // went offline mid-read
          if (saved) return saved;
          throw new WalkthroughError(isRefusal(err) ? "missing" : "offline", isRefusal(err) ? NOT_AVAILABLE : "This part couldn't be loaded. Check the connection and try again.");
        }
        if (store) store.putPart(id, module, stamp, data).catch(() => {});
        return data;
      })();
      p.catch(() => parts.delete(module));   // a failed load may be retried
      parts.set(module, p);
    }
    return parts.get(module);
  };
  let all = null;
  const texts = new Map();
  const fileText = (path) => {
    const url = rawUrl(index, path);
    if (!url || index.visibility === "private") return Promise.resolve(null);
    if (!texts.has(path)) {
      const p = (async () => {
        const saved = store ? await store.getFile(id, path).catch(() => null) : null;   // code at a commit never changes
        if (typeof saved === "string") return saved;
        const text = await fetchText(url).catch(() => null);
        if (typeof text === "string" && store) store.putFile(id, path, text).catch(() => {});
        return typeof text === "string" ? text : null;
      })();
      p.then(t => { if (t == null) texts.delete(path); });
      texts.set(path, p);
    }
    return texts.get(path);
  };
  const data = {
    id, index, offline: false, part,
    allParts: () => (all ??= Promise.all(index.parts.map(p => part(p.module))).catch(e => { all = null; throw e; })),
    fileText,
  };
  META.set(data, { ownerName, savedAt: null });
  return data;
}

function offlineData(id, saved, store) {
  const index = saved.index;
  const known = new Set(index.parts.map(p => p.module));
  const part = async (module) => {
    const p = known.has(module) ? await store.getPart(id, module, saved.stamp).catch(() => null) : null;
    if (!p) throw new WalkthroughError("offline", "This part isn't in the offline copy. Reconnect to read it.");
    return p;
  };
  const data = {
    id, index, offline: true, part,
    allParts: () => Promise.all(index.parts.map(p => part(p.module))),
    fileText: async (path) => (safePath(path) ? (await store.getFile(id, path).catch(() => null)) ?? null : null),
  };
  META.set(data, { ownerName: cleanName(saved.ownerName), savedAt: typeof saved.savedAt === "string" ? saved.savedAt : null });
  return data;
}

/** Every file a tour stop cites: flows from the index, module tours from the parts given. */
export function citedFiles(index, parts) {
  const out = new Set();
  const add = t => { for (const s of (isObj(t) && Array.isArray(t.stops) ? t.stops : [])) if (isObj(s?.ref) && safePath(s.ref.file)) out.add(s.ref.file); };
  for (const f of Array.isArray(index.flows) ? index.flows : []) add(f);
  for (const p of parts) add(p && p.tour);
  return [...out];
}

/**
 * Save the whole walkthrough on this device: every part, then every file the tours cite (at commit).
 * part() and fileText() store what they load, so this only has to ask for everything, a few at a time.
 * @param {object} data  WalkthroughData from loadWalkthrough (online)
 * @param {{onProgress?: (done: number, total: number) => void, concurrency?: number}} [opts]
 * @returns {Promise<{parts: number, files: number, failed: number}>}
 */
export async function saveOfflineCopy(data, { onProgress = () => {}, concurrency = 3 } = {}) {
  if (!data || data.offline) return { parts: 0, files: 0, failed: 0 };
  const mods = data.index.parts.map(p => p.module);
  let done = 0, failed = 0, total = mods.length;
  const pool = async (items, fn) => {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (i < items.length) {
        const x = items[i++];
        try { if ((await fn(x)) == null) failed++; } catch { failed++; }
        onProgress(++done, total);
      }
    }));
  };
  const parts = [];
  await pool(mods, async m => { const p = await data.part(m); parts.push(p); return p; });
  // A private repo's code is never fetched (fileText returns null on purpose): nothing to save, nothing failed.
  const files = data.index.visibility === "private" ? [] : citedFiles(data.index, parts);
  total += files.length;
  onProgress(done, total);
  await pool(files, f => data.fileText(f));
  return { parts: parts.length, files: files.length, failed };
}

/** An in-memory offline store with the same shape as idb.js (tests, and the fallback without IndexedDB). */
export function memoryStore() {
  const idx = new Map(), parts = new Map(), files = new Map();
  const k = (id, x) => `${id}\u0000${x}`;
  return {
    async getIndex(id) { return idx.get(id) ?? null; },
    async putIndex(id, rec) { idx.set(id, structuredClone(rec)); },
    async getPart(id, module, stamp) { const r = parts.get(k(id, module)); return r && r.stamp === stamp ? r.part : null; },
    async putPart(id, module, stamp, part) { parts.set(k(id, module), { stamp, part }); },
    async getFile(id, path) { return files.get(k(id, path)) ?? null; },
    async putFile(id, path, text) { files.set(k(id, path), text); },
    async remove(id) { idx.delete(id); await this.clear(id); },
    async clear(id) { for (const m of [parts, files]) for (const key of [...m.keys()]) if (key.startsWith(id + "\u0000")) m.delete(key); },
  };
}
