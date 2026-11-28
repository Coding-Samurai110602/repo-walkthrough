// Display names and the "Where to start" order (web/src/viewer/labels.js). Pure functions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleLabel, tourTitle, modelName, starterItems } from "../../src/viewer/labels.js";

test("(root) shows as Top level; other ids unchanged", () => {
  assert.equal(moduleLabel("(root)"), "Top level");
  assert.equal(moduleLabel("requester"), "requester");
  assert.equal(moduleLabel("site/content"), "site/content");
});

test("module tour titles: (root) reads as the top level, creator titles kept", () => {
  assert.equal(tourTitle("Tour of (root)", "(root)"), "Tour of the top level");
  assert.equal(tourTitle(null, "(root)"), "Tour of the top level");
  assert.equal(tourTitle("Tour of requester", "requester"), "Tour of requester");
  assert.equal(tourTitle("How a request is sent", "(root)"), "How a request is sent");
  assert.equal(tourTitle("", "requester"), "Tour of requester");
});

test("model name without models/", () => {
  assert.equal(modelName("models/gemini-2.5-flash"), "gemini-2.5-flash");
  assert.equal(modelName("gemini-2.5-flash"), "gemini-2.5-flash");
  assert.equal(modelName("publishers/google/models/x"), "publishers/google/models/x");
  assert.equal(modelName(""), "");
});

// hey-like modules: (root) and requester have code; .github and site have none.
const hey = [
  { module: ".github", tour_stops: 2, code_lines: 0, file_count: 2 },
  { module: "(root)", tour_stops: 3, code_lines: 280, file_count: 4 },
  { module: "requester", tour_stops: 5, code_lines: 760, file_count: 6 },
  { module: "site", tour_stops: 0, code_lines: 0, file_count: 3 },
];
const ids = items => items.map(i => (i.kind === "flow" ? "flow:" + i.flow.title : i.module.module));

test("flows first, then code modules by size; no-code modules left off when there are other tours", () => {
  assert.deepEqual(ids(starterItems([{ title: "Send requests", index: 0 }], hey)), ["flow:Send requests", "requester", "(root)"]);
  assert.deepEqual(ids(starterItems([], hey)), ["requester", "(root)"]);
});

test("only no-code tours: they are shown rather than nothing", () => {
  assert.deepEqual(ids(starterItems([], hey.filter(m => m.code_lines === 0))), [".github"]);
  assert.deepEqual(starterItems([], []), []);
});

test("at most max cards", () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ module: "m" + i, tour_stops: 1, code_lines: i + 1 }));
  assert.equal(starterItems([], many).length, 6);
  assert.deepEqual(ids(starterItems([], many, 2)), ["m8", "m7"]);
});
