"""Import statements, as written, for every language except Python (see python_lang.py).

Patterns run on the masked text (text.py), so an `import` inside a comment or a string is not
an import. A quoted spec is blanked in the masked text, so it is read from the raw text at
the same span. Each record is {spec, line, type, ...}; `type` tells the resolver what kind of
reference it is. Every pattern is anchored or keyword-led and every repeat is bounded.
"""
import re

# The span between `import` and `from` is capped (JS_IMPORT_SPAN characters). Unbounded, the lazy
# [^'"]*? scans to the end of the file from every `import`, so a file of many quote-free `import`
# words takes quadratic time: 'import a' * 45000 (360 KB) took 63 s. Real import lists, even
# multi-line ones, are far shorter. The span also stops at the next whole word `import`, so on
# a file of many `import` words each start scans only to the next one (linear, not 2000 x n).
JS_IMPORT_SPAN = 2000
JS_IMPORT = re.compile(
    r"""(?:import\s(?:(?!import\b)[^'"]){0,%d}?from\s*|import\s*\(\s*|require\s*\(\s*|^[ \t]*import\s+)['"]([^'"]+)['"]"""
    % JS_IMPORT_SPAN,
    re.MULTILINE,
)
JS_EXPORT_FROM = re.compile(r"""\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]{1,200})?|\{[^}'"]{0,%d}\})\s*"""
                            r"""from\s*['"]([^'"]+)['"]""" % JS_IMPORT_SPAN)
JS_DYNAMIC = re.compile(r"(?<![\w$.])(import|require)\s*\(\s*(?=[^'\"\s)])")
JS_TEMPLATE_ARG = re.compile(r"(?<![\w$.])(?:import|require)\s*\(\s*`([^`]{0,500})`")

GO_IMPORT_ONE = re.compile(r"(?<![\w.])import[ \t]+(?:([\w.]{1,100})[ \t]+)?\"([^\"\n]{0,500})\"")
GO_IMPORT_BLOCK = re.compile(r"(?<![\w.])import[ \t]*\(")
GO_IMPORT_LINE = re.compile(r"(?:^|\n|;)[ \t]*(?:([\w.]{1,100})[ \t]+)?\"([^\"\n]{0,500})\"")
GO_PACKAGE = re.compile(r"^package[ \t]+(\w{1,200})", re.M)
GO_REF = re.compile(r"(?<![\w.])([A-Za-z_]\w{0,100})\.([A-Z]\w{0,100})")

RUST_MOD = re.compile(r"^[ \t]*(?:pub(?:\([^)\n]{0,100}\))?[ \t]+)?mod[ \t]+([A-Za-z_]\w{0,200})[ \t]*;", re.M)
RUST_PATH_ATTR = re.compile(r"#\[path[ \t]*=[ \t]*\"([^\"\n]{0,300})\"\][ \t\n]{0,200}\Z")
RUST_USE = re.compile(r"^[ \t]*(?:pub(?:\([^)\n]{0,100}\))?[ \t]+)?use[ \t]+([^;]{1,2000});", re.M)
RUST_EXTERN = re.compile(r"^[ \t]*extern[ \t]+crate[ \t]+(\w{1,200})", re.M)

JAVA_IMPORT = re.compile(r"^[ \t]*import[ \t]+(static[ \t]+)?([\w.]{1,500}?)(\.\*)?[ \t]*;", re.M)
GROOVY_IMPORT = re.compile(r"^[ \t]*import[ \t]+(static[ \t]+)?([\w.]{1,500}?)(\.\*)?[ \t]*(?:;|$)", re.M)
KOTLIN_IMPORT = re.compile(r"^[ \t]*import[ \t]+([\w.`]{1,500}?)(\.\*)?(?:[ \t]+as[ \t]+\w{1,200})?[ \t]*;?[ \t]*$",
                           re.M)
SCALA_IMPORT = re.compile(r"^[ \t]*import[ \t]+([\w.]{1,500}?)(?:\.(\{[^}\n]{0,500}\}|_|\*|given))?[ \t]*;?[ \t]*$",
                          re.M)
JVM_PACKAGE = re.compile(r"^[ \t]*package[ \t]+([\w.`]{1,500})", re.M)

C_INCLUDE = re.compile(r"^[ \t]*#[ \t]*(?:include|import|include_next)[ \t]*(\"[^\"\n]{0,300}\"|<[^>\n]{0,300}>)",
                       re.M)
OBJC_AT_IMPORT = re.compile(r"^[ \t]*@import[ \t]+([\w.]{1,300})[ \t]*;", re.M)

CS_USING = re.compile(r"^[ \t]*(?:global[ \t]+)?using[ \t]+(static[ \t]+)?(?:(\w{1,200})[ \t]*=[ \t]*)?"
                      r"([\w.]{1,500})[ \t]*;", re.M)
CS_NAMESPACE = re.compile(r"(?<![\w.])namespace[ \t]+([\w.]{1,500})")
WORD = re.compile(r"(?<![\w$])[A-Za-z_]\w{0,100}")

PHP_INCLUDE = re.compile(r"(?<![\w$])(?:require|include)(?:_once)?(?![\w])[ \t]*\(?[ \t]*"
                         r"((?:__DIR__|dirname[ \t]*\([ \t]*__FILE__[ \t]*\))[ \t]*\.[ \t]*)?(['\"])([^'\"\n]{0,500})\2")
PHP_INCLUDE_DYN = re.compile(r"(?<![\w$])(?:require|include)(?:_once)?(?![\w])[ \t]*\(?[ \t]*\$")
PHP_USE = re.compile(r"^[ \t]*use[ \t]+(?:function[ \t]+|const[ \t]+)?\\?([\w\\]{1,500}?)\\?"
                     r"(?:[ \t]*\{([^}]{0,2000})\})?(?:[ \t]+as[ \t]+\w{1,200})?[ \t]*;", re.M)
PHP_NAMESPACE = re.compile(r"^[ \t]*namespace[ \t]+([\w\\]{1,500})", re.M)

RUBY_REQUIRE = re.compile(r"(?<![\w.])(require_relative|require|load)(?![\w])[ \t]*\(?[ \t]*(['\"])([^'\"\n]{0,500})\2")

SH_SOURCE = re.compile(r"(?:^|[;&|][ \t]*)[ \t]*(?:source|\.)[ \t]+(\"[^\"\n]{0,500}\"|'[^'\n]{0,500}'|[^\s;&|]{1,500})", re.M)
SH_DIR_VAR = re.compile(r"^[ \t]*(?:export[ \t]+|local[ \t]+|readonly[ \t]+|declare[ \t]+(?:-\w{1,5}[ \t]+)?)?"
                        r"([A-Za-z_]\w{0,100})=([^\n]{0,400})$", re.M)

PS_DOT = re.compile(r"^[ \t]*\.[ \t]+(['\"]?[^\s;'\"]{1,500}['\"]?)", re.M)
PS_MODULE = re.compile(r"\bImport-Module[ \t]+(['\"]?[^\s;'\"]{1,500}['\"]?)", re.I)

AGC_INCLUDE = re.compile(r"^\$([^\s#]{1,300})", re.M)
ASM_INCLUDE = re.compile(r"^[ \t]*(?:\.include|%include|#[ \t]*include|include)[ \t]+[\"<]?([^\"'>\s;]{1,300})",
                         re.M | re.I)

DART_IMPORT = re.compile(r"^[ \t]*(import|export|part)[ \t]+(['\"])([^'\"\n]{0,500})\2", re.M)
LUA_REQUIRE = re.compile(r"(?<![\w.])(require|dofile|loadfile)[ \t]*\(?[ \t]*(['\"])([^'\"\n]{0,300})\2")
R_SOURCE = re.compile(r"(?<![\w.])(?:sys\.)?source[ \t]*\([ \t]*(['\"])([^'\"\n]{0,500})\1")
R_LIBRARY = re.compile(r"(?<![\w.])(?:library|require|requireNamespace)[ \t]*\([ \t]*['\"]?([\w.]{1,200})")
JULIA_INCLUDE = re.compile(r"(?<![\w.])include[ \t]*\([ \t]*\"([^\"\n]{0,500})\"")
JULIA_USING = re.compile(r"^[ \t]*(?:using|import)[ \t]+(\.{0,5}[\w.]{1,300})", re.M)
ELIXIR_REF = re.compile(r"^[ \t]*(alias|import|use|require)[ \t]+([A-Z][\w.]{0,300})", re.M)
ELIXIR_MODULE = re.compile(r"^[ \t]*defmodule[ \t]+([A-Z][\w.]{0,300})", re.M)
HS_IMPORT = re.compile(r"^import[ \t]+(?:\{-#[^#\n]{0,100}#-\}[ \t]+)?(?:qualified[ \t]+)?"
                       r"(?:\"[^\"\n]{0,100}\"[ \t]+)?([A-Z][\w.]{0,300})", re.M)
HS_MODULE = re.compile(r"^module[ \t]+([A-Z][\w.]{0,300})", re.M)
SWIFT_IMPORT = re.compile(r"^[ \t]*(?:@testable[ \t]+)?import[ \t]+(?:(?:class|struct|func|enum|protocol|"
                          r"typealias|var|let)[ \t]+)?([\w.]{1,300})", re.M)
TF_SOURCE = re.compile(r"^[ \t]*source[ \t]*=[ \t]*\"([^\"\n]{0,500})\"", re.M)
MAKE_INCLUDE = re.compile(r"^-?s?include[ \t]+([^\n#]{1,500})", re.M)


def _rec(spec, line, typ, **kw):
    d = {"spec": spec, "line": line, "type": typ}
    d.update(kw)
    return d


def js_imports(text, masked, lines, raw_only=False):
    """ES imports, `export ... from`, import() and require()."""
    src = text if raw_only else masked
    out, seen = [], set()
    for rx in (JS_IMPORT, JS_EXPORT_FROM):
        for m in rx.finditer(src):
            if m.start(1) in seen:
                continue
            seen.add(m.start(1))
            out.append(_rec(text[m.start(1):m.end(1)], lines.line_of(m.start(1)), "module"))
    for m in JS_TEMPLATE_ARG.finditer(src):
        arg = text[m.start(1):m.end(1)]
        line = lines.line_of(m.start())
        out.append(_rec(arg, line, "module") if "${" not in arg else _rec("`" + arg[:80] + "`", line, "dynamic"))
    for m in JS_DYNAMIC.finditer(src):
        if src[m.end():m.end() + 1] == "`":
            continue
        snippet = text[m.start():m.start() + 80].split("\n")[0]
        out.append(_rec(snippet, lines.line_of(m.start()), "dynamic"))
    out.sort(key=lambda r: r["line"])
    return out


def go_imports(text, masked, lines):
    out = []
    for m in GO_IMPORT_ONE.finditer(masked):
        out.append(_rec(text[m.start(2):m.end(2)], lines.line_of(m.start(2)), "package", alias=m.group(1)))
    for m in GO_IMPORT_BLOCK.finditer(masked):
        close = masked.find(")", m.end())
        if close < 0:
            continue
        body = masked[m.end():close]
        for g in GO_IMPORT_LINE.finditer(body):
            s, e = m.end() + g.start(2), m.end() + g.end(2)
            out.append(_rec(text[s:e], lines.line_of(s), "package", alias=g.group(1)))
    return out


GO_DECL = re.compile(r"^(?:func[ \t]+|type[ \t]+|var[ \t]+|const[ \t]+)([A-Z]\w{0,100})", re.M)
GO_GROUP = re.compile(r"^(?:var|const|type)[ \t]*\(", re.M)
GO_GROUP_NAME = re.compile(r"^[ \t]+([A-Z]\w{0,100})", re.M)


def go_extra(masked):
    """The package name, the `pkg.Name` references this file makes, and the exported names it
    declares (functions, types, vars and consts, including grouped `const ( ... )` blocks)."""
    pkg = GO_PACKAGE.search(masked)
    refs = {f"{a}.{b}" for a, b in GO_REF.findall(masked)}
    declares = set(GO_DECL.findall(masked))
    for m in GO_GROUP.finditer(masked):
        end = masked.find("\n)", m.end())
        if end > 0:
            declares.update(GO_GROUP_NAME.findall(masked, m.end(), end))
    return {"package": pkg.group(1) if pkg else None, "refs": refs, "go_declares": declares}


def _expand_rust_use(tree: str, limit=200):
    """`a::{b, c::{d, e as f}, self}` -> ["a::b", "a::c::d", "a::c::e", "a"]."""
    tree = re.sub(r"\s+", "", tree)
    out = []

    def walk(prefix, s, depth):
        if depth > 8 or len(out) >= limit:
            return
        # split s at top-level commas
        parts, depth_b, cur = [], 0, []
        for ch in s:
            if ch == "{":
                depth_b += 1
            elif ch == "}":
                depth_b -= 1
            if ch == "," and depth_b == 0:
                parts.append("".join(cur))
                cur = []
            else:
                cur.append(ch)
        parts.append("".join(cur))
        for p in parts:
            if not p:
                continue
            i = p.find("{")
            if i >= 0 and p.endswith("}"):
                head = p[:i].rstrip(":")
                walk(prefix + ([head] if head else []), p[i + 1:-1], depth + 1)
            else:
                segs = [x for x in p.split("::") if x]
                if segs and segs[-1] == "self":
                    segs = segs[:-1]
                if segs and segs[-1] == "*":
                    segs = segs[:-1]
                full = prefix + segs
                if full:
                    out.append("::".join(full))
    walk([], tree, 0)
    return out


def _strip_rust_as(tree: str) -> str:
    return re.sub(r"(?<!\s)\s+as\s+\w{1,200}", "", tree)


RUST_INLINE_MOD = re.compile(r"\bmod[ \t\n]+([A-Za-z_]\w{0,200})[ \t\n]*\Z")


def _rust_inline_mods(masked):
    """[(open, close, name)] for inline `mod name { ... }` blocks."""
    from .text import match_braces
    blocks, _ = match_braces(masked)
    out = []
    for op, close, boundary in blocks:
        m = RUST_INLINE_MOD.search(masked, max(boundary + 1, op - 300), op)
        if m:
            out.append((op, close if close is not None else len(masked), m.group(1)))
    return out


def rust_imports(text, masked, lines):
    """`mod x;`, `use` trees and `extern crate`. Each record carries `inline`: the inline
    `mod a { mod b { ... } }` blocks around it, which `self::` and `super::` count from."""
    inline_mods = _rust_inline_mods(masked) if "mod" in masked else []

    def inline_at(pos):
        return [name for op, close, name in inline_mods if op < pos < close]
    out = []
    for m in RUST_MOD.finditer(masked):
        line = lines.line_of(m.start(1))
        before = text[max(0, m.start() - 400):m.start()]
        pa = RUST_PATH_ATTR.search(before)
        out.append(_rec("mod " + m.group(1), line, "mod", name=m.group(1),
                        path_attr=pa.group(1) if pa else None, inline=inline_at(m.start())))
    for m in RUST_USE.finditer(masked):
        line = lines.line_of(m.start(1))
        inl = inline_at(m.start())
        for p in _expand_rust_use(_strip_rust_as(m.group(1))):
            out.append(_rec(p, line, "use", inline=inl))
    for m in RUST_EXTERN.finditer(masked):
        out.append(_rec(m.group(1), lines.line_of(m.start(1)), "use"))
    return out


def jvm_imports(lang, text, masked, lines):
    out = []
    if lang == "scala":
        for m in SCALA_IMPORT.finditer(masked):
            base, sel = m.group(1), m.group(2)
            line = lines.line_of(m.start(1))
            if sel in {"_", "*", "given"}:
                out.append(_rec(base, line, "jvm", wildcard=True))
            elif sel:
                for part in sel.strip("{}").split(","):
                    name = part.split("=>")[0].strip()
                    if name in {"_", "*"}:
                        out.append(_rec(base, line, "jvm", wildcard=True))
                    elif name:
                        out.append(_rec(base + "." + name, line, "jvm"))
            else:
                out.append(_rec(base, line, "jvm"))
    else:
        rx = {"java": JAVA_IMPORT, "kotlin": KOTLIN_IMPORT, "groovy": GROOVY_IMPORT}[lang]
        for m in rx.finditer(masked):
            if lang == "kotlin":
                spec, wild = m.group(1).replace("`", ""), bool(m.group(2))
            else:
                spec, wild = m.group(2), bool(m.group(3))
            out.append(_rec(spec, lines.line_of(m.start()), "jvm", wildcard=wild))
    return out


def jvm_package(masked):
    pk = [p.replace("`", "") for p in JVM_PACKAGE.findall(masked[:200000])]
    return ".".join(pk) if pk else None


def c_imports(text, masked, lines):
    out = []
    for m in C_INCLUDE.finditer(masked):
        raw = text[m.start(1):m.end(1)]
        out.append(_rec(raw[1:-1], lines.line_of(m.start(1)), "include", quoted=raw.startswith('"')))
    for m in OBJC_AT_IMPORT.finditer(masked):
        out.append(_rec(m.group(1), lines.line_of(m.start(1)), "module-name"))
    return out


def cs_imports(text, masked, lines):
    out = []
    for m in CS_USING.finditer(masked):
        out.append(_rec(m.group(3), lines.line_of(m.start(3)), "namespace",
                        static=bool(m.group(1)), alias=m.group(2)))
    return out


def words(masked):
    return set(WORD.findall(masked))


def php_imports(text, masked, lines):
    out = []
    for m in PHP_INCLUDE.finditer(masked):
        spec = text[m.start(3):m.end(3)]
        out.append(_rec(spec, lines.line_of(m.start()), "path", dir_relative=bool(m.group(1))))
    for m in PHP_INCLUDE_DYN.finditer(masked):
        out.append(_rec(text[m.start():m.start() + 80].split("\n")[0], lines.line_of(m.start()), "dynamic"))
    for m in PHP_USE.finditer(masked):
        line = lines.line_of(m.start(1))
        base = m.group(1).strip("\\")
        if m.group(2):
            for part in m.group(2).split(","):
                name = part.strip().split()[0] if part.strip() else ""
                if name:
                    out.append(_rec(base + "\\" + name.strip("\\"), line, "php-class"))
        else:
            out.append(_rec(base, line, "php-class"))
    return out


def ruby_imports(text, masked, lines):
    out = []
    for m in RUBY_REQUIRE.finditer(masked):
        spec = text[m.start(3):m.end(3)]
        after = masked[m.end():m.end() + 20].lstrip(" \t")
        if "#{" in spec or after.startswith(("+", "<<")):   # interpolated or concatenated
            out.append(_rec(text[m.start():m.end() + 40].split("\n")[0], lines.line_of(m.start()), "dynamic"))
            continue
        out.append(_rec(spec, lines.line_of(m.start()), "ruby-" + m.group(1)))
    return out


def shell_imports(text, masked, lines):
    """`source x` and `. x`. `$VAR/x` resolves only when VAR is set from the script's own
    folder in the same file (dirname "$0" or BASH_SOURCE, optionally with /.. steps)."""
    dir_vars = {}
    for m in SH_DIR_VAR.finditer(text):
        val = m.group(2)
        if ("dirname" in val or "%/*" in val) and ("$0" in val or "${0" in val or "BASH_SOURCE" in val):
            dir_vars[m.group(1)] = val.count("/..")
            continue
        # ROOT="$(dirname "$SCRIPT_DIR")" or ROOT="$SCRIPT_DIR/.." : one level up from a known folder
        ref = re.search(r"\$\{?([A-Za-z_]\w{0,100})\}?", val)
        if ref and ref.group(1) in dir_vars:
            dir_vars[m.group(1)] = dir_vars[ref.group(1)] + val.count("dirname") + val.count("/..")
    out = []
    for m in SH_SOURCE.finditer(masked):
        spec = text[m.start(1):m.end(1)]
        out.append(_rec(spec, lines.line_of(m.start(1)), "shell", dir_vars=dir_vars))
    return out


def powershell_imports(text, masked, lines):
    out = []
    for rx in (PS_DOT, PS_MODULE):
        for m in rx.finditer(masked):
            spec = text[m.start(1):m.end(1)].strip("'\"")
            out.append(_rec(spec, lines.line_of(m.start(1)), "powershell"))
    return out


def agc_imports(text, lines):
    return [_rec(m.group(1), lines.line_of(m.start()), "path") for m in AGC_INCLUDE.finditer(text)]


def asm_imports(text, lines):
    return [_rec(m.group(1), lines.line_of(m.start()), "path") for m in ASM_INCLUDE.finditer(text)]


def dart_imports(text, masked, lines):
    out = []
    for m in DART_IMPORT.finditer(masked):
        if m.group(1) == "part" and masked[m.end(1):m.end(1) + 4].strip().startswith("of"):
            continue
        out.append(_rec(text[m.start(3):m.end(3)], lines.line_of(m.start()), "dart"))
    return out


def lua_imports(text, masked, lines):
    return [_rec(text[m.start(3):m.end(3)], lines.line_of(m.start()), "lua-" + m.group(1))
            for m in LUA_REQUIRE.finditer(masked)]


def r_imports(text, masked, lines):
    out = [_rec(text[m.start(2):m.end(2)], lines.line_of(m.start()), "r-source") for m in R_SOURCE.finditer(masked)]
    out += [_rec(m.group(1), lines.line_of(m.start()), "package-name") for m in R_LIBRARY.finditer(masked)]
    return out


def julia_imports(text, masked, lines):
    out = [_rec(text[m.start(1):m.end(1)], lines.line_of(m.start()), "path")
           for m in JULIA_INCLUDE.finditer(masked)]
    out += [_rec(m.group(1), lines.line_of(m.start(1)), "module-name") for m in JULIA_USING.finditer(masked)]
    return out


def elixir_imports(text, masked, lines):
    return [_rec(m.group(2), lines.line_of(m.start(2)), "declared-module") for m in ELIXIR_REF.finditer(masked)]


def haskell_imports(text, masked, lines):
    return [_rec(m.group(1), lines.line_of(m.start(1)), "declared-module") for m in HS_IMPORT.finditer(masked)]


def swift_imports(text, masked, lines):
    return [_rec(m.group(1), lines.line_of(m.start(1)), "module-name") for m in SWIFT_IMPORT.finditer(masked)]


def terraform_imports(text, masked, lines):
    out = []
    for m in TF_SOURCE.finditer(text):
        out.append(_rec(m.group(1), lines.line_of(m.start(1)), "tf-module"))
    return out


def make_imports(text, lines):
    out = []
    for m in MAKE_INCLUDE.finditer(text):
        for tok in m.group(1).split():
            typ = "dynamic" if "$" in tok else "path"
            out.append(_rec(tok, lines.line_of(m.start()), typ))
    return out
