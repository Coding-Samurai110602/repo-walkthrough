// The zip route through the extension (Issue 53): the port protocol, the first-reply timeout, the
// fallback to trees + raw, and Cancel during the wait. Fakes only: chrome.runtime and fetch are mocked.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { acquire, EXT_FIRST_REPLY_MS } from "../../src/acquire/index.js";

const SHA = "a".repeat(40);
const OWNER = "o", REPO = "r";

/** A GitHub-style zip: one top folder, the commit id as the archive comment. */
function githubZip(files) {
  const top = `${OWNER}-${REPO}-aaaaaaa/`;
  const entries = { [top]: new Uint8Array(0) };
  for (const [p, text] of Object.entries(files)) entries[top + p] = strToU8(text);
  const z = zipSync(entries);
  const comment = strToU8(SHA);
  const out = new Uint8Array(z.length + comment.length);
  out.set(z); out.set(comment, z.length);
  new DataView(out.buffer).setUint16(z.length - 22 + 20, comment.length, true);   // EOCD comment length
  return out;
}
const b64 = (bytes) => Buffer.from(bytes).toString("base64");

/** A fake chrome.runtime whose port runs `script(msg, port)` when the page posts. */
function fakeRuntime(script) {
  const log = { posted: [], connected: 0, disconnected: 0 };
  const rt = {
    lastError: undefined,
    connect(id) {
      log.connected++;
      log.id = id;
      const msgL = [], discL = [];
      const port = {
        onMessage: { addListener: (f) => msgL.push(f) },
        onDisconnect: { addListener: (f) => discL.push(f) },
        postMessage: (m) => { log.posted.push(m); queueMicrotask(() => script(m, port)); },
        disconnect: () => { log.disconnected++; },
        // test side
        reply: (m) => msgL.forEach(f => f(m)),
        drop: () => discL.forEach(f => f()),
      };
      return port;
    },
  };
  return { rt, log };
}

// trees + raw: one file, fetched with a known commit so no ref lookup is needed
let fetched;
const realFetch = globalThis.fetch;
beforeEach(() => {
  fetched = [];
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    if (String(url).startsWith("https://api.github.com/repos/o/r/git/trees/"))
      return new Response(JSON.stringify({ sha: SHA, truncated: false, tree: [{ path: "a.go", type: "blob", size: 9, mode: "100644" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } });
    if (String(url).startsWith("https://raw.githubusercontent.com/o/r/")) return new Response("package a", { status: 200 });
    return new Response("not found", { status: 404 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; delete globalThis.chrome; });

const base = (extra = {}) => ({ owner: OWNER, repo: REPO, ref: "main", kind: "branch", extId: "ext", ...extra });

test("the zip route: the page sends type downloadZip and joins start/chunk/done", async () => {
  const zip = githubZip({ "main.go": "package main\n", "cmd/run.go": "package cmd\n" });
  const half = Math.floor(zip.length / 2);
  const { rt, log } = fakeRuntime((m, port) => {
    assert.deepEqual(m, { type: "downloadZip", owner: OWNER, repo: REPO, ref: "main", kind: "branch" });
    port.reply({ type: "start", url: "u", declared: zip.length });
    port.reply({ type: "chunk", seq: 0, b64: b64(zip.subarray(0, half)) });
    port.reply({ type: "chunk", seq: 1, b64: b64(zip.subarray(half)) });
    port.reply({ type: "done", bytes: zip.length, chunks: 2, ms: 1 });
  });
  globalThis.chrome = { runtime: rt };
  const logs = [];
  const r = await acquire(base({ onLog: (m) => logs.push(m) }));
  assert.equal(r.route, "zip");
  assert.equal(r.commit, SHA);
  assert.deepEqual([...r.files.keys()].sort(), ["cmd/run.go", "main.go"]);
  assert.equal(log.id, "ext");
  assert.equal(log.disconnected, 1, "the port is closed when done");
  assert.deepEqual(logs, []);
  assert.deepEqual(fetched, [], "no trees + raw calls");
});

test("no first reply: gives up after the timeout, logs it, and uses trees + raw", async () => {
  assert.equal(EXT_FIRST_REPLY_MS, 20_000);
  const { rt, log } = fakeRuntime(() => {});   // the old mismatch: the request is ignored
  globalThis.chrome = { runtime: rt };
  const logs = [];
  const t0 = Date.now();
  const r = await acquire(base({ commit: SHA, onLog: (m) => logs.push(m), timeouts: { firstReplyMs: 30 } }));
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(r.route, "trees");
  assert.deepEqual([...r.files.keys()], ["a.go"]);
  assert.deepEqual(logs, ["extension did not answer, using trees + raw"]);
  assert.equal(log.disconnected, 1, "the port is closed on timeout");
});

test("a stall after the first reply also falls back", async () => {
  const { rt } = fakeRuntime((m, port) => port.reply({ type: "start", declared: 10 }));
  globalThis.chrome = { runtime: rt };
  const logs = [];
  const r = await acquire(base({ commit: SHA, onLog: (m) => logs.push(m), timeouts: { firstReplyMs: 1000, stallMs: 30 } }));
  assert.equal(r.route, "trees");
  assert.deepEqual(logs, ["extension did not answer, using trees + raw"]);
});

test("accepted, then progress beats, keep a slow download alive past the stall limit", async () => {
  const zip = githubZip({ "main.go": "package main\n" });
  const { rt } = fakeRuntime(async (m, port) => {
    port.reply({ type: "accepted" });
    for (let i = 0; i < 4; i++) { await new Promise(r => setTimeout(r, 25)); port.reply({ type: "progress", bytes: 0 }); }
    port.reply({ type: "start", declared: zip.length });
    port.reply({ type: "chunk", seq: 0, b64: b64(zip) });
    port.reply({ type: "done", bytes: zip.length, chunks: 1 });
  });
  globalThis.chrome = { runtime: rt };
  const r = await acquire(base({ timeouts: { firstReplyMs: 1000, stallMs: 60 } }));   // 100 ms in all, 25 ms gaps
  assert.equal(r.route, "zip");
});

test("a zip without its commit comment falls back to trees + raw (an exact commit)", async () => {
  const zip = githubZip({ "main.go": "x" });
  const plain = zip.slice(0, zip.length - 40);
  new DataView(plain.buffer).setUint16(plain.length - 2, 0, true);   // comment length 0
  const { rt } = fakeRuntime((m, port) => {
    port.reply({ type: "chunk", seq: 0, b64: b64(plain) });
    port.reply({ type: "done", bytes: plain.length, chunks: 1 });
  });
  globalThis.chrome = { runtime: rt };
  const logs = [];
  const r = await acquire(base({ commit: SHA, onLog: (m) => logs.push(m) }));
  assert.equal(r.route, "trees");
  assert.deepEqual(logs, ["extension: the zip has no commit id; using trees + raw"]);
});

test("an error reply is logged with its message and falls back at once", async () => {
  const { rt } = fakeRuntime((m, port) => port.reply({ type: "error", message: "codeload 404" }));
  globalThis.chrome = { runtime: rt };
  const logs = [];
  const r = await acquire(base({ commit: SHA, onLog: (m) => logs.push(m) }));
  assert.equal(r.route, "trees");
  assert.deepEqual(logs, ["extension: codeload 404; using trees + raw"]);
});

test("a dropped port, a missing chunk, or a short zip falls back", async () => {
  const cases = [
    (m, port) => port.drop(),
    (m, port) => { port.reply({ type: "start" }); port.reply({ type: "chunk", seq: 1, b64: "AA==" }); },
    (m, port) => { port.reply({ type: "start" }); port.reply({ type: "chunk", seq: 0, b64: "AA==" }); port.reply({ type: "done", bytes: 5, chunks: 1 }); },
  ];
  for (const script of cases) {
    const { rt } = fakeRuntime(script);
    globalThis.chrome = { runtime: rt };
    const logs = [];
    const r = await acquire(base({ commit: SHA, onLog: (m) => logs.push(m) }));
    assert.equal(r.route, "trees");
    assert.equal(logs.length, 1);
    assert.match(logs[0], /^extension: .*; using trees \+ raw$/);
  }
});

test("Cancel during the wait rejects at once and does not fall back", async () => {
  const { rt, log } = fakeRuntime(() => {});
  globalThis.chrome = { runtime: rt };
  const ac = new AbortController();
  const logs = [];
  const run = acquire(base({ commit: SHA, signal: ac.signal, onLog: (m) => logs.push(m) }));
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(run, (e) => e?.name === "AbortError");
  assert.deepEqual(fetched, [], "no trees + raw after Cancel");
  assert.deepEqual(logs, []);
  assert.equal(log.disconnected, 1);
});

test("no extension API on the page: straight to trees + raw, nothing logged", async () => {
  const logs = [];
  const r = await acquire(base({ commit: SHA, onLog: (m) => logs.push(m) }));
  assert.equal(r.route, "trees");
  assert.deepEqual(logs, []);
});
