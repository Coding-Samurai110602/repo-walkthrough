"""The agents' tools: read-only views of the repo and its map.

Course lessons applied here:
- tools return readable strings and never raise (W03b, DADA1)
- the agents only choose arguments to code we wrote, and nothing executes their
  code, so no sandbox is needed (W09b.2, section 3)
- secret files are refused in the tool itself, not left to the prompt (W09b.1)

The plain functions are testable without a model; make_tools() wraps them as
LangChain tools bound to one repo.
"""
import re
from pathlib import Path

from .scan import is_secret

MAX_LINES_PER_READ = 200
MAX_GREP_HITS = 40
MAX_PATH_CHARS = 1024         # longer paths are refused before they reach the file system
MAX_NAME_CHARS = 255          # one path component (macOS and Linux limit)
SHOW_CHARS = 200              # how much of a bad argument an error message repeats back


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

    def read_file(self, path: str, start_line: int = 1, end_line: int = 0) -> str:
        """Lines are numbered so the agent can cite exact line ranges."""
        start_line, end_line = _line_number(start_line, "start_line"), _line_number(end_line, "end_line")
        for n in (start_line, end_line):
            if isinstance(n, str):
                return n
        if not _text(path).strip().strip("/"):
            return "Error: read_file needs a file path. Use list_dir to see the repo's files."
        target = self._safe(path)
        if isinstance(target, str):
            return target
        try:
            if target.is_dir():
                return f"Error: {_show(path)} is a folder. Use list_dir."
            lines = target.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError as e:                         # strerror only: the full error names the server's path
            return f"Error: could not read {_show(path)} ({e.strerror or type(e).__name__})."
        if lines and start_line > len(lines):
            return f"Error: {_show(path)} has {len(lines)} lines; start_line {start_line} is past the end."
        start = max(1, start_line)
        end = end_line if end_line >= start else start + MAX_LINES_PER_READ - 1
        end = min(end, start + MAX_LINES_PER_READ - 1, len(lines))
        body = "\n".join(f"{i:>5}  {lines[i - 1]}" for i in range(start, end + 1))
        more = f"\n... {len(lines) - end} more lines; read again from line {end + 1}." if end < len(lines) else ""
        return f"{path} (lines {start}-{end} of {len(lines)})\n{body}{more}"

    def grep(self, pattern: str, path_prefix: str = "") -> str:
        pattern = _text(pattern)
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
        for p, f in self.map["files"].items():
            if not p.startswith(prefix) or f["lines"] == 0:
                continue
            target = self._safe(p)              # the same guard as read_file, for every file searched
            if isinstance(target, str) or not target.is_file():
                continue
            try:
                text = target.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            for i, line in enumerate(text.splitlines(), 1):
                if rx.search(line):
                    hits.append(f"{p}:{i}: {line.strip()[:140]}")
                    if len(hits) >= MAX_GREP_HITS:
                        return "\n".join(hits) + f"\n... stopped at {MAX_GREP_HITS} matches; narrow the pattern."
        return "\n".join(hits) or f"No matches for {_show(pattern)!r}."

    def file_info(self, path: str) -> str:
        """What the scanner knows about a file: imports, importers, symbols."""
        f = self.map["files"].get(_text(path).strip().lstrip("/"))
        if f is None:
            return f"Error: {_show(path)} is not in the repo map."
        syms = "\n".join(f"  {s['kind']} {s['name']} (lines {s['line']}-{s['end_line']})"
                         + (f": {s['doc']}" if s["doc"] else "") for s in f["symbols"]) or "  none found"
        return (f"{f['path']} [{f['language']}, {f['lines']} lines, module {f['module']}]\n"
                f"imports (in this repo): {', '.join(f['imports_internal']) or 'none'}\n"
                f"imported by: {', '.join(f['imported_by']) or 'nothing in this repo'}\n"
                f"top-level symbols:\n{syms}")


def _guarded(fn, *args) -> str:
    """Last line of "tools never raise": ToolNode (langgraph-prebuilt 1.1.3, tool_node.py L405)
    only turns argument-validation errors into messages and re-raises anything else, which would
    end the whole worker. The RepoView methods already return Error strings for bad input; this
    catches what they miss, without echoing the exception text (it can hold server paths)."""
    try:
        return fn(*args)
    except Exception as e:                           # noqa: BLE001 - a tool must answer with a string
        return f"Error: the tool failed on these arguments ({type(e).__name__}). Try different arguments."


def make_tools(view: RepoView):
    from langchain.tools import tool

    @tool
    def list_dir(path: str = "") -> str:
        """List the files and folders directly inside a repo folder. Empty path means the repo root."""
        return _guarded(view.list_dir, path)

    @tool
    def read_file(path: str, start_line: int = 1, end_line: int = 0) -> str:
        """Read a repo file with line numbers, at most 200 lines per call. Cite the line numbers you rely on."""
        return _guarded(view.read_file, path, start_line, end_line)

    @tool
    def grep(pattern: str, path_prefix: str = "") -> str:
        """Search the repo's files for a regular expression. path_prefix limits it to one folder."""
        return _guarded(view.grep, pattern, path_prefix)

    @tool
    def file_info(path: str) -> str:
        """What the code map knows about a file: what it imports, what imports it, its functions and classes."""
        return _guarded(view.file_info, path)

    return [list_dir, read_file, grep, file_info]
