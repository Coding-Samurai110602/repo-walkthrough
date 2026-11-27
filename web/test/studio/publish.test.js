// Tests for web/src/studio/publish.js.
// Uses an in-memory mock Firestore (no real Firebase) to test blob chunking and write ordering.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { publish, loadWalkthrough } from "../../src/studio/publish.js";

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
    generated_at: new Date().toISOString(),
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

  test("writes the parent document with correct fields", async () => {
    const db = makeFakeDb();
    const index = minimalIndex({ repo: "my-repo", commit: "abc123" });
    const id = await publish(index, minimalParts(), { db, visibility: "private", ownerId: "user1" });

    const parentPath = `walkthroughs/${id}`;
    const doc = db.store.get(parentPath);
    assert.ok(doc, "parent doc should exist");
    assert.equal(doc.repo, "my-repo");
    assert.equal(doc.visibility, "private");
    assert.equal(doc.owner, "user1");
    assert.equal(doc.status, "published");  // after final setDoc({merge})
    assert.ok(typeof doc.index === "string", "index should be a JSON string");
  });

  test("writes blob sub-documents for each part", async () => {
    const db = makeFakeDb();
    const id = await publish(minimalIndex(), minimalParts(), { db });

    // Blob path: walkthroughs/{id}/blobs/{partName}~{k}
    const blobPrefix = `walkthroughs/${id}/blobs/`;
    const blobKeys = [...db.store.keys()].filter(k => k.startsWith(blobPrefix));
    assert.ok(blobKeys.length >= 1, `expected at least one blob doc, found: ${blobKeys.join(", ")}`);
    assert.ok(blobKeys[0].includes("walkthrough.part-001.json~"), "blob key should include part name");
  });

  test("stores index as parseable JSON in the parent doc", async () => {
    const db = makeFakeDb();
    const index = minimalIndex();
    const id = await publish(index, minimalParts(), { db });

    const parentPath = `walkthroughs/${id}`;
    const doc = db.store.get(parentPath);
    const parsed = JSON.parse(doc.index);
    assert.equal(parsed.repo, index.repo);
    assert.equal(parsed.schema_version, 2);
  });

  test("uses writeBatch for blobs", async () => {
    const db = makeFakeDb();
    await publish(minimalIndex(), minimalParts(), { db });
    assert.ok(db.batchCount() >= 1, "should have used at least one writeBatch");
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
});
