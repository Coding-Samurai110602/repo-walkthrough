// web/src/data/idb.js — the offline copy in IndexedDB (SPEC.md "Viewer (reader)", "Offline copy").
// Same shape as memoryStore() in load.js. Everything is keyed by the link id, so one reader can keep
// several walkthroughs. A store that can't open (private mode, no IndexedDB) falls back to memory.
// API: https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB
import { memoryStore } from "./load.js";

const DB_NAME = "rw-offline";
const DB_VERSION = 2;
const IDX = "index", PARTS = "parts", FILES = "files";

function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const name of [...db.objectStoreNames]) db.deleteObjectStore(name);   // v1 (earlier draft) had another layout
      db.createObjectStore(IDX);
      db.createObjectStore(PARTS);
      db.createObjectStore(FILES);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error("blocked"));
  });
}

/** @returns {object} the offline store */
export function idbStore() {
  if (typeof indexedDB === "undefined") return memoryStore();
  let dbp = null;
  const db = () => (dbp ??= open().catch(e => { dbp = null; throw e; }));
  const k = (id, x) => [id, x];
  async function get(store, key) { const d = await db(); return req(d.transaction(store, "readonly").objectStore(store).get(key)); }
  async function put(store, key, value) {
    const d = await db();
    const tx = d.transaction(store, "readwrite");
    tx.objectStore(store).put(value, key);
    return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
  }
  return {
    async getIndex(id) { return (await get(IDX, id)) ?? null; },
    putIndex: (id, rec) => put(IDX, id, rec),
    async getPart(id, module, stamp) { const r = await get(PARTS, k(id, module)); return r && r.stamp === stamp ? r.part : null; },
    putPart: (id, module, stamp, part) => put(PARTS, k(id, module), { stamp, part }),
    async getFile(id, path) { const t = await get(FILES, k(id, path)); return typeof t === "string" ? t : null; },
    putFile: (id, path, text) => put(FILES, k(id, path), text),
    async remove(id) {
      await this.clear(id);
      const d = await db();
      const tx = d.transaction(IDX, "readwrite");
      tx.objectStore(IDX).delete(id);
      return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    },
    async clear(id) {
      const d = await db();
      const range = IDBKeyRange.bound([id], [id, []]);   // every [id, *] key (arrays sort after strings)
      const tx = d.transaction([PARTS, FILES], "readwrite");
      tx.objectStore(PARTS).delete(range);
      tx.objectStore(FILES).delete(range);
      return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    },
  };
}
