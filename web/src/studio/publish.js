// Firestore publishing for Studio walkthroughs (SPEC.md "Walkthrough data v2").
// Structure per firestore.rules validShape():
//   walkthroughs/{id}  — owner, owner_name, visibility, status, title, source, commit,
//                        model, notes_version, schema_version, stats, blobs,
//                        created_at, updated_at
//   walkthroughs/{id}/blobs/{name}~{k}  — data: string, name: string, k: number
//     Blob names: "walkthrough.index.json" (the index), "walkthrough.part-NNN.json" (each part)
//
// Firestore limits (SPEC.md "Verified SDK facts"):
//   1 MiB per document, 1 MiB − 89 bytes per field.
//   Spark: 20,000 writes and 50,000 reads per day.
//
// API checked against firebase@13.4.0:
//   https://firebase.google.com/docs/firestore/manage-data/transactions
//   https://firebase.google.com/docs/firestore/manage-data/add-data
//
// Design: publish() and loadWalkthrough() accept a `db` object that exposes the Firestore
// functions as methods. In production, wrap the real Firestore instance with makeFirestoreDb().
// In tests, pass a plain object with the same method signatures.
//
// Calling convention:
//   db.collection("walkthroughs")           → root collection ref
//   db.collection(parentRef, "blobs")       → sub-collection ref
//   db.doc(collRef, id)                     → document ref
//   db.setDoc(ref, data, {merge?})          → write
//   db.getDoc(ref)                          → read
//   db.getDocs(collRef)                     → read all
//   db.writeBatch()                         → batch with .set(ref, data) and .commit()
//   db.serverTimestamp()                    → sentinel

import { NOTES_VERSION, SCHEMA_VERSION } from "../ai/prompts.js";

const BLOB_MAX_BYTES = 900 * 1024;   // 900 KB per blob chunk (safe below 1 MiB limit)

/**
 * Split a JSON string into chunks of at most BLOB_MAX_BYTES bytes, cutting at character
 * boundaries so no multi-byte UTF-8 sequence is split across chunks.
 * JSON.stringify output is all ASCII (non-ASCII is escaped as \uXXXX), but we keep this
 * correct for any future callers.
 */
function splitBlob(jsonText) {
  if (!jsonText) return [""];
  const bytes = new TextEncoder().encode(jsonText);
  if (bytes.length <= BLOB_MAX_BYTES) return [jsonText];
  // Walk by code points to find character-safe split points.
  const chunks = [];
  let charStart = 0, byteTotal = 0;
  for (let i = 0; i < jsonText.length; ) {
    const cp = jsonText.codePointAt(i);
    const charLen = cp > 0xFFFF ? 2 : 1;        // JS string units (surrogate pairs count as 2)
    const byteLen = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (byteTotal + byteLen > BLOB_MAX_BYTES) {
      chunks.push(jsonText.slice(charStart, i));
      charStart = i; byteTotal = 0;
    }
    byteTotal += byteLen;
    i += charLen;
  }
  if (charStart < jsonText.length) chunks.push(jsonText.slice(charStart));
  return chunks.length ? chunks : [""];
}

/**
 * Generate a random walkthrough id.
 * @returns {string}  22-character URL-safe base64-ish id
 */
function newId() {
  const arr = new Uint8Array(16);
  if (typeof crypto !== "undefined") crypto.getRandomValues(arr);
  else { for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256); }
  return [...arr].map(b => b.toString(36).padStart(2, "0")).join("").slice(0, 22);
}

/**
 * Publish a walkthrough to Firestore.
 *
 * @param {object} index  — from generate()
 * @param {Map<string, object>} parts  — map from part filename to part object
 * @param {{db: object, auth?: object, visibility?: "public"|"private", ownerId?: string}} opts
 * @returns {Promise<string>}  the walkthrough id
 *
 * Write order (parent document before all blobs, then status update):
 * 1. Write parent document with status "draft" (passes Firestore validShape).
 * 2. Write index + part blobs in batched writes (500 ops/batch max).
 * 3. Update parent document to status "published".
 */
export async function publish(index, parts, opts = {}) {
  const { db, auth, visibility = "public", ownerId } = opts;
  if (!db) throw new Error("publish(): db (Firestore instance) is required");
  if (!db.doc || !db.collection || !db.setDoc || !db.writeBatch || !db.serverTimestamp)
    throw new Error("publish(): db must expose doc, collection, setDoc, writeBatch, serverTimestamp");

  const id = newId();
  const owner = ownerId || auth?.currentUser?.uid || "anonymous";
  const ownerName = auth?.currentUser?.displayName || "";

  // Build the blobs list: index JSON + all part JSONs.
  // Blob doc id: "{name}~{k}" where k is 0-indexed chunk number.
  const blobDocs = [];   // { docId: string, data: string, name: string, k: number }
  const allBlobsMap = new Map();  // name -> total chunks

  // Index blob
  const indexJson = JSON.stringify(index);
  const indexChunks = splitBlob(indexJson);
  for (let k = 0; k < indexChunks.length; k++) {
    blobDocs.push({ docId: `walkthrough.index.json~${k}`, data: indexChunks[k], name: "walkthrough.index.json", k });
  }
  allBlobsMap.set("walkthrough.index.json", indexChunks.length);

  // Part blobs
  for (const [partName, partObj] of parts) {
    const json = JSON.stringify(partObj);
    const chunks = splitBlob(json);
    for (let k = 0; k < chunks.length; k++) {
      blobDocs.push({ docId: `${partName}~${k}`, data: chunks[k], name: partName, k });
    }
    allBlobsMap.set(partName, chunks.length);
  }

  const blobSummary = [...allBlobsMap.entries()].map(([name, chunks]) => ({ name, chunks }));

  // 1. Write the parent document as "draft" (validShape requires status ∈ ['draft','published']).
  const wtCollRef = db.collection("walkthroughs");
  const walkthroughRef = db.doc(wtCollRef, id);
  await db.setDoc(walkthroughRef, {
    owner,
    owner_name: ownerName,
    visibility,
    status: "draft",
    title: String(index.repo || "").slice(0, 200),
    source: index.source || "",
    commit: index.commit || "",
    model: index.model || "",
    notes_version: NOTES_VERSION,
    schema_version: SCHEMA_VERSION,
    stats: index.stats || {},
    blobs: blobSummary,
    created_at: db.serverTimestamp(),
    updated_at: db.serverTimestamp(),
  });

  // 2. Write all blob sub-documents in batches (Firestore: 500 ops/batch max).
  const blobsRef = db.collection(walkthroughRef, "blobs");
  const BATCH_SIZE = 499;
  for (let i = 0; i < blobDocs.length; i += BATCH_SIZE) {
    const batch = db.writeBatch();
    for (const { docId, data, name, k } of blobDocs.slice(i, i + BATCH_SIZE)) {
      batch.set(db.doc(blobsRef, docId), { data, name, k });
    }
    await batch.commit();
  }

  // 3. Update status to "published" (merge preserves all required fields for validShape).
  await db.setDoc(walkthroughRef, { status: "published", updated_at: db.serverTimestamp() }, { merge: true });

  return id;
}

/**
 * Load a published walkthrough from Firestore.
 * @param {string} id
 * @param {{db: object}} opts  — same db shape as publish()
 * @returns {Promise<object>}  WalkthroughData
 */
export async function loadWalkthrough(id, { db } = {}) {
  if (!db) throw new Error("loadWalkthrough(): db is required");
  if (!id || typeof id !== "string") throw new Error("loadWalkthrough(): id is required");

  const wtCollRef = db.collection("walkthroughs");
  const walkthroughRef = db.doc(wtCollRef, id);
  const snap = await db.getDoc(walkthroughRef);
  if (!snap.exists()) throw new Error(`Walkthrough ${id} not found`);

  const blobsRef = db.collection(walkthroughRef, "blobs");

  async function loadBlob(blobName) {
    const allBlobs = await db.getDocs(blobsRef);
    const chunks = [];
    for (const blobSnap of allBlobs.docs) {
      const blobId = blobSnap.id;
      if (!blobId.startsWith(blobName + "~")) continue;
      const k = parseInt(blobId.slice(blobName.length + 1), 10);
      if (!Number.isInteger(k)) continue;
      chunks[k] = blobSnap.data().data;
    }
    if (!chunks.length) throw new Error(`No blobs found for ${blobName}`);
    return JSON.parse(chunks.join(""));
  }

  // Load the index from its blob.
  const index = await loadBlob("walkthrough.index.json");

  // Build the WalkthroughData interface.
  const partCache = new Map();
  const byModule = new Map((index.parts || []).map(p => [p.module, p.file]));

  const part = (module) => {
    const file = byModule.get(module);
    if (!file) return Promise.reject(new Error(`No part for module ${module}`));
    if (!partCache.has(file)) partCache.set(file, loadBlob(file));
    return partCache.get(file);
  };

  let all = null;
  return {
    id,
    index,
    offline: false,
    part,
    allParts: () => (all ??= Promise.all((index.parts || []).map(p => part(p.module)))),
    fileText: async () => null,
  };
}

/**
 * Wraps a real Firestore instance into the db shape that publish() and loadWalkthrough() expect.
 * Call this in production code (which imports from firebase/firestore).
 *
 * Usage:
 *   import { getFirestore, doc, collection, setDoc, getDoc, getDocs, writeBatch, serverTimestamp }
 *     from "firebase/firestore";
 *   import { makeFirestoreDb } from "./publish.js";
 *   const db = makeFirestoreDb(getFirestore(app), { doc, collection, setDoc, getDoc, getDocs, writeBatch, serverTimestamp });
 *
 * @param {object} firestoreInstance
 * @param {object} fns  — { doc, collection, setDoc, getDoc, getDocs, writeBatch, serverTimestamp }
 */
export function makeFirestoreDb(firestoreInstance, fns) {
  return {
    _instance: firestoreInstance,
    collection(parentOrName, name) {
      if (typeof parentOrName === "string") return fns.collection(firestoreInstance, parentOrName);
      const ref = parentOrName._firestoreRef || parentOrName;
      return fns.collection(ref, name);
    },
    doc(collRef, id) {
      const ref = collRef._firestoreRef || collRef;
      return fns.doc(ref, id);
    },
    setDoc: (ref, data, opts) => fns.setDoc(ref._firestoreRef || ref, data, opts),
    getDoc: (ref) => fns.getDoc(ref._firestoreRef || ref),
    getDocs: (collRef) => fns.getDocs(collRef._firestoreRef || collRef),
    writeBatch: () => {
      const batch = fns.writeBatch(firestoreInstance);
      return {
        set: (ref, data) => batch.set(ref._firestoreRef || ref, data),
        commit: () => batch.commit(),
      };
    },
    serverTimestamp: () => fns.serverTimestamp(),
  };
}
