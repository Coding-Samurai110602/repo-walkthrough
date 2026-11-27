// Viewer guards that don't need a browser: fakes only in dev, the link id, no HTML from data,
// creator notes, and the viewer's own module graph never reaching for ../fakes/ outside a DEV branch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { WEB, sampleWalkthrough } from "../helpers.js";
import { wantsFake, linkIdFromPath } from "../../src/viewer/route.js";
import { normaliseIndex, normalisePart, normNote } from "../../src/viewer/normalise.js";

test("production never loads fakes: not for /w/sample, not for ?fake=data", () => {
  for (const dev of [false, undefined, "true", 1]) {
    assert.equal(wantsFake({ dev, id: "sample", requested: new Set() }), false);
    assert.equal(wantsFake({ dev, id: "x", requested: new Set(["data"]) }), false);
    assert.equal(wantsFake({ dev, id: "sample", requested: new Set(["data", "location"]) }), false);
  }
  assert.equal(wantsFake({ dev: true, id: "sample", requested: new Set() }), true);
  assert.equal(wantsFake({ dev: true, id: "abc", requested: new Set(["location", "data"]) }), true);
  assert.equal(wantsFake({ dev: true, id: "abc", requested: new Set(["location"]) }), false);
  assert.equal(wantsFake({ dev: true, id: "abc" }), false);
});

test("the link id comes from /w/<id> only", () => {
  assert.equal(linkIdFromPath("/w/AbCdEfGhIjKlMnOpQrSt"), "AbCdEfGhIjKlMnOpQrSt");
  assert.equal(linkIdFromPath("/w/abc/"), "abc");
  for (const bad of ["/w/", "/w/a/b", "/w/../x", "/x/abc", "/w/a%2Fb", "", null]) assert.equal(linkIdFromPath(bad), "", String(bad));
});

const SRC = ["src/viewer", "src/data"].flatMap(d => readdirSync(join(WEB, d)).filter(f => f.endsWith(".js")).map(f => join(WEB, d, f)))
  .concat([join(WEB, "src/sw.js")]);
const code = f => readFileSync(f, "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

test("no HTML from data: no innerHTML, outerHTML, insertAdjacentHTML or document.write", () => {
  for (const f of SRC) assert.doesNotMatch(code(f), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/, f);
});

test("every path to ../fakes/ in the viewer and data code sits behind import.meta.env.DEV", () => {
  for (const f of SRC) {
    const src = code(f);
    assert.doesNotMatch(src, /^\s*import\s[^;]*fakes\//m, `${f}: no static import of fakes`);
    for (const m of src.matchAll(/import\(\s*["'][^"']*fakes\/[^"']*["']\s*\)/g)) {
      // the import's own line, or the line just before it, opens an `if (import.meta.env.DEV [&& …]) {` block
      const before = src.slice(0, m.index).split("\n").slice(-2).join("\n");
      assert.match(before, /^\s*if\s*\(\s*import\.meta\.env\.DEV\s*(?:&&.*)?\)\s*\{\s*$/m, `${f}: dynamic fakes import must be inside if (import.meta.env.DEV) or if (import.meta.env.DEV && ...)`);
    }
  }
});

test("the service worker never handles Firebase, auth or GitHub requests", () => {
  const sw = code(join(WEB, "src/sw.js"));
  assert.match(sw, /url\.origin !== self\.location\.origin\) return false/);
  assert.doesNotMatch(sw, /firestore|googleapis\.com\/identitytoolkit|securetoken|firebaseremoteconfig|raw\.githubusercontent/i);
});

test("creator notes: author falls back to the owner, text kept as text, bad dates dropped", async () => {
  assert.equal(normNote(null), null);
  assert.equal(normNote({ text: "   " }), null);
  assert.deepEqual(normNote({ text: "<b>hi</b>", author: "  Grace\n Hopper ", at: "2026-11-01T10:00:00Z" }),
    { text: "<b>hi</b>", author: "Grace Hopper", at: "2026-11-01T10:00:00Z" });
  assert.equal(normNote({ text: "x" }, "Ada").author, "Ada");
  assert.equal(normNote({ text: "x" }).author, "the creator");
  assert.equal(normNote({ text: "x", at: "nope" }).at, "");
  assert.equal(normNote({ text: "x", at: { seconds: 0 } }).at, "1970-01-01T00:00:00.000Z");

  const wt = await sampleWalkthrough();
  const index = structuredClone(wt.index);
  index.flows[0].stops[0].note = { text: "Start here.", author: "" };
  index.modules[0].note = { text: "Module note", author: "Lin" };
  const n = normaliseIndex(index, "Owner Name");
  assert.deepEqual(n.flows[0].stops[0].note, { text: "Start here.", author: "Owner Name", at: "" });
  assert.equal(n.flows[0].stops[1].note, null, "a missing note is none");
  assert.equal(n.modules[0].note.author, "Lin");
  // a stop's check is the model check's; a note never changes it
  assert.equal(n.flows[0].stops[0].check, index.flows[0].stops[0].check || "unchecked");

  const part = structuredClone(await wt.part(index.parts[0].module));
  part.files[0].note = { text: "Careful here", author: "Lin" };
  const np = normalisePart(part, "Owner Name");
  assert.equal(np.files[0].note.text, "Careful here");
  assert.equal(np.files[1] ? np.files[1].note : null, null);
});
