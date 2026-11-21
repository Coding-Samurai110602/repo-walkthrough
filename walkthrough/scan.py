"""Step 1 of the pipeline: read the repo and build the map. No model calls.

Everything the agents say later has to point back at something in this map,
so it is built from the code itself, not from a model's guess.

    python -m walkthrough.scan path/to/repo            # prints a summary
    python -m walkthrough.scan path/to/repo --json     # prints the whole map

Uses only the standard library, so it runs anywhere, including CI.
"""
import ast
import fnmatch
import hashlib
import json
import os
import re
import sys
from pathlib import Path

# Folders that are never part of what a newcomer needs to read.
SKIP_DIRS = {
    ".git", "node_modules", "__pycache__", ".venv", "venv", "env", "dist", "build",
    ".next", ".nuxt", "coverage", ".pytest_cache", ".mypy_cache", ".idea", ".vscode",
    "target", "vendor", ".tox", ".ipynb_checkpoints",
}

# Files the agents must never read: their contents could end up in a public page.
SECRET_PATTERNS = [
    ".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "id_rsa*", "*.keystore",
    "*secret*", "*credential*", "*api_key*", ".npmrc", ".pypirc",
]
SECRET_ALLOW = {"example.env", ".env.example", ".env.sample", ".env.template"}

LANGUAGES = {
    ".py": "python", ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript",
    ".ts": "typescript", ".tsx": "typescript", ".go": "go", ".rs": "rust",
    ".java": "java", ".rb": "ruby", ".php": "php", ".cs": "csharp",
    ".md": "markdown", ".ipynb": "notebook", ".json": "json", ".yaml": "yaml",
    ".yml": "yaml", ".toml": "toml", ".html": "html", ".css": "css", ".sql": "sql",
    ".sh": "shell", ".bash": "shell", ".zsh": "shell", ".tf": "terraform", ".hcl": "terraform",
}
NAMED_LANGUAGES = {"dockerfile": "dockerfile", "makefile": "makefile", "procfile": "procfile"}
CODE_LANGUAGES = {"python", "javascript", "typescript", "go", "rust", "java", "ruby", "php", "csharp",
                  "shell", "terraform", "dockerfile", "makefile", "sql"}
SCRIPT_DIRS = {"scripts", "bin"}

ENTRY_NAMES = {
    "main.py", "app.py", "manage.py", "server.py", "cli.py", "__main__.py",
    "index.js", "index.ts", "main.js", "main.ts", "server.js", "server.ts",
    "app.js", "app.ts", "main.go", "main.rs",
}
MAX_READ_BYTES = 400_000  # bigger files are listed but not parsed

# The span between `import` and `from` is capped (JS_IMPORT_SPAN characters). Unbounded, the lazy
# [^'"]*? scans to the end of the file from every `import`, so a file of many quote-free `import`
# words takes quadratic time: 'import a' * 45000 (360 KB) took 63 s. Real import lists, even
# multi-line ones, are far shorter.
JS_IMPORT_SPAN = 2000
JS_IMPORT = re.compile(
    r"""(?:import\s[^'"]{0,%d}?from\s*|import\s*\(\s*|require\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]"""
    % JS_IMPORT_SPAN,
    re.MULTILINE,
)


def _named_language(filename: str) -> str:
    """Files known by name rather than extension: Dockerfile, Dockerfile.api, Makefile."""
    base = filename.lower().split(".")[0]
    return NAMED_LANGUAGES.get(base, "other")


def is_secret(rel_path: str) -> bool:
    """True for files whose contents must never be read or shown."""
    name = Path(rel_path).name.lower()
    if name in SECRET_ALLOW:
        return False
    return any(fnmatch.fnmatch(name, p) for p in SECRET_PATTERNS)


def link_target(path: Path, root: Path) -> str | None:
    """For a symlink: the repo-relative path it resolves to, or None if it points outside the
    repo, is dangling, or loops. Such links are skipped, so nothing outside the repo is read."""
    try:
        target = path.resolve(strict=True)
    except (OSError, RuntimeError):
        return None
    if target != root and root not in target.parents:
        return None
    return target.relative_to(root).as_posix()


def _read(path: Path) -> str | None:
    try:
        if path.stat().st_size > MAX_READ_BYTES:
            return None
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None


def _python_info(text: str):
    """Imports, top-level functions and classes, and whether it runs as a script."""
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError, MemoryError, RecursionError):
        # crafted or generated code can overflow the parser ("Parser stack overflowed" is a
        # MemoryError, deep expression chains a RecursionError, null bytes a ValueError):
        # list the file like one with a syntax error instead of aborting the scan
        return [], [], False
    imports, symbols, is_script = [], [], False
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imports += [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom):
            base = "." * node.level + (node.module or "")
            imports.append(base)
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            kind = "class" if isinstance(node, ast.ClassDef) else "function"
            doc = (ast.get_docstring(node) or "").strip().split("\n")[0][:160]
            symbols.append({"name": node.name, "kind": kind, "line": node.lineno,
                            "end_line": getattr(node, "end_lineno", node.lineno), "doc": doc})
        elif isinstance(node, ast.If) and _mentions_main(node.test):
            is_script = True
    return imports, symbols, is_script


def _mentions_main(test: ast.expr) -> bool:
    """True for `if __name__ == "__main__":`. Looks at names and string constants, without
    ast.unparse, which recurses and can fail on a deeply nested test."""
    for n in ast.walk(test):
        if isinstance(n, ast.Constant) and isinstance(n.value, str) and "__main__" in n.value:
            return True
        if isinstance(n, ast.Name) and n.id == "__main__":
            return True
    return False


def _resolve_python(importer: str, target: str, py_files: dict) -> str | None:
    """Turn 'agent.tools' or '.tools' into a repo file path, if the repo has it."""
    if target.startswith("."):
        level = len(target) - len(target.lstrip("."))
        base = Path(importer).parent
        for _ in range(level - 1):
            base = base.parent
        rest = target.lstrip(".").replace(".", "/")
        stem = (base / rest).as_posix() if rest else base.as_posix()
        candidates = [stem + ".py", stem + "/__init__.py"]
    else:
        stem = target.replace(".", "/")
        candidates = [stem + ".py", stem + "/__init__.py"]
        # src/ and lib/ layouts: 'pkg.rag.graph' lives at src/pkg/rag/graph.py
        for base in ("src", "lib"):
            candidates += [f"{base}/{stem}.py", f"{base}/{stem}/__init__.py"]
        # also try relative to the importer's folder (scripts run from their own dir)
        here = Path(importer).parent.as_posix()
        if here != ".":
            candidates += [f"{here}/{stem}.py", f"{here}/{stem}/__init__.py"]
    for c in candidates:
        c = os.path.normpath(c).replace("\\", "/")
        if c in py_files:
            return c
    return None


def _resolve_js(importer: str, target: str, js_files: set) -> str | None:
    if not target.startswith("."):
        return None  # a package from node_modules, not part of the repo
    base = (Path(importer).parent / target).as_posix()
    base = os.path.normpath(base).replace("\\", "/")
    for ext in ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", "/index.ts", "/index.tsx", "/index.js"]:
        if base + ext in js_files:
            return base + ext
    return None


def module_of(rel_path: str) -> str:
    """The module a file belongs to.

    - a top-level folder is a module: tests/, scripts/, frontend/
    - in a src/ or lib/ layout, each subpackage is a module:
      src/pkg/rag/graph.py -> src/pkg/rag, and src/pkg/core.py -> src/pkg
    - in a monorepo, each package is a module: packages/web/... -> packages/web
    """
    parts = Path(rel_path).parts
    if len(parts) == 1:
        return "(root)"
    if parts[0] in {"src", "lib"}:
        if len(parts) >= 4:
            return "/".join(parts[:3])
        return "/".join(parts[:2]) if len(parts) == 3 else parts[0]
    if parts[0] in {"packages", "apps", "app"} and len(parts) > 2:
        return f"{parts[0]}/{parts[1]}"
    return parts[0]


def scan(repo_root: str) -> dict:
    root = Path(repo_root).resolve()
    files, skipped_secrets = {}, []

    for dirpath, dirnames, filenames in os.walk(root):
        # os.walk does not descend into symlinked folders (followlinks=False); links that point
        # outside the repo are also dropped from the listing.
        dirnames[:] = sorted(d for d in dirnames if (d not in SKIP_DIRS and not d.startswith(".")
                                                     or d in {".github"})
                             and not (os.path.islink(os.path.join(dirpath, d))
                                      and link_target(Path(dirpath) / d, root) is None))
        for fn in sorted(filenames):
            full = Path(dirpath) / fn
            rel = full.relative_to(root).as_posix()
            target = rel
            if full.is_symlink():
                target = link_target(full, root)
                if target is None:               # outside the repo, dangling or looping: never read
                    continue
            if is_secret(rel) or is_secret(target):  # a link named notes.md -> .env is still a secret
                skipped_secrets.append(rel)
                continue
            lang = LANGUAGES.get(full.suffix.lower()) or _named_language(fn)
            entry = {"path": rel, "language": lang, "module": module_of(rel),
                     "lines": 0, "imports": [], "symbols": [], "is_script": False, "sha": ""}
            text = _read(full) if lang != "other" or fn in ENTRY_NAMES else None
            if text is not None:
                entry["lines"] = len(text.splitlines())
                entry["sha"] = hashlib.sha1(text.encode()).hexdigest()[:12]
                if lang == "python":
                    entry["imports"], entry["symbols"], entry["is_script"] = _python_info(text)
                elif lang in {"javascript", "typescript"}:
                    entry["imports"] = JS_IMPORT.findall(text)
            files[rel] = entry

    py_files = {p for p, f in files.items() if f["language"] == "python"}
    js_files = {p for p, f in files.items() if f["language"] in {"javascript", "typescript"}}

    # internal edges: which repo file imports which repo file
    edges = []
    for p, f in files.items():
        targets = set()
        for imp in f["imports"]:
            t = (_resolve_python(p, imp, py_files) if f["language"] == "python"
                 else _resolve_js(p, imp, js_files))
            if t and t != p:
                targets.add(t)
        f["imports_internal"] = sorted(targets)
        edges += [{"from": p, "to": t} for t in sorted(targets)]
    for f in files.values():
        f["imported_by"] = []
    for e in edges:
        files[e["to"]]["imported_by"].append(e["from"])

    # modules: groups of files, with module-to-module dependencies
    modules = {}
    for p, f in files.items():
        m = modules.setdefault(f["module"], {"id": f["module"], "files": [], "code_lines": 0,
                                             "depends_on": set(), "used_by": set()})
        m["files"].append(p)
        if f["language"] in CODE_LANGUAGES:
            m["code_lines"] += f["lines"]
    for e in edges:
        a, b = files[e["from"]]["module"], files[e["to"]]["module"]
        if a != b:
            modules[a]["depends_on"].add(b)
            modules[b]["used_by"].add(a)
    for m in modules.values():
        m["depends_on"], m["used_by"] = sorted(m["depends_on"]), sorted(m["used_by"])
        m["sha"] = hashlib.sha1("".join(files[p]["sha"] for p in m["files"]).encode()).hexdigest()[:12]

    entry_points = sorted(
        p for p, f in files.items()
        if f["language"] in CODE_LANGUAGES and (
            Path(p).name in ENTRY_NAMES or f["is_script"]
            or (f["language"] == "shell" and Path(p).parts[0] in SCRIPT_DIRS))
    )
    package_json = files.get("package.json")
    readme = next((p for p in files if Path(p).name.lower().startswith("readme") and "/" not in p), None)

    return {
        "root_name": root.name,
        "files": files,
        "edges": edges,
        "modules": dict(sorted(modules.items(), key=lambda kv: -kv[1]["code_lines"])),
        "entry_points": entry_points,
        "readme": readme,
        "has_package_json": package_json is not None,
        "skipped_secrets": skipped_secrets,
        "tree": tree_text(files),
    }


def tree_text(files: dict, max_lines: int = 300) -> str:
    """An indented file tree, the way a newcomer would see it in their editor."""
    lines, seen = [], set()
    for p in sorted(files):
        parts = p.split("/")
        for depth in range(len(parts) - 1):
            d = "/".join(parts[: depth + 1])
            if d not in seen:
                seen.add(d)
                lines.append("  " * depth + parts[depth] + "/")
        lines.append("  " * (len(parts) - 1) + parts[-1])
    if len(lines) > max_lines:
        lines = lines[:max_lines] + [f"... {len(lines) - max_lines} more entries"]
    return "\n".join(lines)


def summary(repo_map: dict) -> str:
    """A short text version of the map, small enough to put in a prompt."""
    out = [f"Repository: {repo_map['root_name']}",
           f"Files: {len(repo_map['files'])}, internal import edges: {len(repo_map['edges'])}",
           f"Entry points: {', '.join(repo_map['entry_points']) or 'none found'}",
           f"README: {repo_map['readme'] or 'none'}", "", "Modules (largest first):"]
    for m in repo_map["modules"].values():
        dep = f" -> uses {', '.join(m['depends_on'])}" if m["depends_on"] else ""
        out.append(f"- {m['id']}: {len(m['files'])} files, {m['code_lines']} code lines{dep}")
    return "\n".join(out)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("usage: python -m walkthrough.scan path/to/repo [--json]")
    result = scan(sys.argv[1])
    print(json.dumps(result, indent=2) if "--json" in sys.argv else summary(result))
