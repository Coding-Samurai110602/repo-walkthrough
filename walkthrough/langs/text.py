"""Text helpers shared by every language: decoding, line numbers, and masking.

Line numbers count "\n" only, the way GitHub numbers lines (and `RepoView.read_file`, which
uses the same rule): "\r\n" is one break, and a lone "\r", a form feed, \x0b, \x1c-\x1e,
\x85, U+2028 and U+2029 stay inside their line. A file has `count("\n")` lines, plus one if
its last line has no "\n". `str.splitlines` breaks on all of those characters, so nothing
here uses it: `split_lines` is the one way to split.

`ast` numbers lines differently: it also treats a lone "\r" as a break. `ast_line_map`
converts its line numbers to ours.

Masking: `mask(text, profile)` returns a string of the same length in which comments and the
contents of string literals are replaced by spaces (newlines are kept). Regexes for
declarations and imports then run on the masked text, so they never match inside a comment
or a string, and braces can be matched without being fooled by a "}" in a string. Positions
are the same in both strings, so a quoted import found in the masked text is read from the
raw text at the same span.

Every loop here moves forward through the text, and every regex is either a fixed token or a
character class with a bounded repeat, so the cost is linear in the file size.
"""
import bisect
import re

BREAK_CHARS = "\n"


def decode(raw: bytes) -> str:
    """Bytes to text: UTF-8 with replacement, "\r\n" folded to "\n" (one break either way).
    A lone "\r" is kept: it is not a line break."""
    text = raw.decode("utf-8", errors="replace")
    if "\r\n" in text:
        text = text.replace("\r\n", "\n")
    return text


def count_lines(text: str) -> int:
    """The number of lines: "\n" count, plus one for a last line without "\n"."""
    if not text:
        return 0
    n = text.count("\n")
    return n if text[-1] == "\n" else n + 1


def split_lines(text: str) -> list:
    """The lines of a text, split on "\n" only; len() equals count_lines(text)."""
    if not text:
        return []
    rows = text.split("\n")
    if text[-1] == "\n":
        rows.pop()
    return rows


class LineCounter:
    """Counts the lines of a file fed in byte chunks; same result as count_lines(decode(all)).
    UTF-8 never uses the byte 0x0A inside a multi-byte character, so counting bytes is exact."""

    def __init__(self):
        self.breaks = 0
        self.last = b""

    def feed(self, chunk: bytes, final: bool = False):
        if chunk:
            self.breaks += chunk.count(b"\n")
            self.last = chunk[-1:]

    def lines(self) -> int:
        if not self.last:
            return 0
        return self.breaks if self.last == b"\n" else self.breaks + 1


class Lines:
    """Maps a character offset to a 1-based line number ("\n" breaks only)."""

    def __init__(self, text: str):
        self.breaks = [m.start() for m in re.finditer("\n", text)]
        self.text = text

    def line_of(self, pos: int) -> int:
        return bisect.bisect_left(self.breaks, pos) + 1

    def start_of(self, line: int) -> int:
        """Offset where 1-based `line` starts."""
        if line <= 1:
            return 0
        i = line - 2
        return self.breaks[i] + 1 if i < len(self.breaks) else len(self.text)

    def count(self) -> int:
        return count_lines(self.text)


def ast_line_map(text: str):
    """A function from an `ast` line number to ours, or None when they agree. `ast` (like
    `compile`) also breaks lines at a lone "\r"; we do not."""
    if "\r" not in text:
        return None
    ast_starts = [0] + [m.end() for m in re.finditer("\r\n|\n|\r", text)]
    lines = Lines(text)

    def conv(n: int) -> int:
        if n is None:
            return n
        if 1 <= n <= len(ast_starts):
            return lines.line_of(ast_starts[n - 1])
        return n
    return conv


# ----------------------------------------------------------------------------------------------
# Masking

class Profile:
    """The comment and string syntax of a language family."""

    def __init__(self, line=("//",), block=(("/*", "*/"),), nested_block=False,
                 dq=True, dq_multiline=False, sq="char", backtick=None, triple=(),
                 raw_rust=False, raw_cpp=False, verbatim_cs=False, regex_js=False,
                 hash_word_start=False, dollar_quote=False):
        self.line = line                  # line comment openers
        self.block = block                # (open, close) pairs
        self.nested_block = nested_block  # /* /* */ */ nests (Rust, Kotlin, Swift, Scala)
        self.dq = dq                      # "..." strings
        self.dq_multiline = dq_multiline
        self.sq = sq                      # "char" (C-like, bounded), "string", "raw" (shell) or None
        self.backtick = backtick          # "raw" (Go), "template" (JS) or None
        self.triple = triple              # '"""', "'''"
        self.raw_rust = raw_rust          # r"..." r#"..."#
        self.raw_cpp = raw_cpp            # R"delim(...)delim"
        self.verbatim_cs = verbatim_cs    # @"..." with "" escapes
        self.regex_js = regex_js          # /regex/ literals
        self.hash_word_start = hash_word_start  # shell: # starts a comment only at a word start
        self.dollar_quote = dollar_quote  # Postgres $$...$$ / $tag$...$tag$


C_LIKE = Profile()
JAVA = Profile(triple=('"""',))
GO = Profile(backtick="raw")
RUST = Profile(nested_block=True, dq_multiline=True, raw_rust=True)
CPP = Profile(raw_cpp=True)
CSHARP = Profile(verbatim_cs=True, triple=('"""',))
KOTLIN = Profile(nested_block=True, triple=('"""',))
SWIFT = Profile(nested_block=True, triple=('"""',))
DART = Profile(sq="string", triple=('"""', "'''"))
JS = Profile(sq="string", backtick="template", regex_js=True)
PHP = Profile(line=("//", "#"), sq="string", dq_multiline=True)
SHELL = Profile(line=("#",), block=(), sq="raw", dq_multiline=True, hash_word_start=True)
POWERSHELL = Profile(line=("#",), block=(("<#", "#>"),), sq="raw", dq_multiline=True,
                     hash_word_start=True)
HASH = Profile(line=("#",), block=(), sq="string")          # Ruby, R, YAML, TOML
HEREDOC = Profile(line=("#",), block=(), sq="string", triple=('"""', "'''"))  # Elixir, Julia
HCL = Profile(line=("#", "//"), sq=None)
LUA = Profile(line=("--",), block=(("--[[", "]]"),), sq="string")
HASKELL = Profile(line=("--",), block=(("{-", "-}"),), nested_block=True, sq="char")
SQL = Profile(line=("--",), dq=False, sq="sql", dollar_quote=True)

_ESC_DQ_LINE = re.compile(r'"(?:[^"\\\n]|\\[\s\S])*(?:"|\n|$)')
_ESC_DQ_ML = re.compile(r'"(?:[^"\\]|\\.)*(?:"|$)', re.DOTALL)
_ESC_SQ_LINE = re.compile(r"'(?:[^'\\\n]|\\[\s\S])*(?:'|\n|$)")
_CHAR_LIT = re.compile(r"'(?:[^'\\\n]|\\[^\n]{1,10}?)'")
_SQ_RAW = re.compile(r"'[^']*(?:'|$)")
_SQ_SQL = re.compile(r"'(?:[^']|'')*(?:'|$)")
_BT_RAW = re.compile(r"`[^`]*(?:`|$)")
_BT_TEMPLATE = re.compile(r"`(?:[^`\\]|\\.)*(?:`|$)", re.DOTALL)
_RUST_RAW = re.compile(r'r(#{0,10})"')
_CPP_RAW = re.compile(r'R"([^()\\\s"]{0,16})\(')
_DOLLAR = re.compile(r"\$([A-Za-z_]\w{0,30})?\$")
_JS_REGEX_BODY = re.compile(r"/(?:[^/\\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+/")
_WORD_BEFORE = re.compile(r"[A-Za-z_$][\w$]*$")
_JS_REGEX_PREV = set("(,=:[!&|?{};+-*%<>~^")
_JS_REGEX_WORDS = {"return", "typeof", "case", "in", "of", "delete", "void", "throw", "new",
                   "else", "do", "yield", "await", "instanceof"}


def _blank(seg: str) -> str:
    """Spaces for every character except line breaks."""
    if "\n" not in seg:
        return " " * len(seg)
    return "".join(c if c == "\n" else " " for c in seg)


def _openers(p: Profile) -> re.Pattern:
    alts = []
    for b in p.block:
        alts.append(re.escape(b[0]))
    for c in p.line:
        alts.append(re.escape(c))
    for t in p.triple:
        alts.append(re.escape(t))
    if p.raw_rust:
        alts.append(r'\br#{0,10}"')
    if p.raw_cpp:
        alts.append(r'\bR"')
    if p.verbatim_cs:
        alts.append(r'@"')
    if p.dq:
        alts.append('"')
    if p.sq:
        alts.append("'")
    if p.backtick:
        alts.append("`")
    if p.regex_js:
        alts.append("/")
    if p.dollar_quote:
        alts.append(r"\$(?:[A-Za-z_]\w{0,30})?\$")
    # longest first, so "/*" wins over "/" and '"""' over '"'
    alts.sort(key=len, reverse=True)
    return re.compile("|".join(alts))


_OPENER_CACHE = {}


def mask(text: str, p: Profile) -> str:
    """Comments and string contents replaced by spaces; same length, same line breaks."""
    rx = _OPENER_CACHE.get(id(p))
    if rx is None:
        rx = _OPENER_CACHE[id(p)] = _openers(p)
    out, pos, n = [], 0, len(text)
    while pos < n:
        m = rx.search(text, pos)
        if not m:
            break
        s, tok = m.start(), m.group()
        end = None          # end of the region to blank
        keep = 0            # delimiter characters kept at each end of a string
        if tok in p.line and not (p.hash_word_start and tok == "#" and s > 0
                                  and text[s - 1] not in " \t\n;|&("):
            e = text.find("\n", s)
            end = n if e < 0 else e
        elif any(tok == b[0] for b in p.block):
            close = next(b[1] for b in p.block if b[0] == tok)
            if p.nested_block:
                depth, q = 1, s + len(tok)
                while depth and q < n:
                    a, b = text.find(tok, q), text.find(close, q)
                    if b < 0:
                        q = n
                        break
                    if 0 <= a < b:
                        depth, q = depth + 1, a + len(tok)
                    else:
                        depth, q = depth - 1, b + len(close)
                end = q
            else:
                e = text.find(close, s + len(tok))
                end = n if e < 0 else e + len(close)
        elif tok in p.triple:
            e = text.find(tok, s + 3)
            end, keep = (n, 3) if e < 0 else (e + 3, 3)
        elif p.raw_rust and tok.startswith("r") and tok.endswith('"'):
            hashes = tok[1:-1]
            e = text.find('"' + hashes, m.end())
            end, keep = (n if e < 0 else e + 1 + len(hashes)), 1
        elif p.raw_cpp and tok == 'R"':
            rm = _CPP_RAW.match(text, s)
            if rm:
                e = text.find(")" + rm.group(1) + '"', rm.end())
                end, keep = (n if e < 0 else e + len(rm.group(1)) + 2), 2
            else:
                end, keep = s + 2, 0
        elif p.verbatim_cs and tok == '@"':
            q = s + 2
            while True:
                e = text.find('"', q)
                if e < 0:
                    end = n
                    break
                if text.startswith('""', e):
                    q = e + 2
                    continue
                end = e + 1
                break
            keep = 1
        elif tok == '"':
            rm = (_ESC_DQ_ML if p.dq_multiline else _ESC_DQ_LINE).match(text, s)
            end, keep = (rm.end(), 1) if rm else (s + 1, 0)
        elif tok == "'":
            if p.sq == "char":
                rm = _CHAR_LIT.match(text, s)
                if not rm:              # a lifetime ('a), or an apostrophe: not a literal
                    out.append(text[pos:s + 1])
                    pos = s + 1
                    continue
            elif p.sq == "raw":
                rm = _SQ_RAW.match(text, s)
            elif p.sq == "sql":
                rm = _SQ_SQL.match(text, s)
            else:
                rm = _ESC_SQ_LINE.match(text, s)
            end, keep = (rm.end(), 1) if rm else (s + 1, 0)
        elif tok == "`":
            rm = (_BT_RAW if p.backtick == "raw" else _BT_TEMPLATE).match(text, s)
            end, keep = (rm.end(), 1) if rm else (s + 1, 0)
        elif tok == "/":
            if not _regex_allowed(text, s):
                out.append(text[pos:s + 1])
                pos = s + 1
                continue
            rm = _JS_REGEX_BODY.match(text, s)
            if not rm:
                out.append(text[pos:s + 1])
                pos = s + 1
                continue
            end, keep = (rm.end(), 1) if rm else (s + 1, 0)
        elif p.dollar_quote and tok.startswith("$"):
            e = text.find(tok, s + len(tok))
            end, keep = (n if e < 0 else e + len(tok)), 1
        else:
            out.append(text[pos:s + 1])
            pos = s + 1
            continue
        end = max(end, s + 1)
        out.append(text[pos:s])
        seg = text[s:end]
        if keep and len(seg) > 2 * keep:
            out.append(seg[:keep] + _blank(seg[keep:-keep]) + seg[-keep:])
        else:
            out.append(_blank(seg) if not keep else seg[:1] + _blank(seg[1:]))
        pos = end
    out.append(text[pos:])
    masked = "".join(out)
    return masked if len(masked) == n else text  # never return a misaligned mask


def _regex_allowed(text: str, s: int) -> bool:
    """A `/` starts a JS regex literal when the code before it cannot end an expression."""
    if text.startswith("//", s) or text.startswith("/*", s):
        return False
    q = s - 1
    lo = max(0, s - 200)
    while q >= lo and text[q] in " \t":
        q -= 1
    if q < lo or text[q] == "\n":
        return True
    if text[q] in _JS_REGEX_PREV:
        return True
    w = _WORD_BEFORE.search(text, max(0, q - 20), q + 1)
    return bool(w and w.group() in _JS_REGEX_WORDS)


def match_braces(masked: str, opener="{", closer="}"):
    """Pairs of matching braces in masked text.

    Returns (blocks, parent): blocks is a list of [open_pos, close_pos or None, boundary_pos],
    where boundary_pos is the last `;`, `{` or `}` before the open brace (or -1), and parent[i]
    is the index of the block enclosing block i, or -1.
    """
    blocks, parent, stack = [], [], []
    last_boundary = -1
    for m in re.finditer(r"[{};]", masked):
        c, pos = m.group(), m.start()
        if c == "{":
            blocks.append([pos, None, last_boundary])
            parent.append(stack[-1] if stack else -1)
            stack.append(len(blocks) - 1)
        elif c == "}":
            if stack:
                blocks[stack.pop()][1] = pos
        last_boundary = pos
    return blocks, parent
