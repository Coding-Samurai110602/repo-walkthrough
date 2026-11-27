// Port of walkthrough/langs/resolve.py.
// Resolver class: constructor takes (files, facts, readFile) where readFile(path) -> string|null.
// Implements setup() and resolve(path, record) -> {targets: string[], reason: string|null} for
// four languages: Python, JS/TS, Go, Java. No network.
//
// resolve.py's _norm, _dir, _join: port of posixpath operations.
// All resolver-state building happens in setup() / _setup*() methods called from the constructor.
// No regex patterns need to be audited here: they're simple and bounded.

import { fnmatch } from "./fnmatch.js";
import { cpCompare } from "./text.js";

/** Python's sorted() on strings (code-point order). */
const cpSorted = (arr) => [...arr].sort(cpCompare);

// resolve.py NODE_BUILTINS
const NODE_BUILTINS = new Set([
  "assert", "async_hooks", "buffer", "child_process", "cluster", "console", "constants", "crypto",
  "dgram", "diagnostics_channel", "dns", "domain", "events", "fs", "fs/promises", "http", "http2",
  "https", "inspector", "module", "net", "os", "path", "path/posix", "path/win32", "perf_hooks",
  "process", "punycode", "querystring", "readline", "repl", "stream", "stream/promises",
  "string_decoder", "sys", "timers", "tls", "trace_events", "tty", "url", "util", "v8", "vm",
  "wasi", "worker_threads", "zlib", "test",
]);

// resolve.py JS_EXTS
const JS_EXTS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".d.ts", ".vue", ".svelte", ".json"];
// resolve.py JS_INDEX
const JS_INDEX = ["/index.ts", "/index.tsx", "/index.js", "/index.jsx", "/index.mjs", "/index.cjs", "/index.vue", "/index.svelte"];

// resolve.py JVM_SYSTEM
const JVM_SYSTEM = ["java.", "javax.", "jdk.", "sun.", "com.sun.", "kotlin.", "scala.", "groovy.", "jakarta.annotation."];
// resolve.py C_INCLUDE_DIR_NAMES
const C_INCLUDE_DIR_NAMES = new Set(["include", "inc", "includes", "src", "source", "lib", "public", "api", "headers"]);
// resolve.py CS_SYSTEM
const CS_SYSTEM = ["System", "Microsoft", "Windows", "Mono"];
// resolve.py RUST_SYSTEM
const RUST_SYSTEM = new Set(["std", "core", "alloc", "proc_macro", "test"]);
// posixpath.commonprefix: longest common string prefix (character-wise).
function commonPrefix(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.slice(0, i);
}

// Python standard library modules (approximation; we use a known set for the browser environment)
// resolve.py PY_STDLIB: set(getattr(sys, "stdlib_module_names", ())) | {"__future__"}
// We port the same set that Python 3.12 sys.stdlib_module_names provides.
const PY_STDLIB = new Set([
  "__future__", "_thread", "abc", "aifc", "argparse", "array", "ast", "asynchat", "asyncio",
  "asyncore", "atexit", "audioop", "base64", "bdb", "binascii", "binhex", "bisect", "builtins",
  "bz2", "calendar", "cgi", "cgitb", "chunk", "cmath", "cmd", "code", "codecs", "codeop",
  "colorsys", "compileall", "concurrent", "configparser", "contextlib", "contextvars", "copy",
  "copyreg", "cProfile", "csv", "ctypes", "curses", "dataclasses", "datetime", "dbm", "decimal",
  "difflib", "dis", "doctest", "email", "encodings", "enum", "errno", "faulthandler", "fcntl",
  "filecmp", "fileinput", "fnmatch", "fractions", "ftplib", "functools", "gc", "getopt", "getpass",
  "gettext", "glob", "graphlib", "grp", "gzip", "hashlib", "heapq", "hmac", "html", "http", "idlelib",
  "imaplib", "imghdr", "imp", "importlib", "inspect", "io", "ipaddress", "itertools", "json",
  "keyword", "lib2to3", "linecache", "locale", "logging", "lzma", "mailbox", "mailcap", "marshal",
  "math", "mimetypes", "mmap", "modulefinder", "multiprocessing", "netrc", "nis", "nntplib",
  "numbers", "operator", "optparse", "os", "ossaudiodev", "pathlib", "pdb", "pickle", "pickletools",
  "pipes", "pkgutil", "platform", "plistlib", "poplib", "posix", "posixpath", "pprint", "profile",
  "pstats", "pty", "pwd", "py_compile", "pyclbr", "pydoc", "queue", "quopri", "random", "re",
  "readline", "reprlib", "resource", "rlcompleter", "runpy", "sched", "secrets", "select",
  "selectors", "shelve", "shlex", "shutil", "signal", "site", "smtpd", "smtplib", "sndhdr",
  "socket", "socketserver", "spwd", "sqlite3", "sre_compile", "sre_constants", "sre_parse",
  "ssl", "stat", "statistics", "string", "stringprep", "struct", "subprocess", "sunau", "symtable",
  "sys", "sysconfig", "syslog", "tabnanny", "tarfile", "telnetlib", "tempfile", "termios", "test",
  "textwrap", "threading", "time", "timeit", "tkinter", "token", "tokenize", "tomllib", "trace",
  "traceback", "tracemalloc", "tty", "turtle", "turtledemo", "types", "typing", "unicodedata",
  "unittest", "urllib", "uu", "uuid", "venv", "warnings", "wave", "weakref", "webbrowser",
  "winreg", "winsound", "wsgiref", "xdrlib", "xml", "xmlrpc", "zipapp", "zipfile", "zipimport",
  "zlib", "zoneinfo", "_abc", "_collections_abc", "_io", "_weakref",
  // commonly confused: these are stdlib
  "collections", "collections.abc",
  // Windows/platform-specific stdlib modules
  "msvcrt", "winreg", "winsound", "msilib", "nt", "posix", "posixpath", "ntpath",
  // Other stdlib modules that may be missed
  "antigravity", "crypt", "pipes", "distutils", "lib2to3",
]);

// resolve.py _norm
function norm(p) {
  // Normalise a repo-relative path; null if it leaves the repo.
  p = p.replace(/\\/g, "/");
  // posixpath.normpath equivalent
  const parts = p.split("/");
  const out = [];
  for (const seg of parts) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length) out.pop();
      else return null; // above repo root
    } else {
      out.push(seg);
    }
  }
  const result = out.join("/");
  if (result.startsWith("/")) return null;
  return result; // may be "" for root
}

// resolve.py _dir
function dir(p) {
  const idx = p.lastIndexOf("/");
  return idx < 0 ? "" : p.slice(0, idx);
}

// resolve.py _join
function join(...parts) {
  const filtered = parts.filter(p => p !== "");
  if (!filtered.length) return norm("");
  return norm(filtered.join("/"));
}

// resolve.py strip_jsonc
function stripJsonc(text) {
  const out = [];
  let i = 0, n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') {
        j += text[j] === "\\" ? 2 : 1;
      }
      out.push(text.slice(i, j + 1));
      i = j + 1;
    } else if (text.startsWith("//", i)) {
      const j = text.indexOf("\n", i);
      i = j < 0 ? n : j;
    } else if (text.startsWith("/*", i)) {
      const j = text.indexOf("*/", i + 2);
      i = j < 0 ? n : j + 2;
    } else {
      out.push(c);
      i++;
    }
  }
  return out.join("").replace(/,(\s*[}\]])/g, "$1");
}

// resolve.py _load_json
function loadJson(text, jsonc = false) {
  if (text === null || text === undefined) return null;
  try {
    return JSON.parse(jsonc ? stripJsonc(text) : text);
  } catch {
    if (!jsonc) return loadJson(text, true);
    return null;
  }
}

/**
 * Port of resolve.py Resolver class.
 * Constructor takes (files, facts, readFile) where:
 *   files: { path: {language, ...} }
 *   facts: { path: {imports, symbols, package, refs, go_declares, ...} }
 *   readFile: (path) -> string | null  (reads small config files from in-memory map)
 */
export class Resolver {
  constructor(files, facts, readFile, hidden = []) {
    this.files = files;
    this.hidden = new Set(hidden);
    this.facts = facts;
    this.read = readFile;
    this.paths = new Set(Object.keys(files));
    this.dirs = new Set([""]);
    this.byDir = Object.create(null);
    for (const p of Object.keys(files)) {
      const d = dir(p);
      if (!this.byDir[d]) this.byDir[d] = [];
      this.byDir[d].push(p);
      let cur = d;
      while (cur && !this.dirs.has(cur)) {
        this.dirs.add(cur);
        cur = dir(cur);
      }
    }
    this.langs = Object.create(null);
    for (const [p, f] of Object.entries(files)) {
      if (!this.langs[f.language]) this.langs[f.language] = [];
      this.langs[f.language].push(p);
    }
    this.resolvers = [];
    this._cache = new Map();
    this._setup();
  }

  // ---- setup ----
  _setup() {
    const L = this.langs;
    if (L.python || L.notebook) this._setupPython();
    if (L.javascript || L.typescript || L.vue || L.svelte) this._setupJs();
    if (L.go) this._setupGo();
    if (L.rust) this._setupRust();
    if (L.java || L.kotlin || L.scala || L.groovy) this._setupJvm();
    if (L.c || L.cpp || L["objective-c"] || L.assembly) this._setupC();
    if (L.csharp) this._setupCs();
    if (L.php) this._setupPhp();
    if (L.dart) this._setupDart();
    if (L.elixir || L.haskell) {
      this._declared = Object.create(null);
      for (const p of [...(L.elixir || []), ...(L.haskell || [])]) {
        for (const name of (this.facts[p]?.declares || [])) {
          (this._declared[name] ??= []).push(p);
        }
      }
    }
  }

  _setupPython() {
    // resolve.py Resolver._setup_python
    this.pyDirs = new Set();
    for (const p of (this.langs.python || [])) {
      let d = dir(p);
      while (d && !this.pyDirs.has(d)) {
        this.pyDirs.add(d);
        d = dir(d);
      }
    }
    const roots = ["", "src", "lib"];
    this.pyBaseRoots = roots.filter(r => r === "" || this.dirs.has(r));
    const proj = [];
    for (const p of this.paths) {
      const name = p.split("/").pop();
      if (name === "pyproject.toml" || name === "setup.py" || name === "setup.cfg") {
        const d = dir(p);
        for (const r of [d, join(d, "src")]) {
          if (r !== null && this.dirs.has(r) && !this.pyBaseRoots.includes(r) && !proj.includes(r)) {
            proj.push(r);
          }
        }
      }
    }
    this.pyProjectRoots = proj.sort();
    if (this.pyBaseRoots.filter(r => r).length || proj.length) {
      this.resolvers.push("python roots: " + ["(repo root)", ...this.pyBaseRoots.filter(r => r), ...proj].join(", "));
    }
  }

  _setupJs() {
    // resolve.py Resolver._setup_js
    this._tsconfigCache = new Map();
    this.workspaces = {};
    const rootPkgText = this.paths.has("package.json") ? this.read("package.json") : null;
    const rootPkg = loadJson(rootPkgText);
    let globs = [];
    if (rootPkg && typeof rootPkg === "object") {
      let ws = rootPkg.workspaces;
      if (ws && typeof ws === "object" && !Array.isArray(ws)) ws = ws.packages;
      if (Array.isArray(ws)) globs.push(...ws.filter(g => typeof g === "string"));
    }
    if (this.paths.has("pnpm-workspace.yaml")) {
      const text = this.read("pnpm-workspace.yaml") || "";
      const found = [...text.matchAll(/^[ \t]*-[ \t]*['"]?([^'"\n#]{1,200}?)['"]?[ \t]*$/gm)];
      globs.push(...found.map(m => m[1]));
    }
    if (this.paths.has("lerna.json")) {
      const lj = loadJson(this.read("lerna.json"));
      if (lj && typeof lj === "object" && Array.isArray(lj.packages)) {
        globs.push(...lj.packages.filter(g => typeof g === "string"));
      }
    }
    globs = globs.map(g => g.replace(/\/$/, "")).filter(g => !g.startsWith("!"));
    if (globs.length) {
      for (const p of this.paths) {
        if (!p.endsWith("/package.json")) continue;
        const d = dir(p);
        if (globs.some(g => fnmatch(d, g) || fnmatch(d, g.replace("/**", "/*")))) {
          const pj = loadJson(this.read(p));
          if (pj && typeof pj === "object" && typeof pj.name === "string") {
            this.workspaces[pj.name] = [d, pj];
          }
        }
      }
      if (Object.keys(this.workspaces).length) {
        this.resolvers.push(`package.json workspaces: ${Object.keys(this.workspaces).length} packages (` +
          Object.keys(this.workspaces).sort().slice(0, 8).join(", ") + ")");
      }
    }
    const seen = new Set();
    for (const p of [...this.paths].sort()) {
      const name = p.split("/").pop();
      if (name === "tsconfig.json" || name === "jsconfig.json") {
        const cfg = this._tsconfig(p);
        if (cfg && cfg[1] && Object.keys(cfg[1]).length) {
          const keys = Object.keys(cfg[1]).sort().slice(0, 6).join(", ");
          if (!seen.has(keys)) seen.add(keys);
          this.resolvers.push(`${name} paths: ${keys} (${p})`);
        } else if (cfg && cfg[0] !== null && cfg[0] !== undefined) {
          this.resolvers.push(`${name} baseUrl: ${cfg[0] || "."} (${p})`);
        }
      }
    }
  }

  _tsconfig(p, depth = 0) {
    // resolve.py Resolver._tsconfig
    if (this._tsconfigCache.has(p)) return this._tsconfigCache.get(p);
    this._tsconfigCache.set(p, null);
    const data = loadJson(this.read(p), true);
    if (!data || typeof data !== "object") return null;
    let base = null, paths = {}, pbase = dir(p);
    const ext = data.extends;
    if (typeof ext === "string" && ext.startsWith(".") && depth < 5) {
      const ep = join(dir(p), ext.endsWith(".json") ? ext : ext + ".json");
      if (ep !== null && this.paths.has(ep)) {
        const parent = this._tsconfig(ep, depth + 1);
        if (parent) [base, paths, pbase] = parent;
      }
    }
    const co = data.compilerOptions;
    if (co && typeof co === "object") {
      if (typeof co.baseUrl === "string") {
        base = join(dir(p), co.baseUrl);
        pbase = base;
      }
      if (co.paths && typeof co.paths === "object") {
        paths = {};
        for (const [k, v] of Object.entries(co.paths)) {
          if (typeof k === "string" && Array.isArray(v)) {
            paths[k] = v.filter(t => typeof t === "string");
          }
        }
        pbase = base !== null && base !== undefined ? base : dir(p);
      }
    }
    const result = [base, paths, pbase];
    this._tsconfigCache.set(p, result);
    return result;
  }

  _tsconfigFor(importer) {
    // resolve.py Resolver._tsconfig_for
    let d = dir(importer);
    while (true) {
      for (const name of ["tsconfig.json", "jsconfig.json"]) {
        const c = join(d, name);
        if (c !== null && this.paths.has(c)) return this._tsconfig(c);
      }
      if (!d) return null;
      d = dir(d);
    }
  }

  _setupGo() {
    // resolve.py Resolver._setup_go
    this.goMods = [];
    for (const p of [...this.paths].sort()) {
      if (p.split("/").pop() !== "go.mod") continue;
      const text = this.read(p) || "";
      const m = text.match(/^module\s+(\S{1,500})/m);
      if (m) {
        const modName = m[1].replace(/^"|"$/g, "");
        this.goMods.push([modName, dir(p)]);
        this.resolvers.push(`go.mod: ${m[1]}` + (dir(p) ? ` (${dir(p)})` : ""));
      }
      // go.mod replace directives
      for (const rm of text.matchAll(/^[ \t]*(?:replace[ \t]+)?(\S{1,500})(?:[ \t]+v\S{0,100})?[ \t]+=>[ \t]+(\.{1,2}\/\S{0,500})/gm)) {
        const local = join(dir(p), rm[2]);
        if (local !== null && this.dirs.has(local)) {
          this.goMods.push([rm[1], local]);
          this.resolvers.push(`go.mod replace: ${rm[1]} => ${local}`);
        }
      }
    }
    // sort by module path length descending (longest first for prefix matching)
    this.goMods.sort((a, b) => b[0].length - a[0].length);
    this.goDecl = new Map(); // path -> set of declared names
  }

  _goDeclares(p) {
    // resolve.py Resolver._go_declares
    if (!this.goDecl.has(p)) {
      const factsGoDecl = this.facts[p]?.go_declares || new Set();
      const symbolNames = new Set((this.facts[p]?.symbols || [])
        .filter(s => s.parent === null || s.parent === undefined)
        .map(s => s.name));
      this.goDecl.set(p, new Set([...factsGoDecl, ...symbolNames]));
    }
    return this.goDecl.get(p);
  }

  _setupJvm() {
    // resolve.py Resolver._setup_jvm
    this.jvmFqn = {}; // fqn -> [path]
    this.jvmPkg = {}; // package -> [path]
    for (const lang of ["java", "kotlin", "scala", "groovy"]) {
      for (const p of (this.langs[lang] || [])) {
        const fx = this.facts[p] || {};
        const pkg = fx.package || null;
        const stem = p.split("/").pop().replace(/\.[^.]+$/, "");
        const names = new Set([stem, ...(fx.symbols || []).filter(s => !s.parent).map(s => s.name)]);
        if (!this.jvmPkg[pkg || ""]) this.jvmPkg[pkg || ""] = [];
        this.jvmPkg[pkg || ""].push(p);
        for (const n of names) {
          const fqn = pkg ? `${pkg}.${n}` : n;
          if (!this.jvmFqn[fqn]) this.jvmFqn[fqn] = [];
          this.jvmFqn[fqn].push(p);
        }
      }
    }
    const pk = Object.keys(this.jvmPkg).filter(k => k);
    if (pk.length) {
      this.resolvers.push(`jvm packages: ${pk.length} (` + cpSorted(pk).slice(0, 5).join(", ") + ")");
    }
  }

  _setupRust() {
    // resolve.py Resolver._setup_rust
    this.crates = {};             // crate name -> lib root file
    this.rustMod = {};            // file -> [crate key, module path array]
    this.rustMap = {};            // crate key -> {module path key -> file}
    this.rustCrateOfRoot = {};
    const roots = [];
    const pathKey = (arr) => arr.join("\0");
    for (const p of cpSorted([...this.paths])) {
      if (p.split("/").pop() !== "Cargo.toml") continue;
      const d = dir(p);
      const text = this.read(p) || "";
      let name = null;
      const sec = /^\[package\]([\s\S]{0,20000}?)(?=^\[|$(?![\s\S]))/m.exec(text);
      if (sec) {
        const nm = /^[ \t]*name[ \t]*=[ \t]*"([^"\n]{1,200})"/m.exec(sec[1]);
        name = nm ? nm[1].replace(/-/g, "_") : null;
      }
      let lib = join(d, "src/lib.rs");
      const ls = /^\[lib\]([\s\S]{0,5000}?)(?=^\[|$(?![\s\S]))/m.exec(text);
      if (ls) {
        const lp = /^[ \t]*path[ \t]*=[ \t]*"([^"\n]{1,300})"/m.exec(ls[1]);
        const ln = /^[ \t]*name[ \t]*=[ \t]*"([^"\n]{1,200})"/m.exec(ls[1]);
        if (lp) lib = join(d, lp[1]);
        if (ln) name = ln[1].replace(/-/g, "_");
      }
      const key = name || d || "(root)";
      if (lib !== null && this.paths.has(lib)) {
        roots.push([key, lib]);
        if (name) this.crates[name] = lib;
      }
      for (const c of ["src/main.rs", "build.rs"]) {
        const cp = join(d, c);
        if (cp !== null && this.paths.has(cp)) roots.push([key + ":" + c, cp]);
      }
      for (const bp of [...text.matchAll(/^[ \t]*path[ \t]*=[ \t]*"([^"\n]{1,300}\.rs)"/gm)].map(x => x[1])) {
        const cp = join(d, bp);
        if (cp !== null && this.paths.has(cp) && cp !== lib) roots.push([key + ":" + bp, cp]);
      }
      for (const sub of ["src/bin", "tests", "examples", "benches"]) {
        const sd = join(d, sub);
        for (const f of (this.byDir[sd] || [])) if (f.endsWith(".rs")) roots.push([key + ":" + f, f]);
        for (const dd of this.dirs) {
          const mainp = join(dd, "main.rs");
          if (dir(dd) === sd && mainp !== null && this.paths.has(mainp)) roots.push([key + ":" + dd, mainp]);
        }
      }
    }
    // the module tree, from each crate root through `mod x;`
    for (const [key, root] of roots) {
      if (Object.hasOwn(this.rustMod, root)) continue;
      const crateKey = key.split(":")[0];
      this.rustCrateOfRoot[root] = crateKey;
      const mp = (this.rustMap[key] ??= {});
      mp[pathKey([])] = root;
      this.rustMod[root] = [key, []];
      const queue = [[root, []]];
      while (queue.length) {
        const [f, path] = queue.pop();
        for (const rec of (this.facts[f]?.imports || [])) {
          if (rec.type !== "mod") continue;
          const child = this._rustModFile(f, rec, path.length === 0);
          if (child && !Object.hasOwn(this.rustMod, child)) {
            const cp = [...path, rec.name];
            this.rustMod[child] = [key, cp];
            mp[pathKey(cp)] = child;
            queue.push([child, cp]);
          }
        }
      }
    }
    if (Object.keys(this.crates).length)
      this.resolvers.push("cargo crates: " + cpSorted(Object.keys(this.crates)).slice(0, 12).join(", "));
  }

  _rustModFile(f, rec, isRoot = false) {
    // resolve.py Resolver._rust_mod_file
    if (rec.path_attr) {
      const c = join(dir(f), rec.path_attr);
      return c !== null && this.paths.has(c) ? c : null;
    }
    const name = f.split("/").pop();
    let moddir;
    if (isRoot || name === "mod.rs" || name === "lib.rs" || name === "main.rs") moddir = dir(f);
    else moddir = join(dir(f), name.slice(0, -3));
    if (rec.inline && rec.inline.length) moddir = join(moddir, ...rec.inline);
    for (const c of [join(moddir, rec.name + ".rs"), join(moddir, rec.name, "mod.rs")]) {
      if (c !== null && this.paths.has(c)) return c;
    }
    return null;
  }

  _setupC() {
    // resolve.py Resolver._setup_c
    const inc = cpSorted([...this.dirs].filter(d => d && C_INCLUDE_DIR_NAMES.has(d.split("/").pop().toLowerCase())));
    this.cIncludeDirs = inc;
    if (inc.length)
      this.resolvers.push("c include folders: " + inc.slice(0, 10).join(", ") + (inc.length > 10 ? " ..." : ""));
  }

  _setupCs() {
    // resolve.py Resolver._setup_cs
    this.csNs = {};
    this.csTypes = {};
    for (const p of (this.langs.csharp || [])) {
      const fx = this.facts[p] || {};
      for (const ns of (fx.namespaces || [])) {
        (this.csNs[ns] ??= []).push(p);
        for (const s of (fx.symbols || [])) {
          if (["class", "struct", "interface", "enum"].includes(s.kind))
            (this.csTypes[`${ns}.${s.name}`] ??= []).push(p);
        }
      }
    }
    const nk = Object.keys(this.csNs);
    if (nk.length)
      this.resolvers.push(`c# namespaces: ${nk.length} (` + cpSorted(nk).slice(0, 5).join(", ") + ")");
  }

  _setupPhp() {
    // resolve.py Resolver._setup_php
    this.psr4 = [];
    for (const p of cpSorted([...this.paths])) {
      if (p.split("/").pop() !== "composer.json") continue;
      const data = loadJson(this.read(p));
      if (!data || typeof data !== "object") continue;
      for (const sec of ["autoload", "autoload-dev"]) {
        const a = data[sec];
        const map = a && typeof a === "object" ? a["psr-4"] : null;
        if (!map || typeof map !== "object") continue;
        for (const [prefix, dirs] of Object.entries(map)) {
          for (const d of (Array.isArray(dirs) ? dirs : [dirs])) {
            if (typeof d === "string") {
              const dd = join(dir(p), d);
              if (dd !== null) {
                this.psr4.push([prefix.replace(/^\\+|\\+$/g, ""), dd]);
                this.resolvers.push(`composer psr-4: ${prefix} => ${dd || "."}`);
              }
            }
          }
        }
      }
    }
    this.psr4.sort((a, b) => b[0].length - a[0].length);
    this.phpClasses = {};
    for (const p of (this.langs.php || [])) {
      const ns = this.facts[p]?.package || "";
      for (const s of (this.facts[p]?.symbols || [])) {
        if (["class", "interface", "trait", "enum"].includes(s.kind) && !s.parent) {
          const key = (ns + "\\" + s.name).replace(/^\\+|\\+$/g, "");
          (this.phpClasses[key] ??= []).push(p);
        }
      }
    }
  }

  _setupDart() {
    // resolve.py Resolver._setup_dart
    this.dartPkgs = {};
    for (const p of this.paths) {
      if (p.split("/").pop() === "pubspec.yaml") {
        const m = /^name:\s*(\S{1,200})/m.exec(this.read(p) || "");
        if (m) this.dartPkgs[m[1]] = join(dir(p), "lib");
      }
    }
    if (Object.keys(this.dartPkgs).length)
      this.resolvers.push("pubspec packages: " + cpSorted(Object.keys(this.dartPkgs)).join(", "));
  }

  // ---- resolve ----

  /**
   * resolve.py Resolver.resolve — public entry point.
   * Returns {targets: string[], reason: string|null}
   */
  resolve(path, rec) {
    try {
      const [targets, reason] = this._resolve(path, rec);
      return { targets, reason };
    } catch {
      return { targets: [], reason: "unresolved" };
    }
  }

  _resolve(path, rec) {
    const type = rec.type;
    if (type === "dynamic") return [[], "dynamic"];
    const lang = this.files[path]?.language;
    if (!lang) return [[], "unresolved"];
    if (lang === "python" || lang === "notebook") return this._py(path, rec);
    if (lang === "javascript" || lang === "typescript" || lang === "vue" || lang === "svelte")
      return this._js(path, rec.spec);
    if (lang === "go") return this._go(path, rec);
    if (lang === "rust") return this._rust(path, rec);
    if (lang === "java" || lang === "kotlin" || lang === "scala" || lang === "groovy")
      return this._jvm(path, rec);
    if (lang === "c" || lang === "cpp" || lang === "objective-c") {
      if (type === "module-name") return [[], "system"];
      return this._c(path, rec.spec, rec.quoted ?? true);
    }
    if (lang === "csharp") return this._cs(path, rec);
    if (lang === "php") return this._php(path, rec);
    if (lang === "ruby") return this._ruby(path, rec);
    if (lang === "shell") return this._shell(path, rec);
    if (lang === "powershell") return this._powershell(path, rec);
    if (lang === "agc-assembly" || lang === "assembly")
      return this._relativeFile(path, rec.spec, [""], true, null, lang === "assembly");
    if (lang === "dart") return this._dart(path, rec.spec);
    if (lang === "julia") {
      if (type === "path") return this._relativeFile(path, rec.spec);
      return [[], "external"];
    }
    if (lang === "elixir" || lang === "haskell") {
      const declared = (this._declared && this._declared[rec.spec]) || [];
      const hits = declared.filter(p => p !== path);
      if (hits.length) return [cpSorted([...new Set(hits)]), null];
      if (declared.length) return [[], null];   // the module refers to itself
      const first = rec.spec.split(".")[0];
      if (this._declared && Object.keys(this._declared).some(n => n.split(".")[0] === first)) return [[], "unresolved"];
      return [[], "external"];
    }
    if (lang === "terraform") {
      const spec = rec.spec;
      if (spec.startsWith("./") || spec.startsWith("../")) {
        const d = join(dir(path), spec);
        const hits = d !== null ? (this.byDir[d] || []).filter(p => p.endsWith(".tf")) : [];
        return hits.length ? [cpSorted(hits), null] : [[], "unresolved"];
      }
      return [[], "external"];
    }
    if (lang === "makefile") return this._relativeFile(path, rec.spec);
    // other languages: return external for bare names, unresolved for relative
    const spec = rec.spec;
    if (spec && (spec.startsWith("./") || spec.startsWith("../"))) return [[], "unresolved"];
    return [[], "external"];
  }

  // ---- Python ----

  _pyModule(dotted, importer, extra) {
    // resolve.py Resolver._py_module
    const key = `py|${dotted}|${dir(importer)}|${extra.join(",")}`;
    if (this._cache.has(key)) return this._cache.get(key);
    const rel = dotted.replace(/\./g, "/");
    const here = dir(importer);
    const roots = [...this.pyBaseRoots];
    for (const r of [here, ...extra]) {
      if (!roots.includes(r)) roots.push(r);
    }
    let d = here;
    while (d) {
      d = dir(d);
      if (!roots.includes(d)) roots.push(d);
    }
    for (const r of this.pyProjectRoots) {
      if (!roots.includes(r)) roots.push(r);
    }
    let ns = null, result = null;
    for (const r of roots) {
      const stem = r === "" ? rel : join(r, rel);
      if (stem === null) continue;
      for (const c of [stem + ".py", stem + "/__init__.py", stem + ".pyi"]) {
        if (this.paths.has(c)) { result = c; break; }
        if (this.hidden.has(c) && !ns) ns = "hidden";
      }
      if (result) break;
      if (!ns && this.pyDirs.has(stem)) ns = "namespace";
    }
    const val = result || ns || null;
    this._cache.set(key, val);
    return val;
  }

  _pyRelative(spec, importer) {
    // resolve.py Resolver._py_relative
    const level = spec.length - spec.replace(/^\.+/, "").length;
    let base = dir(importer);
    for (let i = 0; i < level - 1; i++) {
      if (!base) return [null, null];
      base = dir(base);
    }
    const rest = spec.replace(/^\.+/, "").replace(/\./g, "/");
    const stem = rest ? (base === "" ? rest : join(base, rest)) : base;
    if (stem === null) return [null, null];
    for (const c of [stem + ".py", stem + "/__init__.py"]) {
      if (this.paths.has(c)) return [c, stem];
    }
    return [(this.pyDirs.has(stem) ? "namespace" : null), stem];
  }

  _py(path, rec) {
    // resolve.py Resolver._py
    const spec = rec.spec, type = rec.type;
    if (type === "path") {
      const p = norm(spec);
      return p !== null && this.paths.has(p) ? [[p], null] : [[], "unresolved"];
    }
    const extra = this.facts[path]?.extra_roots || [];
    const targets = [];
    if (spec && spec.startsWith(".")) {
      const [base, _stem] = this._pyRelative(spec, path);
      if (type === "from") {
        for (const n of (rec.names || [])) {
          const sub = spec.endsWith(".") ? spec + n : spec + "." + n;
          const [t] = this._pyRelative(sub, path);
          if (t && t !== "namespace") targets.push(t);
        }
      }
      if (base && base !== "namespace") targets.push(base);
      const unique = [...new Set(targets.filter(Boolean))];
      if (unique.length) return [unique, null];
      return [[], "unresolved"];
    }
    if (!spec) return [[], "unresolved"];
    const base = this._pyModule(spec, path, extra);
    if (type === "from") {
      for (const n of (rec.names || [])) {
        const t = this._pyModule(spec + "." + n, path, extra);
        if (t && t !== "namespace" && t !== "hidden") targets.push(t);
      }
    }
    if (base && base !== "namespace" && base !== "hidden") targets.push(base);
    const unique = [...new Set(targets.filter(Boolean))];
    if (unique.length) return [unique, null];
    const top = spec.split(".")[0];
    if (PY_STDLIB.has(top)) return [[], "system"];
    if (base === "namespace" || base === "hidden" || this._pyModule(top, path, extra)) return [[], "unresolved"];
    return [[], "external"];
  }

  // ---- JavaScript / TypeScript ----

  _jsProbe(base) {
    // resolve.py Resolver._js_probe
    if (base === null || base === undefined) return null;
    base = base.split("?")[0].split("#")[0];
    for (const ext of JS_EXTS) {
      if ((ext || base.includes(".")) && this.paths.has(base + ext)) return base + ext;
    }
    // ESM TypeScript: './x.js' is x.ts
    const dot = base.lastIndexOf(".");
    const ext0 = dot >= 0 ? base.slice(dot + 1) : "";
    const stem = dot >= 0 ? base.slice(0, dot) : "";
    if (["js", "jsx", "mjs", "cjs"].includes(ext0) && stem) {
      for (const ext of [".ts", ".tsx", ".mts", ".cts", ".d.ts"]) {
        if (this.paths.has(stem + ext)) return stem + ext;
      }
    }
    for (const ext of JS_INDEX) {
      if (this.paths.has(base + ext)) return base + ext;
    }
    return null;
  }

  _jsPackageEntry(d, pj) {
    // resolve.py Resolver._js_package_entry
    const cands = [];
    for (const k of ["source", "module", "main", "types", "typings"]) {
      if (typeof pj[k] === "string") cands.push(pj[k]);
    }
    const ex = pj.exports;
    if (typeof ex === "string") cands.push(ex);
    else if (ex && typeof ex === "object") {
      const dot = ex["."] !== undefined ? ex["."] : ex;
      if (typeof dot === "string") cands.push(dot);
      else if (dot && typeof dot === "object") {
        for (const k of ["source", "import", "require", "default", "types"]) {
          const v = dot[k];
          if (typeof v === "string") cands.push(v);
          else if (v && typeof v === "object" && typeof v.default === "string") cands.push(v.default);
        }
      }
    }
    cands.push("src/index", "index");
    for (const c of cands) {
      const t = this._jsProbe(join(d, c));
      if (t) return t;
    }
    return null;
  }

  _js(path, spec) {
    // resolve.py Resolver._js
    if (!spec) return [[], "unresolved"];
    if (spec.startsWith(".") || spec.startsWith("/")) {
      let base;
      if (spec.startsWith(".")) base = join(dir(path), spec);
      else base = norm(spec.replace(/^\/+/, ""));
      let t = this._jsProbe(base);
      if (!t && spec.startsWith("/")) {
        // root-relative in a web project: relative to the folder holding package.json
        let d = dir(path);
        while (true) {
          if (this.paths.has(join(d, "package.json"))) {
            t = this._jsProbe(join(d, spec.replace(/^\/+/, "")));
            break;
          }
          if (!d) break;
          d = dir(d);
        }
      }
      return t && t !== path ? [[t], null] : [[], "unresolved"];
    }
    const cfg = this._tsconfigFor(path);
    if (cfg) {
      const [base, paths, pbase] = cfg;
      const sortedPaths = Object.entries(paths || {}).sort((a, b) => b[0].length - a[0].length);
      for (const [pat, targets] of sortedPaths) {
        let star;
        if (pat.includes("*")) {
          // Python: pre, _, suf = pat.partition("*")
          const starIdx = pat.indexOf("*");
          const pre = pat.slice(0, starIdx);
          const suf = pat.slice(starIdx + 1);
          if (spec.startsWith(pre) && spec.endsWith(suf) && spec.length >= pre.length + suf.length) {
            star = spec.slice(pre.length, suf.length ? spec.length - suf.length : spec.length);
          } else continue;
        } else if (spec === pat) {
          star = "";
        } else continue;
        for (const tgt of targets) {
          const t = this._jsProbe(join(pbase || "", tgt.replace("*", star)));
          if (t) return [[t], null];
        }
        return [[], "unresolved"];
      }
      if (base !== null && base !== undefined) {
        const t = this._jsProbe(join(base, spec));
        if (t) return [[t], null];
      }
    }
    // workspace packages
    let name = spec;
    if (spec.startsWith("@")) {
      const parts = spec.split("/");
      name = parts.slice(0, 2).join("/");
    } else {
      name = spec.split("/")[0];
    }
    const ws = this.workspaces[name];
    if (ws) {
      const [d, pj] = ws;
      const sub = spec.slice(name.length).replace(/^\//, "");
      const t = sub
        ? (this._jsProbe(join(d, sub)) || this._jsProbe(join(d, "src", sub)))
        : this._jsPackageEntry(d, pj);
      return t ? [[t], null] : [[], "unresolved"];
    }
    // Node builtins
    const bare = spec.startsWith("node:") ? spec.slice(5) : spec;
    if (spec.startsWith("node:") || NODE_BUILTINS.has(bare) || NODE_BUILTINS.has(bare.split("/")[0])) {
      return [[], "system"];
    }
    if (spec.startsWith("@/") || spec.startsWith("~/") || spec.startsWith("#") || spec.startsWith("~")) {
      return [[], "unresolved"];
    }
    return [[], "external"];
  }

  // ---- Go ----

  _go(path, rec) {
    // resolve.py Resolver._go
    const spec = rec.spec;
    for (const [mod, d] of this.goMods) {
      if (spec === mod || spec.startsWith(mod + "/")) {
        const rest = spec.slice(mod.length).replace(/^\//, "");
        const pd = rest ? join(d, rest) : d;
        const files = [...(this.byDir[pd] || [])]
          .filter(p => p.endsWith(".go") && !p.endsWith("_test.go"))
          .sort();
        if (!files.length) return [[], "unresolved"];
        const alias = rec.alias;
        if (alias === "_" || alias === ".") return [files, null];
        let effectiveAlias = alias;
        if (!effectiveAlias) {
          const pk = this.facts[files[0]]?.package;
          effectiveAlias = pk || (rest ? rest.split("/").pop() : mod.split("/").pop());
        }
        const refs = this.facts[path]?.refs || new Set();
        const used = new Set([...refs]
          .filter(r => r.split(".")[0] === effectiveAlias)
          .map(r => r.split(".").slice(1).join(".")));
        const hits = files.filter(p => {
          const decl = this._goDeclares(p);
          return [...used].some(u => decl.has(u));
        });
        return [(hits.length ? hits : files), null];
      }
    }
    const first = spec.split("/")[0];
    return [[], first.includes(".") ? "external" : "system"];
  }

  // ---- Java / Kotlin / Scala / Groovy (JVM) ----

  _jvm(path, rec) {
    // resolve.py Resolver._jvm
    const spec = rec.spec;
    if (rec.wildcard) {
      const files = (this.jvmPkg[spec] || []).filter(p => p !== path);
      if (files.length) {
        const words = this.facts[path]?.words || new Set();
        // Python: hits = [p for p in files if p.rsplit("/",1)[-1].rsplit(".",1)[0] in words]
        const hits = files.filter(p => words.has(p.split("/").pop().replace(/\.[^.]+$/, "")));
        return [cpSorted([...new Set(hits.length ? hits : files)]), null];
      }
      const hits = this.jvmFqn[spec];       // import static a.b.C.*
      if (hits) return [cpSorted([...new Set(hits)]), null];
    } else {
      const parts = spec.split(".");
      for (let k = parts.length; k > Math.max(1, parts.length - 3); k--) {
        const fqn = parts.slice(0, k).join(".");
        const hits = this.jvmFqn[fqn];
        if (hits) {
          const filtered = hits.filter(h => h !== path);
          return [filtered.length ? cpSorted([...new Set(filtered)]) : [], null];
        }
      }
    }
    if (JVM_SYSTEM.some(prefix => spec.startsWith(prefix)) || spec === "java" || spec === "kotlin" || spec === "scala") {
      return [[], "system"];
    }
    // Python: pkg = spec if wildcard else spec.rsplit(".", 1)[0]. rsplit(".",1)[0] on a dotless
    // spec returns the whole spec (not ""), so `import DefaultPackageClass` has pkg="DefaultPackageClass".
    const dot = spec.lastIndexOf(".");
    const pkg = rec.wildcard ? spec : (dot >= 0 ? spec.slice(0, dot) : spec);
    if (this.jvmPkg[pkg]) return [[], "unresolved"];
    return [[], "external"];
  }

  // ---- Rust ----

  _rust(path, rec) {
    // resolve.py Resolver._rust
    const pathKey = (arr) => arr.join("\0");
    if (rec.type === "mod") {
      const t = this._rustModFile(path, rec, Object.hasOwn(this.rustCrateOfRoot, path));
      return t ? [[t], null] : [[], "unresolved"];
    }
    const segs = rec.spec.split("::");
    const first = segs[0];
    if (RUST_SYSTEM.has(first)) return [[], "system"];
    const here = this.rustMod[path];
    let [key, mpathArr] = here ? here : [null, []];
    let mpath = [...mpathArr, ...(rec.inline || [])];
    let mp = key ? (this.rustMap[key] || {}) : {};
    let base, rest;
    if (first === "crate") { base = []; rest = segs.slice(1); }
    else if (first === "self" || first === "super") {
      base = [...mpath]; rest = [...segs];
      while (rest.length && (rest[0] === "self" || rest[0] === "super")) {
        if (rest[0] === "super") {
          if (!base.length) return [[], "unresolved"];
          base = base.slice(0, -1);
        }
        rest = rest.slice(1);
      }
    } else if (Object.hasOwn(mp, pathKey([...mpath, first]))) { base = [...mpath]; rest = [...segs]; }
    else if (Object.hasOwn(this.crates, first)) {
      const lib = this.crates[first];
      const k = this.rustMod[lib] ? this.rustMod[lib][0] : null;
      mp = k ? (this.rustMap[k] || {}) : {};
      base = []; rest = segs.slice(1);
    } else if (Object.hasOwn(mp, pathKey([first]))) { base = []; rest = [...segs]; }
    else return [[], "external"];
    if (!Object.keys(mp).length) return [[], "unresolved"];
    const full = [...base, ...rest];
    for (let k = full.length; k >= 0; k--) {
      const t = mp[pathKey(full.slice(0, k))];
      if (t) return t !== path ? [[t], null] : [[], null];
    }
    return [[], "unresolved"];
  }

  // ---- C / C++ ----

  _c(path, spec, quoted) {
    // resolve.py Resolver._c
    const key = `c|${dir(path)}|${spec}|${quoted}`;
    if (this._cache.has(key)) return this._cache.get(key);
    const here = dir(path);
    const incs = [...(this.cIncludeDirs || [])].sort((a, b) => {
      const pa = -commonPrefix(a + "/", here + "/").length, pb = -commonPrefix(b + "/", here + "/").length;
      return pa - pb || cpCompare(a, b);
    });
    for (const r of [...(quoted ? [here] : []), ...incs, ""]) {
      const c = join(r, spec);
      if (c && this.paths.has(c) && c !== path) {
        const res = [[c], null];
        this._cache.set(key, res);
        return res;
      }
    }
    const res = [[], quoted ? "unresolved" : "system"];
    this._cache.set(key, res);
    return res;
  }

  // ---- C# ----

  _cs(path, rec) {
    // resolve.py Resolver._cs
    const spec = rec.spec;
    const typeHits = this.csTypes[spec];
    if (typeHits) return [cpSorted([...new Set(typeHits.filter(h => h !== path))]), null];
    const files = (this.csNs[spec] || []).filter(p => p !== path);
    if (files.length || Object.hasOwn(this.csNs, spec)) {
      const words = this.facts[path]?.words || new Set();
      const hits = files.filter(p => (this.facts[p]?.symbols || [])
        .some(s => ["class", "struct", "interface", "enum"].includes(s.kind) && words.has(s.name)));
      return [cpSorted([...new Set(hits)]), null];
    }
    if (CS_SYSTEM.includes(spec.split(".")[0])) return [[], "system"];
    const first = spec.split(".")[0];
    if (Object.keys(this.csNs).some(ns => ns.split(".")[0] === first)) return [[], "unresolved"];
    return [[], "external"];
  }

  // ---- PHP ----

  _php(path, rec) {
    // resolve.py Resolver._php
    const spec = rec.spec;
    if (rec.type === "path") {
      const s = rec.dir_relative ? spec.replace(/^\/+/, "") : spec;
      if (spec.startsWith("/") && !rec.dir_relative) return [[], "system"];
      for (const base of [dir(path), ""]) {
        const c = join(base, s);
        if (c !== null && this.paths.has(c)) return [[c], null];
      }
      return [[], "unresolved"];
    }
    for (const [prefix, d] of this.psr4) {
      if (spec === prefix || spec.startsWith(prefix + "\\")) {
        const rest = spec.slice(prefix.length).replace(/^\\+|\\+$/g, "").replace(/\\/g, "/");
        const c = join(d, rest + ".php");
        if (c !== null && this.paths.has(c)) return [[c], null];
      }
    }
    const hits = this.phpClasses[spec];
    if (hits) return [cpSorted([...new Set(hits.filter(h => h !== path))]), null];
    if (this.psr4.some(([p]) => spec.startsWith(p + "\\") || spec === p)) return [[], "unresolved"];
    return [[], "external"];
  }

  // ---- Ruby ----

  _ruby(path, rec) {
    // resolve.py Resolver._ruby
    const spec = rec.spec, type = rec.type;
    if (spec.includes("#{")) return [[], "dynamic"];
    if (type === "ruby-require_relative") return this._relativeFile(path, spec, ["", ".rb"]);
    if (spec.startsWith(".") || spec.startsWith("/")) return this._relativeFile(path, spec, ["", ".rb"]);
    let d = dir(path);
    for (;;) {
      const c = join(d, "lib", spec + (spec.endsWith(".rb") ? "" : ".rb"));
      if (c !== null && this.paths.has(c)) return [[c], null];
      if (!d) break;
      d = dir(d);
    }
    return [[], "external"];
  }

  // ---- Shell ----

  _shell(path, rec) {
    // resolve.py Resolver._shell
    let spec = rec.spec.replace(/^['"]+|['"]+$/g, "");
    const dirVars = rec.dir_vars || {};
    const here = dir(path);
    const selfM = SH_SELF.exec(spec);
    if (selfM) {
      spec = spec.slice(selfM[0].length).replace(/^"+/, "").replace(/^\/+/, "");
      return this._relativeFile(path, spec, [""], true, [here]);
    }
    const vm = /^\$\{?([A-Za-z_][\p{L}\p{N}_]*)\}?"?\/?/u.exec(spec);
    if (vm) {
      if (Object.hasOwn(dirVars, vm[1])) {
        let base = here;
        for (let i = 0; i < dirVars[vm[1]]; i++) base = base ? dir(base) : null;
        if (base === null) return [[], "unresolved"];
        return this._relativeFile(path, spec.slice(vm[0].length).replace(/^["/]+/, ""), [""], true, [base]);
      }
      return [[], "dynamic"];
    }
    if (spec.includes("$") || spec.includes("`")) return [[], "dynamic"];
    if (spec.startsWith("/")) return [[], "system"];
    if (spec.startsWith("~")) return [[], "external"];
    return this._relativeFile(path, spec);
  }

  _powershell(path, rec) {
    // resolve.py Resolver._powershell
    const spec = rec.spec;
    if (spec.startsWith("$PSScriptRoot"))
      return this._relativeFile(path, spec.slice("$PSScriptRoot".length).replace(/^[\\/]+/, ""), [""], true, [dir(path)]);
    if (spec.includes("$")) return [[], "dynamic"];
    if (spec.includes("/") || spec.includes("\\") || spec.endsWith(".ps1") || spec.endsWith(".psm1") || spec.endsWith(".psd1"))
      return this._relativeFile(path, spec.replace(/\\/g, "/"));
    return [[], "external"];
  }

  // ---- Dart ----

  _dart(path, spec) {
    // resolve.py Resolver._dart
    if (spec.startsWith("dart:")) return [[], "system"];
    if (spec.startsWith("package:")) {
      const idx = spec.slice(8).indexOf("/");
      const name = idx < 0 ? spec.slice(8) : spec.slice(8, 8 + idx);
      const rest = idx < 0 ? "" : spec.slice(8 + idx + 1);
      const lib = (this.dartPkgs || {})[name];
      if (lib !== undefined) {
        const c = join(lib, rest);
        return c !== null && this.paths.has(c) ? [[c], null] : [[], "unresolved"];
      }
      return [[], "external"];
    }
    return this._relativeFile(path, spec, [""], true, [dir(path)]);
  }

  // ---- shared ----

  _relativeFile(path, spec, exts = [""], alsoRoot = true, roots = null, includeDirs = false) {
    // resolve.py Resolver._relative_file
    if (roots === null) {
      roots = [dir(path), ...(alsoRoot ? [""] : [])];
      if (includeDirs) roots = [...roots, ...(this.cIncludeDirs || [])];
    }
    for (const r of roots) {
      for (const ext of exts) {
        const c = (!spec.endsWith(ext) || !ext) ? join(r, spec + ext) : join(r, spec);
        if (c && this.paths.has(c) && c !== path) return [[c], null];
      }
    }
    return [[], "unresolved"];
  }
}

// resolve.py Resolver._SH_SELF
const SH_SELF = /^\$\(\s*dirname\s+"?\$(?:0|\{0\}|\{BASH_SOURCE(?:\[0\])?\}|BASH_SOURCE)"?\s*\)|^\$\{(?:0|BASH_SOURCE(?:\[0\])?)%\/\*\}/u;
