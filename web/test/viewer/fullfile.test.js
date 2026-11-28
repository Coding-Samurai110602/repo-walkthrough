// "Show the full file" (Issue 77): when the file page's window leaves lines out, and the 2 MB cap.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { fullFileOffer, utf8Bytes, sizeText, windowOf, textChars, FULL_FILE_MAX_BYTES, FULL_FILE_MAX_LINES } from "../../src/viewer/fullfile.js";

const file = n => Array.from({ length: n }, (_, i) => `line ${i + 1}`);

test("the 80-line preview of a 193-line file leaves lines out (leveldb util/coding_test.cc)", () => {
  const o = fullFileOffer(file(193), 1, 80);
  assert.equal(o.partial, true);
  assert.equal(o.total, 193);
  assert.equal(o.tooBig, false);
});

test("a file shown whole offers nothing", () => {
  assert.equal(fullFileOffer(file(40), 1, 40).partial, false);
  assert.equal(fullFileOffer(file(1), 1, 1).partial, false);
});

test("a cited range in the middle (the #file/<path>:<start>-<end> route) leaves lines out on both sides", () => {
  assert.equal(fullFileOffer(file(193), 117, 129).partial, true);
  assert.equal(fullFileOffer(file(193), 1, 193).partial, false);
  assert.equal(fullFileOffer(file(193), 150, 193).partial, true);
});

test("over the cap: tooBig, with the size for the message", () => {
  const big = Array.from({ length: 3000 }, () => "x".repeat(999));   // 3000 lines × 1000 bytes = ~2.86 MB
  const o = fullFileOffer(big, 1, 80);
  assert.equal(o.tooBig, true);
  assert.equal(o.bytes, 3000 * 1000 - 1, "the whole file is counted, so the message gives its real size");
  assert.equal(sizeText(o.bytes), "2.9 MB");
  assert.equal(fullFileOffer(file(193), 1, 80, 100).tooBig, true, "a smaller cap for the test");
});

test("utf8Bytes counts UTF-8 bytes and the newlines between lines", () => {
  assert.equal(utf8Bytes(["ab", "c"]), 4);                // "ab\nc"
  assert.equal(utf8Bytes(["é"]), 2);
  assert.equal(utf8Bytes(["€"]), 3);
  assert.equal(utf8Bytes(["😀"]), 4);                    // one code point, two UTF-16 units
  assert.equal(utf8Bytes([]), 0);
  assert.equal(utf8Bytes([""]), 0);
  assert.equal(utf8Bytes(["😀", "a"]), 6);
  assert.equal(new TextEncoder().encode(["héllo €", "😀 ok"].join("\n")).length, utf8Bytes(["héllo €", "😀 ok"]));
});

test("utf8Bytes stops counting past the limit", () => {
  const n = utf8Bytes(Array.from({ length: 1e5 }, () => "x".repeat(100)), 1000);
  assert.ok(n > 1000 && n < 1300, String(n));
});

test("sizeText", () => {
  assert.equal(sizeText(FULL_FILE_MAX_BYTES), "2 MB");
  assert.equal(sizeText(2.86 * 1024 * 1024), "2.9 MB");
  assert.equal(sizeText(800 * 1024), "800 KB");
  assert.equal(sizeText(10), "1 KB");
});

test("too many lines is over the cap too, whatever the bytes", () => {
  const o = fullFileOffer(Array.from({ length: FULL_FILE_MAX_LINES + 1 }, () => "1"), 1, 80);
  assert.equal(o.tooBig, true);
  assert.ok(o.bytes < FULL_FILE_MAX_BYTES);
  assert.equal(fullFileOffer(Array.from({ length: FULL_FILE_MAX_LINES }, () => "1"), 1, 80).tooBig, false);
});

test("utf8Bytes: a lone high surrogate is 3 bytes and the next character still counts", () => {
  assert.equal(utf8Bytes(["\ud83dA"]), 4);
});

test("textChars equals the joined length without joining", () => {
  const l = ["ab", "", "cde"];
  assert.equal(textChars(l), l.join("\n").length);
  assert.equal(textChars([]), 0);
});

describe("windowOf: the lines a code block draws", () => {
  test("the file page's preview: 1–80 of 193", () => {
    assert.deepEqual([windowOf(193, { start: 1, end: 80 }, { plain: true }).from, windowOf(193, { start: 1, end: 80 }, { plain: true }).to], [1, 80]);
  });
  test("a cited range gets 3 lines of context", () => {
    const w = windowOf(193, { start: 117, end: 129 });
    assert.deepEqual([w.from, w.to, w.capped], [114, 132, false]);
  });
  test("a cited range over 160 lines is capped, without trailing context", () => {
    const w = windowOf(1000, { start: 100, end: 500 });
    assert.deepEqual([w.from, w.to, w.capped], [97, 259, true]);
  });
  test("full: the whole file, the cited range kept for marking", () => {
    const w = windowOf(1000, { start: 100, end: 500 }, { full: true });
    assert.deepEqual([w.from, w.to, w.start, w.end, w.capped], [1, 1000, 100, 500, false]);
  });
  test("near the ends", () => {
    const w = windowOf(193, { start: 1, end: 2 });
    assert.deepEqual([w.from, w.to], [1, 5]);
    const z = windowOf(193, { start: 190, end: 300 });
    assert.deepEqual([z.from, z.to, z.end], [187, 193, 193]);
  });
  test("a range past the end of the file: null (the viewer says so)", () => {
    assert.equal(windowOf(193, { start: 200, end: 210 }), null);
  });
});
