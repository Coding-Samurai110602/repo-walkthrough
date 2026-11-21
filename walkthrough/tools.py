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


class RepoView:
    def __init__(self, repo_root: str, repo_map: dict):
        self.root = Path(repo_root).resolve()
        self.map = repo_map

    def _safe(self, path: str) -> Path | str:
        """Resolve a repo path, or return an error string the model can read."""
        rel = path.strip().lstrip("/")
        full = (self.root / rel).resolve()
        if self.root not in full.parents and full != self.root:
            return f"Error: {path} is outside the repository."
        if is_secret(rel):
            return f"Error: {path} may hold secrets, so it cannot be read. Mention that it exists, not what it contains."
        if not full.exists():
            near = [p for p in self.map["files"] if Path(p).name == Path(rel).name][:5]
            hint = f" Files with that name: {', '.join(near)}." if near else ""
            return f"Error: {path} does not exist.{hint}"
        return full

    def list_dir(self, path: str = "") -> str:
        target = self._safe(path or ".")
        if isinstance(target, str):
            return target
        prefix = "" if target == self.root else target.relative_to(self.root).as_posix() + "/"
        entries = set()
        for p in self.map["files"]:
            if p.startswith(prefix):
                rest = p[len(prefix):]
                entries.add(rest.split("/")[0] + ("/" if "/" in rest else ""))
        if not entries:
            return f"{path or '/'} has no files the scanner kept."
        return "\n".join(sorted(entries))

    def read_file(self, path: str, start_line: int = 1, end_line: int = 0) -> str:
        """Lines are numbered so the agent can cite exact line ranges."""
        target = self._safe(path)
        if isinstance(target, str):
            return target
        if target.is_dir():
            return f"Error: {path} is a folder. Use list_dir."
        try:
            lines = target.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError as e:
            return f"Error: could not read {path}: {e}"
        start = max(1, start_line)
        end = end_line if end_line >= start else start + MAX_LINES_PER_READ - 1
        end = min(end, start + MAX_LINES_PER_READ - 1, len(lines))
        body = "\n".join(f"{i:>5}  {lines[i - 1]}" for i in range(start, end + 1))
        more = f"\n... {len(lines) - end} more lines; read again from line {end + 1}." if end < len(lines) else ""
        return f"{path} (lines {start}-{end} of {len(lines)})\n{body}{more}"

    def grep(self, pattern: str, path_prefix: str = "") -> str:
        try:
            rx = re.compile(pattern)
        except re.error as e:
            return f"Error: {pattern!r} is not a valid regular expression ({e}). Try a plain word."
        hits = []
        prefix = path_prefix.strip().lstrip("/")
        if prefix and not prefix.endswith("/") and (self.root / prefix).is_dir():
            prefix += "/"
        for p, f in self.map["files"].items():
            if not p.startswith(prefix) or f["lines"] == 0:
                continue
            try:
                text = (self.root / p).read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            for i, line in enumerate(text.splitlines(), 1):
                if rx.search(line):
                    hits.append(f"{p}:{i}: {line.strip()[:140]}")
                    if len(hits) >= MAX_GREP_HITS:
                        return "\n".join(hits) + f"\n... stopped at {MAX_GREP_HITS} matches; narrow the pattern."
        return "\n".join(hits) or f"No matches for {pattern!r}."

    def file_info(self, path: str) -> str:
        """What the scanner knows about a file: imports, importers, symbols."""
        f = self.map["files"].get(path.strip().lstrip("/"))
        if f is None:
            return f"Error: {path} is not in the repo map."
        syms = "\n".join(f"  {s['kind']} {s['name']} (lines {s['line']}-{s['end_line']})"
                         + (f": {s['doc']}" if s["doc"] else "") for s in f["symbols"]) or "  none found"
        return (f"{f['path']} [{f['language']}, {f['lines']} lines, module {f['module']}]\n"
                f"imports (in this repo): {', '.join(f['imports_internal']) or 'none'}\n"
                f"imported by: {', '.join(f['imported_by']) or 'nothing in this repo'}\n"
                f"top-level symbols:\n{syms}")


def make_tools(view: RepoView):
    from langchain.tools import tool

    @tool
    def list_dir(path: str = "") -> str:
        """List the files and folders directly inside a repo folder. Empty path means the repo root."""
        return view.list_dir(path)

    @tool
    def read_file(path: str, start_line: int = 1, end_line: int = 0) -> str:
        """Read a repo file with line numbers, at most 200 lines per call. Cite the line numbers you rely on."""
        return view.read_file(path, start_line, end_line)

    @tool
    def grep(pattern: str, path_prefix: str = "") -> str:
        """Search the repo's files for a regular expression. path_prefix limits it to one folder."""
        return view.grep(pattern, path_prefix)

    @tool
    def file_info(path: str) -> str:
        """What the code map knows about a file: what it imports, what imports it, its functions and classes."""
        return view.file_info(path)

    return [list_dir, read_file, grep, file_info]
