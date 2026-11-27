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

// Tier 3: imports and resolvers for modules whose code files are all in JS/TS, Python, Go, or Java.
// SPEC.md "Scanner port": "Compared only in modules whose code files are all in ported languages."
export const T3_LANGS = new Set(["javascript", "typescript", "python", "go", "java"]);

/** True when every code file in the module is in a tier-3 language. */
function isT3Module(pyMap, mid) {
  const m = pyMap.modules[mid];
  if (!m) return false;
  return m.files.every(p => {
    const f = pyMap.files[p];
    return !f || f.kind !== "code" || T3_LANGS.has(f.language);
  });
}

// For Python imports the `names` list is an allowed difference — compare only {spec, line}.
function importsEq(a, b) {
  if (a.length !== b.length) return false;
  return a.every((r, i) => r.spec === b[i].spec && r.line === b[i].line);
}

/**
 * Python's PathEval resolves spec_from_file_location() path arguments at static analysis time;
 * JS cannot (SPEC.md "Allowed differences"). PathEval imports have spec = a repo file path.
 * Build the set of these edges (importer → target) so they can be stripped before comparison.
 */
function collectPathEvalEdges(py, t3Files) {
  // from: importer path, to: target path (spec that is in py.files)
  const edges = [];        // {from, to}
  const byTarget = new Map();  // target → Set<importer>
  for (const p of t3Files) {
    const pf = py.files[p];
    if (!pf || pf.language !== "python") continue;
    for (const r of pf.imports) {
      if (Object.hasOwn(py.files, r.spec)) {
        edges.push({ from: p, to: r.spec });
        if (!byTarget.has(r.spec)) byTarget.set(r.spec, new Set());
        byTarget.get(r.spec).add(p);
      }
    }
  }
  return { edges, byTarget };
}

/**
 * Tier 3 differences: imports, imports_internal, unresolved, imported_by, is_script per file;
 * edges and resolvers at repo level; isolated, tour_order, entry_files, import_audit per module.
 * Only compares modules whose code files are all in T3_LANGS.
 */
export function diffTier3(js, py, limit = 20) {
  const out = [];
  const add = (msg) => { if (out.length < limit) out.push(msg); };
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // Collect T3 modules from the Python fixture
  const t3Modules = Object.keys(py.modules).filter(mid => isT3Module(py, mid));
  const t3Files = new Set(t3Modules.flatMap(mid => py.modules[mid].files));

  // PathEval edges (importer → repo-path spec) are an allowed difference; strip before comparison.
  const { edges: peEdges, byTarget: peByTarget } = collectPathEvalEdges(py, t3Files);
  const peFromSet = new Set(peEdges.map(e => e.from));     // files that have PathEval imports
  const peToSet = new Set(peEdges.map(e => e.to));          // files targeted by PathEval
  // Modules that touch any PathEval edge — tour_order/isolated differ there (SPEC.md allowed).
  const peModules = new Set([...peFromSet, ...peToSet].map(p => py.files[p]?.module).filter(Boolean));

  // Per-file comparison for files in T3 modules
  for (const p of t3Files) {
    if (!Object.hasOwn(js.files, p) || !Object.hasOwn(py.files, p)) continue;
    const jf = js.files[p], pf = py.files[p];

    // imports: strip PathEval records (spec ∈ py.files) from Python before comparing
    const pyImports = pf.imports.filter(r => !Object.hasOwn(py.files, r.spec));
    if (!importsEq(jf.imports, pyImports))
      add(`files[${p}].imports: js ${show(jf.imports.slice(0, 3))} vs py ${show(pyImports.slice(0, 3))}`);

    // imports_internal: strip targets that come exclusively from PathEval imports
    const peTargets = new Set(pf.imports.filter(r => Object.hasOwn(py.files, r.spec)).map(r => r.spec));
    // A PathEval target may also be reachable by normal imports; keep it only if JS also has it.
    const pyImportsInternal = pf.imports_internal.filter(t => !peTargets.has(t) || jf.imports_internal.includes(t));
    if (!eq(jf.imports_internal, pyImportsInternal))
      add(`files[${p}].imports_internal: js ${show(jf.imports_internal)} vs py ${show(pyImportsInternal)}`);

    // unresolved
    if (!eq(jf.unresolved, pf.unresolved))
      add(`files[${p}].unresolved: js ${show(jf.unresolved)} vs py ${show(pf.unresolved)}`);

    // imported_by: strip PathEval importers that JS doesn't know about
    const peImporters = peByTarget.get(p) || new Set();
    const pyImportedBy = pf.imported_by.filter(src => !peImporters.has(src) || jf.imported_by.includes(src));
    if (!eq(jf.imported_by, pyImportedBy))
      add(`files[${p}].imported_by: js ${show(jf.imported_by)} vs py ${show(pyImportedBy)}`);

    // is_script
    if (jf.is_script !== pf.is_script)
      add(`files[${p}].is_script: js ${jf.is_script} vs py ${pf.is_script}`);
  }

  // Repo-level edges: strip PathEval edges from py before comparing T3 subset
  const peEdgeSet = new Set(peEdges.map(e => e.from + "\0" + e.to));
  const t3Edges = {
    js: js.edges.filter(e => t3Files.has(e.from) && t3Files.has(e.to)),
    py: py.edges.filter(e => t3Files.has(e.from) && t3Files.has(e.to) && !peEdgeSet.has(e.from + "\0" + e.to)),
  };
  if (!eq(t3Edges.js, t3Edges.py))
    add(`edges (T3 subset): js ${show(t3Edges.js.slice(0, 3))} vs py ${show(t3Edges.py.slice(0, 3))}`);

  // resolvers: only compare when the entire repo consists of T3 code files.
  const allCodeFilesT3 = Object.entries(py.files).every(([,f]) => f.kind !== "code" || T3_LANGS.has(f.language));
  if (allCodeFilesT3) {
    if (!eq(js.resolvers, py.resolvers))
      add(`resolvers: js ${show(js.resolvers)} vs py ${show(py.resolvers)}`);
  }

  // Per-module comparison
  for (const mid of t3Modules) {
    if (!Object.hasOwn(js.modules, mid)) continue;
    const jm = js.modules[mid], pm = py.modules[mid];

    // isolated and tour_order depend on import edges; skip for modules touched by PathEval.
    if (!peModules.has(mid)) {
      if (!eq(jm.isolated, pm.isolated))
        add(`modules[${mid}].isolated: js ${jm.isolated} vs py ${pm.isolated}`);
      if (!eq(jm.tour_order, pm.tour_order))
        add(`modules[${mid}].tour_order: js ${show(jm.tour_order)} vs py ${show(pm.tour_order)}`);
    }

    if (!eq(jm.entry_files, pm.entry_files))
      add(`modules[${mid}].entry_files: js ${show(jm.entry_files)} vs py ${show(pm.entry_files)}`);

    // import_audit: subtract PathEval-resolved count from py before comparing
    if (Object.hasOwn(js, "import_audit") && Object.hasOwn(py, "import_audit")) {
      const ja = js.import_audit[mid], pa = py.import_audit[mid];
      if (ja && pa) {
        // Count PathEval imports that originate from this module's files
        const peCount = peEdges.filter(e => py.files[e.from]?.module === mid).length;
        if (peCount > 0) {
          const paAdj = { ...pa, resolved: pa.resolved - peCount };
          if (!eq(ja, paAdj)) add(`import_audit[${mid}]: js ${show(ja)} vs py ${show(paAdj)} (py adj -${peCount} PathEval)`);
        } else if (!eq(ja, pa)) {
          add(`import_audit[${mid}]: js ${show(ja)} vs py ${show(pa)}`);
        }
      }
    }
  }

  return out;
}

export { fixtureMap };
