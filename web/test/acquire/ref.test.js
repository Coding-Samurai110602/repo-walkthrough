// Tests for web/src/acquire/ref.js — no real network; all fetches are mocked.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { checkRef, resolveRef, RateLimitError } from "../../src/acquire/ref.js";

// ---- fetch mock infrastructure ----

/** Map from URL prefix → handler(url, opts) → Response */
const handlers = new Map();

function mockFetch(url, opts = {}) {
  for (const [prefix, handler] of handlers) {
    if (url.startsWith(prefix) || prefix === "*") {
      return handler(url, opts);
    }
  }
  return Promise.resolve(new Response("not found", { status: 404 }));
}

function makeResponse(body, status = 200, extraHeaders = {}) {
  return Promise.resolve(new Response(body, {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  }));
}

let originalFetch;
before(() => { originalFetch = globalThis.fetch; globalThis.fetch = mockFetch; });
after(() => { globalThis.fetch = originalFetch; });

// ---- checkRef tests ----

test("checkRef accepts simple branch names", () => {
  assert.ok(checkRef("main"));
  assert.ok(checkRef("feature/my-branch"));
  assert.ok(checkRef("release-1.0.0"));
  assert.ok(checkRef("v2.0.0-rc.1"));
});

test("checkRef accepts refs with slashes (not leading/trailing)", () => {
  assert.ok(checkRef("feature/abc/def"));
  assert.ok(checkRef("refs/heads/main"));
});

test("checkRef rejects empty string", () => {
  assert.equal(checkRef(""), false);
  assert.equal(checkRef(null), false);
  assert.equal(checkRef(undefined), false);
});

test("checkRef rejects double dots", () => {
  assert.equal(checkRef("feat..ure"), false);
  assert.equal(checkRef("../secret"), false);
});

test("checkRef rejects tilde", () => {
  assert.equal(checkRef("branch~1"), false);
});

test("checkRef rejects caret", () => {
  assert.equal(checkRef("HEAD^"), false);
});

test("checkRef rejects colon", () => {
  assert.equal(checkRef("branch:name"), false);
});

test("checkRef rejects question mark", () => {
  assert.equal(checkRef("branch?name"), false);
});

test("checkRef rejects asterisk", () => {
  assert.equal(checkRef("branch*name"), false);
});

test("checkRef rejects open bracket", () => {
  assert.equal(checkRef("branch[name"), false);
});

test("checkRef rejects backslash", () => {
  assert.equal(checkRef("branch\\name"), false);
});

test("checkRef rejects spaces", () => {
  assert.equal(checkRef("branch name"), false);
});

test("checkRef rejects control characters", () => {
  assert.equal(checkRef("branch\x01name"), false);
  assert.equal(checkRef("branch\x1fname"), false);
  assert.equal(checkRef("branch\x7fname"), false);
});

test("checkRef rejects @{", () => {
  assert.equal(checkRef("branch@{0}"), false);
});

test("checkRef rejects .lock suffix", () => {
  assert.equal(checkRef("branch.lock"), false);
});

test("checkRef rejects leading slash", () => {
  assert.equal(checkRef("/branch"), false);
});

test("checkRef rejects trailing slash", () => {
  assert.equal(checkRef("branch/"), false);
});

test("checkRef rejects consecutive slashes", () => {
  assert.equal(checkRef("branch//name"), false);
});

// ---- resolveRef tests ----

test("resolveRef with null treePath returns HEAD kind", async () => {
  handlers.set("https://api.github.com/repos/owner/repo/commits/HEAD", () =>
    makeResponse("abc123def456abc123def456abc123def456abc1", 200, {
      "Content-Type": "text/plain",
    })
  );
  const result = await resolveRef("owner", "repo", null);
  assert.equal(result.kind, "head");
  assert.equal(result.ref, "HEAD");
  assert.equal(result.commit, "abc123def456abc123def456abc123def456abc1");
  handlers.delete("https://api.github.com/repos/owner/repo/commits/HEAD");
});

test("resolveRef with empty string treePath returns HEAD kind", async () => {
  handlers.set("https://api.github.com/repos/owner/repo/commits/HEAD", () =>
    makeResponse("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 200, {
      "Content-Type": "text/plain",
    })
  );
  const result = await resolveRef("owner", "repo", "");
  assert.equal(result.kind, "head");
  assert.equal(result.ref, "HEAD");
  handlers.delete("https://api.github.com/repos/owner/repo/commits/HEAD");
});

test("resolveRef with 40-hex treePath returns commit kind directly (no network)", async () => {
  const sha = "a".repeat(40);
  // No handler set — if fetch is called, the test will fail with an error
  let fetchCalled = false;
  const saved = globalThis.fetch;
  globalThis.fetch = (...args) => { fetchCalled = true; return saved(...args); };
  const result = await resolveRef("owner", "repo", sha);
  globalThis.fetch = saved;
  assert.equal(fetchCalled, false, "should not call fetch for a 40-hex treePath");
  assert.equal(result.kind, "commit");
  assert.equal(result.ref, sha);
  assert.equal(result.commit, sha);
});

test("resolveRef with 64-hex treePath returns commit kind directly (no network)", async () => {
  const sha = "b".repeat(64);
  let fetchCalled = false;
  const saved = globalThis.fetch;
  globalThis.fetch = (...args) => { fetchCalled = true; return saved(...args); };
  const result = await resolveRef("owner", "repo", sha);
  globalThis.fetch = saved;
  assert.equal(fetchCalled, false, "should not call fetch for a 64-hex treePath");
  assert.equal(result.kind, "commit");
  assert.equal(result.commit, sha);
});

test("resolveRef with branch name calls matching-refs and returns commit", async () => {
  const sha = "c".repeat(40);
  handlers.set("https://api.github.com/repos/owner/repo/git/matching-refs/heads/main", () =>
    makeResponse(JSON.stringify([
      { ref: "refs/heads/main", object: { sha } },
    ]))
  );
  handlers.set("https://api.github.com/repos/owner/repo/git/matching-refs/tags/main", () =>
    makeResponse(JSON.stringify([]))
  );
  const result = await resolveRef("owner", "repo", "main");
  assert.equal(result.kind, "branch");
  assert.equal(result.ref, "main");
  assert.equal(result.commit, sha);
  handlers.delete("https://api.github.com/repos/owner/repo/git/matching-refs/heads/main");
  handlers.delete("https://api.github.com/repos/owner/repo/git/matching-refs/tags/main");
});

test("resolveRef with branch name picks longest whole-segment match", async () => {
  const sha1 = "1".repeat(40);
  const sha2 = "2".repeat(40);
  handlers.set("https://api.github.com/repos/owner/repo/git/matching-refs/heads/feature", () =>
    makeResponse(JSON.stringify([
      { ref: "refs/heads/feature", object: { sha: sha1 } },
      { ref: "refs/heads/feature/long-name", object: { sha: sha2 } },
    ]))
  );
  handlers.set("https://api.github.com/repos/owner/repo/git/matching-refs/tags/feature", () =>
    makeResponse(JSON.stringify([]))
  );
  // treePath matches "feature/long-name/subdir" — both branches match, pick longest
  const result = await resolveRef("owner", "repo", "feature/long-name/subdir");
  assert.equal(result.ref, "feature/long-name");
  assert.equal(result.commit, sha2);
  handlers.delete("https://api.github.com/repos/owner/repo/git/matching-refs/heads/feature");
  handlers.delete("https://api.github.com/repos/owner/repo/git/matching-refs/tags/feature");
});

test("resolveRef prefers branch over tag when both have same length", async () => {
  const branchSha = "b".repeat(40);
  handlers.set("https://api.github.com/repos/owner/repo/git/matching-refs/heads/v1", () =>
    makeResponse(JSON.stringify([
      { ref: "refs/heads/v1", object: { sha: branchSha } },
    ]))
  );
  handlers.set("https://api.github.com/repos/owner/repo/git/matching-refs/tags/v1", () =>
    makeResponse(JSON.stringify([
      { ref: "refs/tags/v1", object: { sha: "t".repeat(40) } },
    ]))
  );
  const result = await resolveRef("owner", "repo", "v1");
  // Branch was processed first and has the same length — branch wins
  assert.equal(result.kind, "branch");
  assert.equal(result.commit, branchSha);
  handlers.delete("https://api.github.com/repos/owner/repo/git/matching-refs/heads/v1");
  handlers.delete("https://api.github.com/repos/owner/repo/git/matching-refs/tags/v1");
});

test("resolveRef on 403 throws RateLimitError", async () => {
  const resetTime = Math.floor(Date.now() / 1000) + 3600;
  handlers.set("https://api.github.com/repos/owner/repo/commits/HEAD", () =>
    makeResponse(JSON.stringify({ message: "rate limit exceeded" }), 403, {
      "x-ratelimit-reset": String(resetTime),
    })
  );
  await assert.rejects(
    () => resolveRef("owner", "repo", null),
    (err) => {
      assert.ok(err instanceof RateLimitError, `expected RateLimitError, got ${err.constructor.name}`);
      assert.ok(err.resetAt instanceof Date, "resetAt should be a Date");
      return true;
    }
  );
  handlers.delete("https://api.github.com/repos/owner/repo/commits/HEAD");
});

test("resolveRef on 429 throws RateLimitError", async () => {
  const resetTime = Math.floor(Date.now() / 1000) + 1800;
  handlers.set("https://api.github.com/repos/owner/repo/commits/HEAD", () =>
    makeResponse(JSON.stringify({ message: "too many requests" }), 429, {
      "x-ratelimit-reset": String(resetTime),
    })
  );
  await assert.rejects(
    () => resolveRef("owner", "repo", null),
    (err) => {
      assert.ok(err instanceof RateLimitError);
      assert.ok(err.resetAt instanceof Date);
      return true;
    }
  );
  handlers.delete("https://api.github.com/repos/owner/repo/commits/HEAD");
});

test("resolveRef on rate limit without reset header has null resetAt", async () => {
  handlers.set("https://api.github.com/repos/owner/repo/commits/HEAD", () =>
    makeResponse(JSON.stringify({ message: "rate limit exceeded" }), 403, {})
  );
  await assert.rejects(
    () => resolveRef("owner", "repo", null),
    (err) => {
      assert.ok(err instanceof RateLimitError);
      assert.equal(err.resetAt, null);
      return true;
    }
  );
  handlers.delete("https://api.github.com/repos/owner/repo/commits/HEAD");
});
