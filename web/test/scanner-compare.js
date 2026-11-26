// The JS scanner against the Python oracle (SPEC.md "Scanner port"): which fields count at each tier,
// and a field-by-field diff that reports the first differences per repo.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { WEB, fixtureMap, fixtureMeta } from "./helpers.js";
import { repoFromZip } from "../src/acquire/zip.js";
import { scan, moduleOrder } from "../src/scanner/scan.js";

export const FIXTURE_NAMES = JSON.parse(readFileSync(join(WEB, "scanner-fixtures", "repos.json"), "utf8")).map(r => r.name);
export const zipPath = (name) => join(WEB, "scanner-fixtures", ".zips", `${name}.zip`);
export const hasZip = (name) => existsSync(zipPath(name));

// Tier 1 fields (SPEC.md "Scanner port" tiers table).
const T1_FILE = ["path", "language", "kind", "explain", "skip_reason", "lines", "sha", "module", "folder"];
const T1_TOP = ["version", "root_name", "readme", "tree", "has_package_json", "skipped_secrets", "skipped_binary", "skipped_links"];
const T1_MODULE = ["id", "files", "code_lines", "sha", "folders"];

/** Scan one fixture's cached zip with the JS scanner. */
export async function jsMap(name) {
  const meta = fixtureMeta(name);
  const repo = repoFromZip(new Uint8Array(readFileSync(zipPath(name))));
  const map = await scan(repo.files, { repoName: name, source: meta.source, ref: "HEAD", commit: repo.commit, links: repo.links, dirs: repo.dirs });
  return { map, zipCommit: repo.commit, meta };
}

const show = (v) => { const s = JSON.stringify(v); return s && s.length > 160 ? s.slice(0, 157) + "..." : s; };

/** Differences between the JS map and the Python fixture for a tier; at most `limit`. */
export function diffTier1(js, py, limit = 20) {
  const out = [];
  const add = (msg) => { if (out.length < limit) out.push(msg); };
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const k of T1_TOP) if (!eq(js[k], py[k])) add(`${k}: js ${show(js[k])} vs py ${show(py[k])}`);

  const jf = Object.keys(js.files), pf = Object.keys(py.files);
  const has = (o, k) => Object.hasOwn(o, k);
  const onlyJs = jf.filter(p => !has(py.files, p)), onlyPy = pf.filter(p => !has(js.files, p));
  if (onlyJs.length) add(`files only in JS (${onlyJs.length}): ${show(onlyJs.slice(0, 5))}`);
  if (onlyPy.length) add(`files only in Python (${onlyPy.length}): ${show(onlyPy.slice(0, 5))}`);
  for (const p of pf) {
    if (!has(js.files, p)) continue;
    for (const k of T1_FILE) if (!eq(js.files[p][k], py.files[p][k])) add(`files[${p}].${k}: js ${show(js.files[p][k])} vs py ${show(py.files[p][k])}`);
  }

  if (!eq(Object.keys(js.folders).sort(), Object.keys(py.folders).sort())) add("folder sets differ");
  for (const d of Object.keys(py.folders)) if (has(js.folders, d) && !eq(js.folders[d], py.folders[d]))
    add(`folders[${d}]: js ${show(js.folders[d])} vs py ${show(py.folders[d])}`);

  // Module order by Python's rule on both sides: JSON.parse reorders integer-like keys too, so
  // Object.keys(py.modules) isn't Python's order either. The rule is what Python applied.
  if (!eq(moduleOrder(js), moduleOrder(py))) add(`module order: js ${show(moduleOrder(js))} vs py ${show(moduleOrder(py))}`);
  for (const m of Object.keys(py.modules)) {
    if (!has(js.modules, m)) continue;
    for (const k of T1_MODULE) if (!eq(js.modules[m][k], py.modules[m][k])) add(`modules[${m}].${k}: js ${show(js.modules[m][k])} vs py ${show(py.modules[m][k])}`);
  }
  return out;
}

// Tier 2: symbols of the files in these languages (SPEC.md "Scanner port" tiers table).
export const T2_LANGS = new Set(["javascript", "typescript", "python", "go", "java"]);
// Python symbols come from ast in Python and a tokenizer in JS: name, kind, parent and line must
// match, end_line and exact may differ (SPEC.md "Allowed differences"). Order follows end_line (cap()
// sorts largest first), so Python symbols are compared as sorted lists of those four fields.
const pyKey = (s) => ({ name: s.name, kind: s.kind, parent: s.parent, line: s.line });
const pyOrder = (a, b) => a.line - b.line || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0);

/** Tier 2 differences: `symbols` of every file in T2_LANGS; at most `limit`. */
export function diffTier2(js, py, limit = 20) {
  const out = [];
  const add = (msg) => { if (out.length < limit) out.push(msg); };
  for (const [p, pf] of Object.entries(py.files)) {
    if (!T2_LANGS.has(pf.language) || !Object.hasOwn(js.files, p)) continue;
    let a = js.files[p].symbols, b = pf.symbols;
    if (pf.language === "python") { a = a.map(pyKey).sort(pyOrder); b = b.map(pyKey).sort(pyOrder); }
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    const n = Math.max(a.length, b.length);
    let k = 0;
    while (k < n && JSON.stringify(a[k]) === JSON.stringify(b[k])) k++;
    add(`files[${p}].symbols (${a.length} js, ${b.length} py) first differ at [${k}]: js ${show(a[k])} vs py ${show(b[k])}`);
  }
  return out;
}

export { fixtureMap };
