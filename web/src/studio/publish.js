// Firestore publishing for Studio walkthroughs (SPEC.md "Walkthrough data v2").
// Structure per firestore.rules validShape():
//   walkthroughs/{id}  — owner, owner_name, visibility, status, title, source, commit,
//                        model, notes_version, schema_version, stats, blobs,
//                        created_at, updated_at
//   walkthroughs/{id}/blobs/{name}~{k}  — data: string, name: string, k: number
//     Blob names (SPEC.md "Firestore data"): "index" for the index, and "part-001", "part-002", …
//     for the parts. NNN comes from the part's Data v2 `file` ("walkthrough.part-NNN.json", as
//     generate() names it), or else from its 1-based position in index.parts (partBlobName()).
//     A blob name never comes from a module id, which may hold "/" and would change the document
//     path. The index is published exactly as Data v2 (index.parts stays [{module, file}]), and a
//     reader maps index.parts[i].file -> part-NNN the same way (the viewer's partBlobName does).
//     The parent's `blobs` lists [{name, chunks, bytes}], so a reader gets each chunk by id.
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

export const BLOB_MAX_BYTES = 900_000;   // SPEC.md "Firestore data": cut at <= 900,000 bytes
// One writeBatch stays under 500 ops and well under Firestore's 10 MiB request limit.
const BATCH_MAX_OPS = 499;
const BATCH_MAX_BYTES = 8_000_000;
const BLOB_NAME_RE = /^(?:index|part-\d{3})$/;

/**
 * Split a JSON string into chunks of at most BLOB_MAX_BYTES bytes, cutting at character
 * boundaries so no multi-byte UTF-8 sequence is split across chunks.
 * JSON.stringify output is all ASCII (non-ASCII is escaped as \uXXXX), but we keep this
 * correct for any future callers.
 */
export function splitBlob(jsonText) {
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

const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/**
 * A walkthrough id in the shape of a Firestore auto-ID (SPEC.md "Firestore data": 20 characters
 * from [A-Za-z0-9]; Issue 25, item 2). Uses crypto.getRandomValues only, with rejection sampling
 * so every character is equally likely (256 is not a multiple of 62).
 * @returns {string}
 */
export function newId() {
  const limit = 256 - (256 % ID_ALPHABET.length);   // 248: bytes at or above it are redrawn
  let id = "";
  while (id.length < 20) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    for (const b of bytes) if (b < limit && id.length < 20) id += ID_ALPHABET[b % ID_ALPHABET.length];
  }
  return id;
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

  // Parts in index.parts order, named part-NNN. Accept a parts Map keyed by the part's file
  // name (what generate() returns) or by module id; never use the key as a blob name.
  const partList = Array.isArray(index.parts) ? index.parts : [];
  const byModule = new Map([...parts.values()].map(p => [p?.module, p]));
  const used = new Set();
  const named = partList.map((ref, i) => {
    const part = parts.get(ref.file) ?? parts.get(ref.module) ?? byModule.get(ref.module);
    if (!part) throw new Error(`publish(): no part for module ${ref.module}`);
    used.add(part);
    return { name: partBlobName(ref, i), part };
  });
  for (const p of parts.values()) {
    if (!used.has(p)) throw new Error(`publish(): part for module ${p?.module} is not listed in index.parts`);
  }
  if (named.length > 999) throw new Error("publish(): more than 999 parts");
  const names = new Set(named.map(n => n.name));
  if (names.size !== named.length) throw new Error("publish(): two parts map to the same part-NNN blob");

  const blobDocs = [];   // { docId, data, name, k }
  const summary = [];    // { name, chunks, bytes }
  const addBlob = (name, obj) => {
    const json = JSON.stringify(obj);
    const chunks = splitBlob(json);
    chunks.forEach((data, k) => blobDocs.push({ docId: `${name}~${k}`, data, name, k }));
    summary.push({ name, chunks: chunks.length, bytes: new TextEncoder().encode(json).length });
  };
  addBlob("index", index);
  for (const { name, part } of named) addBlob(name, part);

  const blobSummary = summary;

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
  for (const group of batchGroups(blobDocs)) {
    const batch = db.writeBatch();
    for (const { docId, data, name, k } of group) batch.set(db.doc(blobsRef, docId), { data, name, k });
    await batch.commit();
  }

  // 3. Update status to "published" (merge preserves all required fields for validShape).
  await db.setDoc(walkthroughRef, { status: "published", updated_at: db.serverTimestamp() }, { merge: true });

  return id;
}

/**
 * The blob name of index.parts[i]: "part-NNN" from its file ("walkthrough.part-NNN.json"), or
 * from its 1-based position when the file name has no number.
 * @param {{module: string, file: string}} ref
 * @param {number} i  0-based position in index.parts
 */
export function partBlobName(ref, i) {
  const m = /^(?:.*\.)?part-(\d{3})(?:\.json)?$/.exec(String(ref?.file ?? ""));
  return `part-${m ? m[1] : String(i + 1).padStart(3, "0")}`;
}

/** Split blob docs into batches of at most BATCH_MAX_OPS docs and BATCH_MAX_BYTES of data. */
export function batchGroups(blobDocs, maxOps = BATCH_MAX_OPS, maxBytes = BATCH_MAX_BYTES) {
  const groups = [];
  let cur = [], bytes = 0;
  for (const d of blobDocs) {
    const b = new TextEncoder().encode(d.data).length + 200;   // + doc id and field overhead
    if (cur.length && (cur.length >= maxOps || bytes + b > maxBytes)) { groups.push(cur); cur = []; bytes = 0; }
    cur.push(d); bytes += b;
  }
  if (cur.length) groups.push(cur);
  return groups;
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
  const chunksOf = new Map((snap.data().blobs || []).map(b => [b.name, b.chunks]));

  // One getDoc per chunk id "{name}~{k}", k = 0..chunks-1, joined in order.
  async function loadBlob(blobName) {
    if (!BLOB_NAME_RE.test(String(blobName))) throw new Error(`Bad blob name: ${blobName}`);
    const n = chunksOf.get(blobName);
    if (!Number.isInteger(n) || n < 1) throw new Error(`No blobs found for ${blobName}`);
    const snaps = await Promise.all(Array.from({ length: n }, (_, k) => db.getDoc(db.doc(blobsRef, `${blobName}~${k}`))));
    const texts = snaps.map((d, k) => {
      if (!d.exists()) throw new Error(`Missing chunk ${blobName}~${k}`);
      return d.data().data;
    });
    return JSON.parse(texts.join(""));
  }

  // Load the index from its blob.
  const index = await loadBlob("index");

  // Build the WalkthroughData interface.
  const partCache = new Map();
  const byModule = new Map((index.parts || []).map((p, i) => [p.module, partBlobName(p, i)]));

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
