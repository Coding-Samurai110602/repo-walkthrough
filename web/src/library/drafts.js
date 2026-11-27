// Read-only view of the Studio's local drafts (browser only).
// The schema is the Studio's (web/src/studio/store.js on the studio branch): database "rw-studio",
// object store "drafts" (keyPath "key"). The library never writes to it and never creates it:
//   - it opens the database only if indexedDB.databases() lists it (no list support: skip), and
//   - if an upgrade still fires (the database did not exist), it aborts it, so the Studio's own
//     onupgradeneeded later creates the stores as designed.
// It opens without a version, so a later Studio version bump does not break this read, and it
// closes the connection at once so it never blocks the Studio's upgrades.
// API: https://developer.mozilla.org/en-US/docs/Web/API/IDBFactory/databases

export const STUDIO_DB = "rw-studio";
export const DRAFTS_STORE = "drafts";

/** The few fields the library shows, copied out of one stored draft (never index parts or edits). */
export function slimDraft(v) {
  if (!v || typeof v !== "object" || typeof v.key !== "string") return null;
  const m = v.meta && typeof v.meta === "object" ? v.meta : {};
  const str = (x) => (typeof x === "string" ? x : "");
  return {
    key: v.key,
    meta: { source: str(m.source), ref: str(m.ref), commit: str(m.commit) },
    saved_at: str(v.saved_at),
    repo: str(v.index?.repo), source: str(v.index?.source), commit: str(v.index?.commit),
  };
}

/**
 * Metadata of the Studio drafts on this device ({key, meta, saved_at, repo, source, commit} each),
 * or [] when there are none or IndexedDB is unavailable. Reads with a cursor and keeps only
 * slimDraft() of each value, so whole drafts (index, parts, edits) are not collected in memory.
 */
export async function readStudioDrafts(idb = globalThis.indexedDB, max = 200) {
  if (!idb || typeof idb.databases !== "function") return [];
  let list;
  try { list = await idb.databases(); } catch { return []; }
  if (!Array.isArray(list) || !list.some(d => d?.name === STUDIO_DB)) return [];
  const db = await new Promise((resolve) => {
    let req, gaveUp = false;
    try { req = idb.open(STUDIO_DB); } catch { resolve(null); return; }
    req.onupgradeneeded = () => { try { req.transaction.abort(); } catch { /* ignore */ } };
    req.onsuccess = () => {
      // If we already gave up (blocked), a connection that opens later is closed at once.
      if (gaveUp) { try { req.result.close(); } catch { /* ignore */ } return; }
      resolve(req.result);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => { gaveUp = true; resolve(null); };
  });
  if (!db) return [];
  try {
    if (!db.objectStoreNames.contains(DRAFTS_STORE)) return [];
    return await new Promise((resolve) => {
      const out = [];
      const t = db.transaction(DRAFTS_STORE, "readonly");
      const r = t.objectStore(DRAFTS_STORE).openCursor();
      r.onsuccess = () => {
        const c = r.result;
        if (!c || out.length >= max) { resolve(out); return; }
        const d = slimDraft(c.value);
        if (d) out.push(d);
        c.continue();
      };
      r.onerror = () => resolve(out);
    });
  } catch {
    return [];
  } finally {
    db.close();
  }
}
