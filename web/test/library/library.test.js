// Tests for the library page's pure parts (web/src/library/list.js, render.js, drafts.js).
// No network, no real Firebase, no browser: Firestore functions and `document` are small fakes.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ownerQuery, toMillis, sortByUpdated, formatDate, shortCommit, parseSource, studioUrl, viewerUrl,
  statChips, cardModel, planDelete, chunked, emptyState, countLabel, draftModel, validId,
  runDelete, createDeleteGuard, MAX_DELETE_IDS,
} from "../../src/library/list.js";
import { renderCard, renderEmpty, renderDraft } from "../../src/library/render.js";
import { readStudioDrafts, slimDraft } from "../../src/library/drafts.js";
import { WEB } from "../helpers.js";

const SHA = "0e7816af0682a4d3bb978965ceb5071528abe3db";
const NOW = Date.UTC(2026, 10, 27, 12);   // 27 Nov 2026
const ts = (ms) => ({ seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1e6, toMillis: () => ms });

// ---------------------------------------------------------------- fake DOM (throws on innerHTML)
function fakeDocument() {
  class Node {
    constructor(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this._text = ""; this.listeners = {}; this.className = ""; }
    set innerHTML(_) { throw new Error("innerHTML must never be set"); }
    get innerHTML() { throw new Error("innerHTML must never be read"); }
    set outerHTML(_) { throw new Error("outerHTML must never be set"); }
    insertAdjacentHTML() { throw new Error("insertAdjacentHTML must never be used"); }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() { return this.tagName === "#text" ? this._text : this._text + this.children.map(c => c.textContent).join(""); }
    setAttribute(k, v) { if (/^on/i.test(k)) throw new Error(`event attribute ${k}`); this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    appendChild(c) { this.children.push(c); return c; }
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
    click() { for (const fn of this.listeners.click || []) fn(); }
    *walk() { yield this; for (const c of this.children) yield* c.walk(); }
    find(pred) { for (const n of this.walk()) if (pred(n)) return n; return null; }
    findAll(pred) { return [...this.walk()].filter(pred); }
  }
  return {
    createElement: (tag) => new Node(tag),
    createTextNode: (t) => { const n = new Node("#text"); n._text = String(t); return n; },
  };
}

// ---------------------------------------------------------------- query
describe("ownerQuery", () => {
  const fs = {
    collection: (db, name) => ({ kind: "collection", db, name }),
    where: (field, op, value) => ({ kind: "where", field, op, value }),
    query: (ref, ...constraints) => ({ kind: "query", ref, constraints }),
  };
  test("filters walkthroughs by owner == uid (what the list rule requires)", () => {
    const q = ownerQuery(fs, "DB", "uid-123");
    assert.equal(q.kind, "query");
    assert.deepEqual(q.ref, { kind: "collection", db: "DB", name: "walkthroughs" });
    assert.deepEqual(q.constraints, [{ kind: "where", field: "owner", op: "==", value: "uid-123" }]);
  });
  test("adds no orderBy: no composite index exists, so the client sorts", () => {
    const idx = JSON.parse(readFileSync(join(WEB, "..", "firestore.indexes.json"), "utf8"));
    const hasIndex = (idx.indexes || []).some(i => i.collectionGroup === "walkthroughs"
      && i.fields?.some(f => f.fieldPath === "owner") && i.fields?.some(f => f.fieldPath === "updated_at"));
    const q = ownerQuery(fs, "DB", "u");
    assert.equal(q.constraints.length, 1, "only the owner filter");
    assert.equal(hasIndex, false, "if an owner+updated_at index is added, switch to orderBy in ownerQuery");
  });
  test("refuses to build a query without a uid", () => {
    assert.throws(() => ownerQuery(fs, "DB", ""));
    assert.throws(() => ownerQuery(fs, "DB", null));
  });
});

// ---------------------------------------------------------------- dates and sorting
describe("dates", () => {
  test("toMillis reads Timestamps, {seconds}, Dates, strings and numbers", () => {
    assert.equal(toMillis(ts(1234567)), 1234567);
    assert.equal(toMillis({ seconds: 10, nanoseconds: 5e8 }), 10500);
    assert.equal(toMillis(new Date(42)), 42);
    assert.equal(toMillis("2026-11-27T00:00:00Z"), Date.UTC(2026, 10, 27));
    assert.equal(toMillis(7), 7);
    assert.equal(toMillis(null), null);
    assert.equal(toMillis("nonsense"), null);
    assert.equal(toMillis({}), null);
  });
  test("formatDate is short and stable", () => {
    assert.equal(formatDate(NOW - 3600_000, NOW), "today");
    assert.equal(formatDate(NOW - 86_400_000, NOW), "yesterday");
    assert.equal(formatDate(Date.UTC(2026, 0, 5, 9), NOW), "5 Jan 2026");
    assert.equal(formatDate(null, NOW), "");
  });
  test("formatDate respects local midnight for today/yesterday", () => {
    // local midnight of the NOW day
    const midnight = new Date(NOW);
    midnight.setHours(0, 0, 0, 0);
    const ms = midnight.getTime();
    assert.equal(formatDate(ms + 1, NOW), "today");      // 1 ms after local midnight → today
    assert.equal(formatDate(ms - 1, NOW), "yesterday");  // 1 ms before local midnight → yesterday
  });
  test("sortByUpdated is newest first, undated last, falls back to created_at", () => {
    const items = [
      { id: "a", data: { updated_at: ts(1000) } },
      { id: "b", data: {} },
      { id: "c", data: { updated_at: ts(3000) } },
      { id: "d", data: { created_at: ts(2000) } },
    ];
    assert.deepEqual(sortByUpdated(items).map(i => i.id), ["c", "d", "a", "b"]);
    assert.deepEqual(items.map(i => i.id), ["a", "b", "c", "d"], "input not mutated");
  });
});

// ---------------------------------------------------------------- card model
describe("cardModel", () => {
  const base = {
    owner: "u", owner_name: "Me", visibility: "public", status: "published", title: "research-assistant-rag",
    source: "Coding-Samurai110602/research-assistant-rag", commit: SHA, model: "m", notes_version: "v3",
    schema_version: 2, blobs: [], updated_at: ts(Date.UTC(2026, 9, 3)),
    stats: { files_explained: 52, files_summarized: 21, modules: 14, flows: 6, tokens: 31920 },
  };
  test("formats title, source, short commit, badges, date and stats", () => {
    const m = cardModel("AbC123xyz", base, { origin: "https://rw.example", now: NOW });
    assert.equal(m.title, "research-assistant-rag");
    assert.equal(m.source, "Coding-Samurai110602/research-assistant-rag");
    assert.equal(m.sourceUrl, "https://github.com/Coding-Samurai110602/research-assistant-rag");
    assert.equal(m.commit, "0e7816a");
    assert.equal(m.visibilityLabel, "Public");
    assert.equal(m.statusLabel, "Published");
    assert.equal(m.updated, "3 Oct 2026");
    assert.equal(m.updatedIso, "2026-10-03T00:00:00.000Z");
    assert.deepEqual(m.stats, ["73 files", "14 modules", "6 flows"]);
    assert.equal(m.openUrl, "/w/AbC123xyz");
    assert.equal(m.shareUrl, "https://rw.example/w/AbC123xyz");
    assert.equal(m.editUrl, `/studio/?owner=Coding-Samurai110602&repo=research-assistant-rag&ref=${SHA}&refkind=commit`);
    assert.equal(m.canDelete, true);
  });
  test("draft (unfinished publish): no Open and no Copy link, with a hint", () => {
    const m = cardModel("id1", { ...base, status: "draft", visibility: "private" }, { now: NOW });
    assert.equal(m.statusLabel, "Draft");
    assert.equal(m.visibilityLabel, "Private");
    assert.equal(m.openUrl, "");
    assert.equal(m.shareUrl, "");
    assert.match(m.statusHint, /did not finish/);
  });
  test("unknown or missing fields fall back safely", () => {
    const m = cardModel("id2", { visibility: "secret", status: "weird", source: "not a repo", commit: "zzz" }, { now: NOW });
    assert.equal(m.visibility, "public");
    assert.equal(m.status, "draft");
    assert.equal(m.title, "Untitled walkthrough");
    assert.equal(m.source, "not a repo");
    assert.equal(m.sourceUrl, "");
    assert.equal(m.commit, "");
    assert.equal(m.updated, "");
    assert.deepEqual(m.stats, []);
    assert.equal(m.editUrl, "/studio/");
    assert.equal(cardModel("x", null).title, "Untitled walkthrough");
  });
  test("a bad id never becomes a link or a delete", () => {
    const m = cardModel("../etc", base);
    assert.equal(m.openUrl, "");
    assert.equal(m.canDelete, false);
  });
  test("long titles are clipped to 200 characters", () => {
    assert.equal(cardModel("i", { ...base, title: "x".repeat(500) }).title.length, 200);
  });
  test("helpers", () => {
    assert.equal(shortCommit(SHA.toUpperCase()), "0e7816a");
    assert.equal(shortCommit("main"), "");
    assert.deepEqual(parseSource("https://github.com/spf13/cobra/tree/main"), { owner: "spf13", repo: "cobra" });
    assert.deepEqual(parseSource("spf13/cobra.git"), { owner: "spf13", repo: "cobra" });
    assert.equal(parseSource("javascript:alert(1)"), null);
    assert.equal(parseSource("a/.."), null);
    assert.equal(studioUrl("spf13/cobra", "main"), "/studio/?owner=spf13&repo=cobra");
    assert.equal(viewerUrl("a b"), "/w/a%20b");
    assert.equal(validId("abc_DEF-123"), true);
    assert.equal(validId("a/b"), false);
    assert.deepEqual(statChips({ files_explained: 1, modules: 1 }), ["1 file", "1 module"]);
    assert.deepEqual(statChips({ files: 3 }), ["3 files"]);
    assert.deepEqual(statChips({ modules: -1, flows: "2" }), []);
    assert.equal(countLabel(1), "1 walkthrough");
    assert.equal(countLabel(3), "3 walkthroughs");
  });
});

// ---------------------------------------------------------------- delete planning
describe("planDelete", () => {
  test("blob chunks from the parent's blobs list, then acl/readers, then the parent", () => {
    const p = planDelete("W1", { blobs: [
      { name: "part-002", chunks: 1, bytes: 10 },
      { name: "index", chunks: 2, bytes: 10 },
      { name: "part-001", chunks: 3, bytes: 10 },
    ] });
    assert.deepEqual(p.blobs, ["index~0", "index~1", "part-001~0", "part-001~1", "part-001~2", "part-002~0"]);
    assert.deepEqual(p.steps.at(-2), ["walkthroughs", "W1", "acl", "readers"]);
    assert.deepEqual(p.steps.at(-1), ["walkthroughs", "W1"]);
    assert.deepEqual(p.steps[0], ["walkthroughs", "W1", "blobs", "index~0"]);
    assert.equal(p.steps.length, 6 + 2);
    assert.deepEqual(p.skipped, []);
  });
  test("merges listed blob ids without duplicates", () => {
    const p = planDelete("W1", { blobs: [{ name: "index", chunks: 1 }] }, ["index~0", "part-003~0"]);
    assert.deepEqual(p.blobs, ["index~0", "part-003~0"]);
  });
  test("never puts an unexpected name into a document path", () => {
    const p = planDelete("W1", { blobs: [
      { name: "../../cache/x", chunks: 1 }, { name: "index", chunks: 0 }, { name: "part-001", chunks: 1.5 },
      { name: "part-002", chunks: 1e9 }, { name: "part-004", chunks: 1 },
    ] }, ["a/b~0", "part-005~99999"]);
    assert.deepEqual(p.blobs, ["part-004~0"]);
    assert.equal(p.skipped.length, 6);
    for (const path of p.steps) for (const seg of path) assert.ok(!seg.includes("/"), seg);
  });
  test("no blobs list: still deletes acl and parent", () => {
    const p = planDelete("W1", {});
    assert.deepEqual(p.steps, [["walkthroughs", "W1", "acl", "readers"], ["walkthroughs", "W1"]]);
  });
  test("refuses a bad id", () => {
    assert.throws(() => planDelete("a/b", {}));
    assert.throws(() => planDelete("", {}));
  });
  test("chunked keeps batches under Firestore's 500-write limit", () => {
    const groups = chunked(Array.from({ length: 1000 }, (_, i) => i));
    assert.deepEqual(groups.map(g => g.length), [450, 450, 100]);
    assert.deepEqual(chunked([]), []);
  });
});

describe("delete limits and running", () => {
  test("planDelete refuses more than MAX_DELETE_IDS ids, before anything is deleted", () => {
    const ok = Array.from({ length: MAX_DELETE_IDS - 2 }, (_, k) => `index~${k % 1000}`);   // dupes collapse
    assert.doesNotThrow(() => planDelete("W", { blobs: [{ name: "index", chunks: 1000 }] }, ok));
    const parts = Array.from({ length: 5 }, (_, i) => ({ name: `part-00${i + 1}`, chunks: 1000 }));
    assert.throws(() => planDelete("W", { blobs: parts }), /more than the library will delete at once.*Nothing was deleted/);
    assert.throws(() => planDelete("W", { blobs: [{ name: "index", chunks: 1000 }] },
      Array.from({ length: 4001 }, (_, i) => `part-${String(i % 999 + 1).padStart(3, "0")}~${Math.floor(i / 999)}`)));
  });
  const recorder = (over = {}) => {
    const calls = [];
    return { calls, ops: {
      listBlobIds: async (id) => { calls.push(["list", id]); return ["part-009~0"]; },
      deleteBatch: async (paths) => { calls.push(["batch", paths.map(p => p.join("/"))]); },
      deleteOne: async (path) => { calls.push(["one", path.join("/")]); },
      ...over,
    } };
  };
  test("runDelete: list, blob batches, acl, then parent", async () => {
    const { calls, ops } = recorder();
    await runDelete(ops, "W", { blobs: [{ name: "index", chunks: 1 }] });
    assert.deepEqual(calls, [
      ["list", "W"],
      ["batch", ["walkthroughs/W/blobs/index~0", "walkthroughs/W/blobs/part-009~0"]],
      ["one", "walkthroughs/W/acl/readers"],
      ["one", "walkthroughs/W"],
    ]);
  });
  test("runDelete: if listing blobs fails, nothing is deleted", async () => {
    const { calls, ops } = recorder({ listBlobIds: async () => { throw new Error("permission-denied"); } });
    await assert.rejects(runDelete(ops, "W", { blobs: [{ name: "index", chunks: 1 }] }), /nothing was deleted/);
    assert.deepEqual(calls, []);
  });
  test("runDelete: too many ids refuses before any write", async () => {
    const { calls, ops } = recorder();
    const parts = Array.from({ length: 6 }, (_, i) => ({ name: `part-00${i + 1}`, chunks: 1000 }));
    await assert.rejects(runDelete(ops, "W", { blobs: parts }), /Nothing was deleted/);
    assert.deepEqual(calls, [["list", "W"]]);
  });
  test("runDelete: a failed batch stops before acl and parent", async () => {
    const { calls, ops } = recorder({ deleteBatch: async () => { throw new Error("boom"); } });
    await assert.rejects(runDelete(ops, "W", {}), /boom/);
    assert.ok(!calls.some(c => c[0] === "one"));
  });
  test("delete guard: no cancel while busy; a late finish never closes another dialog", () => {
    const g = createDeleteGuard();
    const a = g.open({ id: "a" });
    assert.ok(g.start(a));
    assert.equal(g.busy, true);
    assert.equal(g.close(), false, "cannot cancel while deleting");
    assert.equal(g.open({ id: "b" }), null, "no second delete while one runs");
    g.fail(a);
    assert.equal(g.busy, false);
    assert.equal(g.close(), true);
    const b = g.open({ id: "b" });
    assert.equal(g.finish(a), false, "a stale job does not own the dialog");
    assert.equal(g.current, b);
    assert.equal(g.start(a), false);
    assert.ok(g.start(b));
    assert.equal(g.finish(b), true);
    assert.equal(g.current, null);
  });
});

// ---------------------------------------------------------------- rendering: text only
describe("render (no HTML)", () => {
  const evil = "<img src=x onerror=alert(1)>";
  test("card puts untrusted title and source in as text", () => {
    const doc = fakeDocument();
    const m = cardModel("id9", { title: evil, source: `${evil}/x`, status: "published", visibility: "public", commit: SHA }, { origin: "https://rw.example", now: NOW });
    const li = renderCard(doc, m, {});
    const h3 = li.find(n => n.tagName === "h3");
    assert.equal(h3.textContent, evil);
    assert.ok(li.textContent.includes(evil));
    assert.equal(li.find(n => n.tagName === "img"), null, "no element was created from the text");
    for (const n of li.walk()) for (const k of Object.keys(n.attrs)) assert.ok(!/^on/i.test(k));
    const del = li.find(n => n.tagName === "button" && n.textContent === "Delete");
    assert.equal(del.getAttribute("aria-label"), `Delete ${evil}`);
  });
  test("card actions: Open, Copy link, Edit in Studio, Delete wired to handlers", () => {
    const doc = fakeDocument();
    const m = cardModel("id9", { title: "T", source: "a/b", status: "published", visibility: "private", commit: SHA }, { origin: "https://rw.example" });
    const calls = [];
    const li = renderCard(doc, m, { onCopy: (x) => calls.push(["copy", x.id]), onDelete: (x) => calls.push(["delete", x.id]) });
    const labels = li.findAll(n => n.tagName === "a" || n.tagName === "button").map(n => n.textContent);
    assert.deepEqual(labels, ["a/b", "Open", "Copy link", "Edit in Studio", "Delete"]);
    li.find(n => n.textContent === "Copy link" && n.tagName === "button").click();
    li.find(n => n.textContent === "Delete" && n.tagName === "button").click();
    assert.deepEqual(calls, [["copy", "id9"], ["delete", "id9"]]);
    assert.equal(li.find(n => n.textContent === "Open" && n.tagName === "a").getAttribute("href"), "/w/id9");
    const ext = li.find(n => n.tagName === "a" && n.textContent === "a/b");
    assert.equal(ext.getAttribute("rel"), "noopener noreferrer");
  });
  test("a draft card has no Open or Copy link", () => {
    const doc = fakeDocument();
    const li = renderCard(doc, cardModel("id9", { title: "T", status: "draft" }), {});
    const labels = li.findAll(n => n.tagName === "a" || n.tagName === "button").map(n => n.textContent);
    assert.deepEqual(labels, ["Edit in Studio", "Delete"]);
  });
  test("empty state: a call to action to the Studio", () => {
    const e = emptyState();
    assert.equal(e.cta, "Make your first walkthrough");
    assert.equal(e.href, "/studio/");
    const el = renderEmpty(fakeDocument(), e);
    const a = el.find(n => n.tagName === "a");
    assert.equal(a.textContent, "Make your first walkthrough");
    assert.equal(a.getAttribute("href"), "/studio/");
    assert.ok(el.find(n => n.tagName === "h3").textContent.length > 0);
  });
  test("draft row renders text only", () => {
    const d = draftModel({ key: "a/b@x", meta: { source: "a/b", ref: evil, commit: SHA }, index: { repo: evil }, saved_at: "2026-11-27T10:00:00Z" }, { now: NOW });
    const el = renderDraft(fakeDocument(), d);
    assert.ok(el.textContent.includes(evil));
    assert.equal(el.find(n => n.tagName === "img"), null);
  });
  test("the page sources never use innerHTML, outerHTML or insertAdjacentHTML", () => {
    for (const f of ["page.js", "render.js", "list.js", "drafts.js"]) {
      const src = readFileSync(join(WEB, "src", "library", f), "utf8").replace(/\/\/.*$/gm, "");
      assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(src), f);
    }
  });
});

// ---------------------------------------------------------------- local drafts
describe("drafts", () => {
  test("draftModel reads the Studio's draft record, rejects junk", () => {
    const d = draftModel({ key: "spf13/cobra@" + SHA, meta: { source: "spf13/cobra", ref: "main", commit: SHA },
      index: { repo: "cobra" }, parts: [], saved_at: "2026-11-26T10:00:00Z" }, { now: NOW });
    assert.equal(d.title, "cobra");
    assert.equal(d.source, "spf13/cobra");
    assert.equal(d.ref, "main");
    assert.equal(d.commit, "0e7816a");
    assert.equal(d.saved, "yesterday");
    assert.equal(d.editUrl, `/studio/?owner=spf13&repo=cobra&ref=${SHA}&refkind=commit`);
    assert.equal(draftModel(null), null);
    assert.equal(draftModel({ meta: {} }), null);
  });
  test("readStudioDrafts never opens (and so never creates) a database that is not listed", async () => {
    let opened = 0;
    const idb = { databases: async () => [{ name: "other" }], open: () => { opened++; return {}; } };
    assert.deepEqual(await readStudioDrafts(idb), []);
    assert.equal(opened, 0);
    assert.deepEqual(await readStudioDrafts({ open: () => { opened++; } }), [], "no databases(): skip");
    assert.equal(opened, 0);
    assert.deepEqual(await readStudioDrafts(undefined), []);
  });
  const fakeIdb = (values, log, { blocked = false } = {}) => {
    const db = {
      objectStoreNames: { contains: (n) => n === "drafts" },
      transaction: (store, mode) => { log.push(["tx", store, mode]); return { objectStore: () => ({
        getAll: () => { throw new Error("getAll must not be used"); },
        openCursor: () => {
          const r = {}; let i = 0;
          const step = () => setTimeout(() => {
            r.result = i < values.length ? { value: values[i], continue: () => { i++; step(); } } : null;
            r.onsuccess();
          });
          step(); return r;
        },
      }) }; },
      close: () => log.push(["close"]),
    };
    return {
      databases: async () => [{ name: "rw-studio", version: 1 }],
      open: (name, version) => {
        log.push(["open", name, version]);
        const r = { result: db };
        setTimeout(() => { if (blocked) { r.onblocked(); setTimeout(() => r.onsuccess(), 5); } else r.onsuccess(); });
        return r;
      },
    };
  };
  test("readStudioDrafts walks a cursor, keeps only metadata, and closes the connection", async () => {
    const log = [];
    const big = { key: "a/b@" + SHA, meta: { source: "a/b", ref: "main", commit: SHA }, saved_at: "2026-11-26T00:00:00Z",
      index: { repo: "b", source: "a/b", commit: SHA, files: new Array(1000).fill("x") }, parts: [["p", { huge: true }]], edits: {} };
    const got = await readStudioDrafts(fakeIdb([big, { nokey: 1 }], log));
    assert.deepEqual(got, [{ key: big.key, meta: { source: "a/b", ref: "main", commit: SHA }, saved_at: "2026-11-26T00:00:00Z",
      repo: "b", source: "a/b", commit: SHA }]);
    assert.ok(!("parts" in got[0]) && !("index" in got[0]) && !("edits" in got[0]));
    assert.deepEqual(log, [["open", "rw-studio", undefined], ["tx", "drafts", "readonly"], ["close"]]);
    assert.equal(draftModel(got[0], { now: NOW }).title, "b");
  });
  test("readStudioDrafts: blocked gives [], and a connection that opens later is closed", async () => {
    const log = [];
    assert.deepEqual(await readStudioDrafts(fakeIdb([{ key: "k" }], log, { blocked: true })), []);
    await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(log, [["open", "rw-studio", undefined], ["close"]]);
  });
  test("slimDraft drops non-string metadata", () => {
    assert.deepEqual(slimDraft({ key: "k", meta: { source: 1, ref: {}, commit: null }, saved_at: 5 }),
      { key: "k", meta: { source: "", ref: "", commit: "" }, saved_at: "", repo: "", source: "", commit: "" });
    assert.equal(slimDraft({}), null);
  });
});
