"""Import resolution: an import as written -> the repo files it refers to, or a reason why not.

`Resolver(files, facts, read)` indexes the repo once; `resolve(path, record)` returns
`(targets, reason)`: a non-empty list of repo paths with reason None, or an empty list with
reason `external` (a package from outside the repo), `system` (standard library or system
header), `unresolved` (looks local but no file matched) or `dynamic` (computed at runtime).
A target is always a file that exists in the map; nothing is guessed.

`resolvers` lists what was detected and used (go.mod module paths, tsconfig paths, Cargo
crates, PSR-4 prefixes, ...), for the repo map's `resolvers` field.
"""
import fnmatch
import json
import posixpath
import re
import sys

PY_STDLIB = set(getattr(sys, "stdlib_module_names", ())) | {"__future__"}
NODE_BUILTINS = {
    "assert", "async_hooks", "buffer", "child_process", "cluster", "console", "constants", "crypto",
    "dgram", "diagnostics_channel", "dns", "domain", "events", "fs", "fs/promises", "http", "http2",
    "https", "inspector", "module", "net", "os", "path", "path/posix", "path/win32", "perf_hooks",
    "process", "punycode", "querystring", "readline", "repl", "stream", "stream/promises",
    "string_decoder", "sys", "timers", "tls", "trace_events", "tty", "url", "util", "v8", "vm",
    "wasi", "worker_threads", "zlib", "test",
}
JS_EXTS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".d.ts", ".vue",
           ".svelte", ".json"]
JS_INDEX = ["/index.ts", "/index.tsx", "/index.js", "/index.jsx", "/index.mjs", "/index.cjs",
            "/index.vue", "/index.svelte"]
C_INCLUDE_DIR_NAMES = {"include", "inc", "includes", "src", "source", "lib", "public", "api", "headers"}
JVM_SYSTEM = ("java.", "javax.", "jdk.", "sun.", "com.sun.", "kotlin.", "scala.", "groovy.", "jakarta.annotation.")
CS_SYSTEM = ("System", "Microsoft", "Windows", "Mono")
RUST_SYSTEM = {"std", "core", "alloc", "proc_macro", "test"}


def _norm(p: str) -> str | None:
    """Normalise a repo-relative path; None if it leaves the repo."""
    p = posixpath.normpath(p.replace("\\", "/"))
    if p == ".":
        return ""
    if p.startswith("../") or p == ".." or p.startswith("/"):
        return None
    return p


def _dir(p: str) -> str:
    return posixpath.dirname(p)


def _join(*parts) -> str | None:
    return _norm(posixpath.join(*[x for x in parts if x != ""]) if any(parts) else "")


def strip_jsonc(text: str) -> str:
    """Remove // and /* */ comments and trailing commas from JSON-with-comments (tsconfig).
    One forward pass; strings are copied as they are."""
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if c == '"':
            j = i + 1
            while j < n and text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            out.append(text[i:j + 1])
            i = j + 1
        elif text.startswith("//", i):
            j = text.find("\n", i)
            i = n if j < 0 else j
        elif text.startswith("/*", i):
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
        else:
            out.append(c)
            i += 1
    return re.sub(r",(\s*[}\]])", r"\1", "".join(out))


def _load_json(text, jsonc=False):
    if text is None:
        return None
    try:
        return json.loads(strip_jsonc(text) if jsonc else text)
    except (ValueError, RecursionError, MemoryError):
        if not jsonc:
            return _load_json(text, True)
        return None


class Resolver:
    def __init__(self, files: dict, facts: dict, read, hidden=()):
        """files: path -> file entry (needs language); facts: path -> extract() output;
        read(path) -> the text of a small repo file, or None; hidden: paths that exist but are
        not listed (possible secrets), so an import of one is `unresolved`, not `external`."""
        self.files = files
        self.hidden = set(hidden)
        self.facts = facts
        self.read = read
        self.paths = set(files)
        self.dirs = {""}
        self.by_dir = {}
        for p in files:
            d = _dir(p)
            self.by_dir.setdefault(d, []).append(p)
            while d and d not in self.dirs:
                self.dirs.add(d)
                d = _dir(d)
        self.langs = {}
        for p, f in files.items():
            self.langs.setdefault(f["language"], []).append(p)
        self.resolvers = []
        self._cache = {}
        self._setup()

    # ------------------------------------------------------------------ setup
    def _setup(self):
        L = self.langs
        if "python" in L or "notebook" in L:
            self._setup_python()
        if any(k in L for k in ("javascript", "typescript", "vue", "svelte")):
            self._setup_js()
        if "go" in L:
            self._setup_go()
        if "rust" in L:
            self._setup_rust()
        if any(k in L for k in ("java", "kotlin", "scala", "groovy")):
            self._setup_jvm()
        if any(k in L for k in ("c", "cpp", "objective-c", "assembly")):
            self._setup_c()
        if "csharp" in L:
            self._setup_cs()
        if "php" in L:
            self._setup_php()
        if "dart" in L:
            self._setup_dart()
        if "elixir" in L or "haskell" in L:
            self._declared = {}
            for p in L.get("elixir", []) + L.get("haskell", []):
                for name in self.facts.get(p, {}).get("declares", []) or []:
                    self._declared.setdefault(name, []).append(p)

    def _setup_python(self):
        # folders that hold Python somewhere below them: only these can be namespace packages
        self.py_dirs = set()
        for p in self.langs.get("python", []):
            d = _dir(p)
            while d and d not in self.py_dirs:
                self.py_dirs.add(d)
                d = _dir(d)
        roots = ["", "src", "lib"]
        self.py_base_roots = [r for r in roots if r in self.dirs]
        proj = []
        for p in self.paths:
            name = p.rsplit("/", 1)[-1]
            if name in {"pyproject.toml", "setup.py", "setup.cfg"}:
                d = _dir(p)
                for r in (d, _join(d, "src")):
                    if r is not None and r in self.dirs and r not in self.py_base_roots and r not in proj:
                        proj.append(r)
        self.py_project_roots = sorted(proj)
        if [r for r in self.py_base_roots if r] or proj:
            self.resolvers.append("python roots: " + ", ".join(
                ["(repo root)"] + [r for r in self.py_base_roots if r] + proj))

    def _setup_js(self):
        self._tsconfig_cache = {}
        self.workspaces = {}
        root_pkg = _load_json(self.read("package.json")) if "package.json" in self.paths else None
        globs = []
        if isinstance(root_pkg, dict):
            ws = root_pkg.get("workspaces")
            if isinstance(ws, dict):
                ws = ws.get("packages")
            if isinstance(ws, list):
                globs += [g for g in ws if isinstance(g, str)]
        if "pnpm-workspace.yaml" in self.paths:
            text = self.read("pnpm-workspace.yaml") or ""
            globs += re.findall(r"^[ \t]*-[ \t]*['\"]?([^'\"\n#]{1,200}?)['\"]?[ \t]*$", text, re.M)
        if "lerna.json" in self.paths:
            lj = _load_json(self.read("lerna.json"))
            if isinstance(lj, dict) and isinstance(lj.get("packages"), list):
                globs += [g for g in lj["packages"] if isinstance(g, str)]
        globs = [g.rstrip("/") for g in globs if not g.startswith("!")]
        if globs:
            for p in self.paths:
                if not p.endswith("/package.json"):
                    continue
                d = _dir(p)
                if any(fnmatch.fnmatch(d, g) or fnmatch.fnmatch(d, g.replace("/**", "/*")) for g in globs):
                    pj = _load_json(self.read(p))
                    if isinstance(pj, dict) and isinstance(pj.get("name"), str):
                        self.workspaces[pj["name"]] = (d, pj)
            if self.workspaces:
                self.resolvers.append(f"package.json workspaces: {len(self.workspaces)} packages ("
                                      + ", ".join(sorted(self.workspaces)[:8]) + ")")
        seen = set()
        for p in sorted(self.paths):
            if p.rsplit("/", 1)[-1] in {"tsconfig.json", "jsconfig.json"}:
                cfg = self._tsconfig(p)
                if cfg and cfg[1]:
                    keys = ", ".join(sorted(cfg[1])[:6])
                    if keys not in seen:
                        seen.add(keys)
                    self.resolvers.append(f"{p.rsplit('/', 1)[-1]} paths: {keys} ({p})")
                elif cfg and cfg[0] is not None:
                    self.resolvers.append(f"{p.rsplit('/', 1)[-1]} baseUrl: {cfg[0] or '.'} ({p})")

    def _tsconfig(self, p, depth=0):
        """(baseUrl dir or None, paths dict, paths base dir) of one tsconfig, following `extends`."""
        if p in self._tsconfig_cache:
            return self._tsconfig_cache[p]
        self._tsconfig_cache[p] = None
        data = _load_json(self.read(p), jsonc=True)
        if not isinstance(data, dict):
            return None
        base, paths, pbase = None, {}, _dir(p)
        ext = data.get("extends")
        if isinstance(ext, str) and ext.startswith(".") and depth < 5:
            ep = _join(_dir(p), ext if ext.endswith(".json") else ext + ".json")
            if ep in self.paths:
                parent = self._tsconfig(ep, depth + 1)
                if parent:
                    base, paths, pbase = parent
        co = data.get("compilerOptions")
        if isinstance(co, dict):
            if isinstance(co.get("baseUrl"), str):
                base = _join(_dir(p), co["baseUrl"])
                pbase = base
            if isinstance(co.get("paths"), dict):
                paths = {k: [t for t in v if isinstance(t, str)] for k, v in co["paths"].items()
                         if isinstance(k, str) and isinstance(v, list)}
                pbase = base if base is not None else _dir(p)
        self._tsconfig_cache[p] = (base, paths, pbase)
        return self._tsconfig_cache[p]

    def _tsconfig_for(self, importer):
        d = _dir(importer)
        while True:
            for name in ("tsconfig.json", "jsconfig.json"):
                c = _join(d, name)
                if c in self.paths:
                    return self._tsconfig(c)
            if not d:
                return None
            d = _dir(d)

    def _setup_go(self):
        self.go_mods = []
        for p in sorted(self.paths):
            if p.rsplit("/", 1)[-1] != "go.mod":
                continue
            text = self.read(p) or ""
            m = re.search(r"^module\s+(\S{1,500})", text, re.M)
            if m:
                self.go_mods.append((m.group(1).strip('"'), _dir(p)))
                self.resolvers.append(f"go.mod: {m.group(1)}" + (f" ({_dir(p)})" if _dir(p) else ""))
            for r in re.finditer(r"^[ \t]*(?:replace[ \t]+)?(\S{1,500})(?:[ \t]+v\S{0,100})?[ \t]+=>[ \t]+(\.{1,2}/\S{0,500})", text, re.M):
                local = _join(_dir(p), r.group(2))
                if local is not None and local in self.dirs:
                    self.go_mods.append((r.group(1), local))
                    self.resolvers.append(f"go.mod replace: {r.group(1)} => {local}")
        self.go_mods.sort(key=lambda x: -len(x[0]))
        self.go_decl = {}

    def _go_declares(self, p):
        if p not in self.go_decl:
            self.go_decl[p] = set(self.facts.get(p, {}).get("go_declares") or ()) | {
                s["name"] for s in self.facts.get(p, {}).get("symbols", []) if s.get("parent") is None}
        return self.go_decl[p]

    def _setup_rust(self):
        self.crates = {}          # crate name -> lib root file
        self.rust_mod = {}        # file -> (crate key, module path tuple)
        self.rust_map = {}        # crate key -> {module path tuple: file}
        self.rust_crate_of_root = {}
        roots = []
        for p in sorted(self.paths):
            if p.rsplit("/", 1)[-1] != "Cargo.toml":
                continue
            d = _dir(p)
            text = self.read(p) or ""
            name = None
            sec = re.search(r"^\[package\]([\s\S]{0,20000}?)(?=^\[|\Z)", text, re.M)
            if sec:
                nm = re.search(r'^[ \t]*name[ \t]*=[ \t]*"([^"\n]{1,200})"', sec.group(1), re.M)
                name = nm.group(1).replace("-", "_") if nm else None
            lib = _join(d, "src/lib.rs")
            ls = re.search(r"^\[lib\]([\s\S]{0,5000}?)(?=^\[|\Z)", text, re.M)
            if ls:
                lp = re.search(r'^[ \t]*path[ \t]*=[ \t]*"([^"\n]{1,300})"', ls.group(1), re.M)
                ln = re.search(r'^[ \t]*name[ \t]*=[ \t]*"([^"\n]{1,200})"', ls.group(1), re.M)
                if lp:
                    lib = _join(d, lp.group(1))
                if ln:
                    name = ln.group(1).replace("-", "_")
            key = name or d or "(root)"
            if lib in self.paths:
                roots.append((key, lib))
                if name:
                    self.crates[name] = lib
            for c in ("src/main.rs", "build.rs"):
                cp = _join(d, c)
                if cp in self.paths:
                    roots.append((key + ":" + c, cp))
            for bp in re.findall(r'^[ \t]*path[ \t]*=[ \t]*"([^"\n]{1,300}\.rs)"', text, re.M):
                cp = _join(d, bp)
                if cp in self.paths and cp != lib:
                    roots.append((key + ":" + bp, cp))
            for sub in ("src/bin", "tests", "examples", "benches"):
                sd = _join(d, sub)
                for f in self.by_dir.get(sd, []):
                    if f.endswith(".rs"):
                        roots.append((key + ":" + f, f))
                for dd in self.dirs:
                    if _dir(dd) == sd and _join(dd, "main.rs") in self.paths:
                        roots.append((key + ":" + dd, _join(dd, "main.rs")))
        # the module tree, from each crate root through `mod x;` declarations
        for key, root in roots:
            if root in self.rust_mod:
                continue
            crate_key = key.split(":")[0]
            self.rust_crate_of_root[root] = crate_key
            mp = self.rust_map.setdefault(key, {})
            mp[()] = root
            self.rust_mod[root] = (key, ())
            queue = [(root, ())]
            while queue:
                f, path = queue.pop()
                for rec in self.facts.get(f, {}).get("imports", []):
                    if rec.get("type") != "mod":
                        continue
                    child = self._rust_mod_file(f, rec, is_root=(path == ()))
                    if child and child not in self.rust_mod:
                        cp = path + (rec["name"],)
                        self.rust_mod[child] = (key, cp)
                        mp[cp] = child
                        queue.append((child, cp))
        if self.crates:
            self.resolvers.append("cargo crates: " + ", ".join(sorted(self.crates)[:12]))

    def _rust_mod_file(self, f, rec, is_root=False):
        if rec.get("path_attr"):
            c = _join(_dir(f), rec["path_attr"])
            return c if c in self.paths else None
        name = f.rsplit("/", 1)[-1]
        if is_root or name in {"mod.rs", "lib.rs", "main.rs"}:
            moddir = _dir(f)
        else:
            moddir = _join(_dir(f), name[:-3])
        if rec.get("inline"):                  # mod a { mod b; } -> a/b.rs
            moddir = _join(moddir, *rec["inline"])
        for c in (_join(moddir, rec["name"] + ".rs"), _join(moddir, rec["name"], "mod.rs")):
            if c in self.paths:
                return c
        return None

    def _setup_jvm(self):
        self.jvm_fqn = {}
        self.jvm_pkg = {}
        for lang in ("java", "kotlin", "scala", "groovy"):
            for p in self.langs.get(lang, []):
                fx = self.facts.get(p, {})
                pkg = fx.get("package")
                stem = p.rsplit("/", 1)[-1].rsplit(".", 1)[0]
                names = {stem} | {s["name"] for s in fx.get("symbols", []) if s.get("parent") is None}
                self.jvm_pkg.setdefault(pkg or "", []).append(p)
                for n in names:
                    self.jvm_fqn.setdefault(f"{pkg}.{n}" if pkg else n, []).append(p)
        pk = [k for k in self.jvm_pkg if k]
        if pk:
            self.resolvers.append(f"jvm packages: {len(pk)} (" + ", ".join(sorted(pk)[:5]) + ")")

    def _setup_c(self):
        inc = sorted(d for d in self.dirs if d and d.rsplit("/", 1)[-1].lower() in C_INCLUDE_DIR_NAMES)
        self.c_include_dirs = inc
        if inc:
            self.resolvers.append("c include folders: " + ", ".join(inc[:10]) + (" ..." if len(inc) > 10 else ""))

    def _setup_cs(self):
        self.cs_ns = {}
        self.cs_types = {}
        for p in self.langs.get("csharp", []):
            fx = self.facts.get(p, {})
            for ns in fx.get("namespaces", []):
                self.cs_ns.setdefault(ns, []).append(p)
                for s in fx.get("symbols", []):
                    if s["kind"] in {"class", "struct", "interface", "enum"}:
                        self.cs_types.setdefault(f"{ns}.{s['name']}", []).append(p)
        if self.cs_ns:
            self.resolvers.append(f"c# namespaces: {len(self.cs_ns)} (" + ", ".join(sorted(self.cs_ns)[:5]) + ")")

    def _setup_php(self):
        self.psr4 = []
        for p in sorted(self.paths):
            if p.rsplit("/", 1)[-1] != "composer.json":
                continue
            data = _load_json(self.read(p))
            if not isinstance(data, dict):
                continue
            for sec in ("autoload", "autoload-dev"):
                a = data.get(sec)
                m = a.get("psr-4") if isinstance(a, dict) else None
                if not isinstance(m, dict):
                    continue
                for prefix, dirs in m.items():
                    for d in (dirs if isinstance(dirs, list) else [dirs]):
                        if isinstance(d, str):
                            dd = _join(_dir(p), d)
                            if dd is not None:
                                self.psr4.append((prefix.strip("\\"), dd))
                                self.resolvers.append(f"composer psr-4: {prefix} => {dd or '.'}")
        self.psr4.sort(key=lambda x: -len(x[0]))
        self.php_classes = {}
        for p in self.langs.get("php", []):
            ns = self.facts.get(p, {}).get("package") or ""
            for s in self.facts.get(p, {}).get("symbols", []):
                if s["kind"] in {"class", "interface", "trait", "enum"} and s.get("parent") is None:
                    self.php_classes.setdefault((ns + "\\" + s["name"]).strip("\\"), []).append(p)

    def _setup_dart(self):
        self.dart_pkgs = {}
        for p in self.paths:
            if p.rsplit("/", 1)[-1] == "pubspec.yaml":
                m = re.search(r"^name:\s*(\S{1,200})", self.read(p) or "", re.M)
                if m:
                    self.dart_pkgs[m.group(1)] = _join(_dir(p), "lib")
        if self.dart_pkgs:
            self.resolvers.append("pubspec packages: " + ", ".join(sorted(self.dart_pkgs)))

    # ------------------------------------------------------------------ resolve
    def resolve(self, path: str, rec: dict):
        try:
            return self._resolve(path, rec)
        except Exception:  # noqa: BLE001  a resolver bug leaves one import unresolved, never the scan
            return [], "unresolved"

    def _resolve(self, path, rec):
        typ = rec.get("type")
        if typ == "dynamic":
            return [], "dynamic"
        lang = self.files[path]["language"]
        if lang in {"python", "notebook"}:
            return self._py(path, rec)
        if lang in {"javascript", "typescript", "vue", "svelte"}:
            return self._js(path, rec["spec"])
        if lang == "go":
            return self._go(path, rec)
        if lang == "rust":
            return self._rust(path, rec)
        if lang in {"java", "kotlin", "scala", "groovy"}:
            return self._jvm(path, rec)
        if lang in {"c", "cpp", "objective-c"}:
            if typ == "module-name":
                return [], "system"
            return self._c(path, rec["spec"], rec.get("quoted", True))
        if lang == "csharp":
            return self._cs(path, rec)
        if lang == "php":
            return self._php(path, rec)
        if lang == "ruby":
            return self._ruby(path, rec)
        if lang == "shell":
            return self._shell(path, rec)
        if lang == "powershell":
            return self._powershell(path, rec)
        if lang in {"agc-assembly", "assembly"}:
            return self._relative_file(path, rec["spec"], also_root=True,
                                       include_dirs=lang == "assembly")
        if lang == "dart":
            return self._dart(path, rec["spec"])
        if lang == "julia":
            if typ == "path":
                return self._relative_file(path, rec["spec"])
            return [], "external"
        if lang in {"elixir", "haskell"}:
            declared = getattr(self, "_declared", {}).get(rec["spec"], [])
            hits = [p for p in declared if p != path]
            if hits:
                return sorted(set(hits)), None
            if declared:                       # the module refers to itself
                return [], None
            first = rec["spec"].split(".")[0]
            if any(n.split(".")[0] == first for n in getattr(self, "_declared", {})):
                return [], "unresolved"
            return [], "external"
        if lang == "terraform":
            spec = rec["spec"]
            if spec.startswith(("./", "../")):
                d = _join(_dir(path), spec)
                hits = [p for p in self.by_dir.get(d, []) if p.endswith(".tf")] if d is not None else []
                return (sorted(hits), None) if hits else ([], "unresolved")
            return [], "external"
        if lang == "makefile":
            return self._relative_file(path, rec["spec"])
        spec = rec["spec"]
        if spec.startswith(("./", "../")):
            return [], "unresolved"
        return [], "external"

    # -- python
    def _py_module(self, dotted, importer, extra):
        key = ("py", dotted, _dir(importer), tuple(extra))
        if key in self._cache:
            return self._cache[key]
        rel = dotted.replace(".", "/")
        here = _dir(importer)
        roots = list(self.py_base_roots)
        for r in [here] + list(extra):
            if r not in roots:
                roots.append(r)
        d = here
        while d:
            d = _dir(d)
            if d not in roots:
                roots.append(d)
        for r in self.py_project_roots:
            if r not in roots:
                roots.append(r)
        ns = None
        result = None
        for r in roots:
            stem = _join(r, rel)
            if stem is None:
                continue
            for c in (stem + ".py", stem + "/__init__.py", stem + ".pyi"):
                if c in self.paths:
                    result = c
                    break
                if c in self.hidden and ns is None:
                    ns = "hidden"
            if result:
                break
            if ns is None and stem in self.py_dirs:
                ns = "namespace"
        self._cache[key] = result or ns
        return self._cache[key]

    def _py_relative(self, spec, importer):
        level = len(spec) - len(spec.lstrip("."))
        base = _dir(importer)
        for _ in range(level - 1):
            if not base:
                return None, None
            base = _dir(base)
        rest = spec.lstrip(".").replace(".", "/")
        stem = _join(base, rest) if rest else base
        if stem is None:
            return None, None
        for c in (stem + ".py", stem + "/__init__.py"):
            if c in self.paths:
                return c, stem
        return ("namespace" if stem in self.py_dirs else None), stem

    def _py(self, path, rec):
        spec, typ = rec["spec"], rec.get("type")
        if typ == "path":
            p = _norm(spec)
            return ([p], None) if p in self.paths else ([], "unresolved")
        extra = self.facts.get(path, {}).get("extra_roots") or []
        targets = []
        if spec.startswith("."):
            base, stem = self._py_relative(spec, path)
            if typ == "from":
                for n in rec.get("names", []):
                    sub = (spec + n) if spec.endswith(".") else (spec + "." + n)
                    t, _ = self._py_relative(sub, path)
                    if t and t != "namespace":
                        targets.append(t)
            if base and base != "namespace":
                targets.append(base)
            targets = [t for t in dict.fromkeys(targets)]
            if targets:
                return targets, None
            return [], "unresolved"
        if not spec:
            return [], "unresolved"
        base = self._py_module(spec, path, extra)
        if typ == "from":
            for n in rec.get("names", []):
                t = self._py_module(spec + "." + n, path, extra)
                if t and t not in {"namespace", "hidden"}:
                    targets.append(t)
        if base and base not in {"namespace", "hidden"}:
            targets.append(base)
        targets = list(dict.fromkeys(targets))
        if targets:
            return targets, None
        top = spec.split(".")[0]
        if top in PY_STDLIB:
            return [], "system"
        if base in {"namespace", "hidden"} or self._py_module(top, path, extra):
            return [], "unresolved"
        return [], "external"

    # -- javascript / typescript
    def _js_probe(self, base):
        if base is None:
            return None
        base = base.split("?")[0].split("#")[0]
        for ext in JS_EXTS:
            if base + ext in self.paths and (ext or "." in base.rsplit("/", 1)[-1]):
                return base + ext
        stem, dot, ext0 = base.rpartition(".")
        if dot and ext0 in {"js", "jsx", "mjs", "cjs"} and stem:     # ESM TypeScript: './x.js' is x.ts
            for ext in (".ts", ".tsx", ".mts", ".cts", ".d.ts"):
                if stem + ext in self.paths:
                    return stem + ext
        for ext in JS_INDEX:
            if base + ext in self.paths:
                return base + ext
        return None

    def _js_package_entry(self, d, pj):
        cands = []
        for k in ("source", "module", "main", "types", "typings"):
            if isinstance(pj.get(k), str):
                cands.append(pj[k])
        ex = pj.get("exports")
        if isinstance(ex, str):
            cands.append(ex)
        elif isinstance(ex, dict):
            dot = ex.get(".", ex)
            if isinstance(dot, str):
                cands.append(dot)
            elif isinstance(dot, dict):
                for k in ("source", "import", "require", "default", "types"):
                    v = dot.get(k)
                    if isinstance(v, str):
                        cands.append(v)
                    elif isinstance(v, dict) and isinstance(v.get("default"), str):
                        cands.append(v["default"])
        cands += ["src/index", "index"]
        for c in cands:
            t = self._js_probe(_join(d, c))
            if t:
                return t
        return None

    def _js(self, path, spec):
        if not spec:
            return [], "unresolved"
        if spec.startswith((".", "/")):
            base = _join(_dir(path), spec) if spec.startswith(".") else _norm(spec.lstrip("/"))
            t = self._js_probe(base)
            if not t and spec.startswith("/"):
                # root-relative in a web project: relative to the folder holding package.json
                d = _dir(path)
                while True:
                    if _join(d, "package.json") in self.paths:
                        t = self._js_probe(_join(d, spec.lstrip("/")))
                        break
                    if not d:
                        break
                    d = _dir(d)
            return ([t], None) if t and t != path else ([], "unresolved")
        cfg = self._tsconfig_for(path)
        if cfg:
            base, paths, pbase = cfg
            for pat, targets in sorted(paths.items(), key=lambda kv: -len(kv[0])):
                if "*" in pat:
                    pre, _, suf = pat.partition("*")
                    if spec.startswith(pre) and spec.endswith(suf) and len(spec) >= len(pre) + len(suf):
                        star = spec[len(pre):len(spec) - len(suf)]
                    else:
                        continue
                elif spec == pat:
                    star = ""
                else:
                    continue
                for tgt in targets:
                    t = self._js_probe(_join(pbase or "", tgt.replace("*", star)))
                    if t:
                        return [t], None
                return [], "unresolved"
            if base is not None:
                t = self._js_probe(_join(base, spec))
                if t:
                    return [t], None
        name = spec
        if spec.startswith("@"):
            parts = spec.split("/")
            name = "/".join(parts[:2])
        else:
            name = spec.split("/")[0]
        ws = getattr(self, "workspaces", {}).get(name)
        if ws:
            d, pj = ws
            sub = spec[len(name):].lstrip("/")
            t = self._js_package_entry(d, pj) if not sub else (
                self._js_probe(_join(d, sub)) or self._js_probe(_join(d, "src", sub)))
            return ([t], None) if t else ([], "unresolved")
        bare = spec[5:] if spec.startswith("node:") else spec
        if spec.startswith("node:") or bare in NODE_BUILTINS or bare.split("/")[0] in NODE_BUILTINS:
            return [], "system"
        if spec.startswith(("@/", "~/", "#", "~")):
            return [], "unresolved"
        return [], "external"

    # -- go
    def _go(self, path, rec):
        spec = rec["spec"]
        for mod, d in self.go_mods:
            if spec == mod or spec.startswith(mod + "/"):
                rest = spec[len(mod):].lstrip("/")
                pd = _join(d, rest) if rest else d
                files = sorted(p for p in self.by_dir.get(pd, []) if p.endswith(".go")
                               and not p.endswith("_test.go"))
                if not files:
                    return [], "unresolved"
                alias = rec.get("alias")
                if alias in {"_", "."}:
                    return files, None
                if not alias:
                    pk = self.facts.get(files[0], {}).get("package")
                    alias = pk or rest.rsplit("/", 1)[-1] or mod.rsplit("/", 1)[-1]
                refs = self.facts.get(path, {}).get("refs") or set()
                used = {r.split(".", 1)[1] for r in refs if r.split(".", 1)[0] == alias}
                hits = [p for p in files if used & self._go_declares(p)]
                return (hits or files), None
        first = spec.split("/")[0]
        return [], ("external" if "." in first else "system")

    # -- rust
    def _rust(self, path, rec):
        if rec.get("type") == "mod":
            t = self._rust_mod_file(path, rec, is_root=path in self.rust_crate_of_root)
            return ([t], None) if t else ([], "unresolved")
        segs = rec["spec"].split("::")
        first = segs[0]
        if first in RUST_SYSTEM:
            return [], "system"
        here = self.rust_mod.get(path)
        key, mpath = here if here else (None, ())
        mpath = tuple(mpath) + tuple(rec.get("inline") or ())   # inside `mod tests { ... }`
        mp = self.rust_map.get(key, {}) if key else {}
        if first == "crate":
            base, rest = (), segs[1:]
        elif first in {"self", "super"}:
            base, rest = mpath, segs
            while rest and rest[0] in {"self", "super"}:
                if rest[0] == "super":
                    if not base:
                        return [], "unresolved"
                    base = base[:-1]
                rest = rest[1:]
        elif mpath + (first,) in mp:
            base, rest = mpath, segs
        elif first in self.crates:
            lib = self.crates[first]
            k, _ = self.rust_mod.get(lib, (None, ()))
            mp = self.rust_map.get(k, {})
            base, rest = (), segs[1:]
        elif (first,) in mp:
            base, rest = (), segs
        else:
            return [], "external"
        if not mp:
            return [], "unresolved"
        # the file of the longest module path that has one: an item, an inline module or a
        # re-export inside a file resolves to that file
        full = tuple(base) + tuple(rest)
        for k in range(len(full), -1, -1):
            t = mp.get(full[:k])
            if t:
                return ([t], None) if t != path else ([], None)
        return [], "unresolved"

    # -- java / kotlin / scala / groovy
    def _jvm(self, path, rec):
        spec = rec["spec"]
        if rec.get("wildcard"):
            files = [p for p in self.jvm_pkg.get(spec, []) if p != path]
            if files:
                words = self.facts.get(path, {}).get("words") or set()
                hits = [p for p in files if p.rsplit("/", 1)[-1].rsplit(".", 1)[0] in words]
                return sorted(hits or files), None
            hits = self.jvm_fqn.get(spec)       # import static a.b.C.*
            if hits:
                return sorted(set(hits)), None
        else:
            parts = spec.split(".")
            for k in range(len(parts), max(1, len(parts) - 3), -1):
                hits = self.jvm_fqn.get(".".join(parts[:k]))
                if hits:
                    hits = [h for h in hits if h != path]
                    return (sorted(set(hits)), None) if hits else ([], None)
        if spec.startswith(JVM_SYSTEM) or spec in {"java", "kotlin", "scala"}:
            return [], "system"
        pkg = spec if rec.get("wildcard") else spec.rsplit(".", 1)[0]
        if pkg in self.jvm_pkg:
            return [], "unresolved"
        return [], "external"

    # -- c / c++
    def _c(self, path, spec, quoted):
        key = ("c", _dir(path), spec, quoted)
        if key in self._cache:
            return self._cache[key]
        # the including file's folder (quoted only), then the common include folders (include/,
        # src/, ...) nearest first, then the repo root. No walk up the tree: in libuv that linked
        # test/freertos/main.c's FreeRTOS "task.h" to libuv's own test/task.h.
        here = _dir(path)
        incs = sorted(getattr(self, "c_include_dirs", []),
                      key=lambda x: (-len(posixpath.commonprefix([x + "/", here + "/"])), x))
        for r in ([here] if quoted else []) + incs + [""]:
            c = _join(r, spec)
            if c and c in self.paths and c != path:
                self._cache[key] = ([c], None)
                return self._cache[key]
        self._cache[key] = ([], "unresolved" if quoted else "system")
        return self._cache[key]

    # -- c#
    def _cs(self, path, rec):
        spec = rec["spec"]
        hits = self.cs_types.get(spec)
        if hits:
            return sorted(set(h for h in hits if h != path)), None
        files = [p for p in self.cs_ns.get(spec, []) if p != path]
        if files or spec in self.cs_ns:
            words = self.facts.get(path, {}).get("words") or set()
            hits = [p for p in files if any(s["name"] in words for s in self.facts.get(p, {}).get("symbols", [])
                                            if s["kind"] in {"class", "struct", "interface", "enum"})]
            return sorted(set(hits)), None
        if spec.split(".")[0] in CS_SYSTEM:
            return [], "system"
        first = spec.split(".")[0]
        if any(ns.split(".")[0] == first for ns in self.cs_ns):
            return [], "unresolved"
        return [], "external"

    # -- php
    def _php(self, path, rec):
        spec = rec["spec"]
        if rec.get("type") == "path":
            s = spec.lstrip("/") if rec.get("dir_relative") else spec
            if spec.startswith("/") and not rec.get("dir_relative"):
                return [], "system"
            for base in (_dir(path), ""):
                c = _join(base, s)
                if c in self.paths:
                    return [c], None
            return [], "unresolved"
        for prefix, d in self.psr4:
            if spec == prefix or spec.startswith(prefix + "\\"):
                rest = spec[len(prefix):].strip("\\").replace("\\", "/")
                c = _join(d, rest + ".php")
                if c in self.paths:
                    return [c], None
        hits = self.php_classes.get(spec)
        if hits:
            return sorted(set(h for h in hits if h != path)), None
        if any(spec.startswith(p + "\\") or spec == p for p, _ in self.psr4):
            return [], "unresolved"
        return [], "external"

    # -- ruby
    def _ruby(self, path, rec):
        spec, typ = rec["spec"], rec.get("type")
        if "#{" in spec:
            return [], "dynamic"
        if typ == "ruby-require_relative":
            return self._relative_file(path, spec, exts=("", ".rb"))
        if spec.startswith((".", "/")):
            return self._relative_file(path, spec, exts=("", ".rb"))
        d = _dir(path)
        while True:
            c = _join(d, "lib", spec + ("" if spec.endswith(".rb") else ".rb"))
            if c in self.paths:
                return [c], None
            if not d:
                break
            d = _dir(d)
        return [], "external"

    # -- shell
    _SH_SELF = re.compile(r'^\$\(\s*dirname\s+"?\$(?:0|\{0\}|\{BASH_SOURCE(?:\[0\])?\}|BASH_SOURCE)"?\s*\)'
                          r'|^\$\{(?:0|BASH_SOURCE(?:\[0\])?)%/\*\}')

    def _shell(self, path, rec):
        spec = rec["spec"].strip("'\"")
        dir_vars = rec.get("dir_vars") or {}
        here = _dir(path)
        m = self._SH_SELF.match(spec)
        if m:
            spec = spec[m.end():].lstrip('"').lstrip("/")
            return self._relative_file(path, spec, roots=[here])
        vm = re.match(r'^\$\{?([A-Za-z_]\w*)\}?"?/?', spec)
        if vm:
            if vm.group(1) in dir_vars:
                base = here
                for _ in range(dir_vars[vm.group(1)]):
                    base = _dir(base) if base else None
                if base is None:
                    return [], "unresolved"
                return self._relative_file(path, spec[vm.end():].lstrip('"/'), roots=[base])
            return [], "dynamic"
        if "$" in spec or "`" in spec:
            return [], "dynamic"
        if spec.startswith("/"):
            return [], "system"
        if spec.startswith("~"):
            return [], "external"
        return self._relative_file(path, spec)

    def _powershell(self, path, rec):
        spec = rec["spec"]
        if spec.startswith("$PSScriptRoot"):
            return self._relative_file(path, spec[len("$PSScriptRoot"):].lstrip("\\/"), roots=[_dir(path)])
        if "$" in spec:
            return [], "dynamic"
        if "/" in spec or "\\" in spec or spec.endswith((".ps1", ".psm1", ".psd1")):
            return self._relative_file(path, spec.replace("\\", "/"))
        return [], "external"

    def _dart(self, path, spec):
        if spec.startswith("dart:"):
            return [], "system"
        if spec.startswith("package:"):
            name, _, rest = spec[8:].partition("/")
            lib = getattr(self, "dart_pkgs", {}).get(name)
            if lib is not None:
                c = _join(lib, rest)
                return ([c], None) if c in self.paths else ([], "unresolved")
            return [], "external"
        return self._relative_file(path, spec, roots=[_dir(path)])

    # -- shared
    def _relative_file(self, path, spec, exts=("",), also_root=True, roots=None, include_dirs=False):
        if roots is None:
            roots = [_dir(path)] + ([""] if also_root else [])
            if include_dirs:
                roots += getattr(self, "c_include_dirs", [])
        for r in roots:
            for ext in exts:
                c = _join(r, spec + ext) if not spec.endswith(ext) or not ext else _join(r, spec)
                if c and c in self.paths and c != path:
                    return [c], None
        return [], "unresolved"
