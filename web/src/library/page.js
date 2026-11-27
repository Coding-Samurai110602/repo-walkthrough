// The library page, /library/ ("My walkthroughs", plan.md section 7 item 10; SPEC.md "Phase 2"
// Architecture, "Firestore data", "Security rules"). Sign in with Google, list your walkthroughs,
// open, copy a link, edit in the Studio, delete. Links to /studio/ and /w/<id> by URL only.
//
// APIs checked against firebase@13.4.0 (node_modules/@firebase/{auth,firestore}/dist/*.d.ts):
//   onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signOut
//     https://firebase.google.com/docs/auth/web/google-signin
//   collection, query, where, getDocs, doc, writeBatch (WriteBatch.delete), deleteDoc
//     https://firebase.google.com/docs/firestore/query-data/queries
//     https://firebase.google.com/docs/firestore/manage-data/delete-data
//     https://firebase.google.com/docs/firestore/manage-data/transactions#batched-writes
import { auth, db } from "../firebase/index.js";
import { firebaseConfig, isPlaceholderConfig } from "../firebase/config.js";
import { onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";
import { collection, query, where, getDocs, doc, writeBatch, deleteDoc } from "firebase/firestore";
import { ownerQuery, sortByUpdated, cardModel, planDelete, chunked, emptyState, countLabel, draftModel } from "./list.js";
import { renderCard, renderEmpty, renderDraft } from "./render.js";
import { readStudioDrafts } from "./drafts.js";

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => { $(id).hidden = !on; };
const say = (id, text) => { $(id).textContent = text == null ? "" : String(text); };

if (isPlaceholderConfig(firebaseConfig)) {
  say("config-notice", "This build has no real Firebase project configured (web/src/firebase/config.js is a placeholder), so sign-in and your list will not work.");
  show("config-notice");
}

let user = null;
/** id -> walkthrough document data, for the current list. */
const docs = new Map();
let loadSeq = 0;

onAuthStateChanged(auth, (u) => {
  user = u;
  drawAuth();
  if (u) loadList(); else clearList();
});

function drawAuth() {
  show("signed-out", !user);
  show("signed-in", !!user);
  show("sign-out", !!user);
  say("who", user ? (user.displayName || user.email || "Signed in") : "");
}

$("sign-in").addEventListener("click", async () => {
  say("auth-error", "");
  try { await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch (e) {
    if (e?.code === "auth/popup-closed-by-user" || e?.code === "auth/cancelled-popup-request") return;
    say("auth-error", `Sign-in did not finish: ${e?.message || e}`);
  }
});
$("sign-out").addEventListener("click", () => { signOut(auth).catch(() => {}); });

function clearList() {
  loadSeq++;
  docs.clear();
  $("list").textContent = "";
  $("empty").textContent = "";
  say("list-status", "");
  say("count", "");
}

async function loadList() {
  const seq = ++loadSeq;
  const uid = user.uid;
  say("list-status", "Loading your walkthroughs…");
  show("list-error", false);
  let snap;
  try {
    snap = await getDocs(ownerQuery({ collection, query, where }, db, uid));
  } catch (e) {
    if (seq !== loadSeq) return;
    say("list-status", "");
    say("list-error", `Could not load your walkthroughs: ${e?.message || e}`);
    show("list-error");
    return;
  }
  if (seq !== loadSeq) return;
  docs.clear();
  const items = [];
  snap.forEach((d) => { docs.set(d.id, d.data()); items.push({ id: d.id, data: d.data() }); });
  drawList(sortByUpdated(items));
}

function drawList(items) {
  const ul = $("list");
  ul.textContent = "";
  $("empty").textContent = "";
  say("count", items.length ? countLabel(items.length) : "");
  say("list-status", items.length ? `Showing ${countLabel(items.length)}, newest first.` : "You have no walkthroughs yet.");
  if (!items.length) { $("empty").appendChild(renderEmpty(document, emptyState())); return; }
  const now = Date.now();
  for (const { id, data } of items) {
    const m = cardModel(id, data, { origin: location.origin, now });
    ul.appendChild(renderCard(document, m, { onCopy: copyLink, onDelete: askDelete }));
  }
}

async function copyLink(m, button) {
  try {
    await navigator.clipboard.writeText(m.shareUrl);
    say("list-status", `Link to "${m.title}" copied.`);
    const old = button.textContent;
    button.textContent = "Copied";
    setTimeout(() => { button.textContent = old; }, 1500);
  } catch {
    say("list-status", `Copy did not work here. The link is ${m.shareUrl}`);
  }
}

// ---------------------------------------------------------------- delete
let pending = null;   // {m, button}

function askDelete(m, button) {
  pending = { m, button };
  say("confirm-title", `Delete "${m.title}"?`);
  say("confirm-body", m.status === "published"
    ? "The link stops working for everyone, and this cannot be undone. Drafts on this device are kept."
    : "This removes it from your library. It cannot be undone. Drafts on this device are kept.");
  say("confirm-error", "");
  $("confirm-delete").disabled = false;
  $("confirm").showModal();
  $("confirm-cancel").focus();
}

$("confirm-cancel").addEventListener("click", () => $("confirm").close());
$("confirm").addEventListener("close", () => {
  const p = pending; pending = null;
  if (p?.button?.isConnected) p.button.focus();
});
$("confirm-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!pending || !user) return;
  const { m } = pending;
  $("confirm-delete").disabled = true;
  say("confirm-error", "Deleting…");
  try {
    await deleteWalkthrough(m.id, docs.get(m.id));
  } catch (e) {
    $("confirm-delete").disabled = false;
    say("confirm-error", `Delete did not finish: ${e?.message || e}. Try again; anything already removed stays removed.`);
    return;
  }
  pending = null;
  $("confirm").close();
  docs.delete(m.id);
  const items = sortByUpdated([...docs].map(([id, data]) => ({ id, data })));
  drawList(items);
  say("list-status", `Deleted "${m.title}". ${items.length ? `${countLabel(items.length)} left.` : ""}`);
  $("list-h").focus();
});

/** Blobs, then acl/readers, then the parent (list.js planDelete; firestore.rules allow each as owner). */
async function deleteWalkthrough(id, data) {
  // Also list the blobs subcollection (owner may read it), to catch chunks a stale `blobs` list misses.
  let extra = [];
  try {
    const s = await getDocs(collection(db, "walkthroughs", id, "blobs"));
    s.forEach(d => extra.push(d.id));
  } catch { extra = []; }
  const plan = planDelete(id, data || {}, extra);
  const blobPaths = plan.steps.slice(0, plan.blobs.length);
  for (const group of chunked(blobPaths)) {
    const batch = writeBatch(db);
    for (const path of group) batch.delete(doc(db, ...path));
    await batch.commit();
  }
  await deleteDoc(doc(db, "walkthroughs", id, "acl", plan.acl));
  await deleteDoc(doc(db, "walkthroughs", id));
}

// ---------------------------------------------------------------- local drafts (read-only)
async function drawDrafts() {
  let raw = [];
  try { raw = await readStudioDrafts(); } catch { raw = []; }
  const now = Date.now();
  const drafts = raw.map(d => draftModel(d, { now })).filter(Boolean).sort((a, b) => b.savedMs - a.savedMs);
  const ul = $("drafts");
  ul.textContent = "";
  for (const d of drafts.slice(0, 20)) ul.appendChild(renderDraft(document, d));
  show("drafts-card", drafts.length > 0);
}

drawAuth();
drawDrafts();
