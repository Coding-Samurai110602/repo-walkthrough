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

/** All Studio drafts on this device, or [] when there are none or IndexedDB is unavailable. */
export async function readStudioDrafts(idb = globalThis.indexedDB) {
  if (!idb || typeof idb.databases !== "function") return [];
  let list;
  try { list = await idb.databases(); } catch { return []; }
  if (!Array.isArray(list) || !list.some(d => d?.name === STUDIO_DB)) return [];
  const db = await new Promise((resolve) => {
    let req;
    try { req = idb.open(STUDIO_DB); } catch { resolve(null); return; }
    req.onupgradeneeded = () => { try { req.transaction.abort(); } catch { /* ignore */ } };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  if (!db) return [];
  try {
    if (!db.objectStoreNames.contains(DRAFTS_STORE)) return [];
    return await new Promise((resolve) => {
      const t = db.transaction(DRAFTS_STORE, "readonly");
      const r = t.objectStore(DRAFTS_STORE).getAll();
      r.onsuccess = () => resolve(Array.isArray(r.result) ? r.result : []);
      r.onerror = () => resolve([]);
    });
  } catch {
    return [];
  } finally {
    db.close();
  }
}
