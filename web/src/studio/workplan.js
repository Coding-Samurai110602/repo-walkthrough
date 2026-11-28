// What each module's summary and tour are built from. Pure, tested in Node (test/studio/workplan.test.js).
// moduleCover is a port of walkthrough/workplan.py module_cover(); tourPlan follows tour_plan() there,
// plus the rule that a module tour opens on the code a newcomer needs, not on its tests (Issue 36).

/**
 * What a module's summary is written from: ["folder", path] for each top folder that lies wholly
 * inside the module, and ["file", path] for the module's own files in a folder it shares with
 * other modules (the root folder, or `src/pkg` above its subpackages). Together they cover every
 * file of the module exactly once, and nothing outside it. (Before Issue 36 the Studio used the
 * root folder's note for "(root)", and that note also describes doc/, site/ and the rest.)
 * @param {object} map repo map v2
 * @param {string} mid module id
 * @returns {Array<["folder"|"file", string]>}
 */
export function moduleCover(map, mid) {
  const folders = map.folders || {}, files = map.files || {};
  const mod = map.modules?.[mid];
  if (!mod) return [];
  const memberFiles = mod.files || Object.values(files).filter(f => f.module === mid).map(f => f.path).sort();
  const mine = (mod.folders || []).filter(d => Object.hasOwn(folders, d));
  const mineSet = new Set(mine);
  const whole = new Map();
  const wholly = (d) => {
    if (!whole.has(d)) {
      whole.set(d, false);   // a cycle (never in a valid map) counts as not whole
      const info = folders[d];
      whole.set(d, info.module === mid
        && (info.files || []).every(p => files[p]?.module === mid)
        && (info.subfolders || []).every(s => Object.hasOwn(folders, s) && wholly(s)));
    }
    return whole.get(d);
  };
  const items = [];
  const expand = (d) => {
    if (wholly(d)) { items.push(["folder", d]); return; }
    for (const p of folders[d].files || []) if (files[p]?.module === mid) items.push(["file", p]);
    for (const s of folders[d].subfolders || []) if (mineSet.has(s)) expand(s);
  };
  for (const d of mine) if (!mineSet.has(folders[d].parent)) expand(d);
  const covered = new Set();
  for (const [kind, x] of items) {
    if (kind === "file") { covered.add(x); continue; }
    for (const p of memberFiles) {
      const fo = files[p]?.folder ?? "";
      if (x === "" || fo === x || fo.startsWith(x + "/")) covered.add(p);
    }
  }
  for (const p of memberFiles) if (!covered.has(p)) items.push(["file", p]);
  return items;
}

// Test files by name, across the scanner's languages. Each pattern is anchored and linear.
const TEST_DIR_RE = /(?:^|\/)(?:tests?|__tests__|spec|testdata|test_data|fixtures)\//i;
const TEST_NAME_RES = [
  /_test\.[A-Za-z0-9]+$/,                               // Go, Python, Ruby, C, Elixir (foo_test.go, foo_test.exs)
  /(?:^|\/)test_[^/]*\.py$/,                            // pytest
  /\.(?:test|spec)\.[cm]?[jt]sx?$/,                     // JS/TS
  /_spec\.rb$/,                                         // RSpec
  /(?:^|\/)[^/]*(?:Tests?|Spec)\.(?:java|kt|kts|swift|cs|scala|groovy|m)$/,   // JVM, Swift, C#
  /(?:^|\/)conftest\.py$/,
];

/** True for a file a newcomer reads after the code it tests. */
export function isTestFile(path) {
  const p = String(path || "");
  return TEST_DIR_RE.test(p) || TEST_NAME_RES.some(re => re.test(p));
}

/**
 * The module tour's stop files and the rest ("also in this module"), after tour_plan() in
 * walkthrough/workplan.py: the module's tour_order, explained files only, code explained in full
 * if there is any. Unlike Phase 1, "also" leaves out empty (0-line) files, as the Studio did before. New (Issue 36): test files go last, and are left out of the stops whenever the
 * module has other code to show; a module of only tests still gets a tour of its tests.
 * @param {object} map repo map v2
 * @param {string} mid module id
 * @param {number} max at most this many stops
 * @returns {{ stops: string[], also: string[] }}
 */
export function tourPlan(map, mid, max) {
  const files = map.files || {};
  const mod = map.modules?.[mid];
  if (!mod) return { stops: [], also: [] };
  const member = mod.files || Object.values(files).filter(f => f.module === mid).map(f => f.path).sort();
  const order = [...(mod.tour_order || [...member].sort())];
  const inOrder = new Set(order);
  for (const p of [...member].sort()) if (!inOrder.has(p)) order.push(p);
  const usable = order.filter(p => files[p] && files[p].lines > 0 && files[p].explain !== "skip");
  const full = usable.filter(p => files[p].kind === "code" && files[p].explain !== "summary");
  const pool = full.length ? full : usable;
  const nonTest = pool.filter(p => !isTestFile(p));
  const stops = (nonTest.length ? nonTest : pool).slice(0, max);
  const inStops = new Set(stops);
  return { stops, also: order.filter(p => files[p] && files[p].lines > 0 && !inStops.has(p)) };
}
