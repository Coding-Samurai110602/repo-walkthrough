// Tests for web/src/acquire/trees.js — no real network; all fetches are mocked.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fetchViaTreesAndRaw, AcquireError } from "../../src/acquire/trees.js";
import { RateLimitError } from "../../src/acquire/ref.js";

// ---- fetch mock infrastructure ----

/** Map from exact URL → handler(url, opts) → Response (or response value) */
const handlers = new Map();

function mockFetch(url, opts = {}) {
  if (handlers.has(url)) {
    return Promise.resolve(handlers.get(url)(url, opts));
  }
  // Also try prefix matching
  for (const [key, handler] of handlers) {
    if (key.endsWith("*") && url.startsWith(key.slice(0, -1))) {
      return Promise.resolve(handler(url, opts));
    }
  }
  return Promise.resolve(new Response("not found", { status: 404 }));
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function binaryResponse(bytes) {
  return new Response(bytes.buffer, { status: 200 });
}

let originalFetch;
before(() => { originalFetch = globalThis.fetch; globalThis.fetch = mockFetch; });
after(() => { globalThis.fetch = originalFetch; });

// ---- helper to build a minimal tree response ----

function treeResponse(items, truncated = false) {
  return { tree: items, truncated };
}

const OWNER = "testowner";
const REPO = "testrepo";
const COMMIT = "a".repeat(40);
const TREE_URL = `https://api.github.com/repos/${OWNER}/${REPO}/git/trees/${COMMIT}?recursive=1`;

// ---- tests ----

test("fetchViaTreesAndRaw: truncated tree throws AcquireError", async () => {
  handlers.set(TREE_URL, () => jsonResponse(treeResponse([], true)));
  await assert.rejects(
    () => fetchViaTreesAndRaw(OWNER, REPO, COMMIT),
    (err) => {
      assert.ok(err instanceof AcquireError);
      assert.ok(err.message.includes("too large") || err.message.includes("truncated"), err.message);
      return true;
    }
  );
  handlers.delete(TREE_URL);
});

test("fetchViaTreesAndRaw: over 2500 blobs throws AcquireError", async () => {
  const blobs = Array.from({ length: 2501 }, (_, i) => ({
    type: "blob",
    path: `src/file${i}.js`,
  }));
  handlers.set(TREE_URL, () => jsonResponse(treeResponse(blobs, false)));
  // No raw URL handlers needed — should throw before fetching
  await assert.rejects(
    () => fetchViaTreesAndRaw(OWNER, REPO, COMMIT),
    (err) => {
      assert.ok(err instanceof AcquireError);
      assert.ok(err.message.includes("2501") || err.message.includes("2500"), err.message);
      return true;
    }
  );
  handlers.delete(TREE_URL);
});

test("fetchViaTreesAndRaw: applies path policy — secret files are null, skip files are absent", async () => {
  const tree = [
    { type: "blob", path: "src/index.js" },
    { type: "blob", path: ".env" },                    // secret → null
    { type: "blob", path: "node_modules/lodash/index.js" },  // skip → absent
    { type: "tree", path: "src" },
    { type: "tree", path: "node_modules" },            // dir entry for skip dir
  ];
  handlers.set(TREE_URL, () => jsonResponse(treeResponse(tree)));

  const rawBase = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${COMMIT}/`;
  const content = new Uint8Array([104, 101, 108, 108, 111]); // "hello"
  handlers.set(rawBase + "*", (url) => {
    if (url.includes("src/index.js")) return binaryResponse(content);
    return new Response("not found", { status: 404 });
  });

  const { files, links, dirs } = await fetchViaTreesAndRaw(OWNER, REPO, COMMIT);

  // .env should be in the map as null (secret)
  assert.ok(files.has(".env"), ".env should be listed");
  assert.equal(files.get(".env"), null, ".env should be null (secret, never fetched)");

  // node_modules/lodash/index.js should NOT be in the map (skip)
  assert.ok(!files.has("node_modules/lodash/index.js"), "skip files must not be listed");

  // src/index.js should have its content
  assert.ok(files.has("src/index.js"), "src/index.js should be listed");
  assert.ok(files.get("src/index.js") instanceof Uint8Array, "content should be Uint8Array");

  // links should be empty (trees route produces no symlinks)
  assert.deepEqual(links, []);

  // dirs should contain directory paths
  assert.ok(dirs.includes("src"), "dirs should include src");

  handlers.delete(TREE_URL);
  handlers.delete(rawBase + "*");
});

test("fetchViaTreesAndRaw: submodule entries (type=commit) are skipped", async () => {
  const tree = [
    { type: "blob", path: "README.md" },
    { type: "commit", path: "vendor/submodule" },  // submodule — skip
  ];
  handlers.set(TREE_URL, () => jsonResponse(treeResponse(tree)));

  const content = new Uint8Array([104, 101, 108, 108, 111]);
  const rawBase = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${COMMIT}/`;
  handlers.set(rawBase + "*", () => binaryResponse(content));

  const { files } = await fetchViaTreesAndRaw(OWNER, REPO, COMMIT);
  assert.ok(!files.has("vendor/submodule"), "submodule should not be listed");
  assert.ok(files.has("README.md"), "README.md should be listed");

  handlers.delete(TREE_URL);
  handlers.delete(rawBase + "*");
});

test("fetchViaTreesAndRaw: 403 on tree API throws RateLimitError", async () => {
  const resetTime = Math.floor(Date.now() / 1000) + 3600;
  handlers.set(TREE_URL, () => new Response(JSON.stringify({ message: "rate limit" }), {
    status: 403,
    headers: { "x-ratelimit-reset": String(resetTime) },
  }));
  await assert.rejects(
    () => fetchViaTreesAndRaw(OWNER, REPO, COMMIT),
    (err) => {
      assert.ok(err instanceof RateLimitError, `expected RateLimitError, got ${err.constructor.name}: ${err.message}`);
      return true;
    }
  );
  handlers.delete(TREE_URL);
});

test("fetchViaTreesAndRaw: 429 on tree API throws RateLimitError", async () => {
  handlers.set(TREE_URL, () => new Response(JSON.stringify({ message: "too many" }), {
    status: 429,
    headers: { "x-ratelimit-reset": "0" },
  }));
  await assert.rejects(
    () => fetchViaTreesAndRaw(OWNER, REPO, COMMIT),
    (err) => {
      assert.ok(err instanceof RateLimitError);
      return true;
    }
  );
  handlers.delete(TREE_URL);
});

test("fetchViaTreesAndRaw: empty tree returns empty files map", async () => {
  handlers.set(TREE_URL, () => jsonResponse(treeResponse([])));
  const { files, links, dirs } = await fetchViaTreesAndRaw(OWNER, REPO, COMMIT);
  assert.equal(files.size, 0);
  assert.deepEqual(links, []);
  assert.deepEqual(dirs, []);
  handlers.delete(TREE_URL);
});

test("fetchViaTreesAndRaw: exactly 2500 blobs does not throw", async () => {
  const blobs = Array.from({ length: 2500 }, (_, i) => ({
    type: "blob",
    path: `src/file${i}.js`,
  }));
  handlers.set(TREE_URL, () => jsonResponse(treeResponse(blobs, false)));
  // Mock raw URL to return small content
  const rawBase = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${COMMIT}/`;
  const tiny = new Uint8Array([0]);
  handlers.set(rawBase + "*", () => binaryResponse(tiny));

  // Should not throw
  const { files } = await fetchViaTreesAndRaw(OWNER, REPO, COMMIT);
  assert.equal(files.size, 2500);

  handlers.delete(TREE_URL);
  handlers.delete(rawBase + "*");
});

test("fetchViaTreesAndRaw: onProgress callback is called", async () => {
  const tree = [
    { type: "blob", path: "a.js" },
    { type: "blob", path: "b.js" },
  ];
  handlers.set(TREE_URL, () => jsonResponse(treeResponse(tree)));
  const content = new Uint8Array([1]);
  const rawBase = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${COMMIT}/`;
  handlers.set(rawBase + "*", () => binaryResponse(content));

  const progressCalls = [];
  await fetchViaTreesAndRaw(OWNER, REPO, COMMIT, {
    onProgress: (done, total) => progressCalls.push({ done, total }),
  });

  assert.ok(progressCalls.length > 0, "onProgress should be called");
  assert.ok(progressCalls.every(({ done, total }) => done <= total), "done <= total at all times");

  handlers.delete(TREE_URL);
  handlers.delete(rawBase + "*");
});

test("fetchViaTreesAndRaw: dirs contains all directory paths from tree", async () => {
  const tree = [
    { type: "tree", path: "src" },
    { type: "tree", path: "src/utils" },
    { type: "tree", path: "tests" },
    { type: "blob", path: "src/index.js" },
    { type: "blob", path: "src/utils/helper.js" },
  ];
  handlers.set(TREE_URL, () => jsonResponse(treeResponse(tree)));
  const content = new Uint8Array([1]);
  const rawBase = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${COMMIT}/`;
  handlers.set(rawBase + "*", () => binaryResponse(content));

  const { dirs } = await fetchViaTreesAndRaw(OWNER, REPO, COMMIT);
  assert.ok(dirs.includes("src"), "dirs should include 'src'");
  assert.ok(dirs.includes("src/utils"), "dirs should include 'src/utils'");
  assert.ok(dirs.includes("tests"), "dirs should include 'tests'");

  handlers.delete(TREE_URL);
  handlers.delete(rawBase + "*");
});
