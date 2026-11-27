// loadWalkthrough's Firestore path with an injected fake db built from the committed sample
// (web/src/fakes/ via test/helpers.js): chunk join and validation, lazy parts, refusals, the
// offline copy and its fallback. No network, no Firebase, no AI calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleWalkthrough } from "../helpers.js";
import {
  loadWalkthroughWith, saveOfflineCopy, memoryStore, walkthroughMeta, partBlobName, rawUrl, citedFiles,
  WalkthroughError, NOT_AVAILABLE, DAMAGED, OFFLINE_NO_COPY,
} from "../../src/data/load.js";

const ID = "AbCdEfGhIjKlMnOpQrSt";

/** Cut text into n roughly equal chunks (by characters; the reader must join them in k order). */
function cut(text, n) {
  const size = Math.ceil(text.length / n);
  return Array.from({ length: n }, (_, i) => text.slice(i * size, (i + 1) * size));
}

/** A fake Firestore holding one published walkthrough, as publish.js / SPEC.md "Firestore data" lay it out. */
async function fakeFirestore({ chunks = 3, indexName = "walkthrough.index.json", mutate } = {}) {
  const wt = await sampleWalkthrough();
  const index = structuredClone(wt.index);
  const docs = new Map();
  const blobs = [];
  const put = (name, obj, n) => {
    const parts = cut(JSON.stringify(obj), n);
    parts.forEach((data, k) => docs.set(`walkthroughs/${ID}/blobs/${name}~${k}`, { name, k, data }));
    blobs.push({ name, chunks: parts.length });
  };
  put(indexName, index, chunks);
  for (const p of index.parts) put(p.file, await wt.part(p.module), 2);
  docs.set(`walkthroughs/${ID}`, {
    owner: "u1", owner_name: "Ada Lovelace", visibility: "public", status: "published",
    title: index.repo, source: index.source, commit: index.commit, blobs, updated_at: { seconds: 1700000000 },
  });
  if (mutate) mutate(docs, index);
  const reads = [];
  const state = { down: false, refuse: false };
  const readDoc = async (segs) => {
    const path = segs.join("/");
    reads.push(path);
    await new Promise(r => setTimeout(r, Math.random() * 3));     // chunks arrive in any order
    if (state.down) throw Object.assign(new Error("Failed to get document because the client is offline."), { code: "unavailable" });
    if (state.refuse) throw Object.assign(new Error("Missing or insufficient permissions."), { code: "permission-denied" });
    return docs.has(path) ? structuredClone(docs.get(path)) : null;
  };
  const fetched = [];
  const fetchText = async (url) => { fetched.push(url); return state.down ? null : `// ${url}\nline 2\nline 3\n`; };
  return { wt, index, docs, reads, state, readDoc, fetchText, fetched };
}

test("joins index chunks in k order, parses and validates", async () => {
  const f = await fakeFirestore({ chunks: 5 });
  const data = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store: memoryStore(), fetchText: f.fetchText });
  assert.deepEqual(data.index, f.index);
  assert.equal(data.id, ID);
  assert.equal(data.offline, false);
  assert.deepEqual(Object.keys(data).sort(), ["allParts", "fileText", "id", "index", "offline", "part"]);
  assert.equal(walkthroughMeta(data).ownerName, "Ada Lovelace");
});

test("accepts the SPEC blob name 'index' as well as publish.js's", async () => {
  const f = await fakeFirestore({ indexName: "index" });
  const data = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store: memoryStore(), fetchText: f.fetchText });
  assert.equal(data.index.repo, f.index.repo);
});

test("parts are lazy: loading reads no part, part(m) reads only that part's chunks", async () => {
  const f = await fakeFirestore();
  const data = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store: memoryStore(), fetchText: f.fetchText });
  assert.ok(!f.reads.some(p => p.includes(".part-")), `no part read on load: ${f.reads.join(", ")}`);
  const m = f.index.parts[1];
  const part = await data.part(m.module);
  assert.equal(part.module, m.module);
  assert.deepEqual(part, await f.wt.part(m.module));
  const partReads = f.reads.filter(p => p.includes(".part-"));
  assert.deepEqual(partReads.sort(), [`walkthroughs/${ID}/blobs/${m.file}~0`, `walkthroughs/${ID}/blobs/${m.file}~1`]);
  await data.part(m.module);                                    // cached
  assert.equal(f.reads.filter(p => p.includes(".part-")).length, 2);
});

test("damaged data is refused with a reader-safe message, never raw errors", async (t) => {
  const cases = {
    "bad JSON": (docs) => { docs.get(`walkthroughs/${ID}/blobs/walkthrough.index.json~1`).data = "}{"; },
    "chunk k mismatch": (docs) => { docs.get(`walkthroughs/${ID}/blobs/walkthrough.index.json~0`).k = 2; },
    "missing chunk": (docs) => { docs.delete(`walkthroughs/${ID}/blobs/walkthrough.index.json~2`); },
    "wrong schema": (docs, index) => {
      const txt = JSON.stringify({ ...index, schema_version: 1 });
      cut(txt, 3).forEach((data, k) => { docs.get(`walkthroughs/${ID}/blobs/walkthrough.index.json~${k}`).data = data; });
    },
    "no blobs list": (docs) => { docs.get(`walkthroughs/${ID}`).blobs = []; },
    "blob name with a slash": (docs) => { docs.get(`walkthroughs/${ID}`).blobs = [{ name: "../../x", chunks: 1 }]; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    await t.test(name, async () => {
      const f = await fakeFirestore({ mutate });
      await assert.rejects(loadWalkthroughWith(ID, { readDoc: f.readDoc, store: memoryStore(), fetchText: f.fetchText }),
        e => e instanceof WalkthroughError && e.userFacing && e.message === DAMAGED);
    });
  }
});

test("a part for another module or with the wrong shape is refused", async () => {
  const f = await fakeFirestore({ mutate: (docs, index) => {
    const p = index.parts[0];
    const txt = JSON.stringify({ schema_version: 2, module: "someone-else", files: [] });
    docs.set(`walkthroughs/${ID}/blobs/${p.file}~0`, { name: p.file, k: 0, data: txt.slice(0, 10) });
    docs.set(`walkthroughs/${ID}/blobs/${p.file}~1`, { name: p.file, k: 1, data: txt.slice(10) });
  } });
  const data = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store: memoryStore(), fetchText: f.fetchText });
  await assert.rejects(data.part(f.index.parts[0].module), e => e.message === DAMAGED);
});

test("missing, refused and malformed ids all say 'private or doesn't exist'", async () => {
  const f = await fakeFirestore();
  const deps = { readDoc: f.readDoc, store: memoryStore(), fetchText: f.fetchText };
  await assert.rejects(loadWalkthroughWith("NoSuchWalkthrough000", deps), e => e.message === NOT_AVAILABLE);
  f.state.refuse = true;
  await assert.rejects(loadWalkthroughWith(ID, deps), e => e.message === NOT_AVAILABLE && e.kind === "missing");
  const before = f.reads.length;
  for (const bad of ["", "../x", "a/b", "x".repeat(65), "id with space", null]) {
    await assert.rejects(loadWalkthroughWith(bad, deps), e => e.message === NOT_AVAILABLE);
  }
  assert.equal(f.reads.length, before, "malformed ids never reach Firestore");
  assert.equal(NOT_AVAILABLE, "This walkthrough is private or doesn't exist.");
});

test("production refuses 'sample': it is just an id that Firestore doesn't have", async () => {
  const f = await fakeFirestore();
  await assert.rejects(loadWalkthroughWith("sample", { readDoc: f.readDoc, store: memoryStore(), fetchText: f.fetchText }),
    e => e.message === NOT_AVAILABLE);
  assert.deepEqual(f.reads, ["walkthroughs/sample"]);
});

test("offline: the saved copy (index, every part, cited files) opens with the network down", async () => {
  const f = await fakeFirestore();
  const store = memoryStore();
  const online = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store, fetchText: f.fetchText });
  const progress = [];
  const res = await saveOfflineCopy(online, { onProgress: (d, t) => progress.push([d, t]) });
  assert.equal(res.parts, f.index.parts.length);
  assert.equal(res.failed, 0);
  const cited = citedFiles(f.index, await Promise.all(f.index.parts.map(p => f.wt.part(p.module))));
  assert.equal(res.files, cited.length);
  assert.ok(cited.length > 0);
  assert.ok(f.fetched.every(u => u.startsWith(`https://raw.githubusercontent.com/${f.index.source}/${f.index.commit}/`)), "code is fetched at commit");
  assert.deepEqual(progress.at(-1), [res.parts + res.files, res.parts + res.files]);

  f.state.down = true;
  const off = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store, fetchText: f.fetchText });
  assert.equal(off.offline, true);
  assert.deepEqual(off.index, f.index);
  assert.match(walkthroughMeta(off).savedAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal(walkthroughMeta(off).ownerName, "Ada Lovelace");
  for (const p of f.index.parts) assert.deepEqual(await off.part(p.module), await f.wt.part(p.module));
  assert.match(await off.fileText(cited[0]), /^\/\/ https:\/\/raw\.githubusercontent\.com\//);
  assert.equal(await off.fileText("not/cited.py"), null);

  // navigator.onLine === false skips Firestore entirely
  const n = f.reads.length;
  const off2 = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store, fetchText: f.fetchText, online: () => false });
  assert.equal(off2.offline, true);
  assert.equal(f.reads.length, n);
});

test("offline without a saved copy says so; a refusal never falls back to the copy", async () => {
  const f = await fakeFirestore();
  f.state.down = true;
  await assert.rejects(loadWalkthroughWith(ID, { readDoc: f.readDoc, store: memoryStore(), fetchText: f.fetchText }),
    e => e.message === OFFLINE_NO_COPY && e.kind === "offline");
  const store = memoryStore();
  f.state.down = false;
  await loadWalkthroughWith(ID, { readDoc: f.readDoc, store, fetchText: f.fetchText });
  f.state.refuse = true;
  await assert.rejects(loadWalkthroughWith(ID, { readDoc: f.readDoc, store, fetchText: f.fetchText }), e => e.message === NOT_AVAILABLE);
});

test("a republished walkthrough drops the stale saved parts", async () => {
  const f = await fakeFirestore();
  const store = memoryStore();
  const a = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store, fetchText: f.fetchText });
  const m = f.index.parts[0].module;
  await a.part(m);
  await a.fileText(f.index.flows[0].stops[0].ref.file);
  f.docs.get(`walkthroughs/${ID}`).updated_at = { seconds: 1800000000 };
  await loadWalkthroughWith(ID, { readDoc: f.readDoc, store, fetchText: f.fetchText });
  f.state.down = true;
  const off = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store, fetchText: f.fetchText });
  await assert.rejects(off.part(m), e => e.kind === "offline");
  assert.equal(await off.fileText(f.index.flows[0].stops[0].ref.file), null);
});

test("fileText: at commit only, never for private repos or unsafe paths", async () => {
  const f = await fakeFirestore();
  const data = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store: memoryStore(), fetchText: f.fetchText });
  for (const bad of ["../etc/passwd", "a//b", "/abs", "a\\b", "./x", ""]) assert.equal(await data.fileText(bad), null, bad);
  assert.equal(f.fetched.length, 0);
  assert.equal(rawUrl({ source: "o/r", commit: "main" }, "a.py"), null, "a branch name is not a commit");
  assert.equal(rawUrl({ source: "o/r", commit: "0e7816af0682a4d3bb978965ceb5071528abe3db" }, "a b/c.py"),
    "https://raw.githubusercontent.com/o/r/0e7816af0682a4d3bb978965ceb5071528abe3db/a%20b/c.py");
  const priv = await loadWalkthroughWith(ID, { readDoc: f.readDoc, store: memoryStore(), fetchText: f.fetchText });
  priv.index.visibility = "private";            // a private repo: raw.githubusercontent.com has nothing for us
  assert.equal(await priv.fileText(f.index.flows[0].stops[0].ref.file), null);
});

test("partBlobName finds the index's file name or the SPEC's part-NNN", () => {
  const blobs = new Map([["walkthrough.part-007.json", 1], ["part-012", 2]]);
  assert.equal(partBlobName(blobs, "walkthrough.part-007.json"), "walkthrough.part-007.json");
  assert.equal(partBlobName(blobs, "walkthrough.part-012.json"), "part-012");
  assert.equal(partBlobName(blobs, "part-007"), "walkthrough.part-007.json");
  assert.equal(partBlobName(blobs, "walkthrough.part-099.json"), null);
});
