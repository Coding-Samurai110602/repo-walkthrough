// web/src/data/index.js — loadWalkthrough(id): WalkthroughData (SPEC.md "Interfaces (A3)" §2).
// Production wiring for load.js: Firestore through web/src/firebase/ (App Check runs first there),
// the IndexedDB offline copy, and raw.githubusercontent.com at the walkthrough's commit.
// No fakes are reachable from here: the dev sample is loaded by the viewer behind import.meta.env.DEV.
//
// APIs checked against firebase@13.4.0 (node_modules/@firebase/firestore/dist/index.d.ts,
// node_modules/@firebase/auth/dist/auth-public.d.ts) and these docs:
//   getDoc / doc(db, path, ...segments)  https://firebase.google.com/docs/firestore/query-data/get-data
//   FirestoreErrorCode                   https://firebase.google.com/docs/reference/js/firestore_.firestoreerrorcode
//   Auth.authStateReady()                https://firebase.google.com/docs/reference/js/auth.auth#authauthstateready
import { db, auth } from "../firebase/index.js";
import { doc, getDoc } from "firebase/firestore";
import { loadWalkthroughWith, saveOfflineCopy, walkthroughMeta, WalkthroughError, NOT_AVAILABLE } from "./load.js";
import { idbStore } from "./idb.js";

export { saveOfflineCopy, walkthroughMeta, WalkthroughError, NOT_AVAILABLE };

let store = null;

/** @param {string[]} segments  e.g. ["walkthroughs", id, "blobs", "index~0"] */
async function readDoc(segments) {
  const snap = await getDoc(doc(db, segments[0], ...segments.slice(1)));
  return snap.exists() ? snap.data() : null;
}

async function fetchText(url) {
  const r = await fetch(url, { credentials: "omit", cache: "force-cache" });
  return r.ok ? r.text() : null;
}

/**
 * @param {string} id  the link id from /w/<id>
 * @returns {Promise<object>} WalkthroughData
 * Rejects with WalkthroughError (message safe to show) when the walkthrough is refused, missing,
 * damaged, or offline without a saved copy.
 */
export async function loadWalkthrough(id) {
  // A private walkthrough is readable only once the reader's persisted sign-in has been restored.
  try { await Promise.race([auth.authStateReady(), new Promise(r => setTimeout(r, 3000))]); } catch { /* signed out */ }
  store ??= idbStore();
  return loadWalkthroughWith(id, {
    readDoc, store, fetchText,
    online: () => typeof navigator === "undefined" || navigator.onLine !== false,
  });
}
