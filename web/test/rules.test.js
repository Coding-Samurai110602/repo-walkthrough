// Firestore rules tests (SPEC.md "Security rules"): every case in the spec's list. Runs only against
// the emulator: `npm run test:rules` (firebase emulators:exec sets FIRESTORE_EMULATOR_HOST, with the
// demo project "demo-repo-walkthrough", so nothing touches the real project). Skipped otherwise.
// API: @firebase/rules-unit-testing 6.0.0 (initializeTestEnvironment, authenticatedContext,
// unauthenticatedContext, withSecurityRulesDisabled, assertSucceeds, assertFails).
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from "firebase/firestore";
import { WEB } from "./helpers.js";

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
