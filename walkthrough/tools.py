"""The agents' tools: read-only views of the repo and its map.

Course lessons applied here:
- tools return readable strings and never raise (W03b, DADA1)
- the agents only choose arguments to code we wrote, and nothing executes their
  code, so no sandbox is needed (W09b.2, section 3)
- secret files are refused in the tool itself, not left to the prompt (W09b.1)

The plain functions are testable without a model; make_tools() wraps them as
LangChain tools bound to one repo. RepoView.read_lines and notebook_text are for
the pipeline's own code (file explainers), never handed to a model as tools.
"""
import json
import re
import threading
import time
from pathlib import Path

from .scan import is_secret

MAX_LINES_PER_READ = 200
MAX_GREP_HITS = 40
MAX_PATH_CHARS = 1024         # longer paths are refused before they reach the file system
MAX_NAME_CHARS = 255          # one path component (macOS and Linux limit)
SHOW_CHARS = 200              # how much of a bad argument an error message repeats back
MAX_SYMBOLS_SHOWN = 80        # file_info lists at most this many symbols
MAX_NOTEBOOK_BYTES = 5_000_000

# grep runs a model-supplied regular expression, and Python's re has no timeout. A thread cannot be
# stopped, and a worker process would add a subprocess, which AGENTS.md rules out (the app's only
# subprocesses are the fixed git commands). So grep bounds the work of re.search on every line:
#
# 1. Shape. At most GREP_MAX_PATTERN characters; no backreferences; no repeat with a maximum above 1
#    (*, +, {m,n} with n > 1, {m} with m > 1) applied to a group that itself holds a variable repeat
#    (*, +, ?, {m,n} with n > m) or an alternation. That refuses every nested shape behind
#    catastrophic backtracking: (a+)+, (a{1,2}){30}, ((a){1,30}){1,30}, (a|aa){28}, (a?){20}.
# 2. Cost. With no nesting left, one search over a line of n characters backtracks through at most
#    (n + 1) start positions x, for each variable repeat, the number of lengths it can take
#    (n + 1 if open-ended, else max - min + 1, never more than n + 1) x, for each alternation, its
#    number of branches. regex_plan() computes that bound and picks the longest line length n, at
#    most GREP_LINE_CHARS, whose bound stays under GREP_MAX_COST; each line is searched on its first
#    n characters only. If even GREP_MIN_LINE_CHARS is too costly, the pattern is refused.
# 3. Time. A wall-clock budget of GREP_BUDGET_S seconds per call, checked between lines.
#
# GREP_MAX_COST was calibrated on this machine with the worst inputs for open repeats: \w*\w*\w*x on
# a line of "a"s took 25 ms at n = 120 (bound 2.1e8) and 863 ms at n = 300 (bound 8.1e9), about
# 1.1e-10 s per unit. Lazy repeats cost about twice that (a*?a*?a*?! took 0.44 s at a bound of 2e9),
# so the budget is 1e9: one line at most about 0.25 s, and a call at most the budget plus that.
GREP_MAX_PATTERN = 200
GREP_LINE_CHARS = 400
GREP_MIN_LINE_CHARS = 80
GREP_MAX_COST = 1_000_000_000
GREP_BUDGET_S = 3.0

REPEATED_PREFIX = "You already ran"   # events.py marks a tool result starting with this as `repeated`


def split_lines(text: str) -> list[str]:
    """Lines as GitHub numbers them: split on "\n" only, with "\r\n" one break (its "\r" dropped).
    A lone "\r", form feed, \x0b, \x1c-\x1e, \x85, U+2028 and U+2029 stay inside their line, unlike
    str.splitlines(), which breaks on all of them and so drifts from GitHub's line numbers. A final
    "\n" ends the last line rather than starting an empty one; an empty file has no lines."""
    if not text:
        return []
    parts = text.split("\n")
    if parts[-1] == "":
        parts.pop()
    return [s[:-1] if s.endswith("\r") else s for s in parts]


def decode_file(path: Path) -> str:
    """A file's text, decoded as UTF-8 with replacement and with no newline translation
    (Path.read_text would turn a lone "\r" into a line break)."""
    return path.read_bytes().decode("utf-8", errors="replace")


def _text(value) -> str:
    """Tool arguments as text, whatever the model sent (None, numbers)."""
    return "" if value is None else str(value)


def _show(value) -> str:
    """An argument as an error message repeats it: printable and short."""
    text = "".join(c if c.isprintable() else "?" for c in _text(value))
    return text if len(text) <= SHOW_CHARS else text[: SHOW_CHARS - 1] + "…"


def _path_problem(rel: str) -> str | None:
    """Why a path cannot be looked up at all, checked before touching the file system, whose
    calls raise on these (ValueError: embedded null character; OSError: file name too long)."""
    if "\x00" in rel:
        return "contains a null character"
    if len(rel) > MAX_PATH_CHARS or any(len(part) > MAX_NAME_CHARS for part in rel.split("/")):
        return "is too long to be a path in this repository"
    return None


def _line_number(value, name: str) -> int | str:
    """A line number argument as an int, or an error string."""
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        return f"Error: {name} must be a whole number, got {_show(value)!r}."


_QUANT = re.compile(r"\{(\d*)(,?)(\d*)\}")


def _quantifier(pattern: str, i: int):
    """(min, max or None for open-ended, width) for a quantifier at pattern[i], or None."""
    c = pattern[i]
    if c == "*":
        return 0, None, 1
    if c == "+":
        return 1, None, 1
    if c == "?":
        return 0, 1, 1
    if c == "{":
        m = _QUANT.match(pattern, i)
        if m and (m.group(1) or m.group(3)):
            lo = int(m.group(1) or 0)
            hi = (None if not m.group(3) else int(m.group(3))) if m.group(2) else lo
            return lo, hi, len(m.group(0))
    return None


def _skip_group_prefix(pattern: str, i: int) -> int:
    """Index after a group's (?...) prefix: (?:, (?=, (?!, (?<=, (?<!, (?P<name>, (?P=, inline flags."""
    n = len(pattern)
    i += 1                                              # the "?"
    if i < n and pattern[i] == "P" and i + 1 < n and pattern[i + 1] == "<":
        j = pattern.find(">", i)
        return n if j < 0 else j + 1
    if i < n and pattern[i] == "<" and i + 1 < n and pattern[i + 1] in "=!":
        return i + 2
    if i < n and pattern[i] in ":=!>":
        return i + 1
    while i < n and (pattern[i].isalpha() or pattern[i] == "-"):
        i += 1
    return i + 1 if i < n and pattern[i] == ":" else i


def regex_plan(pattern: str) -> tuple[str | None, int]:
    """(why grep refuses the pattern or None, how many characters of each line to search).
    See the comment above GREP_MAX_PATTERN for the rules and the cost bound."""
    if len(pattern) > GREP_MAX_PATTERN:
        return f"is longer than {GREP_MAX_PATTERN} characters", 0
    if re.search(r"\\[1-9]|\(\?P=|\\g<", pattern):
        return "uses a backreference", 0
    # Verbose mode (the x flag) makes re ignore whitespace and #-comments, so the parser below would
    # misread which atom a quantifier repeats: "(?x)(a+) +b" is (a+)+b. Refuse it in every inline form:
    # (?x), (?ax), (?x:...), (?ax-i:...), (?-x:...).
    for m in re.finditer(r"\(\?([a-zA-Z]*)(?:-([a-zA-Z]*))?[:)]", pattern):
        backslashes = len(pattern[: m.start()]) - len(pattern[: m.start()].rstrip("\\"))
        if backslashes % 2 == 0 and "x" in (m.group(1) or "") + (m.group(2) or ""):
            return ("uses verbose mode (the x flag), which grep does not allow; write the pattern without "
                    "(?x), with no spaces or # comments it should not match"), 0
    nested = "repeats a group that itself repeats or has alternatives, which can take very long"
    stack = [{"var": False, "alts": 1}]
    alternations: list[int] = []         # branch counts of every group (and the top level)
    repeats: list[tuple[int, int | None]] = []
    atom = None                          # None, "x" (a character, class or escape), or a closed group
    i, n = 0, len(pattern)
    while i < n:
        c = pattern[i]
        if c == "\\":
            i, atom = i + 2, "x"
            continue
        if c == "[":
            j = i + 1
            if j < n and pattern[j] == "^":
                j += 1
            if j < n and pattern[j] == "]":
                j += 1
            while j < n and pattern[j] != "]":
                j += 2 if pattern[j] == "\\" else 1
            i, atom = j + 1, "x"
            continue
        if c == "(":
            i += 1
            if i < n and pattern[i] == "?":
                i = _skip_group_prefix(pattern, i)
            stack.append({"var": False, "alts": 1})
            atom = None
            continue
        if c == ")":
            group = stack.pop() if len(stack) > 1 else {"var": False, "alts": 1}
            alternations.append(group["alts"])
            stack[-1]["var"] = stack[-1]["var"] or group["var"]
            i, atom = i + 1, group
            continue
        if c == "|":
            stack[-1]["alts"] += 1
            i, atom = i + 1, None
            continue
        q = _quantifier(pattern, i) if atom is not None else None
        if q is None:
            i, atom = i + 1, "x"
            continue
        lo, hi, width = q
        if (hi is None or hi > 1) and isinstance(atom, dict) and (atom["var"] or atom["alts"] > 1):
            return nested, 0
        if hi is None or hi > lo:
            repeats.append((lo, hi))
            stack[-1]["var"] = True
        i += width
        if i < n and pattern[i] in "?+":                 # lazy or possessive modifier, not a repeat
            i += 1
        atom = None
    alternations += [g["alts"] for g in stack]

    def cost(length: int) -> int:
        total = length + 1
        for lo, hi in repeats:
            total *= length + 1 if hi is None else min(hi - lo + 1, length + 1)
        for k in alternations:
            total *= k
        return total
    if cost(GREP_MIN_LINE_CHARS) > GREP_MAX_COST:
        return ("has too many open-ended repeats or alternatives to search safely; use fewer *, + and |, "
                "or a plain word"), 0
    lo_n, hi_n = GREP_MIN_LINE_CHARS, GREP_LINE_CHARS
    while lo_n < hi_n:                                  # the longest line length within the budget
        mid = (lo_n + hi_n + 1) // 2
        lo_n, hi_n = (mid, hi_n) if cost(mid) <= GREP_MAX_COST else (lo_n, mid - 1)
    return None, lo_n


def regex_problem(pattern: str) -> str | None:
    return regex_plan(pattern)[0]


class RepoView:
    def __init__(self, repo_root: str, repo_map: dict):
        self.root = Path(repo_root).resolve()
        self.map = repo_map

    def _safe(self, path: str) -> Path | str:
        """Resolve a repo path, or return an error string the model can read. Never raises."""
        rel = _text(path).strip().lstrip("/")
        problem = _path_problem(rel)
        if problem:
            return f"Error: {_show(path)} {problem}. Use list_dir to find real paths."
        try:
            full = (self.root / rel).resolve()
            if self.root not in full.parents and full != self.root:
                return f"Error: {_show(path)} is outside the repository."
            if is_secret(rel) or is_secret(full.relative_to(self.root).as_posix() if full != self.root else ""):
                return (f"Error: {_show(path)} may hold secrets, so it cannot be read. Mention that it exists, "
                        f"not what it contains.")
            exists = full.exists()
        except (OSError, ValueError, RuntimeError) as e:    # RuntimeError: a symlink loop
            return f"Error: {_show(path)} cannot be looked up ({type(e).__name__}). Use list_dir to find real paths."
        if not exists:
            near = [p for p in self.map["files"] if Path(p).name == Path(rel).name][:5]
            hint = f" Files with that name: {', '.join(near)}." if near else ""
            return f"Error: {_show(path)} does not exist.{hint}"
        return full

    def list_dir(self, path: str = "") -> str:
        target = self._safe(_text(path) or ".")
        if isinstance(target, str):
            return target
        prefix = "" if target == self.root else target.relative_to(self.root).as_posix() + "/"
        entries = set()
        for p in self.map["files"]:
            if p.startswith(prefix):
                rest = p[len(prefix):]
                entries.add(rest.split("/")[0] + ("/" if "/" in rest else ""))
        if not entries:
            return f"{_show(path) or '/'} has no files the scanner kept."
        return "\n".join(sorted(entries))

    def lines_of(self, path: str) -> list[str] | str:
        """All lines of a repo file through the secret and path guard, or an Error string."""
        target = self._safe(path)
        if isinstance(target, str):
            return target
        try:
            if target.is_dir():
                return f"Error: {_show(path)} is a folder. Use list_dir."
            return split_lines(decode_file(target))
        except OSError as e:                         # strerror only: the full error names the server's path
            return f"Error: could not read {_show(path)} ({e.strerror or type(e).__name__})."

    def read_file(self, path: str, start_line: int = 1, end_line: int = 0) -> str:
        """Lines are numbered so the agent can cite exact line ranges."""
        start_line, end_line = _line_number(start_line, "start_line"), _line_number(end_line, "end_line")
        for n in (start_line, end_line):
            if isinstance(n, str):
                return n
        if not _text(path).strip().strip("/"):
            return "Error: read_file needs a file path. Use list_dir to see the repo's files."
        lines = self.lines_of(path)
        if isinstance(lines, str):
            return lines
        if lines and start_line > len(lines):
            return f"Error: {_show(path)} has {len(lines)} lines; start_line {start_line} is past the end."
        start = max(1, start_line)
        end = end_line if end_line >= start else start + MAX_LINES_PER_READ - 1
        end = min(end, start + MAX_LINES_PER_READ - 1, len(lines))
        body = "\n".join(f"{i:>5}  {lines[i - 1]}" for i in range(start, end + 1))
        more = f"\n... {len(lines) - end} more lines; read again from line {end + 1}." if end < len(lines) else ""
        return f"{path} (lines {start}-{end} of {len(lines)})\n{body}{more}"

    def read_lines(self, path: str, start: int = 1, end: int = 0, numbered: bool = True,
                   max_line_chars: int = 400) -> str:
        """For the pipeline's own code, not a tool: lines start..end (0 = to the end) with no
        200-line cap, each cut to max_line_chars, numbered like read_file. Same guard as read_file."""
        lines = self.lines_of(path)
        if isinstance(lines, str):
            return lines
        start = max(1, start)
        end = len(lines) if end <= 0 else min(end, len(lines))

        def cut(s: str) -> str:
            return s if len(s) <= max_line_chars else s[:max_line_chars] + " …[line cut]"
        if numbered:
            return "\n".join(f"{i:>5}  {cut(lines[i - 1])}" for i in range(start, end + 1))
        return "\n".join(cut(lines[i - 1]) for i in range(start, end + 1))

    def notebook_text(self, path: str, max_lines: int, max_line_chars: int = 400) -> str:
        """A notebook's markdown and code cells as plain text (outputs left out), at most
        max_lines lines, for the pipeline's own code. The JSON is parsed, never run."""
        target = self._safe(path)
        if isinstance(target, str):
            return target
        try:
            if target.stat().st_size > MAX_NOTEBOOK_BYTES:
                return f"Error: {_show(path)} is too large to read as a notebook."
            nb = json.loads(target.read_text(encoding="utf-8", errors="replace"))
        except (OSError, ValueError, RecursionError):
            return f"Error: {_show(path)} is not a readable notebook."
        out: list[str] = []
        cells = nb.get("cells") if isinstance(nb, dict) else None
        for i, cell in enumerate(cells if isinstance(cells, list) else [], 1):
            if not isinstance(cell, dict) or cell.get("cell_type") not in ("markdown", "code"):
                continue
            src = cell.get("source", "")
            src = "".join(s for s in src if isinstance(s, str)) if isinstance(src, list) else str(src)
            out.append(f"# [cell {i}, {cell['cell_type']}]")
            out += [s if len(s) <= max_line_chars else s[:max_line_chars] + " …[line cut]"
                    for s in split_lines(src)]
            if len(out) >= max_lines:
                break
        return "\n".join(out[:max_lines]) or f"{_show(path)} has no markdown or code cells."

    def grep(self, pattern: str, path_prefix: str = "") -> str:
        pattern = _text(pattern)
        problem, line_chars = regex_plan(pattern)
        if problem:
            return f"Error: the pattern {_show(pattern)!r} {problem}. Use a simpler pattern or a plain word."
        try:
            rx = re.compile(pattern)
        except (re.error, OverflowError, RecursionError, ValueError) as e:
            return f"Error: {_show(pattern)!r} is not a valid regular expression ({_show(e)}). Try a plain word."
        hits = []
        prefix = _text(path_prefix).strip().lstrip("/")
        problem = _path_problem(prefix)
        if problem:
            return f"Error: path_prefix {_show(path_prefix)} {problem}. Use list_dir to find real folders."
        try:
            if prefix and not prefix.endswith("/") and (self.root / prefix).is_dir():
                prefix += "/"
        except (OSError, ValueError):
            return f"Error: path_prefix {_show(path_prefix)} cannot be looked up. Use list_dir to find real folders."
        deadline = time.monotonic() + GREP_BUDGET_S
        for p, f in self.map["files"].items():
            # lock files, minified and generated files (explain: skip) are not worth searching
            if not p.startswith(prefix) or f["lines"] == 0 or f.get("explain") == "skip":
                continue
            target = self._safe(p)              # the same guard as read_file, for every file searched
            if isinstance(target, str) or not target.is_file():
                continue
            try:
                text = decode_file(target)
            except OSError:
                continue
            for i, line in enumerate(split_lines(text), 1):
                if time.monotonic() > deadline:
                    found = "\n".join(hits) + "\n" if hits else ""
                    return (f"{found}... stopped after {GREP_BUDGET_S:g} s of searching; narrow path_prefix "
                            f"or the pattern.")
                if rx.search(line[:line_chars]):
                    hits.append(f"{p}:{i}: {line.strip()[:140]}")
                    if len(hits) >= MAX_GREP_HITS:
                        return "\n".join(hits) + f"\n... stopped at {MAX_GREP_HITS} matches; narrow the pattern."
        note = (f"\n(this pattern is searched on the first {line_chars} characters of each line)"
                if line_chars < GREP_LINE_CHARS else "")
        return ("\n".join(hits) or f"No matches for {_show(pattern)!r}.") + note

    def file_info(self, path: str) -> str:
        """What the scanner knows about a file: kind, imports, importers, symbols."""
        f = self.map["files"].get(_text(path).strip().lstrip("/"))
        if f is None:
            return f"Error: {_show(path)} is not in the repo map."
        syms = f.get("symbols") or []
        shown = []
        for s in syms[:MAX_SYMBOLS_SHOWN]:
            name = f"{s['parent']}.{s['name']}" if s.get("parent") else s["name"]
            approx = "" if s.get("exact", True) else ", end approximate"
            shown.append(f"  {s['kind']} {name} (lines {s['line']}-{s['end_line']}{approx})")
        if len(syms) > MAX_SYMBOLS_SHOWN:
            shown.append(f"  ... {len(syms) - MAX_SYMBOLS_SHOWN} more")
        outside = {}
        for u in f.get("unresolved") or []:
            outside.setdefault(u.get("reason", "unresolved"), []).append(str(u.get("spec", "")))
        outside_text = "; ".join(f"{reason}: {', '.join(sorted(set(specs))[:8])}"
                                 for reason, specs in sorted(outside.items())) or "none"
        explain = f.get("explain", "full")
        skip = f" (not explained: {f['skip_reason']})" if explain == "skip" and f.get("skip_reason") else ""
        return (f"{f['path']} [{f['language']}, {f.get('kind', 'code')}, {f['lines']} lines, "
                f"module {f['module']}]{skip}\n"
                f"imports (in this repo): {', '.join(f.get('imports_internal') or []) or 'none'}\n"
                f"imported by: {', '.join(f.get('imported_by') or []) or 'nothing in this repo'}\n"
                f"other imports: {outside_text}\n"
                f"symbols:\n{chr(10).join(shown) or '  none found'}")


def _guarded(fn, *args) -> str:
    """Last line of "tools never raise": ToolNode (langgraph-prebuilt 1.1.3, tool_node.py L405)
    only turns argument-validation errors into messages and re-raises anything else, which would
    end the whole worker. The RepoView methods already return Error strings for bad input; this
    catches what they miss, without echoing the exception text (it can hold server paths)."""
    try:
        return fn(*args)
    except Exception as e:                           # noqa: BLE001 - a tool must answer with a string
        return f"Error: the tool failed on these arguments ({type(e).__name__}). Try different arguments."


def _norm_path(value) -> str:
    p = _text(value).strip().strip("/")
    while p.startswith("./"):
        p = p[2:]
    return "" if p == "." else p


def _norm_int(value, default: int):
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        return _text(value) if value is not None else default


class RepeatGuard:
    """SPEC "Repeated tool calls": remembers each (tool, normalised arguments) one worker has run.
    A repeat gets a short note instead of running again. One guard per worker task, so calls in
    another task (or in the retry, which starts a fresh conversation) are not affected."""

    def __init__(self):
        self._seen: set = set()
        self._lock = threading.Lock()      # ToolNode may run one message's tool calls in parallel

    def check(self, tool: str, key: tuple, inputs: dict) -> str | None:
        with self._lock:
            if (tool, key) not in self._seen:
                self._seen.add((tool, key))
                return None
        from .events import tool_args
        return (f"{REPEATED_PREFIX} {tool} {tool_args(tool, inputs)} in this task; its result is above. "
                f"Try a different file, range or pattern.")


def make_tools(view: RepoView, guard: RepeatGuard | None = None):
    """The four read-only tools bound to view. Pass a RepeatGuard per worker task to answer
    identical repeated calls with a note (SPEC "Repeated tool calls")."""
    from langchain.tools import tool

    def seen(name: str, key: tuple, inputs: dict) -> str | None:
        return guard.check(name, key, inputs) if guard is not None else None

    @tool
    def list_dir(path: str = "") -> str:
        """List the files and folders directly inside a repo folder. Empty path means the repo root."""
        return _guarded(lambda: seen("list_dir", (_norm_path(path),), {"path": path}) or view.list_dir(path))

    @tool
    def read_file(path: str, start_line: int = 1, end_line: int = 0) -> str:
        """Read a repo file with line numbers, at most 200 lines per call. Cite the line numbers you rely on."""
        def go():
            key = (_norm_path(path), _norm_int(start_line, 1), _norm_int(end_line, 0))
            inputs = {"path": path, "start_line": start_line, "end_line": end_line}
            return seen("read_file", key, inputs) or view.read_file(path, start_line, end_line)
        return _guarded(go)

    @tool
    def grep(pattern: str, path_prefix: str = "") -> str:
        """Search the repo's files for a regular expression (keep it simple). path_prefix limits it to one folder."""
        inputs = {"pattern": pattern, "path_prefix": path_prefix}
        return _guarded(lambda: seen("grep", (_text(pattern), _norm_path(path_prefix)), inputs) or
                        view.grep(pattern, path_prefix))

    @tool
    def file_info(path: str) -> str:
        """What the code map knows about a file: what it imports, what imports it, its functions and classes."""
        return _guarded(lambda: seen("file_info", (_norm_path(path),), {"path": path}) or view.file_info(path))

    return [list_dir, read_file, grep, file_info]
