// Firestore publishing for Studio walkthroughs (SPEC.md "Walkthrough data v2").
// Structure per SPEC.md:
//   walkthroughs/{id}  — owner, visibility, status, stats, blobs list
//   walkthroughs/{id}/blobs/{name}~{k}  — blob chunks, ≤ 900 KB each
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
// In tests, pass a plain object with the same method signatures (see the test file).
//
// Calling convention (matching the test mock):
//   db.collection("walkthroughs")           → root collection ref
//   db.collection(parentRef, "blobs")       → sub-collection ref
//   db.doc(collRef, id)                     → document ref
//   db.setDoc(ref, data)                    → write
//   db.getDoc(ref)                          → read
//   db.getDocs(collRef)                     → read all
//   db.writeBatch()                         → batch
//   db.serverTimestamp()                    → sentinel

const BLOB_MAX_BYTES = 900 * 1024;   // 900 KB per blob chunk (safe below 1 MiB limit)

/** Split a JSON string into chunks of at most BLOB_MAX_BYTES bytes. */
function splitBlob(jsonText) {
  const bytes = new TextEncoder().encode(jsonText);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += BLOB_MAX_BYTES) {
    const slice = bytes.slice(i, i + BLOB_MAX_BYTES);
    chunks.push(new TextDecoder().decode(slice));
  }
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
 * Writes parent doc first, then blob sub-documents in batched writes (500 ops/batch).
 * Blobs doc id: "{partName}~{k}" where k is 0-indexed chunk number.
 */
export async function publish(index, parts, opts = {}) {
  const { db, auth, visibility = "public", ownerId } = opts;
  if (!db) throw new Error("publish(): db (Firestore instance) is required");
  if (!db.doc || !db.collection || !db.setDoc || !db.writeBatch || !db.serverTimestamp)
    throw new Error("publish(): db must expose doc, collection, setDoc, writeBatch, serverTimestamp");

  const id = newId();
  const owner = ownerId || auth?.currentUser?.uid || "anonymous";

  // Build blobs list and batch
  const blobsList = [];
  const blobDocs = [];   // { docId: string, data: string }

  for (const [partName, partObj] of parts) {
    const json = JSON.stringify(partObj);
    const chunks = splitBlob(json);
    for (let k = 0; k < chunks.length; k++) {
      const docId = `${partName}~${k}`;
      blobDocs.push({ docId, data: chunks[k] });
      blobsList.push({ name: partName, chunk: k, total: chunks.length });
    }
  }

  // Deduplicate blobs list (keep only { name, total } per part)
  const blobSummary = [...new Map(blobsList.map(b => [b.name, { name: b.name, chunks: b.total }])).values()];

  // Write the parent document first (SPEC requires parent before blobs).
  // Root collection: db.collection("walkthroughs")
  const wtCollRef = db.collection("walkthroughs");
  const walkthroughRef = db.doc(wtCollRef, id);
  await db.setDoc(walkthroughRef, {
    owner,
    visibility,
    status: "publishing",
    createdAt: db.serverTimestamp(),
    repo: index.repo || "",
    source: index.source || "",
    commit: index.commit || "",
    generated_at: index.generated_at || "",
    model: index.model || "",
    stats: index.stats || {},
    index: JSON.stringify(index),  // store index as JSON string in the parent doc
    blobs: blobSummary,
  });

  // Write blob sub-documents in batches (Firestore: 500 operations per batch).
  // Sub-collection: db.collection(walkthroughRef, "blobs")
  const blobsRef = db.collection(walkthroughRef, "blobs");
  const BATCH_SIZE = 499;   // leave room for the status update
  for (let i = 0; i < blobDocs.length; i += BATCH_SIZE) {
    const batch = db.writeBatch();
    for (const { docId, data } of blobDocs.slice(i, i + BATCH_SIZE)) {
      batch.set(db.doc(blobsRef, docId), { data });
    }
    await batch.commit();
  }

  // Mark as published.
  await db.setDoc(walkthroughRef, { status: "published" }, { merge: true });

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

  const docData = snap.data();
  let index;
  try {
    index = JSON.parse(docData.index || "{}");
  } catch (e) {
    throw new Error(`Walkthrough ${id}: malformed index JSON`);
  }

  // Build a part loader that reads from blobs sub-collection.
  const blobsRef = db.collection(walkthroughRef, "blobs");

  async function loadPart(partName) {
    // Find all chunks for this part.
    const allBlobs = await db.getDocs(blobsRef);
    const chunks = [];
    for (const blobSnap of allBlobs.docs) {
      const blobId = blobSnap.id;
      if (!blobId.startsWith(partName + "~")) continue;
      const k = parseInt(blobId.slice(partName.length + 1), 10);
      if (!Number.isInteger(k)) continue;
      chunks[k] = blobSnap.data().data;
    }
    if (!chunks.length) throw new Error(`No blobs found for part ${partName}`);
    const json = chunks.join("");
    return JSON.parse(json);
  }

  // Build the WalkthroughData interface.
  const partCache = new Map();
  const byModule = new Map((index.parts || []).map(p => [p.module, p.file]));

  const part = (module) => {
    const file = byModule.get(module);
    if (!file) return Promise.reject(new Error(`No part for module ${module}`));
    if (!partCache.has(file)) partCache.set(file, loadPart(file));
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
  // The real Firestore SDK calls: collection(db, "name") or collection(docRef, "name")
  // doc(collRef, "id")
  return {
    _instance: firestoreInstance,
    collection(parentOrName, name) {
      if (typeof parentOrName === "string") {
        // Root collection
        return fns.collection(firestoreInstance, parentOrName);
      }
      // Sub-collection of a ref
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
