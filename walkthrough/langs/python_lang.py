"""Python: imports, symbols and script detection from the `ast` module. Standard library only.

Besides `import` statements this reads the imports Python code does by path, as long as the
path is built from `__file__` and string constants:

    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    spec_from_file_location("x", os.path.join(_REPO, "skills", "x", "h1_reference.py"))
    runpy.run_path(Path(__file__).resolve().parents[1] / "scripts" / "setup.py")

`PathEval` evaluates such expressions statically: `__file__`, string constants, module-level
names assigned once, `os.path.{dirname,abspath,realpath,normpath,join}`, `Path(...)`,
`.parent`, `.parents[n]`, `.resolve()`, `.absolute()`, `.joinpath()`, `/` and `+`. Anything
else (environment variables, the working directory, f-strings, function arguments) makes the
import `dynamic`. Nothing is executed.
"""
import ast
import posixpath
import re
import warnings

from .text import ast_line_map

MAX_EVAL_DEPTH = 20

_FALLBACK_IMPORT = re.compile(r"^[ \t]*import[ \t]+([\w.]{1,300}(?:[ \t]*,[ \t]*[\w.]{1,300}){0,30})", re.M)
_FALLBACK_FROM = re.compile(r"^[ \t]*from[ \t]+(\.{0,10}[\w.]{0,300})[ \t]+import[ \t]+\(?[ \t]*"
                            r"([\w*]{1,200}(?:[ \t]*,[ \t]*\w{1,200}){0,50})", re.M)
_MAIN_GUARD = re.compile(r"^if[ \t]+__name__[ \t]*==[ \t]*['\"]__main__['\"]", re.M)


def _dotted(node) -> str | None:
    """`os.path.join` for an Attribute chain, without recursion."""
    parts = []
    for _ in range(10):
        if isinstance(node, ast.Attribute):
            parts.append(node.attr)
            node = node.value
        elif isinstance(node, ast.Name):
            parts.append(node.id)
            return ".".join(reversed(parts))
        else:
            return None
    return None


class PathEval:
    """Static evaluation of path expressions; values are ("path", repo-relative posix path)
    or ("str", a string constant). None when the value cannot be known without running code."""

    def __init__(self, tree, importer: str):
        self.importer = importer
        self.assigns = {}
        counts = {}
        for node in tree.body:
            targets = []
            if isinstance(node, ast.Assign):
                targets = [t for t in node.targets if isinstance(t, ast.Name)]
                value = node.value
            elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.value:
                targets, value = [node.target], node.value
            for t in targets:
                counts[t.id] = counts.get(t.id, 0) + 1
                self.assigns[t.id] = value
        for name, n in counts.items():
            if n > 1:                      # reassigned: the value depends on the order of execution
                self.assigns[name] = None

    def eval(self, node, depth=0):
        if depth > MAX_EVAL_DEPTH:
            return None
        d = depth + 1
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            return ("str", node.value)
        if isinstance(node, ast.Name):
            if node.id == "__file__":
                return ("path", self.importer)
            v = self.assigns.get(node.id)
            return self.eval(v, d) if v is not None else None
        if isinstance(node, ast.Attribute):
            if node.attr == "parent":
                return self._up(self.eval(node.value, d), 1)
            return None
        if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Attribute) \
                and node.value.attr == "parents":
            idx = node.slice
            if isinstance(idx, ast.Constant) and isinstance(idx.value, int) and 0 <= idx.value < 50:
                return self._up(self.eval(node.value.value, d), idx.value + 1)
            return None
        if isinstance(node, ast.BinOp):
            left, right = self.eval(node.left, d), self.eval(node.right, d)
            if isinstance(node.op, ast.Div):
                return self._join(left, [right])
            if isinstance(node.op, ast.Add) and left and right and right[0] == "str":
                if left[0] == "str":
                    return ("str", left[1] + right[1])
                if right[1].startswith(("/", "\\")):
                    return self._join(left, [("str", right[1].lstrip("/\\"))])
            return None
        if isinstance(node, ast.Call):
            name = _dotted(node.func) or ""
            last = name.rsplit(".", 1)[-1]
            args = node.args
            if isinstance(node.func, ast.Attribute) and last in {"resolve", "absolute", "expanduser"} \
                    and not args:
                return self.eval(node.func.value, d)
            if isinstance(node.func, ast.Attribute) and last == "joinpath":
                return self._join(self.eval(node.func.value, d), [self.eval(a, d) for a in args])
            if last in {"abspath", "realpath", "normpath", "fspath", "str", "expanduser"} and len(args) == 1:
                return self.eval(args[0], d)
            if last == "dirname" and len(args) == 1:
                return self._up(self.eval(args[0], d), 1)
            if last == "join" and args and name in {"os.path.join", "path.join", "join", "osp.join"}:
                return self._join(self.eval(args[0], d), [self.eval(a, d) for a in args[1:]])
            if last in {"Path", "PurePath", "PosixPath"} and args:
                return self._join(self.eval(args[0], d), [self.eval(a, d) for a in args[1:]])
        return None

    @staticmethod
    def _up(v, n):
        if not v or v[0] != "path":
            return None
        p = v[1]
        for _ in range(n):
            if p in ("", "."):
                return None              # above the repo root
            p = posixpath.dirname(p)
        return ("path", p)

    @staticmethod
    def _join(base, rest):
        if not base or any(r is None or r[0] != "str" for r in rest):
            return None
        parts = [r[1].replace("\\", "/") for r in rest]
        if any(p.startswith("/") for p in parts):
            return None
        if base[0] == "str":
            if base[1].startswith("/"):
                return None
            return ("str", posixpath.join(base[1], *parts))
        joined = posixpath.normpath(posixpath.join(base[1] or ".", *parts))
        if joined == ".":
            joined = ""
        if joined.startswith(".."):
            return None
        return ("path", joined)

    def repo_path(self, node):
        """The repo-relative path an expression evaluates to, or None."""
        try:
            v = self.eval(node)
        except (RecursionError, MemoryError):
            return None
        return v[1] if v and v[0] == "path" else None


def _source(lines_text, node) -> str:
    """The first line of a node's source, short, for a `dynamic` import's spec."""
    try:
        row = lines_text[node.lineno - 1]
        return row[node.col_offset:node.col_offset + 80].strip() or row.strip()[:80]
    except (IndexError, AttributeError):
        return "?"


def python_facts(text: str, path: str) -> dict:
    """{imports, symbols, is_script, extra_roots} for one Python source."""
    if text.startswith("﻿"):
        text = text[1:]   # a UTF-8 BOM: ast rejects it in a str; it is not a line break, so lines stay
    try:
        with warnings.catch_warnings():       # the scanned code's own SyntaxWarnings are not ours to print
            warnings.simplefilter("ignore")
            tree = ast.parse(text)
    except (SyntaxError, ValueError, MemoryError, RecursionError):
        # crafted or generated code can overflow the parser ("Parser stack overflowed" is a
        # MemoryError, deep expression chains a RecursionError, null bytes a ValueError);
        # Python 2 code is a SyntaxError. Fall back to line patterns.
        return _fallback(text)
    conv = ast_line_map(text) or (lambda n: n)
    imports, extra_roots = [], []
    src_lines = None
    pe = None
    try:
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for a in node.names:
                    imports.append({"spec": a.name, "line": conv(node.lineno), "type": "import"})
            elif isinstance(node, ast.ImportFrom):
                spec = "." * node.level + (node.module or "")
                imports.append({"spec": spec, "line": conv(node.lineno), "type": "from",
                                "names": [a.name for a in node.names if a.name != "*"]})
            elif isinstance(node, ast.Call):
                name = _dotted(node.func) or ""
                last = name.rsplit(".", 1)[-1]
                if last not in {"import_module", "__import__", "spec_from_file_location", "run_path",
                                "run_module", "SourceFileLoader", "insert", "append"}:
                    continue
                if last in {"insert", "append"}:
                    if not name.endswith("sys.path." + last) and name != "path." + last:
                        continue
                    arg = node.args[-1] if node.args else None
                    if arg is not None:
                        if pe is None:
                            pe = PathEval(tree, path)
                        p = pe.repo_path(arg)
                        if p is not None:
                            extra_roots.append(p)
                    continue
                if src_lines is None:
                    src_lines = re.split("\r\n|\n|\r", text)   # indexed by ast line numbers
                line = conv(node.lineno)
                if last in {"import_module", "__import__", "run_module"}:
                    if last == "import_module" and "importlib" not in name and name != "import_module":
                        continue
                    a = node.args[0] if node.args else None
                    if isinstance(a, ast.Constant) and isinstance(a.value, str) and a.value:
                        imports.append({"spec": a.value, "line": line, "type": "import"})
                    else:
                        imports.append({"spec": _source(src_lines, node), "line": line, "type": "dynamic"})
                    continue
                # loads by file path
                arg = node.args[1] if last in {"spec_from_file_location", "SourceFileLoader"} and \
                    len(node.args) > 1 else (node.args[0] if last == "run_path" and node.args else None)
                if arg is None:
                    for kw in node.keywords:
                        if kw.arg in {"location", "path", "path_name"}:
                            arg = kw.value
                if arg is None:
                    continue
                if pe is None:
                    pe = PathEval(tree, path)
                p = pe.repo_path(arg)
                if p is not None:
                    imports.append({"spec": p, "line": line, "type": "path"})
                else:
                    imports.append({"spec": _source(src_lines, node), "line": line, "type": "dynamic"})
    except (RecursionError, MemoryError):
        pass
    symbols, is_script = _symbols(tree, conv)
    return {"imports": imports, "symbols": symbols, "is_script": is_script, "extra_roots": extra_roots}


def _symbols(tree, conv):
    symbols, is_script = [], False
    stack = [(tree.body, None)]
    while stack:
        body, parent = stack.pop()
        for node in body:
            if isinstance(node, ast.ClassDef):
                symbols.append({"name": node.name, "kind": "class", "line": conv(node.lineno),
                                "end_line": conv(getattr(node, "end_lineno", node.lineno)),
                                "parent": parent, "exact": True})
                stack.append((node.body, node.name))
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                symbols.append({"name": node.name, "kind": "method" if parent else "function",
                                "line": conv(node.lineno),
                                "end_line": conv(getattr(node, "end_lineno", node.lineno)),
                                "parent": parent, "exact": True})
            elif parent is None and isinstance(node, (ast.Assign, ast.AnnAssign)):
                targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                for t in targets:
                    if isinstance(t, ast.Name) and len(t.id) > 1 and t.id.isupper():
                        symbols.append({"name": t.id, "kind": "constant", "line": conv(node.lineno),
                                        "end_line": conv(getattr(node, "end_lineno", node.lineno)),
                                        "parent": None, "exact": True})
            elif parent is None and isinstance(node, ast.If) and _mentions_main(node.test):
                is_script = True
    return symbols, is_script


def _mentions_main(test) -> bool:
    """True for `if __name__ == "__main__":`. Looks at names and string constants, without
    ast.unparse, which recurses and can fail on a deeply nested test."""
    for n in ast.walk(test):
        if isinstance(n, ast.Constant) and isinstance(n.value, str) and "__main__" in n.value:
            return True
        if isinstance(n, ast.Name) and n.id == "__main__":
            return True
    return False


def _fallback(text: str) -> dict:
    """Imports and symbols by line patterns, for files `ast` cannot parse (Python 2, crafted)."""
    from .symbols import indent_symbols
    from .text import Lines
    lines = Lines(text)
    imports = []
    for m in _FALLBACK_IMPORT.finditer(text):
        for spec in m.group(1).split(","):
            imports.append({"spec": spec.strip(), "line": lines.line_of(m.start()), "type": "import"})
    for m in _FALLBACK_FROM.finditer(text):
        names = [n.strip() for n in m.group(2).split(",") if n.strip() and n.strip() != "*"]
        imports.append({"spec": m.group(1), "line": lines.line_of(m.start()), "type": "from",
                        "names": names})
    try:
        symbols = indent_symbols("python", text)
    except (RecursionError, MemoryError):
        symbols = []
    return {"imports": imports, "symbols": symbols,
            "is_script": bool(_MAIN_GUARD.search(text)), "extra_roots": []}
