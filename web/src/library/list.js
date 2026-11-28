// Pure helpers for the library page ("My walkthroughs", plan.md section 7 item 10). No DOM, no
// Firebase imports: page.js passes the Firestore functions in, so Node tests run without either.
//
// Data shapes from SPEC.md "Firestore data":
//   walkthroughs/{id}: owner, owner_name, visibility, status, title, source, commit, model,
//                      notes_version, schema_version, stats, blobs: [{name, chunks, bytes}],
//                      created_at, updated_at
//   walkthroughs/{id}/acl/readers, walkthroughs/{id}/blobs/{name}~{k}
// Everything read from Firestore is untrusted text: these helpers only ever return strings and
// numbers for the page to put in with textContent, and they validate anything that goes into a
// URL or a document path.

export const COLLECTION = "walkthroughs";

// Firestore API used by page.js (firebase@13.4.0, checked in
// node_modules/@firebase/firestore/dist/index.d.ts: query, where, collection, getDocs, doc,
// writeBatch, WriteBatch.delete, deleteDoc). Docs:
//   https://firebase.google.com/docs/firestore/query-data/queries
//   https://firebase.google.com/docs/firestore/query-data/order-limit-data
//   https://firebase.google.com/docs/firestore/manage-data/delete-data
//
// The list query filters on owner only. firestore.rules allows `list` only when
// resource.data.owner == request.auth.uid, and Firestore accepts a list query only if its
// filters guarantee that, so the `where("owner", "==", uid)` is required, not an optimisation.
// We do NOT add orderBy("updated_at", "desc"): an equality filter on one field plus an order on
// another needs a composite index, and firestore.indexes.json (firebase-builder's) has none.
// sortByUpdated() orders the results on the client instead.

/**
 * The owner-filtered list query.
 * @param {{collection: Function, query: Function, where: Function}} fs  firebase/firestore functions
 * @param {object} db  Firestore instance
 * @param {string} uid  the signed-in user's uid
 */
export function ownerQuery(fs, db, uid) {
  if (typeof uid !== "string" || !uid) throw new Error("ownerQuery(): a signed-in uid is required");
  return fs.query(fs.collection(db, COLLECTION), fs.where("owner", "==", uid));
}

/** Milliseconds from a Firestore Timestamp, {seconds, nanoseconds}, Date, ISO string or number; else null. */
export function toMillis(v) {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === "string") { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  if (typeof v === "object") {
    if (typeof v.toMillis === "function") { try { const t = v.toMillis(); return Number.isFinite(t) ? t : null; } catch { return null; } }
    if (typeof v.seconds === "number") return v.seconds * 1000 + Math.floor((Number(v.nanoseconds) || 0) / 1e6);
  }
  return null;
}

/** Newest first by updated_at (then created_at); items without a date go last, ties by id. */
export function sortByUpdated(items) {
  const key = (it) => toMillis(it?.data?.updated_at) ?? toMillis(it?.data?.created_at) ?? -Infinity;
  return [...items].sort((a, b) => (key(b) - key(a)) || String(a.id).localeCompare(String(b.id)));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A short, locale-free date: "27 Nov 2026" (UTC, so tests are stable), or "today" / "yesterday"
 * relative to `now`. Null input gives "".
 */
export function formatDate(ms, now = Date.now()) {
  if (ms == null || !Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const n = new Date(now);
  // today/yesterday cross at the reader's local midnight, not UTC's
  const localDay = dt => `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`;
  const prevDay = new Date(now);
  prevDay.setDate(n.getDate() - 1);
  if (localDay(d) === localDay(n)) return "today";
  if (localDay(d) === localDay(prevDay)) return "yesterday";
  // Absolute dates use UTC so the display matches the ISO datetime in the <time> element and
  // test results are stable across timezones.  "today"/"yesterday" cross at the local midnight above.
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** An ISO date for <time datetime>, or "". */
export function isoDate(ms) {
  return ms == null || !Number.isFinite(ms) ? "" : new Date(ms).toISOString();
}

/** The first 7 hex digits of a commit, or "" if it is not a hex commit id. */
export function shortCommit(commit) {
  const c = String(commit ?? "").trim();
  return /^[0-9a-f]{7,64}$/i.test(c) ? c.slice(0, 7).toLowerCase() : "";
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * {owner, repo} from a source string: "owner/repo" or "https://github.com/owner/repo[/...]".
 * Null when it does not look like a GitHub repo (the card then shows the raw text, as text).
 */
export function parseSource(source) {
  let s = String(source ?? "").trim();
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(s);
  if (m) s = m[1];
  const [owner, repo] = s.replace(/\.git$/i, "").split(/[/?#]/);
  if (!owner || !repo || !OWNER_RE.test(owner) || !REPO_RE.test(repo) || repo === "." || repo === "..") return null;
  return { owner, repo };
}

/** Walkthrough ids are Firestore ids: no "/", short, URL-safe. */
export function validId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

/** The viewer link for an id (absolute when an origin is given). */
export function viewerUrl(id, origin = "") {
  return `${origin}/w/${encodeURIComponent(id)}`;
}

/**
 * "Edit in Studio": the Studio has no way to open a published walkthrough by id. What it has
 * (web/src/studio/scan-opts.js parseExtensionParams on the studio branch) is
 * ?owner=&repo=&ref=&refkind=, which pre-fills the repo at that commit; the creator's own draft
 * for that repo and commit, if this device has one, is listed under "Saved drafts on this device".
 * Falls back to plain /studio/ when the source is not a GitHub repo.
 */
export function studioUrl(source, commit) {
  const p = parseSource(source);
  if (!p) return "/studio/";
  const q = new URLSearchParams({ owner: p.owner, repo: p.repo });
  if (/^[0-9a-f]{40}$/i.test(String(commit ?? ""))) { q.set("ref", String(commit).toLowerCase()); q.set("refkind", "commit"); }
  return `/studio/?${q}`;
}

const STAT_LABELS = [
  ["files", "file", "files"],
  ["modules", "module", "modules"],
  ["flows", "flow", "flows"],
];

/** Short stat chips from Data v2 stats: files (explained + summarized), modules, flows. */
export function statChips(stats) {
  if (!stats || typeof stats !== "object") return [];
  const n = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
  const explained = n(stats.files_explained), summarized = n(stats.files_summarized);
  const files = explained == null && summarized == null ? n(stats.files) : (explained || 0) + (summarized || 0);
  const vals = { files, modules: n(stats.modules), flows: n(stats.flows) };
  const out = [];
  for (const [k, one, many] of STAT_LABELS) {
    if (vals[k] != null) out.push(`${vals[k]} ${vals[k] === 1 ? one : many}`);
  }
  return out;
}

const clip = (s, max) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

/**
 * Everything a card shows, as plain strings. Unknown enum values fall back to safe defaults.
 * @param {string} id
 * @param {object} data  the walkthroughs/{id} document
 * @param {{origin?: string, now?: number}} [opts]
 */
export function cardModel(id, data, opts = {}) {
  const d = data && typeof data === "object" ? data : {};
  const src = parseSource(d.source);
  const sourceText = src ? `${src.owner}/${src.repo}` : clip(d.source, 120);
  const title = clip(d.title, 200) || (src ? src.repo : "") || "Untitled walkthrough";
  const visibility = d.visibility === "private" ? "private" : "public";
  const status = d.status === "published" ? "published" : "draft";
  const updated = toMillis(d.updated_at) ?? toMillis(d.created_at);
  const published = status === "published" && validId(id);
  return {
    id: String(id ?? ""),
    title,
    source: sourceText,
    sourceUrl: src ? `https://github.com/${src.owner}/${src.repo}` : "",
    commit: shortCommit(d.commit),
    visibility,
    visibilityLabel: visibility === "private" ? "Private" : "Public",
    status,
    statusLabel: status === "published" ? "Published" : "Draft",
    statusHint: status === "published" ? "" : "Publishing did not finish. Publish it again from the Studio.",
    updated: formatDate(updated, opts.now),
    updatedIso: isoDate(updated),
    stats: statChips(d.stats),
    openUrl: published ? viewerUrl(id) : "",
    shareUrl: published ? viewerUrl(id, opts.origin || "") : "",
    editUrl: studioUrl(d.source, d.commit),
    canDelete: validId(id),
  };
}

const BLOB_NAME_RE = /^(?:index|part-\d{3})$/;
const MAX_CHUNKS = 1000;
/** Most delete ids one plan may hold (blob chunks + acl + parent); above this, planDelete refuses. */
export const MAX_DELETE_IDS = 5000;

/**
 * The deletes, in order, for one walkthrough: every blob chunk `{name}~{k}` from the parent's
 * `blobs` list (plus any extra blob ids found by listing the subcollection), then acl/readers,
 * then the parent last, because the blob and ACL rules look the parent up (firestore.rules:
 * blobs `allow write: if isOwner(wt(id))`, acl `allow read, delete: if doc == 'readers' &&
 * isOwner(wt(id))`, parent `allow delete: if isOwner(resource.data)`). acl/readers is always
 * deleted (visibility may have changed since it was written; deleting a missing doc is a no-op).
 * Blob names that are not "index" / "part-NNN" are skipped and reported, never used as a path.
 *
 * @param {string} id
 * @param {object} data  the parent document
 * @param {string[]} [extraBlobIds]  ids from listing walkthroughs/{id}/blobs (optional)
 * Throws (before anything is deleted) when the plan would hold more than MAX_DELETE_IDS ids.
 * @returns {{blobs: string[], acl: string, parent: string, skipped: string[], steps: string[][]}}
 *   paths are segment arrays relative to the database root
 */
export function planDelete(id, data, extraBlobIds = []) {
  if (!validId(id)) throw new Error("planDelete(): bad walkthrough id");
  const blobIds = new Set();
  const skipped = [];
  for (const b of Array.isArray(data?.blobs) ? data.blobs : []) {
    const name = String(b?.name ?? "");
    const chunks = b?.chunks;
    if (!BLOB_NAME_RE.test(name) || !Number.isInteger(chunks) || chunks < 1 || chunks > MAX_CHUNKS) {
      skipped.push(name || "(unnamed)");
      continue;
    }
    for (let k = 0; k < chunks; k++) blobIds.add(`${name}~${k}`);
  }
  for (const x of extraBlobIds) {
    const s = String(x ?? "");
    const m = /^(index|part-\d{3})~(\d{1,4})$/.exec(s);
    if (m && Number(m[2]) < MAX_CHUNKS) blobIds.add(s);
    else if (s) skipped.push(s);
  }
  const order = (s) => { const [n, k] = s.split("~"); return [n === "index" ? "" : n, Number(k)]; };
  const blobs = [...blobIds].sort((a, b) => {
    const [na, ka] = order(a), [nb, kb] = order(b);
    return na < nb ? -1 : na > nb ? 1 : ka - kb;
  });
  if (blobs.length + 2 > MAX_DELETE_IDS) {
    throw new Error(`This walkthrough has ${blobs.length} stored pieces, more than the library will delete at once (${MAX_DELETE_IDS - 2}). Nothing was deleted.`);
  }
  const blobPaths = blobs.map(b => [COLLECTION, id, "blobs", b]);
  const aclPath = [COLLECTION, id, "acl", "readers"];
  const parentPath = [COLLECTION, id];
  return {
    blobs, acl: "readers", parent: id, skipped,
    steps: [...blobPaths, aclPath, parentPath],
  };
}

/** Split delete paths into batches of at most `max` (Firestore: 500 writes per batch). */
export function chunked(list, max = 450) {
  const out = [];
  for (let i = 0; i < list.length; i += max) out.push(list.slice(i, i + max));
  return out;
}

/**
 * Run a delete in planDelete order. `ops` are injected so this is testable without Firebase:
 *   listBlobIds(id) -> Promise<string[]>   ids in walkthroughs/{id}/blobs
 *   deleteBatch(paths) -> Promise<void>    one batched write of deletes
 *   deleteOne(path) -> Promise<void>
 * If listing the blobs fails, nothing is touched: deleting the parent while chunks we could not
 * see remain would leave orphans that the rules no longer let anyone delete (they look the parent up).
 * @returns {Promise<{plan: ReturnType<typeof planDelete>}>}
 */
export async function runDelete(ops, id, data) {
  let listed;
  try {
    listed = await ops.listBlobIds(id);
  } catch (e) {
    throw new Error(`Could not check its stored pieces (${e?.message || e}), so nothing was deleted. Try again.`);
  }
  const plan = planDelete(id, data || {}, Array.isArray(listed) ? listed : []);
  const blobPaths = plan.steps.slice(0, plan.blobs.length);
  for (const group of chunked(blobPaths)) await ops.deleteBatch(group);
  await ops.deleteOne(plan.steps[plan.steps.length - 2]);   // acl/readers
  await ops.deleteOne(plan.steps[plan.steps.length - 1]);   // parent, last
  return { plan };
}

/**
 * One delete at a time, tied to the dialog that started it. begin() returns a job; while it is
 * busy the dialog must not be cancelled; finish(job) is true only if that job is still the open
 * one, so a delete that ends late never closes a dialog opened for a different walkthrough.
 */
export function createDeleteGuard() {
  let current = null;
  return {
    open(m) { if (current?.busy) return null; current = { m, busy: false }; return current; },
    start(job) { if (job !== current || job.busy) return false; job.busy = true; return true; },
    fail(job) { if (job === current) job.busy = false; },
    finish(job) { const mine = job === current; if (mine) current = null; job.busy = false; return mine; },
    close() { if (current?.busy) return false; current = null; return true; },
    get current() { return current; },
    get busy() { return !!current?.busy; },
  };
}

/** The empty state text: what the page shows when the signed-in user has no walkthroughs. */
export function emptyState() {
  return {
    title: "No walkthroughs yet",
    body: "Pick a public GitHub repository and the Studio turns it into a guided tour: scan, explain, check, edit and publish, all in your browser.",
    cta: "Make your first walkthrough",
    href: "/studio/",
  };
}

/** A count line for the list heading. */
export function countLabel(n) {
  return n === 1 ? "1 walkthrough" : `${n} walkthroughs`;
}

/**
 * A local Studio draft (IndexedDB "rw-studio" / "drafts", web/src/studio/store.js + edits.js
 * toDraft on the studio branch: {key, meta: {source, ref, commit}, index, parts, edits, saved_at}, or
 * the slim {key, meta, saved_at, repo, source, commit} that drafts.js reads) as plain strings. Null for anything that does not look like a draft.
 */
export function draftModel(d, opts = {}) {
  if (!d || typeof d !== "object" || typeof d.key !== "string") return null;
  const meta = d.meta && typeof d.meta === "object" ? d.meta : {};
  const source = meta.source || d.source || d.index?.source || "";
  const commit = meta.commit || d.commit || d.index?.commit || "";
  const src = parseSource(source);
  const saved = toMillis(d.saved_at);
  return {
    key: d.key,
    title: clip(d.repo ?? d.index?.repo, 200) || (src ? src.repo : "") || clip(d.key, 120),
    source: src ? `${src.owner}/${src.repo}` : clip(source, 120),
    ref: clip(meta.ref, 80),
    commit: shortCommit(commit),
    saved: formatDate(saved, opts.now),
    savedIso: isoDate(saved),
    savedMs: saved ?? -Infinity,
    editUrl: studioUrl(source, commit),
  };
}
