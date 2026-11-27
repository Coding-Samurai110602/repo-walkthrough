// Repo map v2 in JavaScript: a direct translation of walkthrough/scan.py (SPEC.md "Scanner port").
// Tier 1: tree, binary and secret detection, SKIP_DIRS, skip rules, line counts, kinds, languages,
// hashes, folders, modules. Tier 2: symbols for Python, JavaScript, TypeScript, Go and Java (symbols.js).
// Tier 3: imports and resolution for JS/TS, Python, Go and Java (imports.js, resolve.js).
//
// No network here and nothing executed: the scanner takes bytes and returns a map.
import {
  VERSION, SKIP_DIRS, SECRET_PATTERNS, SECRET_ALLOW, SCRIPT_DIRS, ENTRY_NAMES, MAX_READ_BYTES,
  BINARY_SNIFF_BYTES, MAX_EXPLAIN_LINES, MAX_FILES_EXPLAINED, MINIFIED_AVG_LINE, MINIFIED_MIN_BYTES,
  GENERATED_HEAD_LINES, GENERATED_MARKERS, LOCK_NAMES, LOCK_PATTERNS,
} from "./tables.js";
import { fnmatch } from "./fnmatch.js";
import { decode, countLines, countLinesBytes, cpSlice, cpCompare } from "./text.js";
import { detect, detectShebang } from "./detect.js";
import { extractSymbols, SYMBOL_LANGS, SYMBOL_PROFILES } from "./symbols.js";
import { Lines, mask, JS, GO, JAVA } from "./masking.js";
import {
  jsImports, goImports, goExtra, jvmImports, jvmPackage,
  rustImports, cImports, csImports, csNamespaces, words, phpImports, phpNamespace, rubyImports,
  shellImports, powershellImports, agcImports, asmImports, dartImports, luaImports, rImports,
  juliaImports, elixirImports, elixirDeclares, haskellImports, haskellDeclares, swiftImports,
  terraformImports, makeImports,
} from "./imports.js";
import { pythonFactsFull } from "./python.js";
import { Resolver } from "./resolve.js";

const SKIP_DIR_SET = new Set(SKIP_DIRS), SECRET_ALLOW_SET = new Set(SECRET_ALLOW);
const LOCK_NAME_SET = new Set(LOCK_NAMES), ENTRY_NAME_SET = new Set(ENTRY_NAMES), SCRIPT_DIR_SET = new Set(SCRIPT_DIRS);
const basename = (p) => p.slice(p.lastIndexOf("/") + 1);
// Maps keyed by repo paths use null-prototype objects: a folder named "constructor" or a file named
// "__proto__" must be an ordinary key, as in Python.
const dict = () => Object.create(null);
const sorted = (arr) => [...arr].sort(cpCompare);

/** scan.is_secret: true for files whose contents must never be read or shown. */
export function isSecret(relPath) {
  const name = basename(relPath).toLowerCase();
  if (SECRET_ALLOW_SET.has(name)) return false;
  return SECRET_PATTERNS.some(p => fnmatch(name, p));
}

/** os.walk's pruning in scan(): SKIP_DIRS and dot folders other than .github are never entered. */
export function skippedDir(name) {
  return SKIP_DIR_SET.has(name) || (name.startsWith(".") && name !== ".github");
}

/**
 * What acquisition may do with a path before reading it (SPEC.md "Repo acquisition": the secret
 * guard and SKIP_DIRS apply before an entry is inflated or fetched).
 * @returns {"skip"|"secret"|"read"}  skip: under a pruned folder, never listed; secret: listed, never read
 */
export function pathPolicy(relPath) {
  const parts = relPath.split("/");
  for (const d of parts.slice(0, -1)) if (skippedDir(d)) return "skip";
  return isSecret(relPath) ? "secret" : "read";
}

/** scan.module_of */
export function moduleOf(relPath) {
  const parts = relPath.split("/");
  if (parts.length === 1) return "(root)";
  if (parts[0] === "src" || parts[0] === "lib") {
    if (parts.length >= 4) return parts.slice(0, 3).join("/");
    return parts.length === 3 ? parts.slice(0, 2).join("/") : parts[0];
  }
  if ((parts[0] === "packages" || parts[0] === "apps" || parts[0] === "app") && parts.length > 2) return `${parts[0]}/${parts[1]}`;
  return parts[0];
}
const folderModule = (folder) => (folder ? moduleOf(folder + "/_") : "(root)");

/** scan._skip_reason */
function skipReason(name, kind, lines, size, head) {
  const low = name.toLowerCase();
  if (LOCK_NAME_SET.has(low) || LOCK_PATTERNS.some(p => fnmatch(low, p))) return "lock file";
  if (low.endsWith(".min.js") || low.endsWith(".min.css") || low.endsWith(".min.mjs")) return "minified";
  if (kind !== "notebook" && size >= MINIFIED_MIN_BYTES && lines && size / lines > MINIFIED_AVG_LINE) return "minified";
  const first = cpSlice(head.split("\n").slice(0, GENERATED_HEAD_LINES).join("\n"), 2000).toLowerCase();
  if (GENERATED_MARKERS.some(m => first.includes(m))) return "generated";
  if (lines > MAX_EXPLAIN_LINES) return "over MAX_EXPLAIN_LINES";
  return null;
}

async function sha1hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-1", bytes));
  let s = "";
  for (const b of d) s += b.toString(16).padStart(2, "0");
  return s;
}

/** scan._read_file, on bytes already in memory: "binary", or {raw text or null, lines, sha, head, size}. */
async function readFile(bytes) {
  const head = bytes.subarray(0, BINARY_SNIFF_BYTES);
  if (head.includes(0)) return "binary";
  const size = bytes.length, sha = (await sha1hex(bytes)).slice(0, 12);
  if (size <= MAX_READ_BYTES) {
    const text = decode(bytes);
    return { text, lines: countLines(text), sha, head: cpSlice(text, 4000), size };
  }
  return { text: null, lines: countLinesBytes(bytes), sha, head: decode(head), size };
}

/** Normalise a symlink's target against its folder; null if it leaves the repo. */
function resolveLink(linkPath, target) {
  if (target.startsWith("/")) return null;
  const parts = linkPath.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") { if (!parts.length) return null; parts.pop(); }
    else parts.push(seg);
  }
  return parts.join("/");
}

/**
 * Walk the paths in os.walk order (top-down; at each folder: its symlinked folders, then its files,
 * then its subfolders, each sorted by code point), with scan()'s pruning.
 * Yields {type: "dirlink"|"file"|"filelink", path}.
 */
function* walk(paths, links, extraDirs = []) {
  const root = { dirs: new Map(), files: [] };
  const linkByPath = new Map(links.map(l => [l.path, l.target]));
  const allPaths = [...paths, ...links.map(l => l.path)];
  const dirPrefixes = new Set(extraDirs);   // every folder in the archive, pruned ones included
  for (const p of allPaths) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) dirPrefixes.add(parts.slice(0, i).join("/"));
  }
  const node = (dirParts) => {
    let n = root;
    for (const d of dirParts) {
      if (!n.dirs.has(d)) n.dirs.set(d, { dirs: new Map(), files: [] });
      n = n.dirs.get(d);
    }
    return n;
  };
  for (const p of allPaths) {
    const parts = p.split("/");
    const parent = node(parts.slice(0, -1));
    const name = parts[parts.length - 1];
    if (linkByPath.has(p)) {
      const t = resolveLink(p, linkByPath.get(p));
      // os.walk lists a link to a folder among the folders, anything else among the files.
      if (t !== null && (t === "" || dirPrefixes.has(t))) { parent.dirs.set(name, { link: true }); continue; }
      parent.files.push({ name, link: true });
    } else parent.files.push({ name, link: false });
  }
  function* visit(n, prefix) {
    const keep = [];
    for (const d of sorted(n.dirs.keys())) {
      if (skippedDir(d)) continue;
      const child = n.dirs.get(d);
      if (child.link) { yield { type: "dirlink", path: prefix + d }; continue; }
      keep.push(d);
    }
    for (const f of [...n.files].sort((a, b) => cpCompare(a.name, b.name)))
      yield { type: f.link ? "filelink" : "file", path: prefix + f.name };
    for (const d of keep) yield* visit(n.dirs.get(d), prefix + d + "/");
  }
  yield* visit(root, "");
}

/**
 * The repo map v2 for files already in memory.
 * @param {Map<string, Uint8Array|null>} files  every regular file the acquisition listed; null = not read (secrets)
 * @param {{repoName: string, source?: string, ref?: string, commit?: string,
 *          links?: {path: string, target: string}[], dirs?: string[]}} opts
 *        dirs: every folder path in the archive (pruned ones too), to tell folder links from file links
 *
 * Key order: JS objects list integer-like keys ("1", "2024") first, whatever order they were added
 * in, so the key order of files, folders and modules can differ from Python's (SPEC.md "Allowed
 * differences"). Use moduleOrder(map) for the modules in Python's order.
 */
// __init__._MAIN: is_script regexes per language (W\b on main). re.M -> (?<![^\n]).
const M = "(?<![^\\n])";
const MAIN = new Map([
  ["rust", new RegExp(`${M}[ \\t]*(?:pub[ \\t]+)?(?:async[ \\t]+)?fn[ \\t]+main[ \\t]*\\(`, "u")],
  ["java", /\bstatic[ \t]+(?:final[ \t]+)?void[ \t]+main[ \t]*\(/u],
  ["groovy", /\bstatic[ \t]+(?:final[ \t]+)?void[ \t]+main[ \t]*\(/u],
  ["kotlin", new RegExp(`${M}[ \\t]*fun[ \\t]+main[ \\t]*\\(`, "u")],
  ["scala", /\bdef[ \t]+main[ \t]*\(|\bextends[ \t]+App\b|@main\b/u],
  ["csharp", /\bstatic[ \t]+(?:async[ \t]+)?(?:void|int|Task(?:<int>)?)[ \t]+Main[ \t]*\(/u],
  ["c", new RegExp(`${M}(?:int|void)[ \\t]+main[ \\t]*\\(`, "u")],
  ["cpp", new RegExp(`${M}(?:int|void|auto)[ \\t]+main[ \\t]*\\(`, "u")],
  ["objective-c", new RegExp(`${M}int[ \\t]+main[ \\t]*\\(`, "u")],
  ["swift", new RegExp(`${M}@main\\b`, "u")],
  ["dart", new RegExp(`${M}(?:void|Future<void>)[ \\t]+main[ \\t]*\\(`, "u")],
]);
const GO_PACKAGE_MAIN = new RegExp(`${M}package[ \\t]+main\\b`, "u");
const GO_FUNC_MAIN = new RegExp(`${M}func[ \\t]+main[ \\t]*\\(`, "u");
const RUST_SCRIPT_PATH = /(^|\/)src\/(main\.rs|bin\/)/u;

// Languages whose imports/facts the scanner extracts (tier 4: all of them).
const IMPORT_LANGS = new Set([
  "python", "javascript", "typescript", "vue", "svelte", "go", "rust", "java", "kotlin", "scala",
  "groovy", "c", "cpp", "objective-c", "csharp", "php", "ruby", "shell", "powershell", "agc-assembly",
  "assembly", "dart", "lua", "r", "julia", "elixir", "haskell", "swift", "terraform", "makefile",
]);

/**
 * Extract imports and other facts for a single file. Mirrors __init__.py's _extract() import portion.
 * Returns {imports, is_script, package, refs, go_declares, words, extra_roots, namespaces, declares}.
 */
function extractImports(lang, text, path) {
  const result = { imports: [], is_script: false, package: null, refs: new Set(), go_declares: new Set(),
    words: new Set(), extra_roots: [], namespaces: [], declares: [] };
  if (!text) return result;
  try {
    const lines = new Lines(text);
    if (lang === "python") {
      const pf = pythonFactsFull(text, path);
      result.imports = pf.imports || [];
      result.is_script = pf.is_script || false;
      result.extra_roots = pf.extra_roots || [];
      return result;
    }
    if (lang === "vue" || lang === "svelte") { result.imports = jsImports(text, text, lines, true); return result; }
    const prof = SYMBOL_PROFILES.get(lang);
    const masked = prof ? mask(text, prof) : text;
    if (lang === "javascript" || lang === "typescript") {
      result.imports = jsImports(text, masked, lines);
    } else if (lang === "go") {
      result.imports = goImports(text, masked, lines);
      const extra = goExtra(masked);
      result.package = extra.package; result.refs = extra.refs; result.go_declares = extra.go_declares;
    } else if (lang === "rust") {
      result.imports = rustImports(text, masked, lines);
    } else if (lang === "java" || lang === "kotlin" || lang === "scala" || lang === "groovy") {
      result.imports = jvmImports(lang, text, masked, lines);
      result.package = jvmPackage(masked);
      result.words = words(masked);
    } else if (lang === "c" || lang === "cpp" || lang === "objective-c") {
      result.imports = cImports(text, masked, lines);
    } else if (lang === "csharp") {
      result.imports = csImports(text, masked, lines);
      result.namespaces = csNamespaces(masked);
      result.words = words(masked);
    } else if (lang === "php") {
      result.imports = phpImports(text, masked, lines);
      result.package = phpNamespace(masked);
    } else if (lang === "ruby") {
      result.imports = rubyImports(text, masked, lines);
    } else if (lang === "shell") {
      result.imports = shellImports(text, masked, lines);
    } else if (lang === "powershell") {
      result.imports = powershellImports(text, masked, lines);
    } else if (lang === "agc-assembly") {
      result.imports = agcImports(text, lines); return result;   // is_script stays false
    } else if (lang === "assembly") {
      result.imports = asmImports(text, lines); return result;
    } else if (lang === "makefile") {
      result.imports = makeImports(text, lines); return result;
    } else if (lang === "dart") {
      result.imports = dartImports(text, masked, lines);
    } else if (lang === "lua") {
      result.imports = luaImports(text, masked, lines);
    } else if (lang === "r") {
      result.imports = rImports(text, masked, lines);
    } else if (lang === "julia") {
      result.imports = juliaImports(text, masked, lines);
    } else if (lang === "elixir") {
      result.imports = elixirImports(text, masked, lines);
      result.declares = elixirDeclares(masked);
    } else if (lang === "haskell") {
      result.imports = haskellImports(text, masked, lines);
      result.declares = haskellDeclares(masked);
    } else if (lang === "swift") {
      result.imports = swiftImports(text, masked, lines);
    } else if (lang === "terraform") {
      result.imports = terraformImports(text, masked, lines);
    }
    // is_script
    const shebang = text.startsWith("#!");
    const rx = MAIN.get(lang);
    result.is_script = !!((shebang && lang !== "python") || (rx && rx.test(masked)));
    if (lang === "go") result.is_script = GO_PACKAGE_MAIN.test(masked) && GO_FUNC_MAIN.test(masked);
    if (lang === "rust" && RUST_SCRIPT_PATH.test(path)) result.is_script = true;
  } catch {
    // A crafted file must not stop the scan
  }
  return result;
}

export async function scan(files, opts) {
  const out = dict(), skippedSecrets = [], skippedBinary = [], skippedLinks = [];
  const order = [];
  // texts[path] = string (for small config files the resolver needs)
  const texts = new Map();
  for (const item of walk([...files.keys()], opts.links || [], opts.dirs || [])) {
    if (item.type === "dirlink" || item.type === "filelink") {
      // Allowed difference (SPEC.md): Python follows a link to a file inside the repo; JS lists every link here.
      skippedLinks.push(item.path);
      continue;
    }
    if (isSecret(item.path)) { skippedSecrets.push(item.path); continue; }
    order.push(item.path);
  }
  const read = await Promise.all(order.map(p => (files.get(p) ? readFile(files.get(p)) : Promise.resolve(null))));
  // facts[path] = {imports, is_script, package, refs, go_declares, words, extra_roots}
  const facts = dict();
  order.forEach((rel, i) => {
    const got = read[i];
    if (got === "binary") { skippedBinary.push(rel); return; }
    if (got === null) return;
    let [lang, kind] = detect(rel);
    const { text, head, lines, sha, size } = got;
    if (lang === "text" && head && head.startsWith("#!")) lang = detectShebang(head.split("\n", 1)[0]) || lang;
    const name = basename(rel);
    const reason = skipReason(name, kind, lines, size, head || "");

    // langs.extract for one file: symbols and imports/facts (skipped for lock files and minified).
    const parse = text !== null && reason !== "lock file" && reason !== "minified";
    let fx = { imports: [], is_script: false, package: null, refs: new Set(), go_declares: new Set(),
      words: new Set(), extra_roots: [], namespaces: [], declares: [] };
    if (parse && IMPORT_LANGS.has(lang)) fx = extractImports(lang, text, rel);
    const symbols = parse && SYMBOL_LANGS.has(lang) ? extractSymbols(lang, text) : [];
    fx.symbols = symbols;             // the resolver reads facts[p].symbols (jvm, c#, php, go)
    facts[rel] = fx;

    // Store text for small config files the resolver needs.
    const needsText = name === "go.mod" || name === "package.json" || name === "tsconfig.json" ||
      name === "jsconfig.json" || name === "pnpm-workspace.yaml" || name === "lerna.json" ||
      name === "Cargo.toml" || name === "composer.json" || name === "pubspec.yaml" ||
      (name.startsWith("tsconfig") && name.endsWith(".json")) ||
      (name.startsWith("jsconfig") && name.endsWith(".json"));
    if (text !== null && needsText) texts.set(rel, text);

    out[rel] = {
      path: rel, language: lang, kind, explain: reason ? "skip" : (kind === "code" ? "full" : "summary"),
      skip_reason: reason, lines, sha, module: moduleOf(rel),
      folder: rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "",
      symbols,
      imports: [], imports_internal: [], unresolved: [], imported_by: [], is_script: fx.is_script || false, entry: false,
    };
  });

  // ---- imports resolution (tier 3: scan.py lines 254-278) ----
  // Build the resolver: scan.py's Resolver(files, facts, small_texts.get, hidden=skipped_secrets)
  const resolver = new Resolver(out, facts, (p) => texts.get(p) ?? null, skippedSecrets);

  // Resolve each file's imports and populate imports, imports_internal, unresolved
  // Also track _status on facts records for the import_audit
  const edgeSet = new Set();
  for (const [p, f] of Object.entries(out)) {
    const internal = [];
    for (const rec of (facts[p]?.imports || [])) {
      f.imports.push({ spec: rec.spec, line: rec.line });
      const { targets, reason } = resolver.resolve(p, rec);
      const validTargets = targets.filter(t => Object.hasOwn(out, t) && t !== p);
      if (validTargets.length || reason === null) {
        for (const t of validTargets) {
          if (!internal.includes(t)) internal.push(t);
        }
        rec._status = "resolved";
      } else {
        f.unresolved.push({ spec: rec.spec, line: rec.line, reason });
        rec._status = reason;
      }
    }
    f.imports_internal = sorted(internal);
    for (const t of internal) edgeSet.add(`${p}\0${t}`);
  }
  const edges = [...edgeSet].sort().map(e => { const [from, to] = e.split("\0"); return { from, to }; });
  for (const e of edges) {
    if (out[e.to]) out[e.to].imported_by.push(e.from);
  }
  for (const f of Object.values(out)) f.imported_by.sort((a, b) => cpCompare(a, b));

  // ---- entry points (scan.py lines 281-285) ----
  for (const [p, f] of Object.entries(out)) {
    f.entry = f.kind === "code" && f.language !== "text" &&
      (ENTRY_NAME_SET.has(basename(p)) || f.is_script || (f.language === "shell" && SCRIPT_DIR_SET.has(p.split("/")[0])));
  }
  const entryPoints = sorted(Object.keys(out).filter(p => out[p].entry));

  // ---- too many files to explain: same as before ----
  const full = Object.keys(out).filter(p => out[p].explain === "full")
    .sort((a, b) => (out[b].lines - out[a].lines) || cpCompare(a, b));
  for (const p of full.slice(MAX_FILES_EXPLAINED)) out[p].explain = "summary";

  const folders = buildFolders(out);
  const modules = await buildModules(out, folders, edges);
  const readme = sorted(Object.keys(out)).find(p => !p.includes("/") && basename(p).toLowerCase().startsWith("readme")) ?? null;
  return {
    version: VERSION,
    root_name: opts.repoName,
    files: out,
    folders,
    modules,
    edges,
    entry_points: entryPoints,
    readme,
    tree: treeText(out),
    skipped_secrets: skippedSecrets,
    skipped_binary: skippedBinary,
    skipped_links: skippedLinks,
    resolvers: resolver.resolvers,
    import_audit: auditFull(out, facts, modules),
    has_package_json: Object.hasOwn(out, "package.json"),
    source: opts.source ?? null,
    ref: opts.ref ?? null,
    commit: opts.commit ?? null,
  };
}

/** scan._folders */
function buildFolders(files) {
  const folders = dict();
  folders[""] = { path: "", parent: null, depth: 0, module: "(root)", files: [], subfolders: [], code_lines: 0 };
  for (const p of sorted(Object.keys(files))) {
    const parts = p.split("/");
    for (let depth = 1; depth < parts.length; depth++) {
      const d = parts.slice(0, depth).join("/");
      if (!Object.hasOwn(folders, d)) {
        const parent = parts.slice(0, depth - 1).join("/");
        folders[d] = { path: d, parent, depth, module: folderModule(d), files: [], subfolders: [], code_lines: 0 };
        folders[parent].subfolders.push(d);
      }
    }
    const folder = parts.slice(0, -1).join("/");
    folders[folder].files.push(p);
    if (files[p].kind === "code") {
      for (let d = folder; ; d = folders[d].parent) {
        folders[d].code_lines += files[p].lines;
        if (d === "") break;
      }
    }
  }
  return folders;
}

const rank = (files, p) => [-files[p].imported_by.length, p];
const byRank = (files) => (a, b) => {
  const [x, y] = [rank(files, a), rank(files, b)];
  return (x[0] - y[0]) || cpCompare(x[1], y[1]);
};

/** scan.tour_order */
export function tourOrder(files, members) {
  const core = members.filter(p => (files[p].kind === "code" || files[p].kind === "notebook") && files[p].explain !== "skip");
  const coreSet = new Set(core);
  const importedInside = new Set();
  for (const p of core) for (const t of files[p].imports_internal) if (coreSet.has(t) && t !== p) importedInside.add(t);
  const entries = core.filter(p => files[p].entry).sort(byRank(files));
  const roots = core.filter(p => !importedInside.has(p) && !files[p].entry).sort(byRank(files));
  const order = [], seen = new Set(), queue = [];
  for (const p of [...entries, ...roots]) if (!seen.has(p)) { seen.add(p); order.push(p); queue.push(p); }
  while (queue.length) {
    const p = queue.shift();
    const next = files[p].imports_internal.filter(t => coreSet.has(t) && !seen.has(t)).sort(byRank(files));
    for (const t of next) { seen.add(t); order.push(t); queue.push(t); }
  }
  order.push(...sorted(core.filter(p => !seen.has(p))));
  order.push(...sorted(members.filter(p => !coreSet.has(p) && files[p].explain !== "skip")));
  order.push(...sorted(members.filter(p => !coreSet.has(p) && files[p].explain === "skip")));
  return order;
}

/** scan._modules */
async function buildModules(files, folders, edges) {
  const modules = dict();
  for (const [p, f] of Object.entries(files)) {
    const m = (modules[f.module] ??= { id: f.module, files: [], code_lines: 0, depends_on: new Set(), used_by: new Set() });
    m.files.push(p);
    if (f.kind === "code") m.code_lines += f.lines;
  }
  for (const e of edges) {
    const a = files[e.from].module, b = files[e.to].module;
    if (a !== b) { modules[a].depends_on.add(b); modules[b].used_by.add(a); }
  }
  const enc = new TextEncoder();
  for (const [mid, m] of Object.entries(modules)) {
    m.files = sorted(m.files);
    m.depends_on = sorted(m.depends_on);
    m.used_by = sorted(m.used_by);
    m.sha = (await sha1hex(enc.encode(m.files.map(p => files[p].sha).join("")))).slice(0, 12);
    m.folders = sorted(Object.keys(folders).filter(d => folders[d].module === mid));
    m.entry_files = sorted(m.files.filter(p => files[p].entry));
    m.isolated = !m.depends_on.length && !m.used_by.length;
    m.tour_order = tourOrder(files, m.files);
  }
  const ids = Object.keys(modules).sort((a, b) => (modules[b].code_lines - modules[a].code_lines) || cpCompare(a, b));
  const outModules = dict();
  for (const id of ids) outModules[id] = modules[id];
  return outModules;
}

/** scan._audit: per-module import statistics, mirroring scan.py's _audit(). */
function auditFull(files, facts, modules) {
  const out = dict();
  for (const [mid, m] of Object.entries(modules)) {
    const a = { resolved: 0, external: 0, system: 0, unresolved: 0, dynamic: 0, unresolved_examples: [] };
    for (const p of m.files) {
      for (const rec of (facts[p]?.imports || [])) {
        const st = rec._status || "unresolved";
        if (st === "resolved") a.resolved++;
        else if (st === "external") a.external++;
        else if (st === "system") a.system++;
        else if (st === "unresolved") {
          a.unresolved++;
          if (a.unresolved_examples.length < 20) {
            const ex = `${p}:${rec.line} ${rec.spec}`;
            if (!a.unresolved_examples.includes(ex)) a.unresolved_examples.push(ex);
          }
        } else if (st === "dynamic") a.dynamic++;
      }
    }
    out[mid] = a;
  }
  return out;
}

/** scan.tree_text */
export function treeText(files, maxLines = 300) {
  let lines = [];
  const seen = new Set();
  for (const p of sorted(Object.keys(files))) {
    const parts = p.split("/");
    for (let depth = 0; depth < parts.length - 1; depth++) {
      const d = parts.slice(0, depth + 1).join("/");
      if (!seen.has(d)) { seen.add(d); lines.push("  ".repeat(depth) + parts[depth] + "/"); }
    }
    lines.push("  ".repeat(parts.length - 1) + parts[parts.length - 1]);
  }
  if (lines.length > maxLines) lines = [...lines.slice(0, maxLines), `... ${lines.length - maxLines} more entries`];
  return lines.join("\n");
}

/** The modules in Python's order (largest code_lines first, then id), whatever the object's key order. */
export function moduleOrder(map) {
  return Object.keys(map.modules).sort((a, b) => (map.modules[b].code_lines - map.modules[a].code_lines) || cpCompare(a, b));
}
