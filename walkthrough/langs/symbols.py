"""Symbol tables for the code languages other than Python. Standard library only.

Every `end_line` here is a heuristic (`exact: False`):
- brace languages: the line of the matching `}` in the masked text (comments and strings
  blanked, see text.py);
- `end`-terminated and indentation languages (Ruby, Lua, Elixir, Julia, and Python files that
  do not parse): the next line indented no deeper than the declaration;
- line-oriented files (assembly, AGC, Makefile, Dockerfile, Markdown, Haskell, SQL, TOML,
  YAML): the next symbol's line minus one, without trailing blank lines.

Brace languages: each `{` is classified by its header, the code between the previous `;`,
`{` or `}` and the brace. A header naming a type (class, struct, ...) makes a container; a
header that looks like a function signature makes a function. Only blocks whose enclosing
blocks are all containers are symbols, so local functions and callbacks inside function
bodies are left out, as ctags does. Headers are cut to HEADER_CHARS and every regex has a
bounded repeat, so a crafted file cannot make this slow.
"""
import re

from .text import Lines, match_braces, split_lines

HEADER_CHARS = 600
MAX_SYMBOLS_PER_FILE = 300

KINDS = {"function", "method", "class", "struct", "interface", "enum", "trait", "type",
         "constant", "macro", "label", "section", "module"}

CONTROL = {"if", "for", "while", "switch", "catch", "return", "new", "throw", "else", "do",
           "try", "finally", "synchronized", "using", "lock", "fixed", "foreach", "when",
           "match", "select", "sizeof", "typeof", "delete", "function", "defer", "go",
           "unsafe", "loop", "await", "yield", "case", "with", "elif", "elsif", "unless",
           "until", "in", "of", "assert", "checked", "unchecked", "guard", "repeat", "def",
           "fn", "fun", "func", "static", "operator", "alignof", "decltype", "noexcept",
           "requires", "constexpr", "foreach", "forEach", "map", "then", "is", "as"}

TYPE_KW = {"class": "class", "struct": "struct", "union": "struct", "interface": "interface",
           "enum": "enum", "trait": "trait", "record": "class", "object": "class",
           "protocol": "interface", "namespace": "module", "module": "module", "mod": "module",
           "mixin": "class", "actor": "class"}

# per language: which type keywords count, and which function keyword (if any)
BRACE_LANGS = {
    "c": ({"struct", "union", "enum"}, None),
    "cpp": ({"class", "struct", "union", "enum", "namespace"}, None),
    "objective-c": ({"struct", "union", "enum"}, None),
    "java": ({"class", "interface", "enum", "record"}, None),
    "groovy": ({"class", "interface", "enum", "trait"}, "def"),
    "csharp": ({"class", "struct", "interface", "enum", "record", "namespace"}, None),
    "kotlin": ({"class", "interface", "object"}, "fun"),
    "scala": ({"class", "trait", "object"}, "def"),
    "swift": ({"class", "struct", "enum", "protocol", "actor"}, "func"),
    "dart": ({"class", "enum", "mixin"}, None),
    "go": (set(), "func"),
    "rust": ({"struct", "enum", "trait", "union", "mod"}, "fn"),
    "javascript": ({"class"}, "function"),
    "typescript": ({"class", "interface", "enum", "namespace", "module"}, "function"),
    "php": ({"class", "interface", "trait", "enum", "namespace"}, "function"),
    "shell": (set(), "function"),
    "powershell": ({"class", "enum"}, "function"),
    "r": (set(), None),
    "terraform": (set(), None),
}

_NAME = r"[A-Za-z_$][\w$]{0,200}"
_ATTRS = re.compile(r"\A(?:\s|@[\w.]{1,200}(?:\([^()]{0,400}\))?|#\[[^\]]{0,400}\]|\[[\w.]{1,200}"
                    r"(?:\([^()]{0,400}\))?\])+")
_TEMPLATE = re.compile(r"\btemplate\s*<")
_GO_FUNC = re.compile(r"\bfunc\s*(?:\(\s*(?:\w{1,100}\s+)?\*?\s*([\w.]{1,200})(?:\[[^\]]{0,200}\])?"
                      r"\s*\)\s*)?([A-Za-z_]\w{0,200})")
_GO_TYPE = re.compile(r"(?:\btype[ \t]+|^[ \t]*)([A-Za-z_]\w{0,200})(?:\[[^\]\n]{0,200}\])?"
                      r"[ \t]+(struct|interface)[ \t]*\Z", re.M)
_RUST_IMPL = re.compile(r"\bimpl\b(?:\s*<[^{]{0,300}?>)?\s+(?:[^{]{0,300}?\bfor\s+)?(?:dyn\s+)?"
                        r"([\w:]{1,200})")
_RUST_MACRO = re.compile(r"\bmacro_rules!\s*([A-Za-z_]\w{0,200})")
_SWIFT_EXT = re.compile(r"\bextension\s+([\w.]{1,200})")
_DART_EXT = re.compile(r"\bextension\s+(?:\w{1,200}\s+)?on\s+([\w.]{1,200})")
_KOTLIN_FUN_KW = re.compile(r"\bfun\b")
_LAST_IDENT = re.compile(r"(?<!\w)([A-Za-z_]\w{0,200})[ \t\n]*\Z")
_ARROW = re.compile(r"\b(?:const|let|var)\s+(" + _NAME + r")\s*(?::[^=\n]{1,200})?=\s*"
                    r"(?:async\b\s*)?(?:function\b|\(|[A-Za-z_$][\w$]{0,200}\s*=>|<)")
_PROP_ARROW = re.compile(r"(?:^|\n)[ \t]*(?:(?:public|private|protected|static|readonly|async|override)"
                         r"[ \t]+){0,5}(" + _NAME + r")\s*(?::[^=\n]{1,200})?=\s*(?:async\b\s*)?"
                         r"(?:function\b|\(|[A-Za-z_$][\w$]{0,200}\s*=>|<)")
_TS_TYPE = re.compile(r"(?:^|[\s;])type[ \t]+([A-Za-z_$][\w$]{0,200})(?:<[^=]{0,300}>)?[ \t]*=[ \t\n]*\Z")
_R_FUNC = re.compile(r"(?<![\w.])([\w.]{1,200})[ \t]*(?:<<-|<-|=)[ \t]*function[ \t]*\(")
_TF_BLOCK = re.compile(r"\A\s*(resource|data|module|variable|output|provider|locals|terraform|"
                       r"moved|import|check)\b((?:\s*\"[^\"\n]{0,200}\"){0,2})\s*\Z")
_OBJC_METHOD = re.compile(r"\A\s*[-+]\s*\([^)]{0,200}\)\s*([A-Za-z_]\w{0,200})")
_FUNC_CANDIDATE = re.compile(r"(?<![\w$~])([A-Za-z_$~][\w$]{0,200}(?:\s*::\s*~?[A-Za-z_$][\w$]{0,200}){0,8})"
                             r"\s*(?:<[^<>(){};]{0,200}>)?\s*\(")
_BAD_PRENAME = re.compile(r"[=()\"+!|^%]|->|\breturn\b|\bnew\b|\belse\b|\bthrow\b|\bcase\b|"
                          r"\bawait\b|\byield\b|\bgoto\b")
_TYPEDEF_NAME = re.compile(r"(?<![ \t\n\w])[ \t\n]{0,200}([A-Za-z_]\w{0,200})[ \t\n]{0,200}[;,\[]")


def _strip_template(h: str) -> str:
    """Drop C++ `template <...>` prefixes, so `template <class T> void f()` is not a class T."""
    for _ in range(4):
        m = _TEMPLATE.search(h)
        if not m:
            break
        depth, q = 1, m.end()
        while q < len(h) and depth:
            c = h[q]
            depth += 1 if c == "<" else -1 if c == ">" else 0
            q += 1
        h = h[:m.start()] + " " * (q - m.start()) + h[q:]
    return h


_TYPE_RX = {}
_TYPE_NAME = re.compile(r"(?<!\s)\s{1,50}(?:@\w{1,100}\s{1,50})?([A-Za-z_$][\w$.:]{0,200})")


def _type_match(h: str, kws: set):
    """The last type keyword in the header that is followed by a name: (kind, name, offset).
    `struct foo x = {` is an initializer, not a declaration, so a `=` after the name rules it out."""
    key = frozenset(kws)
    rx = _TYPE_RX.get(key)
    if rx is None:
        rx = _TYPE_RX[key] = re.compile(r"\b(enum\s+(?:class|struct)|" + "|".join(sorted(kws)) + r")\b")
    best = None
    for m in rx.finditer(h):
        kw = m.group(1).split()[0]
        nm = _TYPE_NAME.match(h, m.end())
        if nm and nm.group(1) not in TYPE_KW and nm.group(1) not in {"extends", "implements", "where"}:
            rest = h[nm.end():].replace("=>", "").replace("==", "")
            if "=" in rest:
                continue
            best = (TYPE_KW[kw], nm.group(1), nm.start(1))
        else:
            best = (TYPE_KW[kw], None, m.start())
    return best


def _func_match(h: str):
    """A function signature ending the header: (name, offset) or None."""
    for m in _FUNC_CANDIDATE.finditer(h):
        name = m.group(1)
        last = re.split(r"\s{0,20}::\s{0,20}", name)[-1]
        pre = h[:m.start()]
        if last in CONTROL or last.lstrip("~") in CONTROL:
            return None
        if _BAD_PRENAME.search(pre) or pre.rstrip().endswith("."):
            return None
        # the parameter list must close before the brace: otherwise the brace is a callback
        depth, q = 1, m.end()
        while q < len(h) and depth:
            c = h[q]
            depth += 1 if c == "(" else -1 if c == ")" else 0
            q += 1
        if depth:
            return None
        tail = h[q:]
        if "=" in tail.replace("=>", "").replace("==", "") and ":" not in tail:
            return None
        return name, m.start()
    return None


def _classify(lang: str, h: str, raw_h: str):
    """What a block's header declares: (role, kind, name, offset_in_header, parent_hint).

    role is "container" (a type: its members are symbols), "transparent" (namespace-like
    with no name, or extern "C"), "symbol" (a function: its body is opaque) or None.
    """
    kws, fkw = BRACE_LANGS[lang]
    h = _ATTRS.sub(lambda m: " " * len(m.group()), h, count=1)
    if lang == "cpp":
        h = _strip_template(h)
    if lang == "terraform":
        m = _TF_BLOCK.match(raw_h)
        if not m:
            return None
        names = re.findall(r'"([^"\n]{0,200})"', m.group(2))
        kind = {"module": "module", "variable": "constant", "output": "constant"}.get(m.group(1), "section")
        label = ".".join(([m.group(1)] if m.group(1) in {"data", "module", "variable", "output"} else [])
                         + names) or m.group(1)
        return ("symbol", kind, label, raw_h.find(m.group(1)), None)
    if lang in {"c", "cpp", "objective-c"} and re.match(r'extern\s{0,50}"', raw_h.lstrip()):
        return ("transparent", None, None, 0, None)
    if lang == "objective-c":
        m = _OBJC_METHOD.match(h)
        if m:
            return ("symbol", "method", m.group(1), m.start(1), None)
    if lang == "go":
        m = _GO_TYPE.search(h)
        if m:
            return ("container", "struct" if m.group(2) == "struct" else "interface",
                    m.group(1), m.start(1), None)
        m = None
        for m in _GO_FUNC.finditer(h):
            pass
        if m:
            recv = m.group(1).split(".")[-1] if m.group(1) else None
            return ("symbol", "method" if recv else "function", m.group(2), m.start(2), recv)
        return None
    if lang == "rust":
        k = h.rfind("impl")
        m = _RUST_IMPL.search(h, max(0, k - 1)) if k >= 0 else None
        if m:
            return ("container", None, None, m.start(), m.group(1).split("::")[-1])
        m = _RUST_MACRO.search(h)
        if m:
            return ("symbol", "macro", m.group(1), m.start(1), None)
    if lang == "swift":
        m = _SWIFT_EXT.search(h)
        if m:
            return ("container", None, None, m.start(), m.group(1).split(".")[-1])
        m = re.search(r"(?<![\w.])(init|deinit|subscript)\b[?!]?\s*[(<{]?[^{]{0,300}\Z", h)
        if m and "func" not in h[m.start():] and "=" not in h[m.start():]:
            return ("symbol", "function", m.group(1), m.start(1), None)
    if lang == "typescript":
        m = _TS_TYPE.search(h)
        if m:
            return ("symbol", "type", m.group(1), m.start(1), None)
    if lang == "dart":
        m = _DART_EXT.search(h)
        if m:
            return ("container", None, None, m.start(), m.group(1))
    if lang == "r":
        m = None
        for m in _R_FUNC.finditer(h):
            pass
        return ("symbol", "function", m.group(1), m.start(1), None) if m else None

    # a function keyword closest to the brace wins over a type keyword before it
    fm = None
    if fkw == "fun":
        # the name is the last identifier between the last `fun` and the next `(` (Kotlin
        # extension functions put a receiver first: `fun <T> List<T>.name(`)
        fpos = None
        for fm in _KOTLIN_FUN_KW.finditer(h):
            pass
        if fm:
            piece = h[fm.end():fm.end() + 300]
            cut = min([i for i in (piece.find("("), piece.find("=")) if i >= 0] or [-1])
            if cut >= 0 and piece[cut] == "(":
                lm = _LAST_IDENT.search(piece, 0, cut)
                if lm:
                    fpos = (lm.group(1), fm.end() + lm.start(1))
    elif fkw:
        fpos = None
        for m in re.finditer(r"\b" + fkw + r"\b\*?\s*(&?\s*[A-Za-z_$][\w$\-]{0,200}|\()", h):
            fpos = (m.group(1).lstrip("&").strip(), m.start(1)) if m.group(1) != "(" else None
    else:
        fpos = None
    tm = _type_match(h, kws) if kws else None
    if lang in {"javascript", "typescript"}:
        am = None
        for am in _ARROW.finditer(h):
            pass
        if not am:
            for am in _PROP_ARROW.finditer(h):
                pass
        if am and h.rstrip().endswith(("=>", ")")) and (not tm or am.start() > tm[2]):
            if am.group(1) not in CONTROL:
                return ("symbol", "function", am.group(1), am.start(1), None)
    if fpos and (not tm or fpos[1] > tm[2]):
        return ("symbol", "function", fpos[0], fpos[1], None)
    if tm and lang in {"c", "cpp", "objective-c"} and tm[1]:
        fm2 = _func_match(h)          # `struct foo *make_foo(void) {` is a function
        if fm2 and fm2[1] > tm[2]:
            tm = None
    if tm:
        kind, name, off, = tm
        if name is None:
            return ("transparent", None, None, off, None)
        if kind == "module":
            return ("container", "module", name, off, None)
        return ("container", kind, name.split("::")[-1].split(".")[-1], off, None)
    if lang in {"go", "shell", "powershell", "rust", "kotlin", "swift", "scala"}:
        if lang == "shell":
            m = re.search(r"(?<![\w:.\-])([A-Za-z_][\w:.\-]{0,200})[ \t]*\([ \t]*\)[ \t\n]*\Z", h)
            if m:
                return ("symbol", "function", m.group(1), m.start(1), None)
        return None
    fm2 = _func_match(h)
    if fm2:
        name, off = fm2
        parts = re.split(r"\s{0,20}::\s{0,20}", name)
        if len(parts) > 1:
            return ("symbol", "method", parts[-1], off + name.rfind(parts[-1]), parts[-2])
        return ("symbol", "function", name, off, None)
    return None


def brace_symbols(lang: str, text: str, masked: str, lines: Lines):
    """Symbols of a brace language, with end lines from brace matching."""
    blocks, parent = match_braces(masked)
    # per block: (role, the type name its members get as `parent`, or None)
    info = [None] * len(blocks)
    syms = []
    for i, (op, close, boundary) in enumerate(blocks):
        p = parent[i]
        # only blocks whose enclosing blocks are all containers can hold symbols
        if p >= 0 and info[p][0] not in {"container", "transparent"}:
            info[i] = ("opaque", None)
            continue
        start = max(boundary + 1, op - HEADER_CHARS)
        h, raw_h = masked[start:op], text[start:op]
        try:
            c = _classify(lang, h, raw_h)
        except (RecursionError, MemoryError):
            c = None
        if c is None:
            info[i] = ("opaque", None)
            continue
        role, kind, name, off, hint = c
        enclosing = info[p][1] if p >= 0 else None       # the enclosing type, if any
        if lang == "go" and p >= 0:
            # Go declares types only at file level; `x struct {` inside a struct is a field
            info[i] = ("opaque", None)
            continue
        if role == "container":
            # a namespace or module passes its enclosing type through; a type is the new parent
            info[i] = ("container", enclosing if kind == "module" else (name or hint))
        else:
            info[i] = (role if role == "transparent" else "opaque", enclosing)
        if not name or not kind:
            continue
        par = hint or enclosing
        if kind == "function" and par:
            kind = "method"
        line = lines.line_of(start + off)
        end = lines.line_of(close) if close is not None else line
        syms.append({"name": name, "kind": kind, "line": line, "end_line": max(end, line),
                     "parent": par, "exact": False})
        if lang in {"c", "cpp", "objective-c"} and kind in {"struct", "enum"} and close is not None:
            tm = _TYPEDEF_NAME.match(masked, close + 1)
            if tm and re.search(r"\btypedef\b", h) and tm.group(1) != name:
                syms[-1]["name"] = tm.group(1)
    # anonymous `typedef struct { ... } Name;`
    if lang in {"c", "cpp", "objective-c"}:
        for i, (op, close, boundary) in enumerate(blocks):
            if close is None or parent[i] >= 0:
                continue
            h = masked[max(boundary + 1, op - HEADER_CHARS):op]
            if re.search(r"\btypedef\s+(struct|union|enum)\s*$", h):
                tm = _TYPEDEF_NAME.match(masked, close + 1)
                if tm:
                    kind = "enum" if "enum" in h else "struct"
                    syms.append({"name": tm.group(1), "kind": kind, "line": lines.line_of(op),
                                 "end_line": lines.line_of(close), "parent": None, "exact": False})
    return syms


# ----------------------------------------------------------------------------------------------
# Declarations that have no braces: Go `type X int`, C macros, Kotlin `fun f() = x`, ...

_LINE_DECLS = {
    "c": [(re.compile(r"^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w{0,200})", re.M), "macro")],
    "cpp": [(re.compile(r"^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w{0,200})", re.M), "macro")],
    "objective-c": [(re.compile(r"^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w{0,200})", re.M), "macro")],
    "go": [(re.compile(r"^type[ \t]+([A-Za-z_]\w{0,200})(?:\[[^\]\n]{0,200}\])?[ \t]+(?!struct\b|interface\b)"
                       r"[\w*\[\].]", re.M), "type"),
           (re.compile(r"^(?:const|var)[ \t]+([A-Z]\w{0,200})\b", re.M), "constant")],
    "rust": [(re.compile(r"^[ \t]*(?:pub(?:\([^)\n]{0,100}\))?[ \t]+)?(?:const|static)[ \t]+"
                         r"(?:mut[ \t]+)?([A-Z_][A-Z0-9_]{0,200})\b", re.M), "constant"),
             (re.compile(r"^[ \t]*(?:pub(?:\([^)\n]{0,100}\))?[ \t]+)?type[ \t]+([A-Za-z_]\w{0,200})", re.M), "type"),
             (re.compile(r"^[ \t]*(?:pub(?:\([^)\n]{0,100}\))?[ \t]+)?struct[ \t]+([A-Za-z_]\w{0,200})[^{\n]{0,300};",
                         re.M), "struct")],
    # Kotlin: file-level declarations only (column 0), for those without a { } body
    "kotlin": [(re.compile(r"^(?:(?:private|public|internal|protected|inline|suspend|override|"
                           r"operator|infix|tailrec|external|actual|expect)[ \t]+){0,5}fun\b[^(=\n]{0,300}?"
                           r"([A-Za-z_]\w{0,200})[ \t]*\(", re.M), "function"),
               (re.compile(r"^(?:(?:private|public|internal|protected|data|sealed|abstract|open|inner|"
                           r"value|annotation|enum|actual|expect|fun)[ \t]+){0,5}(?:class|interface|object)"
                           r"[ \t]+([A-Za-z_]\w{0,200})", re.M), "class"),
               (re.compile(r"^(?:@\w{1,100}[ \t]+){0,3}(?:(?:private|public|internal|protected|const|inline|"
                           r"actual|expect|lateinit)[ \t]+){0,4}(?:val|var)[ \t]+(?:<[^>\n]{0,200}>[ \t]*)?"
                           r"(?:[\w.<>?, ]{1,200}?\.)?([A-Za-z_]\w{0,200})[ \t]*[:=\n]", re.M), "constant"),
               (re.compile(r"^(?:\w+[ \t]+){0,4}typealias[ \t]+(\w{1,200})", re.M), "type")],
    "scala": [(re.compile(r"^[ \t]*(?:(?:private|protected|override|final|implicit|inline)"
                          r"(?:\[\w{0,100}\])?[ \t]+){0,5}def[ \t]+([A-Za-z_]\w{0,200})", re.M), "function"),
              (re.compile(r"^[ \t]*(?:\w+[ \t]+){0,4}(?:case[ \t]+)?(?:class|object|trait)[ \t]+(\w{1,200})",
                          re.M), "class")],
    "swift": [(re.compile(r"^[ \t]*(?:\w+[ \t]+){0,4}typealias[ \t]+(\w{1,200})", re.M), "type")],
    "typescript": [(re.compile(r"^[ \t]*(?:export[ \t]+)?(?:declare[ \t]+)?type[ \t]+([A-Za-z_$][\w$]{0,200})"
                               r"[^=\n]{0,300}=", re.M), "type")],
    "csharp": [],
    "java": [],
}


def _paren_end(masked: str, pos: int, limit: int = 20000) -> int:
    """The position of the `)` closing the first `(` on the declaration's line, or pos."""
    eol = masked.find("\n", pos)
    op = masked.find("(", pos, eol if eol >= 0 else len(masked))
    if op < 0:
        return pos
    depth, q, end = 0, op, min(len(masked), op + limit)
    while q < end:
        c = masked[q]
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return q
        q += 1
    return pos


def line_decls(lang: str, masked: str, lines: Lines, taken: set):
    """Single-statement declarations, at file level, not already found as brace blocks."""
    out = []
    for rx, kind in _LINE_DECLS.get(lang, ()):
        for m in rx.finditer(masked):
            line = lines.line_of(m.start(1))
            if (m.group(1), line) in taken:
                continue
            end = line
            if kind == "macro":   # continuation lines
                ls = lines.start_of(line)
                while True:
                    e = masked.find("\n", ls)
                    if e < 0 or not masked[ls:e].rstrip().endswith("\\"):
                        break
                    end += 1
                    ls = e + 1
            if lang in {"kotlin", "scala"}:
                end = lines.line_of(_paren_end(masked, m.end(1)))
            out.append({"name": m.group(1), "kind": kind, "line": line, "end_line": max(end, line),
                        "parent": None, "exact": False})
            taken.add((m.group(1), line))
    return out


# ----------------------------------------------------------------------------------------------
# `end`-terminated and indentation languages

_INDENT_DECLS = {
    "ruby": re.compile(r"^([ \t]*)(?:(class|module)[ \t]+([A-Z][\w:]{0,200})|def[ \t]+((?:self\.)?"
                       r"[A-Za-z_][\w]{0,200}[?!=]?))"),
    "lua": re.compile(r"^([ \t]*)(?:local[ \t]+)?function[ \t]+([A-Za-z_][\w]{0,200}(?:[.:][A-Za-z_]\w{0,200})?)"),
    "elixir": re.compile(r"^([ \t]*)(defmodule|defprotocol|defimpl|def|defp|defmacro|defmacrop|defguard)"
                         r"[ \t]+([A-Za-z_][\w.!?]{0,200})"),
    "julia": re.compile(r"^([ \t]*)(?:(?:mutable[ \t]+)?(struct|module|macro|function|abstract[ \t]+type)"
                        r"[ \t]+([A-Za-z_][\w.!]{0,200}))"),
    "python": re.compile(r"^([ \t]*)(?:async[ \t]+)?(def|class)[ \t]+([A-Za-z_]\w{0,200})"),
    "crystal": re.compile(r"^([ \t]*)(class|module|struct|def)[ \t]+([A-Za-z_][\w.:]{0,200})"),
}
_END_LINE = re.compile(r"^[ \t]*end\b")


def _indent(s: str) -> int:
    return len(s.expandtabs(4)) if s else 0


def indent_symbols(lang: str, text: str):
    rx = _INDENT_DECLS[lang]
    rows = split_lines(text)
    found = []
    for i, row in enumerate(rows):
        if len(row) > 2000:
            continue
        m = rx.match(row)
        if not m:
            continue
        ind = _indent(m.group(1))
        if lang == "ruby":
            kind = {"class": "class", "module": "module"}.get(m.group(2) or "", "function")
            name = m.group(3) or m.group(4)
        elif lang == "lua":
            kind, name = "function", m.group(2)
        elif lang == "elixir":
            kind = "module" if m.group(2) in {"defmodule", "defprotocol", "defimpl"} else \
                   "macro" if m.group(2).startswith("defmacro") else "function"
            name = m.group(3)
        elif lang == "julia":
            k = m.group(2).split()[0]
            kind = {"struct": "struct", "module": "module", "macro": "macro", "abstract": "type"}.get(k, "function")
            name = m.group(3)
        elif lang == "crystal":
            kind = {"class": "class", "module": "module", "struct": "struct"}.get(m.group(2), "function")
            name = m.group(3)
        else:
            kind, name = ("class" if m.group(2) == "class" else "function"), m.group(3)
        end = i
        last_code = i
        for j in range(i + 1, len(rows)):
            r = rows[j]
            if not r.strip():
                continue
            if _indent(r[:len(r) - len(r.lstrip())]) <= ind:
                if lang != "python" and _END_LINE.match(r):
                    last_code = j
                break
            last_code = j
        end = last_code
        found.append([name, kind, i + 1, end + 1, ind])
    # parents: the nearest enclosing class/module by line range
    syms = []
    stack = []
    for name, kind, line, end, ind in found:
        while stack and (stack[-1][3] < line or stack[-1][4] >= ind):
            stack.pop()
        par = stack[-1][0] if stack else None
        if lang == "lua" and ("." in name or ":" in name):
            par, name = re.split(r"[.:]", name, maxsplit=1)
        if par and kind == "function":
            kind = "method"
        if not stack or stack[-1][1] in {"class", "module", "struct"}:
            syms.append({"name": name, "kind": kind, "line": line, "end_line": end,
                         "parent": par, "exact": False})
        if kind in {"class", "module", "struct"}:
            stack.append([name, kind, line, end, ind])
        elif kind in {"function", "method", "macro"}:
            stack.append([name, kind, line, end, ind])
    return syms


# ----------------------------------------------------------------------------------------------
# Line-oriented files: each symbol runs to the next one

def _close_ranges(syms, rows, total):
    """end_line = next symbol's line - 1 (or the last line), minus trailing blank lines."""
    syms.sort(key=lambda s: s["line"])
    for k, s in enumerate(syms):
        nxt = syms[k + 1]["line"] - 1 if k + 1 < len(syms) else total
        e = max(nxt, s["line"])
        while e > s["line"] and e - 1 < len(rows) and not rows[e - 1].strip():
            e -= 1
        s["end_line"] = e
    return syms


_AGC_LABEL = re.compile(r"^([A-Za-z0-9_+\-*/.&]{1,40})(?:[ \t]+(\S{1,40}))?")
_ASM_LABEL = re.compile(r"^[ \t]*([A-Za-z_.$][\w.$@]{0,200}):(?!=)")
_ASM_MACRO = re.compile(r"^[ \t]*(?:\.macro|%macro)[ \t]+([A-Za-z_.$][\w.$]{0,200})", re.I)
_MD_ATX = re.compile(r"^ {0,3}(#{1,6})[ \t]+(.{1,300}?)[ \t]*#*[ \t]*$")
_MD_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})")
_MAKE_TARGET = re.compile(r"^([A-Za-z0-9_.\-/%$(){}]{1,200})(?:[ \t]+[A-Za-z0-9_.\-/%$(){}]{1,200}){0,20}"
                          r"[ \t]*::?(?![=])")
_DOCKER_FROM = re.compile(r"^[ \t]*FROM[ \t]+(?:--\S{1,200}[ \t]+){0,4}(\S{1,300})(?:[ \t]+AS[ \t]+(\S{1,200}))?",
                          re.I)
_TOML_TABLE = re.compile(r"^[ \t]*\[\[?[ \t]*([^\]\n]{1,200}?)[ \t]*\]\]?[ \t]*(?:#.*)?$")
_YAML_KEY = re.compile(r"^([A-Za-z_\"'][\w.\-\"' /]{0,100}):(?:[ \t]|$)")
_HS_DECL = re.compile(r"^(?:(data|newtype|type|class|instance)[ \t]+(?:family[ \t]+|instance[ \t]+)?"
                      r"(?:\([^)\n]{0,200}\)[ \t]*=>[ \t]*)?([A-Z][\w']{0,200}(?:[ \t]+[\w'()\[\]]{1,100}){0,4})"
                      r"|([a-z_][\w']{0,200})[ \t]*::)")
_SQL_CREATE = re.compile(r"\bcreate\s+(?:or\s+replace\s+)?(?:(?:temp|temporary|unique|materialized|"
                         r"recursive|global|local)\s+){0,3}(table|view|function|procedure|index|trigger|"
                         r"type|schema|sequence|extension|domain)\s+(?:if\s+not\s+exists\s+)?"
                         r"([\w.\"`\[\]]{1,200})", re.I)
_AGC_SKIP = {"#", "$"}


def agc_symbols(text: str):
    """AGC (Apollo Guidance Computer) source: a label starts in column 1. `X = Y`, `EQUALS`
    and `ERASE` lines define constants and storage; other labels are code labels."""
    rows = split_lines(text)
    syms = []
    for i, row in enumerate(rows):
        if not row or row[0] in " \t#$" or len(row) > 400:
            continue
        m = _AGC_LABEL.match(row)
        if not m:
            continue
        op = (m.group(2) or "").upper()
        kind = "constant" if op in {"=", "EQUALS", "ERASE", "=MINUS", "=ECADR", "OCT", "DEC",
                                    "2DEC", "2OCT", "ADRES", "ECADR", "GENADR"} else "label"
        syms.append({"name": m.group(1), "kind": kind, "line": i + 1, "end_line": i + 1,
                     "parent": None, "exact": False})
    return _close_ranges(syms, rows, len(rows))


def asm_symbols(text: str):
    rows = split_lines(text)
    syms = []
    for i, row in enumerate(rows):
        if len(row) > 1000:
            continue
        m = _ASM_MACRO.match(row)
        if m:
            syms.append({"name": m.group(1), "kind": "macro", "line": i + 1, "end_line": i + 1,
                         "parent": None, "exact": False})
            continue
        m = _ASM_LABEL.match(row)
        if m and not m.group(1).startswith((".L", "L$")) and not m.group(1)[0].isdigit():
            syms.append({"name": m.group(1), "kind": "label", "line": i + 1, "end_line": i + 1,
                         "parent": None, "exact": False})
    return _close_ranges(syms, rows, len(rows))


def markdown_symbols(text: str):
    """Headings, each running to the next heading of the same or a higher level."""
    rows = split_lines(text)
    heads, fence = [], None
    for i, row in enumerate(rows):
        if len(row) > 1000:
            continue
        f = _MD_FENCE.match(row)
        if f:
            if fence is None:
                fence = f.group(1)[0]
            elif f.group(1)[0] == fence:
                fence = None
            continue
        if fence:
            continue
        m = _MD_ATX.match(row)
        level = None
        if m:
            level, title = len(m.group(1)), m.group(2)
        elif i > 0 and rows[i - 1].strip() and re.match(r"^ {0,3}(=+|-+)[ \t]*$", row) \
                and not _MD_ATX.match(rows[i - 1]) and not rows[i - 1].lstrip().startswith(("-", "*", ">", "|")):
            level, title, i = (1 if "=" in row else 2), rows[i - 1].strip()[:300], i - 1
        if level:
            heads.append((level, title, i + 1))
    # one pass with a stack: a heading closes every open heading of the same or a deeper level
    syms, stack = [], []
    for level, title, line in heads:
        while stack and stack[-1][0] >= level:
            _, s = stack.pop()
            s["end_line"] = line - 1
        s = {"name": title, "kind": "section", "line": line, "end_line": len(rows),
             "parent": None, "exact": False}
        syms.append(s)
        stack.append((level, s))
    for s in syms:
        end = max(s["end_line"], s["line"])
        while end > s["line"] and not rows[end - 1].strip():
            end -= 1
        s["end_line"] = end
    return syms


def make_symbols(text: str):
    rows = split_lines(text)
    syms = []
    for i, row in enumerate(rows):
        if not row or row[0] in " \t#" or len(row) > 1000:
            continue
        m = _MAKE_TARGET.match(row)
        if m and not m.group(1).startswith(".") and "=" not in row[:m.end()]:
            syms.append({"name": m.group(1), "kind": "label", "line": i + 1, "end_line": i + 1,
                         "parent": None, "exact": False})
    syms.sort(key=lambda s: s["line"])
    for s in syms:   # a rule is its target line plus the recipe lines (tab-indented) after it
        e = s["line"]
        for j in range(s["line"], len(rows)):
            r = rows[j]
            if r.startswith("\t") or (r.strip() == "" and j + 1 < len(rows) and rows[j + 1].startswith("\t")):
                e = j + 1
            else:
                break
        s["end_line"] = e
    return syms


def dockerfile_symbols(text: str):
    rows = split_lines(text)
    syms = []
    for i, row in enumerate(rows):
        m = _DOCKER_FROM.match(row) if len(row) < 2000 else None
        if m:
            syms.append({"name": m.group(2) or m.group(1), "kind": "section", "line": i + 1,
                         "end_line": i + 1, "parent": None, "exact": False})
    return _close_ranges(syms, rows, len(rows))


def toml_symbols(text: str):
    rows = split_lines(text)
    syms = []
    for i, row in enumerate(rows):
        m = _TOML_TABLE.match(row) if len(row) < 1000 else None
        if m:
            syms.append({"name": m.group(1), "kind": "section", "line": i + 1, "end_line": i + 1,
                         "parent": None, "exact": False})
    return _close_ranges(syms, rows, len(rows))


def yaml_symbols(text: str):
    rows = split_lines(text)
    syms = []
    for i, row in enumerate(rows):
        m = _YAML_KEY.match(row) if len(row) < 1000 else None
        if m:
            syms.append({"name": m.group(1).strip("\"'"), "kind": "section", "line": i + 1,
                         "end_line": i + 1, "parent": None, "exact": False})
        elif row.startswith("---") and syms:
            syms.append(None)  # a document break ends the previous key
            syms.pop()
    return _close_ranges(syms, rows, len(rows))


def haskell_symbols(text: str):
    rows = split_lines(text)
    syms, seen = [], set()
    for i, row in enumerate(rows):
        m = _HS_DECL.match(row) if len(row) < 1000 else None
        if not m:
            continue
        if m.group(1):
            kind = {"data": "type", "newtype": "type", "type": "type", "class": "class",
                    "instance": "type"}[m.group(1)]
            name = m.group(2).split()[0] if m.group(1) != "instance" else m.group(2).strip()
            name = name[:200]
        else:
            kind, name = "function", m.group(3)
            if name in seen:
                continue
        seen.add(name)
        syms.append({"name": name, "kind": kind, "line": i + 1, "end_line": i + 1,
                     "parent": None, "exact": False})
    return _close_ranges(syms, rows, len(rows))


def sql_symbols(text: str, masked: str, lines: Lines):
    kinds = {"table": "type", "view": "type", "type": "type", "domain": "type",
             "function": "function", "procedure": "function", "trigger": "function",
             "schema": "module", "index": "section", "sequence": "section", "extension": "section"}
    syms = []
    for m in _SQL_CREATE.finditer(masked):
        line = lines.line_of(m.start())
        semi = masked.find(";", m.end())
        end = lines.line_of(semi) if semi >= 0 else line
        name = text[m.start(2):m.end(2)].strip('"`[]')
        syms.append({"name": name, "kind": kinds[m.group(1).lower()], "line": line,
                     "end_line": max(end, line), "parent": None, "exact": False})
    return syms


def cap(symbols: list) -> list:
    """At most MAX_SYMBOLS_PER_FILE, largest first (ties by line)."""
    symbols = [s for s in symbols if s and s.get("name")]
    seen, out = set(), []
    for s in symbols:
        k = (s["name"], s["kind"], s["line"])
        if k not in seen:
            seen.add(k)
            out.append(s)
    out.sort(key=lambda s: (-(s["end_line"] - s["line"]), s["line"]))
    return out[:MAX_SYMBOLS_PER_FILE]
