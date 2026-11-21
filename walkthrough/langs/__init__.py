"""Languages for the repo map: detection, kinds, symbols and imports. Standard library only,
no model calls, and nothing from the scanned repo is ever run or imported.

    detect(path)                    -> (language, kind)
    extract(language, text, path)   -> {imports, symbols, is_script, ...}
    notebook_cells(text)            -> the code and markdown cells of a .ipynb, with raw line numbers

Every parser here is wrapped so that a crafted file degrades to "no symbols, no imports"
instead of stopping the scan (see `extract`).
"""
import json
import re

from . import imports as I
from . import symbols as S
from .python_lang import python_facts
from .text import (C_LIKE, CPP, CSHARP, DART, GO, HASH, HASKELL, HEREDOC, HCL, JAVA, JS, KOTLIN, LUA, PHP,
                   POWERSHELL, RUST, SHELL, SQL, SWIFT, Lines, mask, split_lines)

LANGUAGES = {
    ".py": "python", ".pyw": "python", ".pyi": "python",
    ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".ts": "typescript", ".tsx": "typescript", ".mts": "typescript", ".cts": "typescript",
    ".go": "go", ".rs": "rust", ".java": "java", ".kt": "kotlin", ".kts": "kotlin",
    ".scala": "scala", ".sc": "scala", ".groovy": "groovy", ".gradle": "groovy",
    ".c": "c", ".h": "c", ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".c++": "cpp", ".hpp": "cpp",
    ".hh": "cpp", ".hxx": "cpp", ".h++": "cpp", ".ipp": "cpp", ".inl": "cpp", ".tpp": "cpp",
    ".cs": "csharp", ".swift": "swift", ".m": "objective-c", ".mm": "objective-c",
    ".rb": "ruby", ".rake": "ruby", ".gemspec": "ruby", ".php": "php", ".dart": "dart",
    ".lua": "lua", ".r": "r", ".jl": "julia", ".ex": "elixir", ".exs": "elixir",
    ".hs": "haskell", ".lhs": "haskell", ".sh": "shell", ".bash": "shell", ".zsh": "shell",
    ".ksh": "shell", ".fish": "shell", ".ps1": "powershell", ".psm1": "powershell",
    ".psd1": "powershell", ".sql": "sql", ".tf": "terraform", ".tfvars": "terraform",
    ".hcl": "terraform", ".s": "assembly", ".asm": "assembly", ".agc": "agc-assembly",
    ".ipynb": "notebook",
    ".yaml": "yaml", ".yml": "yaml", ".toml": "toml", ".json": "json", ".jsonc": "json",
    ".json5": "json", ".ini": "ini", ".cfg": "ini", ".conf": "ini", ".properties": "properties",
    ".xml": "xml", ".plist": "xml", ".env": "dotenv",
    ".md": "markdown", ".markdown": "markdown", ".mdx": "markdown", ".rst": "restructuredtext",
    ".adoc": "asciidoc", ".txt": "plaintext", ".org": "org", ".tex": "latex",
    ".html": "html", ".htm": "html", ".css": "css", ".scss": "css", ".sass": "css",
    ".less": "css", ".vue": "vue", ".svelte": "svelte", ".proto": "protobuf",
    ".graphql": "graphql", ".gql": "graphql", ".cmake": "cmake", ".mk": "makefile",
    ".bzl": "starlark", ".pl": "perl", ".pm": "perl", ".erl": "erlang", ".clj": "clojure",
    ".csv": "csv", ".tsv": "csv", ".jsonl": "jsonl", ".ndjson": "jsonl", ".svg": "svg",
    ".lock": "lockfile", ".sum": "lockfile",
    ".ru": "ruby", ".podspec": "ruby", ".rdoc": "restructuredtext", ".1": "manpage", ".man": "manpage",
    ".pbxproj": "config", ".xcscheme": "xml", ".xcworkspacedata": "xml", ".xctestplan": "json",
    ".xcprivacy": "xml", ".storyboard": "xml", ".xib": "xml", ".csproj": "xml", ".sln": "config",
    ".props": "xml", ".targets": "xml", ".editorconfig": "config",
}
NAMED = {
    "dockerfile": "dockerfile", "containerfile": "dockerfile", "makefile": "makefile",
    "gnumakefile": "makefile", "rakefile": "ruby", "gemfile": "ruby", "vagrantfile": "ruby",
    "podfile": "ruby", "jenkinsfile": "groovy", "procfile": "procfile", "cmakelists.txt": "cmake",
    "build": "starlark", "build.bazel": "starlark", "workspace": "starlark",
    "license": "plaintext", "licence": "plaintext", "copying": "plaintext", "authors": "plaintext",
    "notice": "plaintext", "readme": "plaintext", "changelog": "plaintext", "contributors": "plaintext",
    "codeowners": "config", "owners": "plaintext", "go.mod": "config", "go.work": "config",
    "unlicense": "plaintext", "pipfile": "toml", "brewfile": "ruby", "justfile": "makefile",
}
SHEBANGS = {"bash": "shell", "sh": "shell", "zsh": "shell", "ksh": "shell", "dash": "shell",
            "fish": "shell", "python": "python", "python3": "python", "python2": "python",
            "node": "javascript", "deno": "typescript", "ruby": "ruby", "perl": "perl",
            "php": "php", "lua": "lua", "Rscript": "r", "julia": "julia", "pwsh": "powershell",
            "elixir": "elixir"}
_SHEBANG = re.compile(r"#![ \t]*(?:/usr)?(?:/local)?/bin/(?:env[ \t]+(?:-\S{1,40}[ \t]+){0,5})?([\w.+-]{1,40})")


def detect_shebang(first_line: str) -> str | None:
    """The language a `#!` line names, for files whose name says nothing (bin/release)."""
    m = _SHEBANG.match(first_line[:200])
    if not m:
        return None
    name = m.group(1)
    return SHEBANGS.get(name) or SHEBANGS.get(re.sub(r"[\d.]+$", "", name))


DOC = {"markdown", "restructuredtext", "asciidoc", "plaintext", "org", "latex", "manpage"}
CONFIG = {"yaml", "toml", "json", "ini", "properties", "xml", "dotenv", "config", "lockfile", "procfile"}
DATA = {"csv", "jsonl", "svg"}

# languages whose symbols come from brace matching (the `symbols.BRACE_LANGS` classifier)
_PROFILES = {
    "c": CPP, "cpp": CPP, "objective-c": C_LIKE, "java": JAVA, "groovy": JAVA, "csharp": CSHARP,
    "kotlin": KOTLIN, "scala": KOTLIN, "swift": SWIFT, "dart": DART, "go": GO, "rust": RUST,
    "javascript": JS, "typescript": JS, "php": PHP, "shell": SHELL, "powershell": POWERSHELL,
    "r": HASH, "terraform": HCL, "ruby": HASH, "elixir": HEREDOC, "julia": HEREDOC, "lua": LUA,
    "haskell": HASKELL, "sql": SQL, "starlark": HASH, "cmake": HASH, "perl": HASH,
}
_GO_PACKAGE_MAIN = re.compile(r"^package[ \t]+main\b", re.M)
_GO_FUNC_MAIN = re.compile(r"^func[ \t]+main[ \t]*\(", re.M)
_MAIN = {
    "rust": re.compile(r"^[ \t]*(?:pub[ \t]+)?(?:async[ \t]+)?fn[ \t]+main[ \t]*\(", re.M),
    "java": re.compile(r"\bstatic[ \t]+(?:final[ \t]+)?void[ \t]+main[ \t]*\(", re.M),
    "groovy": re.compile(r"\bstatic[ \t]+(?:final[ \t]+)?void[ \t]+main[ \t]*\(", re.M),
    "kotlin": re.compile(r"^[ \t]*fun[ \t]+main[ \t]*\(", re.M),
    "scala": re.compile(r"\bdef[ \t]+main[ \t]*\(|\bextends[ \t]+App\b|@main\b", re.M),
    "csharp": re.compile(r"\bstatic[ \t]+(?:async[ \t]+)?(?:void|int|Task(?:<int>)?)[ \t]+Main[ \t]*\(", re.M),
    "c": re.compile(r"^(?:int|void)[ \t]+main[ \t]*\(", re.M),
    "cpp": re.compile(r"^(?:int|void|auto)[ \t]+main[ \t]*\(", re.M),
    "objective-c": re.compile(r"^int[ \t]+main[ \t]*\(", re.M),
    "swift": re.compile(r"^@main\b", re.M),
    "dart": re.compile(r"^(?:void|Future<void>)[ \t]+main[ \t]*\(", re.M),
}


TEMPLATE_SUFFIXES = (".example", ".sample", ".template", ".tmpl", ".dist", ".orig", ".bak", ".in", ".j2")


def detect(rel_path: str) -> tuple[str, str]:
    """(language, kind) for a text file. Unknown extensions are ("text", "code").
    A template copy is detected by the name under its suffix: .env.example is a dotenv file."""
    name = rel_path.rsplit("/", 1)[-1]
    low = name.lower()
    for suf in TEMPLATE_SUFFIXES:
        inner = name[:-len(suf)]
        # .env.example -> .env, app.yml.dist -> app.yml, Makefile.in -> Makefile
        if low.endswith(suf) and inner and (inner.lower() in NAMED or "." in inner):
            return detect(inner)
    if low in NAMED:
        lang = NAMED[low]
    elif low.startswith(("dockerfile", "containerfile")) or low.endswith(".dockerfile"):
        lang = "dockerfile"
    elif low.startswith("makefile"):
        lang = "makefile"
    else:
        dot = name.rfind(".")
        ext = name[dot:] if dot > 0 else ""
        if ext == ".S":
            lang = "assembly"
        elif ext.lower() in LANGUAGES:
            lang = LANGUAGES[ext.lower()]
        elif dot == 0 or (dot < 0 and low.startswith(".")):
            lang = "config"             # .gitignore, .editorconfig, .prettierrc, ...
        elif low.split(".")[0] in {"license", "licence", "copying", "readme", "changelog", "authors",
                                   "notice", "contributing"} or re.match(r"^(?:license|licence|copying)[-_]|"
                                                                          r"^[\w-]{0,20}[-_](?:license|licence)$", low):
            lang = "plaintext"
        else:
            lang = "text"
    if lang == "notebook":
        kind = "notebook"
    elif lang in DOC:
        kind = "doc"
    elif lang in CONFIG:
        kind = "config"
    elif lang in DATA:
        kind = "data"
    else:
        kind = "code"
    return lang, kind


def empty_facts() -> dict:
    return {"imports": [], "symbols": [], "is_script": False}


def extract(lang: str, text: str, path: str) -> dict:
    """Imports (as records for the resolver), symbols and script status for one file.
    Never raises: a parser that fails leaves that file with no symbols or imports."""
    try:
        facts = _extract(lang, text, path)
    except Exception:  # noqa: BLE001  one crafted file must never stop the scan
        facts = empty_facts()
    facts["symbols"] = S.cap(facts.get("symbols") or [])
    return facts


def _extract(lang: str, text: str, path: str) -> dict:
    if lang == "python":
        return python_facts(text, path)
    if lang == "notebook":
        return notebook_facts(text, path)
    lines = Lines(text)
    facts = empty_facts()
    shebang = text.startswith("#!")
    if lang == "agc-assembly":
        facts["symbols"] = S.agc_symbols(text)
        facts["imports"] = I.agc_imports(text, lines)
        return facts
    if lang == "assembly":
        facts["symbols"] = S.asm_symbols(text)
        facts["imports"] = I.asm_imports(text, lines)
        return facts
    if lang == "markdown":
        facts["symbols"] = S.markdown_symbols(text)
        return facts
    if lang == "makefile":
        facts["symbols"] = S.make_symbols(text)
        facts["imports"] = I.make_imports(text, lines)
        return facts
    if lang == "dockerfile":
        facts["symbols"] = S.dockerfile_symbols(text)
        return facts
    if lang == "toml":
        facts["symbols"] = S.toml_symbols(text)
        return facts
    if lang == "yaml":
        facts["symbols"] = S.yaml_symbols(text)
        return facts
    if lang in {"vue", "svelte"}:
        facts["imports"] = I.js_imports(text, text, lines, raw_only=True)
        return facts
    prof = _PROFILES.get(lang)
    if prof is None:
        return facts
    masked = mask(text, prof)
    if lang in S.BRACE_LANGS or lang in {"c", "cpp"}:
        blang = "cpp" if lang == "c" else lang
        syms = S.brace_symbols(blang, text, masked, lines)
        taken = {(s["name"], s["line"]) for s in syms}
        syms += S.line_decls(blang, masked, lines, taken)
        if lang == "objective-c":
            syms = _objc_classes(text, syms)
        facts["symbols"] = syms
    elif lang in {"ruby", "lua", "elixir", "julia"}:
        facts["symbols"] = S.indent_symbols(lang, text)
    elif lang == "haskell":
        facts["symbols"] = S.haskell_symbols(text)
    elif lang == "sql":
        facts["symbols"] = S.sql_symbols(text, masked, lines)
    elif lang == "starlark":
        facts["symbols"] = S.indent_symbols("python", text)

    if lang in {"javascript", "typescript"}:
        facts["imports"] = I.js_imports(text, masked, lines)
    elif lang == "go":
        facts["imports"] = I.go_imports(text, masked, lines)
        facts.update(I.go_extra(masked))
    elif lang == "rust":
        facts["imports"] = I.rust_imports(text, masked, lines)
    elif lang in {"java", "kotlin", "scala", "groovy"}:
        facts["imports"] = I.jvm_imports(lang, text, masked, lines)
        facts["package"] = I.jvm_package(masked)
        facts["words"] = I.words(masked)
    elif lang in {"c", "cpp", "objective-c"}:
        facts["imports"] = I.c_imports(text, masked, lines)
    elif lang == "csharp":
        facts["imports"] = I.cs_imports(text, masked, lines)
        facts["namespaces"] = sorted(set(I.CS_NAMESPACE.findall(masked)))
        facts["words"] = I.words(masked)
    elif lang == "php":
        facts["imports"] = I.php_imports(text, masked, lines)
        ns = I.PHP_NAMESPACE.search(masked)
        facts["package"] = ns.group(1) if ns else None
    elif lang == "ruby":
        facts["imports"] = I.ruby_imports(text, masked, lines)
    elif lang == "shell":
        facts["imports"] = I.shell_imports(text, masked, lines)
    elif lang == "powershell":
        facts["imports"] = I.powershell_imports(text, masked, lines)
    elif lang == "dart":
        facts["imports"] = I.dart_imports(text, masked, lines)
    elif lang == "lua":
        facts["imports"] = I.lua_imports(text, masked, lines)
    elif lang == "r":
        facts["imports"] = I.r_imports(text, masked, lines)
    elif lang == "julia":
        facts["imports"] = I.julia_imports(text, masked, lines)
    elif lang == "elixir":
        facts["imports"] = I.elixir_imports(text, masked, lines)
        facts["declares"] = I.ELIXIR_MODULE.findall(masked)
    elif lang == "haskell":
        facts["imports"] = I.haskell_imports(text, masked, lines)
        facts["declares"] = I.HS_MODULE.findall(masked)[:1]
    elif lang == "swift":
        facts["imports"] = I.swift_imports(text, masked, lines)
    elif lang == "terraform":
        facts["imports"] = I.terraform_imports(text, masked, lines)

    rx = _MAIN.get(lang)
    facts["is_script"] = bool((shebang and lang != "python") or (rx and rx.search(masked)))
    if lang == "go":        # two plain searches; one lazy span from `package main` could rescan the file per line
        facts["is_script"] = bool(_GO_PACKAGE_MAIN.search(masked) and _GO_FUNC_MAIN.search(masked))
    if lang == "rust" and re.search(r"(^|/)src/(main\.rs|bin/)", path):
        facts["is_script"] = True
    return facts


_OBJC_CLASS = re.compile(r"^@(interface|implementation|protocol)[ \t]+(\w{1,200})", re.M)


def _objc_classes(text: str, syms: list) -> list:
    """`@interface X ... @end` and `@implementation X ... @end` blocks, as classes, and the
    methods inside them get X as their parent."""
    lines = Lines(text)
    blocks = []
    for m in _OBJC_CLASS.finditer(text):
        end = text.find("\n@end", m.end())
        start_line = lines.line_of(m.start())
        end_line = lines.line_of(end + 1) if end >= 0 else start_line
        kind = "interface" if m.group(1) == "protocol" else "class"
        blocks.append({"name": m.group(2), "kind": kind, "line": start_line, "end_line": end_line,
                       "parent": None, "exact": False})
    for s in syms:
        if s["kind"] in {"method", "function"} and s["parent"] is None:
            for b in blocks:
                if b["line"] < s["line"] <= b["end_line"]:
                    s["parent"], s["kind"] = b["name"], "method"
    return syms + blocks


# ----------------------------------------------------------------------------------------------
# Notebooks: the cells, not the JSON

_MAGIC = re.compile(r"^[ \t]*[%!]")


def _cell_source(cell) -> list:
    src = cell.get("source", "")
    if isinstance(src, list):
        return [s for s in src if isinstance(s, str)]
    if isinstance(src, str):
        return [x for x in re.split(r"(?<=\n)", src) if x]   # keep the "\n", split on it only
    return []


def notebook_cells(text: str) -> list:
    """[{cell_type, source, line}] for the code and markdown cells of a notebook, where `line`
    is the raw-file line of each source line (a list, same length as the source's lines).
    Empty for files that are not notebook JSON."""
    try:
        nb = json.loads(text)
    except (ValueError, RecursionError, MemoryError):
        return []
    cells = nb.get("cells") if isinstance(nb, dict) else None
    if not isinstance(cells, list):
        # nbformat 3 keeps cells under worksheets
        ws = nb.get("worksheets") if isinstance(nb, dict) else None
        cells = [c for w in ws or [] if isinstance(w, dict) for c in (w.get("cells") or [])] \
            if isinstance(ws, list) else []
    raw_lines = split_lines(text)
    cursor, out = 0, []
    for cell in cells:
        if not isinstance(cell, dict) or cell.get("cell_type") not in {"code", "markdown"}:
            continue
        src = _cell_source(cell)
        # find the cell's "source" key, then each source line's JSON-escaped text after it
        src_line = cursor
        for j in range(cursor, min(len(raw_lines), cursor + 100000)):
            if '"source"' in raw_lines[j] or '"input"' in raw_lines[j]:
                src_line = j
                break
        pos, nums = src_line, []
        for s in src:
            enc = json.dumps(s.rstrip("\n"))[1:-1][:60]
            hit = None
            for j in range(pos, min(len(raw_lines), pos + 50)):
                if enc and enc in raw_lines[j]:
                    hit = j
                    break
            if hit is None:
                nums.append(src_line + 1)
            else:
                nums.append(hit + 1)
                pos = hit + 1
        cursor = max(pos, src_line + 1)
        out.append({"cell_type": cell["cell_type"], "source": "".join(src), "line": nums})
    return out


def notebook_facts(text: str, path: str) -> dict:
    facts = empty_facts()
    for cell in notebook_cells(text):
        if cell["cell_type"] != "code":
            continue
        src_lines = split_lines(cell["source"])
        # IPython magics and shell escapes are not Python
        code = "\n".join("" if _MAGIC.match(s) else s for s in src_lines)
        f = python_facts(code, path)
        for imp in f["imports"]:
            ln = imp.get("line") or 1
            imp["line"] = cell["line"][ln - 1] if 0 < ln <= len(cell["line"]) else (cell["line"] or [1])[0]
            facts["imports"].append(imp)
    return facts
