// extension/background.js always answers a zip request (Issue 53): refusals and failures are
// {type: "error", message}, never silence. chrome and fetch are faked; no network.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

let onConnect = null;
const realFetch = globalThis.fetch;
let fetchImpl = async () => new Response("no", { status: 404 });
before(async () => {
  globalThis.chrome = {
    runtime: {
      id: "self",
      onMessage: { addListener() {} },
      onConnectExternal: { addListener: (f) => { onConnect = f; } },
    },
    action: { onClicked: { addListener() {} } },
    storage: { local: { set() {} } },
  };
  globalThis.fetch = (...a) => fetchImpl(...a);
  await import("../../../extension/background.js");
});
after(() => { globalThis.fetch = realFetch; delete globalThis.chrome; });

function connect(origin) {
  const got = [];
  const msgL = [], discL = [];
  let disconnected = false;
  const port = {
    sender: { origin },
    onMessage: { addListener: (f) => msgL.push(f) },
    onDisconnect: { addListener: (f) => discL.push(f) },
    postMessage: (m) => got.push(m),
    disconnect: () => { disconnected = true; },
  };
  onConnect(port);
  return { got, send: async (m) => { for (const f of msgL) await f(m); }, get disconnected() { return disconnected; } };
}

test("an origin that isn't allowed gets an error, then the port closes", () => {
  const p = connect("https://evil.example");
  assert.equal(p.got.length, 1);
  assert.equal(p.got[0].type, "error");
  assert.match(p.got[0].message, /origin/);
  assert.ok(p.disconnected);
});

test("the hosted origins are allowed (web.app and firebaseapp.com)", () => {
  for (const o of ["https://repo-walkthrough.web.app", "https://repo-walkthrough.firebaseapp.com"]) {
    const p = connect(o);
    assert.deepEqual(p.got, []);
    assert.equal(p.disconnected, false);
  }
});

test("an unknown request (the old {downloadZip: true} form) gets an error with message and error keys", async () => {
  const p = connect("https://repo-walkthrough.web.app");
  await p.send({ downloadZip: true, owner: "o", repo: "r", ref: "main", kind: "branch" });
  assert.equal(p.got.length, 1);
  assert.equal(p.got[0].type, "error");
  assert.match(p.got[0].message, /unknown request/);
  assert.equal(p.got[0].error, p.got[0].message, "an old Studio looks for msg.error and falls back");
});

test("invalid input and a failed download are answered with an error", async () => {
  const p = connect("https://repo-walkthrough.web.app");
  await p.send({ type: "downloadZip", owner: "o", repo: "..", ref: "main", kind: "branch" });
  assert.match(p.got.at(-1).message, /invalid/);
  fetchImpl = async () => new Response("gone", { status: 404 });
  await p.send({ type: "downloadZip", owner: "o", repo: "r", ref: "main", kind: "branch" });
  assert.deepEqual(p.got.slice(-2), [{ type: "accepted" }, { type: "error", message: "codeload 404", error: "codeload 404" }],
    "accepted comes before codeload is asked, so the page's first-reply limit doesn't wait on codeload");
  fetchImpl = async () => { throw new TypeError("Failed to fetch"); };
  await p.send({ type: "downloadZip", owner: "o", repo: "r", ref: "main", kind: "branch" });
  assert.equal(p.got.at(-1).message, "Failed to fetch");
});

test("a download streams start, chunk and done from codeload with credentials omitted and no redirects", async () => {
  let seen;
  fetchImpl = async (url, opts) => {
    seen = { url, opts };
    const r = new Response(new Uint8Array([80, 75, 5, 6]), { status: 200 });
    Object.defineProperty(r, "url", { value: url });
    return r;
  };
  const p = connect("https://repo-walkthrough.web.app");
  await p.send({ type: "downloadZip", owner: "spf13", repo: "cobra", ref: "main", kind: "branch" });
  assert.equal(seen.url, "https://codeload.github.com/spf13/cobra/legacy.zip/refs/heads/main");
  assert.equal(seen.opts.credentials, "omit");
  assert.equal(seen.opts.redirect, "error");
  assert.deepEqual(p.got.map(m => m.type), ["accepted", "start", "chunk", "done"]);
  assert.equal(p.got[2].b64, "UEsFBg==");
  assert.deepEqual([p.got[3].bytes, p.got[3].chunks], [4, 1]);
});
