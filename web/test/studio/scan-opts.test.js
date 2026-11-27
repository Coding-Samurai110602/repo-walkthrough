// Studio input wiring: link parsing, extension params, and the scanner options built from
// acquisition + the resolved ref (SPEC.md "Studio (creator)" steps 2-3, "Scanner port").
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseGithubLink, parseExtensionParams, linkFor, zipKind, scanOptions } from "../../src/studio/scan-opts.js";
import { WEB } from "../helpers.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const acquired = (o = {}) => ({ files: new Map(), commit: SHA, links: [{ path: "l", target: "x" }], dirs: ["empty"], route: "trees", ...o });

describe("scanOptions", () => {
  test("a branch with slashes keeps the branch as the ref, never the sha", () => {
    const o = scanOptions({ owner: "octo", repo: "hello", resolved: { ref: "feature/x", kind: "branch", commit: SHA }, acquired: acquired() });
    assert.deepEqual(o, { repoName: "hello", source: "octo/hello", ref: "feature/x", commit: SHA,
                          links: [{ path: "l", target: "x" }], dirs: ["empty"] });
  });
  test("HEAD", () => {
    const o = scanOptions({ owner: "octo", repo: "hello", resolved: { ref: "HEAD", kind: "head", commit: SHA }, acquired: acquired() });
    assert.equal(o.ref, "HEAD");
    assert.equal(o.commit, SHA);
    assert.equal(o.source, "octo/hello");
  });
  test("a tag", () => {
    const o = scanOptions({ owner: "octo", repo: "hello", resolved: { ref: "v1.2.0", kind: "tag", commit: SHA }, acquired: acquired({ route: "zip" }) });
    assert.equal(o.ref, "v1.2.0");
  });
  test("a commit-sha link: the ref is the sha the link named", () => {
    const o = scanOptions({ owner: "octo", repo: "hello", resolved: { ref: SHA, kind: "commit", commit: SHA }, acquired: acquired() });
    assert.equal(o.ref, SHA);
    assert.equal(o.commit, SHA);
  });
  test("the extension's ref as given, commit from the zip", () => {
    const o = scanOptions({ owner: "octo", repo: "hello", resolved: { ref: "main", kind: "branch" }, acquired: acquired({ route: "zip" }) });
    assert.equal(o.ref, "main");
    assert.equal(o.commit, SHA);
  });
  test("links and dirs are passed through exactly; missing ones become []", () => {
    const links = [{ path: "a" }], dirs = ["d1", "d2"];
    const o = scanOptions({ owner: "o", repo: "r", resolved: { ref: "HEAD" }, acquired: { commit: SHA, links, dirs } });
    assert.equal(o.links, links);
    assert.equal(o.dirs, dirs);
    const o2 = scanOptions({ owner: "o", repo: "r", resolved: { ref: "HEAD" }, acquired: { commit: SHA } });
    assert.deepEqual([o2.links, o2.dirs], [[], []]);
  });
  test("refuses a missing ref or a short / missing commit", () => {
    assert.throws(() => scanOptions({ owner: "o", repo: "r", resolved: {}, acquired: acquired() }));
    assert.throws(() => scanOptions({ owner: "o", repo: "r", resolved: { ref: "main" }, acquired: acquired({ commit: "abc123" }) }));
    assert.throws(() => scanOptions({ owner: "o", repo: "..", resolved: { ref: "main" }, acquired: acquired() }));
  });
  test("source has the fixtures' owner/repo form", () => {
    const dir = join(WEB, "scanner-fixtures");
    const meta = JSON.parse(readFileSync(join(dir, readdirSync(dir).find(f => f.endsWith(".meta.json"))), "utf8"));
    const [owner, repo] = meta.source.split("/");
    const o = scanOptions({ owner, repo, resolved: { ref: meta.ref }, acquired: { commit: meta.commit } });
    assert.equal(o.source, meta.source);
    assert.equal(o.ref, meta.ref);
    assert.equal(o.commit, meta.commit);
  });
});

describe("parseGithubLink (whole-string match)", () => {
  test("repo links", () => {
    assert.deepEqual(parseGithubLink("https://github.com/octo/hello"), { owner: "octo", repo: "hello", treePath: null });
    assert.deepEqual(parseGithubLink(" https://github.com/octo/hello.git/ "), { owner: "octo", repo: "hello", treePath: null });
    assert.deepEqual(parseGithubLink("https://github.com/octo/hello/tree/feature/x"), { owner: "octo", repo: "hello", treePath: "feature/x" });
    assert.deepEqual(parseGithubLink(`https://github.com/octo/hello/tree/${SHA}`), { owner: "octo", repo: "hello", treePath: SHA });
    assert.deepEqual(parseGithubLink("https://github.com/octo/hello/tree/main/my%20docs/~notes"),
      { owner: "octo", repo: "hello", treePath: "main/my docs/~notes" }, "a folder after the ref may hold a space or ~");
    assert.deepEqual(parseGithubLink("https://github.com/octo/hello/tree/main/a:b/c^d"),
      { owner: "octo", repo: "hello", treePath: "main/a:b/c^d" }, "a folder after the ref may hold : or ^ (Issue 27, item 2)");
    assert.deepEqual(parseGithubLink("https://github.com/octo/hello/tree/main/a%3Ab"),
      { owner: "octo", repo: "hello", treePath: "main/a:b" });
  });
  test("rejects look-alike hosts, other schemes, extra parts and dot segments", () => {
    for (const bad of [
      "https://github.com.evil.example/octo/hello",
      "https://evil.example/https://github.com/octo/hello",
      "http://github.com/octo/hello",
      "https://user@github.com/octo/hello",
      "https://github.com:443/octo/hello",
      "https://github.com/octo/hello?x=1",
      "https://github.com/octo/hello#readme",
      "https://github.com/octo/hello/blob/main/a.js",
      "https://github.com/octo/..",
      "https://github.com/octo/.",
      "https://github.com/octo/hello/tree/../x",
      "https://github.com/octo/hello/tree/main/../x",
      "https://github.com/octo/hello/tree/main/%2e%2e/x",
      "https://github.com/octo/hello/tree/a%2Fb",
      "https://github.com/octo/hello/tree/",
      "https://github.com/octo/hello/tree/a b",
      "https://github.com/octo/hello/tree/a~b/src",
      "https://github.com/octo/hello/tree/a:b/src",
      "https://github.com/octo/hello/tree/a^b",
      "https://github.com/octo/hello/tree/main/a%0Ab",
      "https://github.com/octo",
      "https://github.com/octo/hello\nx",
      "",
    ]) assert.equal(parseGithubLink(bad), null, bad);
  });
});

describe("parseExtensionParams", () => {
  test("owner, repo, ref and refkind as given", () => {
    assert.deepEqual(parseExtensionParams("?owner=octo&repo=hello&ref=feature%2Fx&refkind=branch"),
      { owner: "octo", repo: "hello", ref: "feature/x", kind: "branch" });
    assert.deepEqual(parseExtensionParams("?owner=octo&repo=hello"), { owner: "octo", repo: "hello", ref: "HEAD", kind: "unknown" });
    assert.equal(parseExtensionParams(`?owner=o&repo=r&ref=${SHA}&refkind=branch`).kind, "commit");
    assert.equal(parseExtensionParams("?owner=o&repo=r&ref=v1&refkind=weird").kind, "unknown");
    assert.equal(parseExtensionParams("?owner=o&repo=r&ref=HEAD&refkind=branch").kind, "unknown", "HEAD drops refkind");
  });
  test("rejects bad values", () => {
    assert.equal(parseExtensionParams("?owner=o&repo=.."), null);
    assert.equal(parseExtensionParams("?owner=o/x&repo=r"), null);
    assert.equal(parseExtensionParams("?owner=o&repo=r&ref=a..b"), null);
    assert.equal(parseExtensionParams("?repo=r"), null);
    assert.equal(parseExtensionParams(`?owner=o&repo=r&ref=${"a".repeat(256)}`), null, "ref over 255 chars");
    assert.ok(parseExtensionParams(`?owner=o&repo=r&ref=${"a".repeat(255)}`));
  });
  test("linkFor round-trips through parseGithubLink", () => {
    assert.deepEqual(parseGithubLink(linkFor("octo", "hello", "feature/x")), { owner: "octo", repo: "hello", treePath: "feature/x" });
    assert.equal(linkFor("octo", "hello", "HEAD"), "https://github.com/octo/hello");
  });
  test("zipKind maps resolveRef's head to the extension's unknown", () => {
    assert.equal(zipKind("head"), "unknown");
    assert.equal(zipKind("branch"), "branch");
    assert.equal(zipKind("tag"), "tag");
    assert.equal(zipKind("commit"), "commit");
  });
});
