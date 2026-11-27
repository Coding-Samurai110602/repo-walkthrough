// IndexedDB for the Studio (SPEC.md "Studio (creator)" step 6 and "Caching"): creator drafts, and
// the generation cache that lets Resume skip every file note that is already done.
// One database, two object stores. Browser only.

const DB_NAME = "rw-studio";
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("IndexedDB is not available")); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("drafts")) db.createObjectStore("drafts", { keyPath: "key" });
      if (!db.objectStoreNames.contains("cache")) db.createObjectStore("cache");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const saveDraft = (draft) => tx("drafts", "readwrite", s => s.put(draft));
export const loadDraft = (key) => tx("drafts", "readonly", s => s.get(key));
export const deleteDraft = (key) => tx("drafts", "readwrite", s => s.delete(key));
export const listDrafts = () => tx("drafts", "readonly", s => s.getAll());

/** The {get, set} cache generate() takes (keys already include NOTES_VERSION and the model). */
export const generationCache = {
  get: (key) => tx("cache", "readonly", s => s.get(key)).catch(() => undefined),
  set: (key, value) => tx("cache", "readwrite", s => s.put(value, key)),
};
