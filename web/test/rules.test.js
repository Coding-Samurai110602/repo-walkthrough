// Firestore rules tests (SPEC.md "Security rules"): every case in the spec's list. Runs only against
// the emulator: `npm run test:rules` (firebase emulators:exec sets FIRESTORE_EMULATOR_HOST, with the
// demo project "demo-repo-walkthrough", so nothing touches the real project). Skipped otherwise.
// API: @firebase/rules-unit-testing 6.0.0 (initializeTestEnvironment, authenticatedContext,
// unauthenticatedContext, withSecurityRulesDisabled, assertSucceeds, assertFails).
// firebase/firestore 13.4.0 (node_modules/@firebase/firestore/dist/index.d.ts): collection, query, where,
// getDocs, writeBatch, serverTimestamp: library tests (ownerQuery, runDelete) and e2e publish tests.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs, writeBatch, serverTimestamp } from "firebase/firestore";
import { WEB } from "./helpers.js";
import { publish, makeFirestoreDb } from "../src/studio/publish.js";
import { loadWalkthroughWith, memoryStore, NOT_AVAILABLE } from "../src/data/load.js";

const ON = !!process.env.FIRESTORE_EMULATOR_HOST;
const OWNER = "owner-uid", STRANGER = "stranger-uid", READER = "reader-uid";
let env;

const wt = (over = {}) => ({
  owner: OWNER, owner_name: "Owner", visibility: "public", status: "published", title: "Tour of cobra",
  source: "spf13/cobra", commit: "a".repeat(40), model: "gemini-3.5-flash-lite", notes_version: "v3.0",
  schema_version: 2, stats: {}, blobs: [], created_at: new Date(0), updated_at: new Date(0), ...over,
});

async function seed(id, data, readers) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "walkthroughs", id), data);
    await setDoc(doc(db, "walkthroughs", id, "blobs", "index~0"), { name: "index", k: 0, data: "{}" });
    if (readers) await setDoc(doc(db, "walkthroughs", id, "acl", "readers"), { emails: readers });
  });
}
const as = (uid, token) => (uid ? env.authenticatedContext(uid, token) : env.unauthenticatedContext()).firestore();

before(async () => {
  if (!ON) return;
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(":");
  env = await initializeTestEnvironment({
    projectId: "demo-repo-walkthrough",
    firestore: { rules: readFileSync(join(WEB, "..", "firestore.rules"), "utf8"), host, port: Number(port) },
  });
});
after(async () => { if (env) await env.cleanup(); });
beforeEach(async () => {
  if (!ON) return;
  await env.clearFirestore();
  await seed("pub", wt());
  await seed("priv", wt({ visibility: "private" }), ["reader@example.com"]);
  await seed("draft", wt({ status: "draft" }));
});

const t = (name, fn) => test(name, { skip: ON ? false : "needs the Firestore emulator (npm run test:rules)" }, fn);

t("a stranger reads a public link and its blobs", async () => {
  await assertSucceeds(getDoc(doc(as(null), "walkthroughs/pub")));
  await assertSucceeds(getDoc(doc(as(null), "walkthroughs/pub/blobs/index~0")));
});
t("a stranger is refused a private one", async () => {
  await assertFails(getDoc(doc(as(null), "walkthroughs/priv")));
  await assertFails(getDoc(doc(as(STRANGER, { email: "x@example.com", email_verified: true }), "walkthroughs/priv")));
  await assertFails(getDoc(doc(as(null), "walkthroughs/priv/blobs/index~0")));
});
t("an allowlisted, verified email reads it, in any letter case", async () => {
  await assertSucceeds(getDoc(doc(as(READER, { email: "reader@example.com", email_verified: true }), "walkthroughs/priv")));
  await assertSucceeds(getDoc(doc(as(READER, { email: "Reader@Example.com", email_verified: true }), "walkthroughs/priv/blobs/index~0")));
});
t("an unverified email on the list is refused", async () => {
  await assertFails(getDoc(doc(as(READER, { email: "reader@example.com", email_verified: false }), "walkthroughs/priv")));
});
t("an allowlisted reader is refused the ACL document", async () => {
  await assertFails(getDoc(doc(as(READER, { email: "reader@example.com", email_verified: true }), "walkthroughs/priv/acl/readers")));
  await assertSucceeds(getDoc(doc(as(OWNER), "walkthroughs/priv/acl/readers")));
});
t("a draft is invisible to everyone but its owner", async () => {
  await assertFails(getDoc(doc(as(null), "walkthroughs/draft")));
  await assertFails(getDoc(doc(as(STRANGER), "walkthroughs/draft")));
  await assertSucceeds(getDoc(doc(as(OWNER), "walkthroughs/draft")));
});
t("a non-owner can't write the walkthrough, its blobs, its ACL or the cache", async () => {
  const db = as(STRANGER, { email: "x@example.com", email_verified: true });
  await assertFails(updateDoc(doc(db, "walkthroughs/pub"), { title: "mine" }));
  await assertFails(deleteDoc(doc(db, "walkthroughs/pub")));
  await assertFails(setDoc(doc(db, "walkthroughs/pub/blobs/index~1"), { name: "index", k: 1, data: "x" }));
  await assertFails(setDoc(doc(db, "walkthroughs/priv/acl/readers"), { emails: ["x@example.com"] }));
  await assertFails(setDoc(doc(db, "cache/k1"), { value: "x" }));
  await assertSucceeds(getDoc(doc(db, "cache/k1")));
});
t("the owner can't change owner or add unknown fields", async () => {
  const db = as(OWNER);
  await assertSucceeds(updateDoc(doc(db, "walkthroughs/pub"), { title: "Better title" }));
  await assertFails(updateDoc(doc(db, "walkthroughs/pub"), { owner: STRANGER }));
  await assertFails(updateDoc(doc(db, "walkthroughs/pub"), { sneaky: true }));
  await assertFails(updateDoc(doc(db, "walkthroughs/pub"), { visibility: "everyone" }));
});
t("anyone signed in creates their own walkthrough, never someone else's", async () => {
  await assertSucceeds(setDoc(doc(as(STRANGER), "walkthroughs/new1"), wt({ owner: STRANGER, status: "draft" })));
  await assertFails(setDoc(doc(as(STRANGER), "walkthroughs/new2"), wt({ owner: OWNER })));
  await assertFails(setDoc(doc(as(null), "walkthroughs/new3"), wt({ owner: STRANGER })));
});
t("a missing document is refused, not crashed on", async () => {
  await assertFails(getDoc(doc(as(null), "walkthroughs/nope")));
  await assertFails(getDoc(doc(as(STRANGER), "walkthroughs/nope/blobs/index~0")));
});
t("blobs can't be written before their parent exists", async () => {
  await assertFails(setDoc(doc(as(OWNER), "walkthroughs/notyet/blobs/index~0"), { name: "index", k: 0, data: "{}" }));
});

// ---- end-to-end: publish() through the emulator rules ----
// These tests run publish() with a real emulator-backed Firestore db (via makeFirestoreDb) and verify
// that the write sequence (parent doc first, then blobs via writeBatch) is accepted by the actual rules,
// and that loadWalkthroughWith() can read the result. No model calls; no network; emulator only.

function e2eIndex(overrides = {}) {
  return {
    schema_version: 2, repo: "e2e-test", source: "fixture/e2e", commit: "0".repeat(40),
    generated_at: "2026-11-27T00:00:00.000Z", model: "fake",
    stats: { files_explained: 1, tokens: 100, seconds: 1 },
    tree: "main.js", graph: { nodes: [], edges: [] },
    overview: { summary: "A test.", stack: [], how_to_run: [] },
    directories: [], glossary: [], first_steps: [],
    modules: [{ module: "(root)", plain: "Root.", part: "walkthrough.part-001.json" }],
    flows: [], unsupported: [],
    parts: [{ module: "(root)", file: "walkthrough.part-001.json" }],
    ...overrides,
  };
}
function e2eParts() {
  return new Map([["walkthrough.part-001.json", {
    schema_version: 2, module: "(root)", folders: [], files: [{ path: "main.js", plain: "Entry." }],
    tour: null, file_edges: [],
  }]]);
}
function ownerFirestoreDb() {
  const fs = env.authenticatedContext(OWNER).firestore();
  return makeFirestoreDb(fs, {
    doc, collection,
    setDoc: (ref, data, opts) => setDoc(ref, data, opts),
    getDoc,
    getDocs: async () => ({ docs: [] }),
    writeBatch,
    serverTimestamp,
  });
}
function readDocAs(uid, token) {
  return async (segments) => {
    const ref = doc(as(uid, token), segments.join("/"));
    const snap = await getDoc(ref);
    return snap.exists() ? snap.data() : null;
  };
}

t("publish() with the owner's context is accepted by the rules", async () => {
  const db = ownerFirestoreDb();
  const id = await publish(e2eIndex(), e2eParts(), { db, ownerId: OWNER });
  assert.match(id, /^[A-Za-z0-9]{20}$/);
  await assertSucceeds(getDoc(doc(as(null), `walkthroughs/${id}`)));
  const snap = await getDoc(doc(as(OWNER), `walkthroughs/${id}`));
  assert.equal(snap.data().status, "published");
  assert.equal(snap.data().visibility, "public");
  assert.equal(snap.data().owner, OWNER);
});

t("blobs written by publish() are readable by a stranger (write-order invariant: parent exists first)", async () => {
  const db = ownerFirestoreDb();
  const id = await publish(e2eIndex(), e2eParts(), { db, ownerId: OWNER });
  await assertSucceeds(getDoc(doc(as(null), `walkthroughs/${id}/blobs/index~0`)));
});

t("a non-owner cannot write blobs to an existing walkthrough", async () => {
  const db = ownerFirestoreDb();
  const id = await publish(e2eIndex(), e2eParts(), { db, ownerId: OWNER });
  await assertFails(setDoc(doc(as(STRANGER), `walkthroughs/${id}/blobs/evil~0`), { data: "x", name: "evil", k: 0 }));
});

t("loadWalkthroughWith reads back a published walkthrough through the emulator rules", async () => {
  const db = ownerFirestoreDb();
  const index = e2eIndex({ repo: "read-back-test" });
  const id = await publish(index, e2eParts(), { db, ownerId: OWNER });
  const data = await loadWalkthroughWith(id, {
    readDoc: readDocAs(null),
    store: memoryStore(),
    fetchText: async () => null,
  });
  assert.equal(data.id, id);
  assert.equal(data.index.repo, "read-back-test");
  const part = await data.part("(root)");
  assert.equal(part.module, "(root)");
  assert.ok(Array.isArray(part.files));
});

t("loadWalkthroughWith returns NOT_AVAILABLE for a private walkthrough seen as a stranger", async () => {
  const db = ownerFirestoreDb();
  const id = await publish(e2eIndex(), e2eParts(), { db, ownerId: OWNER, visibility: "private" });
  await assert.rejects(
    () => loadWalkthroughWith(id, { readDoc: readDocAs(STRANGER), store: memoryStore(), fetchText: async () => null }),
    (e) => e.message === NOT_AVAILABLE,
  );
  const data = await loadWalkthroughWith(id, {
    readDoc: readDocAs(OWNER),
    store: memoryStore(),
    fetchText: async () => null,
  });
  assert.equal(data.index.repo, "e2e-test");
});

// Library page (web/src/library/list.js): ownerQuery, planDelete, runDelete. AGENTS.md section 0, "Rules before data".
async function seedChunks(id, n) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (let start = 0; start < n; start += 400) {
      const b = writeBatch(db);
      for (let k = start; k < Math.min(n, start + 400); k++) b.set(doc(db, `walkthroughs/${id}/blobs/files~${k}`), { name: "files", k, data: "x" });
      await b.commit();
    }
  });
}
const blobIds = async (db, id) => (await getDocs(collection(db, "walkthroughs", id, "blobs"))).docs.map((d) => d.id);

t("library: an owner-filtered list succeeds; unfiltered or another uid's filter is refused", async () => {
  await seed("theirs", wt({ owner: STRANGER }));
  const db = as(OWNER);
  const snap = await assertSucceeds(getDocs(query(collection(db, "walkthroughs"), where("owner", "==", OWNER))));
  assert.deepEqual(snap.docs.map((d) => d.id).sort(), ["draft", "priv", "pub"]);
  await assertFails(getDocs(collection(db, "walkthroughs")));
  await assertFails(getDocs(query(collection(db, "walkthroughs"), where("owner", "==", STRANGER))));
  await assertFails(getDocs(query(collection(as(null), "walkthroughs"), where("owner", "==", OWNER))));
});
t("library: the owner lists the blobs subcollection of a public, private and draft walkthrough", async () => {
  for (const id of ["pub", "priv", "draft"]) assert.deepEqual(await assertSucceeds(blobIds(as(OWNER), id)), ["index~0"]);
  await assertFails(blobIds(as(STRANGER), "priv"));
  await assertFails(blobIds(as(null), "draft"));
});
t("library: the owner deletes blobs, then acl/readers, then the parent", async () => {
  const db = as(OWNER);
  await assertSucceeds(deleteDoc(doc(db, "walkthroughs/priv/blobs/index~0")));
  await assertSucceeds(deleteDoc(doc(db, "walkthroughs/priv/acl/readers")));
  await assertSucceeds(deleteDoc(doc(db, "walkthroughs/priv")));
  // acl/readers that never existed (public walkthrough): deleting it is still allowed.
  await assertSucceeds(deleteDoc(doc(db, "walkthroughs/pub/blobs/index~0")));
  await assertSucceeds(deleteDoc(doc(db, "walkthroughs/pub/acl/readers")));
  await assertSucceeds(deleteDoc(doc(db, "walkthroughs/pub")));
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const p of ["walkthroughs/priv", "walkthroughs/priv/acl/readers", "walkthroughs/priv/blobs/index~0", "walkthroughs/pub"])
      assert.equal((await getDoc(doc(ctx.firestore(), p))).exists(), false, p);
  });
});
t("library: once the parent is gone, its leftover blobs can't be deleted (why the order matters)", async () => {
  await assertSucceeds(deleteDoc(doc(as(OWNER), "walkthroughs/draft")));
  await assertFails(deleteDoc(doc(as(OWNER), "walkthroughs/draft/blobs/index~0")));
});
t("library: a stranger and a signed-out user can't delete blobs, acl/readers or the parent", async () => {
  for (const db of [as(STRANGER, { email: "reader@example.com", email_verified: true }), as(null)]) {
    for (const p of ["walkthroughs/priv/blobs/index~0", "walkthroughs/priv/acl/readers", "walkthroughs/priv",
                     "walkthroughs/pub/blobs/index~0", "walkthroughs/pub/acl/readers", "walkthroughs/pub"])
      await assertFails(deleteDoc(doc(db, p)));
  }
});
// Batched deletes: each blob delete calls get() on the same parent. Docs ("Access calls and pricing",
// https://firebase.google.com/docs/firestore/security/rules-conditions#access_calls_and_pricing) cap batched
// writes at 20 document-access calls per request and say cached calls don't count; under the emulator, repeated
// get() of the one parent counts once, so 450 blob deletes (the page's chunk size) plus acl and parent pass.
for (const n of [30, 450]) {
  t(`library: the owner deletes ${n} blob chunks, acl/readers and the parent in ONE writeBatch`, async () => {
    await seedChunks("priv", n);
    const db = as(OWNER);
    const ids = await assertSucceeds(blobIds(db, "priv"));
    assert.equal(ids.length, n + 1);
    const b = writeBatch(db);
    for (const id of ids.slice(0, 450)) b.delete(doc(db, "walkthroughs/priv/blobs", id));
    await assertSucceeds(b.commit());
    const rest = writeBatch(db);
    for (const id of ids.slice(450)) rest.delete(doc(db, "walkthroughs/priv/blobs", id));
    rest.delete(doc(db, "walkthroughs/priv/acl/readers"));
    rest.delete(doc(db, "walkthroughs/priv"));
    await assertSucceeds(rest.commit());
    await env.withSecurityRulesDisabled(async (ctx) => {
      assert.equal((await blobIds(ctx.firestore(), "priv")).length, 0);
    });
  });
}
t("library: a stranger's batch of blob deletes is refused as a whole", async () => {
  await seedChunks("pub", 30);
  const db = as(STRANGER), b = writeBatch(db);
  for (let k = 0; k < 30; k++) b.delete(doc(db, `walkthroughs/pub/blobs/files~${k}`));
  await assertFails(b.commit());
});
