// The viewer's chat hook (Issue 22, src/viewer/chat-hook.js). The loader is injected, so a fake module
// stands in for web/src/chat/index.js and the test never needs the real file. No DOM: the slot is a stub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chatHook } from "../../src/viewer/chat-hook.js";

const slot = { id: "chat-slot" };
const wt = { id: "w1", index: {}, parts: {} };

test("no chat module: nothing is loaded, mounted or logged", () => {
  const warned = [];
  for (const loaders of [{}, undefined]) {
    const mount = chatHook(loaders, (...a) => warned.push(a));
    assert.equal(mount(slot, wt), null);
  }
  assert.deepEqual(warned, []);
});

test("a chat module: mountChat is called once, with the slot and { data }", async () => {
  const calls = [];
  let loads = 0;
  const fake = { mountChat: (...a) => { calls.push(a); } };
  const mount = chatHook({ "../chat/index.js": async () => { loads++; return fake; } }, () => assert.fail("no warning"));
  await mount(slot, wt);
  assert.equal(mount(slot, wt), null, "a second call does nothing");
  assert.equal(loads, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], slot);
  assert.deepEqual(Object.keys(calls[0][1]), ["data"]);
  assert.equal(calls[0][1].data, wt);
});

test("a chat module that throws: one warning, the promise resolves, the page keeps working", async () => {
  const cases = {
    "mountChat throws": async () => ({ mountChat() { throw new Error("boom"); } }),
    "mountChat rejects": async () => ({ mountChat: async () => { throw new Error("boom"); } }),
    "the import fails": async () => { throw new Error("chunk missing"); },
    "no mountChat export": async () => ({}),
  };
  for (const [name, load] of Object.entries(cases)) {
    const warned = [];
    const mount = chatHook({ "../chat/index.js": load }, (...a) => warned.push(a));
    assert.equal(await mount(slot, wt), undefined, name);
    assert.equal(warned.length, 1, name);
    assert.equal(warned[0][0], "chat failed to load", name);
    assert.ok(warned[0][1] instanceof Error, name);
  }
});

test("with no warn passed, a failure goes to console.warn", async () => {
  const orig = console.warn, seen = [];
  console.warn = (...a) => seen.push(a);
  try {
    await chatHook({ x: async () => { throw new Error("x"); } })(slot, wt);
  } finally { console.warn = orig; }
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], "chat failed to load");
});
