// The file tree drawn like tree(1) (Issue 58).
import { test } from "node:test";
import assert from "node:assert/strict";
import { treeRows, MAX_TREE_ROWS } from "../../src/viewer/tree.js";
import { fixtureMap } from "../helpers.js";

const draw = (text) => treeRows(text).map(r => r.guide + r.name).join("\n");

test("connectors: ├── for a sibling below, └── for the last, │ while an ancestor continues", () => {
  const text = ["a/", "  b.go", "  c/", "    d.go", "  e.go", "f.go"].join("\n");
  assert.equal(draw(text), ["├── a/", "│   ├── b.go", "│   ├── c/", "│   │   └── d.go", "│   └── e.go", "└── f.go"].join("\n"));
  const rows = treeRows(text);
  assert.deepEqual(rows.map(r => r.dir), [true, false, true, false, false, false]);
});

test("a last folder's children get blank guides, not │", () => {
  assert.equal(draw(["x.go", "z/", "  y/", "    w.go"].join("\n")), ["├── x.go", "└── z/", "    └── y/", "        └── w.go"].join("\n"));
});

test("the '... N more entries' line has no connector; branches open at the cut keep ├── (siblings were cut)", () => {
  const rows = treeRows(["a/", "  b.go", "... 12 more entries"].join("\n"));
  assert.deepEqual(rows.map(r => r.guide + r.name), ["├── a/", "│   ├── b.go", "... 12 more entries"]);
  assert.equal(rows[2].more, true);
});

test("a jump of two levels is drawn one level down; empty input gives no rows", () => {
  assert.equal(draw(["a/", "      deep.go"].join("\n")), ["└── a/", "    └── deep.go"].join("\n"));
  assert.deepEqual(treeRows(""), []);
  assert.deepEqual(treeRows(null), []);
});

test("cobra's tree: every line kept, names unchanged, 8 folders", () => {
  const tree = fixtureMap("cobra").tree;
  const rows = treeRows(tree);
  const lines = tree.split("\n").filter(l => l.trim());
  assert.equal(rows.length, lines.length);
  assert.deepEqual(rows.map(r => r.name), lines.map(l => l.trim()));
  assert.equal(rows.filter(r => r.dir).length, 7, "7 folders below the root (8 with the root)");
  assert.equal(rows.at(-1).guide, "└── ");
  assert.ok(rows.every(r => /^((│   |    )*(├── |└── ))?$/.test(r.guide)));
});

test("rows are capped (hand-made data only; the scanner cuts at 300)", () => {
  const text = Array.from({ length: MAX_TREE_ROWS + 500 }, (_, i) => `f${i}.go`).join("\n");
  const rows = treeRows(text);
  assert.equal(rows.length, MAX_TREE_ROWS + 1);
  assert.equal(rows.at(-1).name, "... 500 more entries");
  assert.equal(rows.at(-2).guide, "├── ");
});
