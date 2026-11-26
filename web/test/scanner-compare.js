// The JS scanner against the Python oracle (SPEC.md "Scanner port"): which fields count at each tier,
// and a field-by-field diff that reports the first differences per repo.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { WEB, fixtureMap, fixtureMeta } from "./helpers.js";
import { repoFromZip } from "../src/acquire/zip.js";
import { scan } from "../src/scanner/scan.js";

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
  const map = await scan(repo.files, { repoName: name, source: meta.source, ref: "HEAD", commit: repo.commit, links: repo.links });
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
  const onlyJs = jf.filter(p => !(p in py.files)), onlyPy = pf.filter(p => !(p in js.files));
  if (onlyJs.length) add(`files only in JS (${onlyJs.length}): ${show(onlyJs.slice(0, 5))}`);
  if (onlyPy.length) add(`files only in Python (${onlyPy.length}): ${show(onlyPy.slice(0, 5))}`);
  for (const p of pf) {
    if (!(p in js.files)) continue;
    for (const k of T1_FILE) if (!eq(js.files[p][k], py.files[p][k])) add(`files[${p}].${k}: js ${show(js.files[p][k])} vs py ${show(py.files[p][k])}`);
  }

  if (!eq(Object.keys(js.folders).sort(), Object.keys(py.folders).sort())) add("folder sets differ");
  for (const d of Object.keys(py.folders)) if (d in js.folders && !eq(js.folders[d], py.folders[d]))
    add(`folders[${d}]: js ${show(js.folders[d])} vs py ${show(py.folders[d])}`);

  if (!eq(Object.keys(js.modules), Object.keys(py.modules))) add(`module order: js ${show(Object.keys(js.modules))} vs py ${show(Object.keys(py.modules))}`);
  for (const m of Object.keys(py.modules)) {
    if (!(m in js.modules)) continue;
    for (const k of T1_MODULE) if (!eq(js.modules[m][k], py.modules[m][k])) add(`modules[${m}].${k}: js ${show(js.modules[m][k])} vs py ${show(py.modules[m][k])}`);
  }
  return out;
}

export { fixtureMap };
