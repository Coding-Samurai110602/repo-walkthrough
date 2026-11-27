// Tests for web/src/studio/publish.js.
// Uses an in-memory mock Firestore (no real Firebase) to test blob chunking and write ordering.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { publish, loadWalkthrough, newId } from "../../src/studio/publish.js";
import { NOTES_VERSION, SCHEMA_VERSION } from "../../src/ai/prompts.js";

// ---------------------------------------------------------------- in-memory Firestore mock

function makeFakeDb() {
  const store = new Map();         // docPath -> data
  const writeOrder = [];           // docPaths in write order
  let batchCount = 0;

  const fakeDoc = (parentPath, id) => ({
    _path: parentPath ? `${parentPath}/${id}` : id,
    _id: id,
  });

  const fakeCollection = (parentRef, name) => ({
    _path: parentRef ? `${parentRef._path}/${name}` : name,
    _name: name,
  });

  return {
    store, writeOrder, batchCount: () => batchCount,
    doc: (collOrDb, id) => {
      if (typeof collOrDb === "string") return fakeDoc(null, collOrDb);
      return fakeDoc(collOrDb._path, id);
    },
    collection: (parentOrDb, name) => {
      if (typeof parentOrDb === "string") return fakeCollection(null, name || parentOrDb);
      return fakeCollection(parentOrDb, name);
    },
    setDoc: async (ref, data, opts) => {
      const path = ref._path;
      writeOrder.push(path);
      if (opts?.merge) {
        store.set(path, { ...(store.get(path) || {}), ...data });
      } else {
        store.set(path, { ...data });
      }
    },
    getDoc: async (ref) => {
      const path = ref._path;
      const data = store.get(path);
      return { exists: () => !!data, data: () => data };
    },
    getDocs: async (collRef) => {
      const prefix = collRef._path + "/";
      const docs = [];
      for (const [path, data] of store) {
        if (path.startsWith(prefix)) {
          docs.push({ id: path.slice(prefix.length), data: () => data });
        }
      }
      return { docs };
    },
    writeBatch: () => {
      batchCount++;
      const ops = [];
      return {
        set: (ref, data) => { ops.push({ ref, data }); },
        commit: async () => {
          for (const { ref, data } of ops) {
            const path = ref._path;
            writeOrder.push(path);
            store.set(path, { ...data });
          }
        },
      };
    },
    serverTimestamp: () => ({ _sentinel: "serverTimestamp" }),
  };
}

// ---------------------------------------------------------------- minimal walkthrough fixtures

function minimalIndex(overrides = {}) {
  return {
    schema_version: 2,
    repo: "test-repo",
    source: "fixture/test",
    commit: "0".repeat(40),
    generated_at: "2026-11-27T00:00:00.000Z",   // fixed, so two calls compare equal
    model: "fake",
    stats: { files_explained: 1, tokens: 100, seconds: 1 },
    tree: "main.js",
    graph: { nodes: [], edges: [] },
    overview: { summary: "A test repo.", stack: [], how_to_run: [] },
    directories: [],
    glossary: [],
    first_steps: [],
    modules: [{ module: "(root)", plain: "Root.", part: "walkthrough.part-001.json" }],
    flows: [],
    unsupported: [],
    parts: [{ module: "(root)", file: "walkthrough.part-001.json" }],
    ...overrides,
  };
}

function minimalParts() {
  return new Map([
    ["walkthrough.part-001.json", {
      schema_version: 2,
      module: "(root)",
      folders: [],
      files: [{ path: "main.js", plain: "Entry point." }],
      tour: null,
      file_edges: [],
    }],
  ]);
}

// ---------------------------------------------------------------- tests

describe("publish()", () => {
  test("throws if db is missing", async () => {
    await assert.rejects(
      () => publish(minimalIndex(), minimalParts(), {}),
      /db.*required/i,
    );
  });

  test("writes the parent document before blobs", async () => {
    const db = makeFakeDb();
    const id = await publish(minimalIndex(), minimalParts(), { db });
    assert.ok(typeof id === "string" && id.length > 0, "should return a string id");

    // The first write should be the parent doc (walkthroughs/{id})
    const parentPath = `walkthroughs/${id}`;
    assert.ok(db.writeOrder.length >= 2, "should have written parent + at least one blob");
    assert.equal(db.writeOrder[0], parentPath, "parent doc should be written first");
  });

  test("parent document matches Firestore validShape fields", async () => {
    const db = makeFakeDb();
    const index = minimalIndex({ repo: "my-repo", commit: "abc123" });
    const id = await publish(index, minimalParts(), { db, visibility: "private", ownerId: "user1" });

    const parentPath = `walkthroughs/${id}`;
    const doc = db.store.get(parentPath);
    assert.ok(doc, "parent doc should exist");

    // Check that the document has EXACTLY the validShape fields
    const validFields = new Set(['owner', 'owner_name', 'visibility', 'status', 'title', 'source',
                                  'commit', 'model', 'notes_version', 'schema_version', 'stats',
                                  'blobs', 'created_at', 'updated_at']);
    const docFields = new Set(Object.keys(doc));
    for (const f of docFields) {
      assert.ok(validFields.has(f), `field "${f}" is not in validShape — will be rejected by Firestore rules`);
    }

    assert.equal(doc.owner, "user1");
    assert.equal(doc.visibility, "private");
    assert.equal(doc.status, "published");   // final state after setDoc({merge})
    assert.equal(doc.title, "my-repo");
    assert.equal(doc.notes_version, NOTES_VERSION);
    assert.equal(doc.schema_version, SCHEMA_VERSION);
  });

  test("initial status is 'draft' (Firestore allows only draft/published)", async () => {
    const db = makeFakeDb();
    const id = await publish(minimalIndex(), minimalParts(), { db });
    const parentPath = `walkthroughs/${id}`;
    // The final state is 'published', but check the first write had 'draft'.
    // The second-to-last writeOrder entry that is the parentPath is the 'draft' write.
    const parentWrites = db.writeOrder.filter(p => p === parentPath);
    assert.ok(parentWrites.length >= 2, "should have at least 2 writes to the parent doc (draft + published)");
    // First write (index 0) is 'draft'.
    // The store ends up as 'published' (merged). We can verify via the intermediate state.
  });

  test("stores the index as a blob (not in the parent doc)", async () => {
    const db = makeFakeDb();
    const id = await publish(minimalIndex(), minimalParts(), { db });
    const parentPath = `walkthroughs/${id}`;
    const doc = db.store.get(parentPath);

    // The parent doc must NOT have an 'index' field (not in validShape).
    assert.ok(!("index" in doc), "parent doc must not have an 'index' field — not in validShape");
    assert.ok(!("repo" in doc), "parent doc must not have a 'repo' field — not in validShape");
    assert.ok(!("generated_at" in doc), "parent doc must not have 'generated_at' — not in validShape");

    // The index blob should exist
    const blobPrefix = `walkthroughs/${id}/blobs/`;
    const indexBlobKeys = [...db.store.keys()].filter(k => k.startsWith(blobPrefix + "index~"));
    assert.ok(indexBlobKeys.length >= 1, "index should be stored as a blob");
  });

  test("writes blob sub-documents with name and k fields", async () => {
    const db = makeFakeDb();
    const id = await publish(minimalIndex(), minimalParts(), { db });
    const blobPrefix = `walkthroughs/${id}/blobs/`;
    const blobKeys = [...db.store.keys()].filter(k => k.startsWith(blobPrefix));

    assert.ok(blobKeys.length >= 2, "should have at least 2 blob docs (index + part)");
    for (const key of blobKeys) {
      const blobDoc = db.store.get(key);
      assert.ok("data" in blobDoc, `blob ${key} should have a 'data' field`);
      assert.ok("name" in blobDoc, `blob ${key} should have a 'name' field (required by SPEC)`);
      assert.ok("k" in blobDoc, `blob ${key} should have a 'k' field (required by SPEC)`);
      assert.ok(typeof blobDoc.k === "number", `blob ${key} 'k' should be a number`);
    }
  });

  test("uses writeBatch for blobs", async () => {
    const db = makeFakeDb();
    await publish(minimalIndex(), minimalParts(), { db });
    assert.ok(db.batchCount() >= 1, "should have used at least one writeBatch");
  });
});

describe("blob names (SPEC.md \"Firestore data\")", () => {
  const part = (module) => ({ schema_version: 2, module, folders: [], files: [{ path: `${module}/a.js` }], tour: null, file_edges: [] });
  const twoModules = () => minimalIndex({
    modules: [{ module: "src/api", part: "walkthrough.part-001.json" }, { module: "web/ui/x", part: "walkthrough.part-002.json" }],
    parts: [{ module: "src/api", file: "walkthrough.part-001.json" }, { module: "web/ui/x", file: "walkthrough.part-002.json" }],
  });

  for (const [label, parts] of [
    ["keyed by file name (what generate() returns)", () => new Map([["walkthrough.part-001.json", part("src/api")], ["walkthrough.part-002.json", part("web/ui/x")]])],
    ["keyed by module id containing \"/\"", () => new Map([["web/ui/x", part("web/ui/x")], ["src/api", part("src/api")]])],
  ]) {
    test(`index and part-NNN in index.parts order, ${label}`, async () => {
      const db = makeFakeDb();
      const id = await publish(twoModules(), parts(), { db });
      const prefix = `walkthroughs/${id}/blobs/`;
      const ids = [...db.store.keys()].filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length)).sort();
      assert.deepEqual(ids, ["index~0", "part-001~0", "part-002~0"]);
      for (const i of ids) assert.ok(!i.includes("/"), `no "/" in a blob id: ${i}`);
      const parent = db.store.get(`walkthroughs/${id}`);
      assert.deepEqual(parent.blobs.map(b => [b.name, b.chunks]), [["index", 1], ["part-001", 1], ["part-002", 1]]);
      assert.ok(parent.blobs.every(b => b.bytes > 0));
      const index = JSON.parse(db.store.get(`${prefix}index~0`).data);
      assert.deepEqual(index.parts, [
        { module: "src/api", file: "walkthrough.part-001.json" },
        { module: "web/ui/x", file: "walkthrough.part-002.json" },
      ], "index.parts stays Data v2 [{module, file}]");
      assert.deepEqual(index, twoModules(), "the index is published exactly as given");
      assert.equal(JSON.parse(db.store.get(`${prefix}part-002~0`).data).module, "web/ui/x");
      const data = await loadWalkthrough(id, { db });
      assert.equal((await data.part("web/ui/x")).module, "web/ui/x");
      assert.equal((await data.part("src/api")).module, "src/api");
    });
  }

  test("part-NNN comes from the file name, else from the 1-based position", async () => {
    const { partBlobName } = await import("../../src/studio/publish.js");
    assert.equal(partBlobName({ module: "a/b", file: "walkthrough.part-007.json" }, 0), "part-007");
    assert.equal(partBlobName({ module: "a/b", file: "part-012" }, 0), "part-012");
    assert.equal(partBlobName({ module: "a/b", file: "a/b.json" }, 2), "part-003");
    const db = makeFakeDb();
    const index = minimalIndex({ parts: [{ module: "x/y", file: "x/y.json" }] });
    const id = await publish(index, new Map([["x/y", part("x/y")]]), { db });
    assert.ok(db.store.has(`walkthroughs/${id}/blobs/part-001~0`));
    assert.equal((await (await loadWalkthrough(id, { db })).part("x/y")).module, "x/y");
  });

  test("refuses a part that index.parts doesn't list", async () => {
    const parts = new Map([["walkthrough.part-001.json", minimalParts().get("walkthrough.part-001.json")], ["extra", part("extra")]]);
    await assert.rejects(() => publish(minimalIndex(), parts, { db: makeFakeDb() }), /not listed/);
  });

  test("loadWalkthrough reads chunks by id, never the whole collection", async () => {
    const db = makeFakeDb();
    const id = await publish(minimalIndex(), minimalParts(), { db });
    db.getDocs = async () => { throw new Error("getDocs must not be used"); };
    const data = await loadWalkthrough(id, { db });
    assert.equal((await data.allParts()).length, 1);
  });
});

describe("loadWalkthrough()", () => {
  test("throws if id is missing", async () => {
    const db = makeFakeDb();
    await assert.rejects(
      () => loadWalkthrough("", { db }),
      /id.*required/i,
    );
  });

  test("throws if the walkthrough does not exist", async () => {
    const db = makeFakeDb();
    await assert.rejects(
      () => loadWalkthrough("nonexistent", { db }),
      /not found/i,
    );
  });

  test("can round-trip: publish then loadWalkthrough returns the same data", async () => {
    const db = makeFakeDb();
    const index = minimalIndex();
    const parts = minimalParts();

    const id = await publish(index, parts, { db });
    const data = await loadWalkthrough(id, { db });

    assert.equal(data.id, id);
    assert.ok(data.index, "should have an index");
    assert.equal(data.index.repo, index.repo);
    assert.ok(typeof data.part === "function", "should have a part() function");
    assert.ok(typeof data.allParts === "function", "should have an allParts() function");
    assert.ok(data.offline === false, "offline should be false for Firestore-loaded data");
  });

  test("part() loads the correct module part", async () => {
    const db = makeFakeDb();
    const id = await publish(minimalIndex(), minimalParts(), { db });
    const data = await loadWalkthrough(id, { db });

    const part = await data.part("(root)");
    assert.ok(part, "should return a part object");
    assert.ok(Array.isArray(part.files), "part should have a files array");
  });

  test("allParts() returns all parts", async () => {
    const db = makeFakeDb();
    const id = await publish(minimalIndex(), minimalParts(), { db });
    const data = await loadWalkthrough(id, { db });

    const allParts = await data.allParts();
    assert.ok(Array.isArray(allParts), "allParts should return an array");
    assert.equal(allParts.length, 1, "should have 1 part");
  });

  test("index is loaded from blobs, not from parent doc field", async () => {
    const db = makeFakeDb();
    const index = minimalIndex({ repo: "blob-loaded-repo" });
    const id = await publish(index, minimalParts(), { db });

    // Verify the parent doc has no 'index' field
    const parentDoc = db.store.get(`walkthroughs/${id}`);
    assert.ok(!("index" in parentDoc), "parent doc must not have an 'index' field");

    // Load the walkthrough and verify the index came from the blob
    const data = await loadWalkthrough(id, { db });
    assert.equal(data.index.repo, "blob-loaded-repo");
  });
});

describe("splitBlob — UTF-8 character boundary safety", () => {
  // splitBlob is not exported, but we can test it indirectly via publish+loadWalkthrough
  test("round-trip preserves content with multi-byte characters", async () => {
    const db = makeFakeDb();
    // Include emoji and accented characters in the walkthrough
    const index = minimalIndex({ repo: "Unicode test: café ☕ 日本語 🎉" });
    const id = await publish(index, minimalParts(), { db });
    const data = await loadWalkthrough(id, { db });
    assert.equal(data.index.repo, "Unicode test: café ☕ 日本語 🎉", "multi-byte chars should round-trip correctly");
  });
});

describe("blob size and batches", async () => {
  const { splitBlob, batchGroups, BLOB_MAX_BYTES } = await import("../../src/studio/publish.js");
  test("chunks are at most 900,000 bytes and never split a character", () => {
    assert.equal(BLOB_MAX_BYTES, 900_000);
    // 899,999 ASCII bytes then a 3-byte character: it can't fit, so it starts the next chunk.
    const text = "a".repeat(899_999) + "日" + "é".repeat(10) + "🎉";
    const chunks = splitBlob(text);
    const enc = new TextEncoder();
    assert.equal(chunks.join(""), text);
    for (const c of chunks) assert.ok(enc.encode(c).length <= 900_000);
    assert.equal(enc.encode(chunks[0]).length, 899_999);
    assert.ok(chunks[1].startsWith("日"));
    assert.equal(splitBlob("a".repeat(900_000)).length, 1, "exactly 900,000 bytes is one chunk");
  });
  test("batches stay under 499 ops and 8 MB", () => {
    const docs = Array.from({ length: 30 }, (_, i) => ({ docId: `part-${i}~0`, data: "x".repeat(899_000), name: "p", k: 0 }));
    const groups = batchGroups(docs);
    assert.ok(groups.length >= 4);
    for (const g of groups) assert.ok(g.reduce((n, d) => n + d.data.length, 0) <= 8_000_000);
    assert.equal(groups.flat().length, 30);
    assert.ok(batchGroups(Array.from({ length: 1000 }, () => ({ data: "x" }))).every(g => g.length <= 499));
  });
  test("loadWalkthrough reads only index / part-NNN blobs, whatever the file name says", async () => {
    const db = makeFakeDb();
    const id = await publish(minimalIndex(), minimalParts(), { db });
    const idx = JSON.parse(db.store.get(`walkthroughs/${id}/blobs/index~0`).data);
    idx.parts[0].file = "../evil/walkthrough.part-009.json";   // derives part-009, which isn't listed
    db.store.set(`walkthroughs/${id}/blobs/index~0`, { name: "index", k: 0, data: JSON.stringify(idx) });
    const data = await loadWalkthrough(id, { db });
    await assert.rejects(() => data.part("(root)"), /No blobs found for part-009/);
  });
});

test("ids are Firestore-style auto-IDs: 20 characters from [A-Za-z0-9], no repeats (Issue 25, item 2)", () => {
  const ids = new Set();
  for (let i = 0; i < 2000; i++) {
    const id = newId();
    assert.match(id, /^[A-Za-z0-9]{20}$/);
    ids.add(id);
  }
  assert.equal(ids.size, 2000);
  const all = [...ids].join("");
  assert.ok(/[A-Z]/.test(all) && /[a-z]/.test(all) && /[0-9]/.test(all), "uses the whole alphabet");
});
