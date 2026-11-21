"""The walkthrough pipeline, SPEC.md "Phase 1c: deep walkthrough":

    scan (code) -> plan -> flows (tracers with tools)                      \
                -> files -> folders (bottom-up) -> modules -> assemble     -> index + one part per module
                         -> module tours (once the module's files are done) /

Course patterns, and where they are used:
- Each tracer is the Week 4 tool loop, compiled so it can be a node: W07b's build_agent.
- Tracer text, then a structured-output call turns it into a schema: W07b's reviewer two-step.
- Structured output with Field descriptions as the model's instructions: W03a.2 (schema.py).
- Each tour is checked against the code and gets one chance to fix: W07b's citation check and
  writer retry, with the grader's reasoning-before-verdict (W05b.1) (check.py).
- Workers get only their own task (one file, one folder, one module, one flow), never the whole
  run: context isolation from W07a/W09a.
- Plan, fan out, synthesize: W07a.2. The fan-out is scheduler.py rather than Send, because the
  SPEC's overlaps (flows alongside files, a module's tour as soon as its files are done) do not
  fit LangGraph's superstep barrier; scheduler.py says why in full.

Why a fixed pipeline and not a supervisor or deep agent: every repo needs the same steps, and
W07b's rule is that a supervisor earns its cost only when the path depends on the request. See
AGENTS.md section 6 for when to escalate.

No single piece crashes the run: every model call is inside a handler that catches the request
errors the SDK raises once its retries are used up (config.REQUEST_ERRORS) and drops only that
piece, with a note in `unsupported`. Setup errors (401/403/404) stop the run, as before.
"""
import json
import os
import threading
import time
from pathlib import Path
from typing import TypedDict

from langchain.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.exceptions import OutputParserException
from langgraph.errors import GraphRecursionError
from langgraph.graph import START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition
from pydantic import ValidationError

from . import prompts as P
from . import workplan as W
from .check import (check_stop, code_at, cut_reason, file_ref, norm_path, ref_problem, ref_text, symbol_ref)
from .config import REQUEST_ERRORS, SetupError, is_timed, raise_if_setup
from .events import PrintSink, active_run, agent_config, event, make_handler
from .progress import brief, log
from .scan import module_of, summary
from .schema import (Assembly, ChunkExplanation, FileExplanation, FileNote, FileOverview, FlowDraft, FlowPlan,
                     FolderExplanation, FolderNote, ModuleExplanation, ModuleSummary, ModuleTourDraft,
                     ModuleTourFix, Pointer, StopDraft, SymbolDraft, SymbolNote, Term, Tour, TourStop, WalkthroughIndex,
                     WalkthroughPart)
from .tools import RepeatGuard, RepoView, make_tools

MAX_TOOL_ROUNDS = 30              # recursion limit for one tracer (about 15 tool calls)
WRITEUP_TRANSCRIPT_CHARS = 60_000  # the most of a tracer's reading the write-up call is shown
TOOL_RESULT_CHARS = 6_000          # each tool result in that transcript is cut to this
NOTE_QUOTE_CHARS = 700             # a child's note as a parent's prompt quotes it
MAX_CHILDREN_LISTED = 60           # a folder prompt lists at most this many children
DEFAULT_PART_STEM = "walkthrough"  # part names before output.write_walkthrough renames them

# An item is finished at these statuses (SPEC "Event contract additions").
ITEM_FINISHED = {
    "files": {"cached", "done", "skipped", "failed"},
    "folders": {"cached", "done", "skipped", "failed"},
    "modules": {"cached", "done", "skipped", "failed"},
    "module_tours": {"done", "dropped"},
    "flows": {"done", "dropped", "duplicate"},
}


def build_agent(model, system_prompt, tools):
    """The Week 4 loop: assistant -> tools -> assistant until no more tool calls (W07b build_agent).
    Checked in the installed langgraph 1.2.24 / langgraph-prebuilt 1.1.3: ToolNode, tools_condition."""
    model_with_tools = model.bind_tools(tools)
    sys_msg = SystemMessage(content=system_prompt)

    def assistant(state: MessagesState) -> dict:
        return {"messages": [model_with_tools.invoke([sys_msg] + state["messages"])]}

    g = StateGraph(MessagesState)
    g.add_node("assistant", assistant)
    g.add_node("tools", ToolNode(tools))
    g.add_edge(START, "assistant")
    g.add_conditional_edges("assistant", tools_condition)
    g.add_edge("tools", "assistant")
    return g.compile()


class PieceFailed(Exception):
    """A piece that cannot be done for a reason code knows (a file that vanished, an empty reply)."""


class _Phase:
    """One phase's `phase` events: `started` with its total before its first item event, `done` when
    its last item finishes. Items finish on the scheduler's threads, hence the lock."""

    def __init__(self, emit, name: str, total: int):
        self.emit, self.name, self.total = emit, name, total
        self.finished_count, self.started, self.closed = 0, False, False
        self._lock = threading.Lock()

    def start(self, detail: str | None = None):
        with self._lock:
            if self.started:
                return
            self.started = True
        self.emit(event("phase", phase=self.name, status="started", total=self.total,
                        **({"detail": detail} if detail else {})))
        if self.total == 0:
            self.close("done")

    def finished(self):
        self.start()
        with self._lock:
            self.finished_count += 1
            last = self.finished_count == self.total
        if last:
            self.close("done")

    def close(self, status: str, detail: str | None = None):
        with self._lock:
            if self.closed:
                return
            self.closed = True
        self.emit(event("phase", phase=self.name, status=status, total=self.total,
                        **({"detail": detail} if detail else {})))
        log(f"{self.name}: {status}" + (f" ({detail})" if detail else ""))


class FlowState(TypedDict, total=False):
    title: str
    entry: str
    task: str
    trace: str
    draft: FlowDraft
    files: set


class Pipeline:
    """One run: its state, its tasks, and the helpers they share."""

    def __init__(self, model, view: RepoView, cache_dir: str | None, sink, handler, max_concurrency: int,
                 model_name: str):
        self.model, self.view, self.map = model, view, view.map
        self.sink, self.handler, self.model_name = sink, handler, model_name
        self.max_concurrency = max_concurrency
        self.files = self.map["files"]
        self.modes = W.explain_modes(self.map)
        self.fmodes = W.folder_modes(self.map, self.modes)
        self.keys = W.cache_keys(self.map, P.NOTES_VERSION, model_name)
        self.cache = Path(cache_dir) / "v2" if cache_dir else None
        self.cache_writable = True       # set False after the first failed write: the run carries on uncached
        self.cache_read_warned = False   # one warn line per run for unreadable cache entries
        self.lock = threading.Lock()
        self.notes: dict = {}           # path -> FileNote dict
        self.folder_notes: dict = {}    # path -> FolderNote dict
        self.summaries: dict = {}       # module -> ModuleSummary fields (without part)
        self.tours: dict = {}           # module -> Tour dict
        self.flow_states: dict = {}     # k -> FlowState or None
        self.flows: dict = {}           # k -> Tour dict
        self.complete: dict = {}        # cache key -> True when the item and all below it succeeded
        self.unsupported: list = []
        self.failed_stops = 0
        self.files_done = 0
        self.phases: dict = {}

    # ------------------------------------------------------------------ small helpers
    def emit(self, ev):
        self.sink.emit(ev)

    def item(self, phase: str, id_: str, status: str, group: str, kind: str, **fields):
        ph = self.phases[phase]
        ph.start()
        self.emit(event("item", phase=phase, id=id_, status=status, group=group, kind=kind,
                        **{k: v for k, v in fields.items() if v is not None}))
        if status in ITEM_FINISHED[phase]:
            ph.finished()

    def note_unsupported(self, lines):
        with self.lock:
            self.unsupported.extend(lines)

    def cfg(self, agent: str, step: str, item: str, part: str | None = None, **extra) -> dict:
        return agent_config(agent, step, item=item, part=part, callbacks=[self.handler], **extra)

    def call(self, schema, prompt: str, agent: str, step: str, item: str, part: str | None = None):
        """One structured-output call (W03a.2). with_structured_output can return None, and a reply
        that does not fit the schema fails to parse; both get one more try, then None.
        REQUEST_ERRORS propagate to the piece's handler."""
        runnable = self.model.with_structured_output(schema)
        config = self.cfg(agent, step, item, part)
        for _ in range(2):
            try:
                out = runnable.invoke(prompt, config)
            except (OutputParserException, ValidationError):
                out = None
            if out is not None:
                return out
        return None

    def tokens(self, item: str) -> int:
        return self.handler.tokens_of_item(item)

    # ------------------------------------------------------------------ cache
    def cache_get(self, kind: str, key: str) -> dict | None:
        if not self.cache:
            return None
        path = self.cache / kind / f"{key}.json"
        try:
            text = path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return None                                  # a plain miss
        except OSError as e:                             # unreadable: a miss, one warn line per run, no path
            with self.lock:
                first, self.cache_read_warned = not self.cache_read_warned, True
            if first:
                log(f"  cache: could not read a {kind} entry ({e.strerror or type(e).__name__}); "
                    f"treating unreadable entries as misses", "warn")
            return None
        except ValueError as e:
            self.cache_bad(kind, key, e)
            return None
        try:
            data = json.loads(text)
        except (ValueError, RecursionError) as e:
            self.cache_bad(kind, key, e)
            return None
        if not (isinstance(data, dict) and "note" in data):
            self.cache_bad(kind, key, ValueError("no note"))
            return None
        return data

    def cache_bad(self, kind: str, key: str, error: BaseException) -> None:
        """A cache entry that does not load or validate is a miss: one warn line, then the fresh
        result overwrites it (cache_put uses the same key)."""
        log(f"  cache: ignoring a malformed {kind} entry {key[:12]}… ({type(error).__name__}); rebuilding it",
            "warn")

    def cache_put(self, kind: str, key: str, note, unsupported: list):
        """Save one entry. A cache that cannot be written never stops the run: the first OSError gets
        one warn line (strerror and kind only, never a path), any temp file is removed, and the rest
        of the run does not try to write again."""
        if not self.cache or not self.cache_writable:
            return
        folder = self.cache / kind
        tmp = None
        try:
            folder.mkdir(parents=True, exist_ok=True)
            tmp = folder / f".{key}.{os.getpid()}.{threading.get_ident()}.tmp"
            tmp.write_text(json.dumps({"note": note, "unsupported": unsupported}), encoding="utf-8")
            os.replace(tmp, folder / f"{key}.json")
            tmp = None
        except OSError as e:
            with self.lock:
                first, self.cache_writable = self.cache_writable, False
            if first:
                log(f"  cache: could not save a {kind} entry ({e.strerror or type(e).__name__}); "
                    f"continuing without saving to the cache", "warn")
        finally:
            if tmp is not None:
                try:
                    tmp.unlink()
                except OSError:
                    pass

    # ------------------------------------------------------------------ text for prompts
    def numbered(self, lines: list[str], start: int, end: int) -> str:
        cut = lambda s: s if len(s) <= 400 else s[:400] + " …[line cut]"   # noqa: E731
        return "\n".join(f"{i:>5}  {cut(lines[i - 1])}" for i in range(start, end + 1))

    def symbol_list(self, path: str, start: int = 1, end: int | None = None, limit: int = 120) -> str:
        syms = [s for s in self.files[path].get("symbols") or []
                if start <= s["line"] <= (end if end is not None else 10 ** 9)]
        out = [f"- {s['kind']} {(s['parent'] + '.') if s.get('parent') else ''}{s['name']} "
               f"(lines {s['line']}-{s['end_line']})" for s in syms[:limit]]
        if len(syms) > limit:
            out.append(f"- ... {len(syms) - limit} more")
        return "\n".join(out) or "(none found)"

    def outside(self, f: dict) -> str:
        by: dict = {}
        for u in f.get("unresolved") or []:
            by.setdefault(u.get("reason", "unresolved"), set()).add(str(u.get("spec", "")))
        return "; ".join(f"{r}: {', '.join(sorted(s)[:10])}" for r, s in sorted(by.items())) or "none"

    @staticmethod
    def quote(text: str, limit: int = NOTE_QUOTE_CHARS) -> str:
        t = " ".join(str(text or "").split())
        return t if len(t) <= limit else t[: limit - 1] + "…"

    # ------------------------------------------------------------------ files
    def base_note(self, path: str, explained: str, skip_reason: str | None = None) -> dict:
        f = self.files[path]
        return {"path": path, "language": f.get("language", "text"), "kind": f.get("kind") or "code",
                "lines": f["lines"], "sha": f.get("sha", ""), "explained": explained, "skip_reason": skip_reason,
                "imports": list(f.get("imports_internal") or []), "imported_by": list(f.get("imported_by") or []),
                "unresolved": [dict(u) for u in f.get("unresolved") or []]}

    def symbol_notes(self, path: str, drafts: list, with_table: bool = True) -> tuple[list, list[str]]:
        """SymbolNotes from the model's drafts: the ref comes from the scanner's table by name; a
        model-given range is used only for a symbol the table lacks, and only if ref_problem passes.
        Every other table symbol is added without notes, so the viewer can list them all."""
        out, dropped, seen = [], [], set()
        for d in drafts:
            ref, sym, problem = symbol_ref(self.view, path, d.name, d.start_line, d.end_line)
            if ref is None:
                dropped.append(f"{path}: dropped the note on '{cut_reason(d.name, 80)}' ({problem})")
                continue
            name = sym["name"] if sym else d.name.strip()
            key = (name, (sym or {}).get("parent"), ref.start_line)
            if key in seen:
                continue
            seen.add(key)
            out.append(SymbolNote(name=name, kind=sym["kind"] if sym else "other",
                                  parent=(sym or {}).get("parent"), ref=ref, plain=d.plain, technical=d.technical))
        if with_table:
            for s in self.files[path].get("symbols") or []:
                key = (s["name"], s.get("parent"), s["line"])
                if key in seen:
                    continue
                ref, _, problem = symbol_ref(self.view, path, (s["parent"] + "." if s.get("parent") else "") + s["name"])
                if ref is not None and ref.start_line == s["line"]:
                    seen.add(key)
                    out.append(SymbolNote(name=s["name"], kind=s["kind"], parent=s.get("parent"), ref=ref))
        out.sort(key=lambda n: (n.ref.start_line, n.ref.end_line))
        return [n.model_dump() for n in out], dropped

    # A file's cache entry holds only what the model wrote (SPEC key: sha, imports, importers, version,
    # model; no path), because identical files at different paths share a key. Every code-set field
    # (path, refs, imports, unresolved, lines, sha) is rebuilt for the current path by build_note().
    @staticmethod
    def content(explained: str, out, drafts: list) -> dict:
        return {"explained": explained, "plain": out.plain, "how_it_fits": out.how_it_fits,
                "technical": out.technical, "gotchas": list(out.gotchas),
                "symbols": [{"name": d.name, "plain": d.plain, "technical": d.technical,
                             "start_line": d.start_line, "end_line": d.end_line} for d in drafts]}

    def build_note(self, path: str, content: dict) -> tuple[dict, list[str]]:
        """The stored FileNote for this path from model-written content: refs come from this file's
        symbol table; a model-given range for a symbol the table lacks is kept only if ref_problem
        passes against this file. Notebooks get no symbol references (SPEC)."""
        f = self.files[path]
        notebook = (f.get("kind") == "notebook") or path.lower().endswith(".ipynb")
        drafts = [SymbolDraft.model_validate(s) for s in content.get("symbols") or []]
        symbols, dropped = ([], []) if notebook else self.symbol_notes(path, drafts)
        note = {**self.base_note(path, content["explained"]), "plain": content["plain"],
                "how_it_fits": content["how_it_fits"], "technical": content["technical"], "symbols": symbols,
                "gotchas": content.get("gotchas") or []}
        return FileNote.model_validate(note).model_dump(), dropped

    def explain_file(self, path: str, item: str) -> dict | None:
        f = self.files[path]
        lines = self.view.lines_of(path)
        if isinstance(lines, str):
            raise PieceFailed("could not read the file")
        agent = f"explainer: {path}"
        common = dict(repo=self.map["root_name"], path=path, language=f.get("language", "text"), lines=len(lines),
                      module=f["module"])
        spans = W.chunks(len(lines))
        if len(spans) == 1:
            out = self.call(FileExplanation, P.FILE_PROMPT.format(
                **common, imports=", ".join(f.get("imports_internal") or []) or "none",
                imported_by=", ".join(f.get("imported_by") or []) or "none", outside=self.outside(f),
                symbols=self.symbol_list(path), code=self.numbered(lines, 1, len(lines))), agent, "work", item)
            return None if out is None else self.content("full", out, out.symbols)
        # a long file: one call per chunk, then a merge (SPEC "files")
        parts, drafts = [], []
        for k, (s, e) in enumerate(spans, 1):
            out = self.call(ChunkExplanation, P.CHUNK_PROMPT.format(
                **common, part=f"{k} of {len(spans)}", start=s, end=e, symbols=self.symbol_list(path, s, e),
                code=self.numbered(lines, s, e)), agent, "chunk", item, part=f"{k}/{len(spans)}")
            parts.append(f"Lines {s}-{e}: " + (out.plain if out else "(no notes for this part)"))
            if out:
                drafts += out.symbols
        merged = self.call(FileOverview, P.MERGE_PROMPT.format(
            path=path, language=common["language"], lines=len(lines), module=f["module"],
            imports=", ".join(f.get("imports_internal") or []) or "none",
            imported_by=", ".join(f.get("imported_by") or []) or "none", chunks="\n\n".join(parts)),
            agent, "merge", item)
        return None if merged is None else self.content("full", merged, drafts)

    def summarize_file(self, path: str, item: str) -> dict | None:
        f = self.files[path]
        notebook = (f.get("kind") == "notebook") or path.lower().endswith(".ipynb")
        if notebook:
            text = self.view.notebook_text(path, W.DOC_HEAD_LINES)
            if text.startswith("Error:"):
                raise PieceFailed("could not read the notebook")
            shown = "Its markdown and code cells (outputs left out):"
        else:
            lines = self.view.lines_of(path)
            if isinstance(lines, str):
                raise PieceFailed("could not read the file")
            head = lines[: W.DOC_HEAD_LINES]
            text = "\n".join(s if len(s) <= 400 else s[:400] + " …[line cut]" for s in head)
            shown = (f"Its first {len(head)} of {len(lines)} lines:" if len(lines) > len(head) else "Its text:")
        out = self.call(FileOverview, P.SUMMARY_PROMPT.format(
            repo=self.map["root_name"], path=path, kind=f.get("kind") or "doc", lines=f["lines"], module=f["module"],
            shown=shown, text=text), f"explainer: {path}", "work", item)
        return None if out is None else self.content("summary", out, [])

    def file_task(self, path: str):
        f, mode, key = self.files[path], self.modes[path], self.keys["files"][path]
        group, kind, item = f["module"], W.file_item_kind(f), f"files\x1f{path}"
        hit = self.cache_get("files", key)
        built = None
        if hit:
            try:
                if not isinstance(hit["note"], dict) or "path" in hit["note"] or \
                        hit["note"].get("explained") not in ("full", "summary"):
                    raise ValueError("not a v2 file entry")
                built = self.build_note(path, hit["note"])
            except (ValidationError, KeyError, TypeError, ValueError, AttributeError) as e:
                self.cache_bad("files", key, e)
        if built:
            self.notes[path], dropped = built
            self.complete[key] = True
            self.note_unsupported(dropped)
            self.item("files", path, "cached", group, kind)
            return self._file_progress()
        t0 = time.time()
        self.item("files", path, "started", group, kind)
        chunked = mode == "full" and f["lines"] > W.CHUNK_LINES
        if chunked:
            log(f"  file {path}: {f['lines']} lines, explaining in {len(W.chunks(f['lines']))} chunks")
        reason = None
        try:
            content = (self.summarize_file if mode == "summary" else self.explain_file)(path, item)
            if content is None:
                reason = "could not structure the note"
        except REQUEST_ERRORS as e:
            raise_if_setup(e)
            reason, content = f"failed after repeated request failures ({brief(e)})", None
        except PieceFailed as e:
            reason, content = str(e), None
        secs = round(time.time() - t0, 1)
        if content is None:
            self.notes[path] = {**self.base_note(path, "skipped", f"explanation failed: {reason.split(' (')[0]}")}
            self.note_unsupported([f"{path}: not explained, {reason}"])
            log(f"  file {path}: not explained, {reason}", "warn")
            self.item("files", path, "failed", group, kind, detail=reason, tokens=self.tokens(item), seconds=secs)
            return self._file_progress()
        note, dropped = self.build_note(path, content)
        self.notes[path] = note
        self.note_unsupported(dropped)
        self.complete[key] = True
        self.cache_put("files", key, content, [])
        detail = []
        if chunked:
            detail.append(f"{len(W.chunks(f['lines']))} chunks + merge")
        if dropped:
            detail.append(f"{len(dropped)} symbol note(s) dropped")
        self.item("files", path, "done", group, kind, detail=", ".join(detail) or None,
                  tokens=self.tokens(item), seconds=secs)
        self._file_progress()

    def _file_progress(self):
        with self.lock:
            self.files_done += 1
            n, total = self.files_done, sum(1 for m in self.modes.values() if m != "skip")
        step = max(10, total // 10)
        if n % step == 0 and n < total:
            log(f"files: {n}/{total} explained or reused")

    # ------------------------------------------------------------------ folders
    def folder_task(self, d: str):
        info = self.map["folders"][d]
        group, item, key = self.map["folders"][d]["module"], f"folders\x1f{d}", self.keys["folders"][d]
        label = d or "/"
        base = {"path": d, "parent": info["parent"], "subfolders": list(info["subfolders"]),
                "files": list(info["files"])}
        children_complete = all(self.complete.get(self.keys["files"][p]) for p in info["files"]
                                if self.modes[p] != "skip") and \
            all(self.complete.get(self.keys["folders"][s]) for s in info["subfolders"])
        mode = self.fmodes[d]
        if mode == "passthrough":           # no files, one subfolder: that subfolder's note, no call
            child = info["subfolders"][0]
            n = self.folder_notes.get(child) or {}
            self.complete[key] = children_complete
            if n.get("plain"):
                self.folder_notes[d] = {**base, "plain": n["plain"], "technical": n.get("technical", "")}
                self.item("folders", d, "done", group, "folder", detail=f"reused from {child or '/'}")
            else:
                self.folder_notes[d] = {**base, "plain": "", "technical": ""}
                self.item("folders", d, "skipped", group, "folder", detail=f"its only subfolder {child} has no note")
            return
        if mode == "reuse":
            only = info["files"][0]
            n = self.notes.get(only) or {}
            if n.get("explained") in ("full", "summary"):
                self.folder_notes[d] = {**base, "plain": n.get("plain", ""), "technical": n.get("technical", "")}
                self.complete[key] = children_complete
                self.item("folders", d, "done", group, "folder", detail="its only file's note, no model call")
                return
            mode = "empty"
        if mode == "call" and not any((self.notes.get(p) or {}).get("plain") for p in info["files"]) and \
                not any((self.folder_notes.get(s) or {}).get("plain") for s in info["subfolders"]):
            mode = "empty"
        if mode == "empty":
            skipped = [f"{Path(p).name} ({self.files[p].get('skip_reason') or 'not explained'})"
                       for p in info["files"]]
            plain = ("Holds only files the walkthrough does not explain: " + ", ".join(skipped[:10]) +
                     (f", and {len(skipped) - 10} more" if len(skipped) > 10 else "") + ".") if skipped else ""
            self.folder_notes[d] = {**base, "plain": plain, "technical": ""}
            self.complete[key] = children_complete
            self.item("folders", d, "skipped", group, "folder", detail="nothing in it is explained")
            return
        hit = self.cache_get("folders", key) if children_complete else None
        if hit and not (isinstance(hit["note"], dict) and
                        all(isinstance(hit["note"].get(k), str) for k in ("plain", "technical"))):
            self.cache_bad("folders", key, ValueError("bad folder entry"))
            hit = None
        if hit:
            self.folder_notes[d] = {**base, **{k: hit["note"].get(k, "") for k in ("plain", "technical")}}
            self.complete[key] = True
            self.item("folders", d, "cached", group, "folder")
            return
        t0 = time.time()
        self.item("folders", d, "started", group, "folder")
        rows = []
        for p in info["files"]:
            n = self.notes.get(p) or {}
            if n.get("plain"):
                rows.append(f"- file {Path(p).name} ({n.get('kind')}, {n.get('lines')} lines): "
                            f"{self.quote(n['plain'])} | {self.quote(n.get('technical', ''), 300)}")
            else:
                rows.append(f"- file {Path(p).name}: not explained "
                            f"({self.files[p].get('skip_reason') or n.get('skip_reason') or 'no note'})")
        for s in info["subfolders"]:
            n = self.folder_notes.get(s) or {}
            rows.append(f"- folder {Path(s).name}/: {self.quote(n.get('plain', '')) or 'no note'}")
        if len(rows) > MAX_CHILDREN_LISTED:
            rows = rows[:MAX_CHILDREN_LISTED] + [f"- ... and {len(rows) - MAX_CHILDREN_LISTED} more"]
        try:
            out = self.call(FolderExplanation, P.FOLDER_PROMPT.format(
                repo=self.map["root_name"], path=label, children="It holds:\n" + "\n".join(rows)),
                f"summarizer: {label}", "work", item)
        except REQUEST_ERRORS as e:
            raise_if_setup(e)
            out, why = None, f"failed after repeated request failures ({brief(e)})"
        else:
            why = "could not structure the note"
        secs = round(time.time() - t0, 1)
        if out is None:
            self.folder_notes[d] = {**base, "plain": "", "technical": ""}
            self.note_unsupported([f"folder {label}: not summarised, {why}"])
            self.item("folders", d, "failed", group, "folder", detail=why, tokens=self.tokens(item), seconds=secs)
            return
        note = {**base, "plain": out.plain, "technical": out.technical}
        self.folder_notes[d] = FolderNote.model_validate(note).model_dump()
        self.complete[key] = children_complete
        if children_complete:
            self.cache_put("folders", key, {"plain": out.plain, "technical": out.technical}, [])
        self.item("folders", d, "done", group, "folder", tokens=self.tokens(item), seconds=secs)

    # ------------------------------------------------------------------ modules
    def module_task(self, mid: str):
        mod, key, item = self.map["modules"][mid], self.keys["modules"][mid], f"modules\x1f{mid}"
        cover = W.module_cover(self.map, mid)
        rows, complete = [], True
        for kind, x in cover:
            if kind == "folder":
                n = self.folder_notes.get(x) or {}
                complete &= bool(self.complete.get(self.keys["folders"][x]))
                if n.get("plain"):
                    rows.append(f"- folder {x}/: {self.quote(n['plain'])} | {self.quote(n.get('technical', ''), 300)}")
            else:
                n = self.notes.get(x) or {}
                if self.modes[x] != "skip":
                    complete &= bool(self.complete.get(self.keys["files"][x]))
                if n.get("plain"):
                    rows.append(f"- file {x}: {self.quote(n['plain'])} | {self.quote(n.get('technical', ''), 300)}")
        if not rows:
            self.item("modules", mid, "skipped", mid, "module", detail="nothing in it is explained")
            return
        hit = self.cache_get("modules", key) if complete else None
        if hit and not (isinstance(hit["note"], dict) and
                        all(isinstance(hit["note"].get(k), str) for k in ("plain", "how_it_fits", "technical"))):
            self.cache_bad("modules", key, ValueError("bad module entry"))
            hit = None
        if hit:
            hit["note"] = {k: hit["note"][k] for k in ("plain", "how_it_fits", "technical")}
            self.summaries[mid] = hit["note"]
            self.complete[key] = True
            self.item("modules", mid, "cached", mid, "module")
            return
        t0 = time.time()
        self.item("modules", mid, "started", mid, "module")
        counts = W.module_edge_counts(self.map)
        uses = ", ".join(f"{b} ({n})" for (a, b), n in sorted(counts.items()) if a == mid) or "none"
        used_by = ", ".join(f"{a} ({n})" for (a, b), n in sorted(counts.items()) if b == mid) or "none"
        try:
            out = self.call(ModuleExplanation, P.MODULE_PROMPT.format(
                repo=self.map["root_name"], module=mid, entry_files=", ".join(mod.get("entry_files") or []) or "none",
                file_count=len(mod["files"]), code_lines=mod.get("code_lines", 0), uses=uses, used_by=used_by,
                notes="\n".join(rows[:MAX_CHILDREN_LISTED])), f"module: {mid}", "work", item)
            why = "could not structure the summary"
        except REQUEST_ERRORS as e:
            raise_if_setup(e)
            out, why = None, f"failed after repeated request failures ({brief(e)})"
        secs = round(time.time() - t0, 1)
        if out is None:
            self.note_unsupported([f"module {mid}: not summarised, {why}"])
            self.item("modules", mid, "failed", mid, "module", detail=why, tokens=self.tokens(item), seconds=secs)
            return
        self.summaries[mid] = {"plain": out.plain, "how_it_fits": out.how_it_fits, "technical": out.technical}
        self.complete[key] = complete
        if complete:
            self.cache_put("modules", key, self.summaries[mid], [])
        log(f"  module {mid}: summary done")
        self.item("modules", mid, "done", mid, "module", tokens=self.tokens(item), seconds=secs)

    # ------------------------------------------------------------------ checking stops (module tours and flows)
    def check_round(self, tour_id: str, tour_kind: str, agent: str, item: str, stops: list, results: list,
                    which: list[int]) -> None:
        """Check the stops at indexes `which` (results updated in place), then send a `check` event
        for every stop, and a warn line for each failed one (SPEC "check" event)."""
        for i in which:
            stop = stops[i]
            if stop.get("problem"):              # a ref code could not build: failed with no model call
                results[i] = ("failed", cut_reason(stop["problem"]))
                continue
            results[i] = check_stop(self.model, self.view, stop["stop"], self.cfg(agent, "check", item))
        for i, stop in enumerate(stops):
            status, reason = results[i]
            self.emit(event("check", tour=tour_id, tour_kind=tour_kind, stop=i + 1, title=stop["label"],
                            ref=stop["ref_text"], status=status, reason=reason or ""))
            if status == "failed":
                log(f"  {tour_kind} tour '{tour_id}' stop {i + 1} ({stop['shown']}) failed: {reason}", "warn")

    def _stop_entry(self, path: str, symbol: str, title: str, explanation: str, technical: str,
                    start=None, end=None, model_lines: bool = False) -> dict:
        """A stop with its ref filled by code. module tours: the symbol by name, else the file's first
        lines. flows: the symbol by name, else the tracer's own lines (checked by ref_problem)."""
        p = norm_path(path)
        ref, sym, problem = symbol_ref(self.view, p, symbol, start if model_lines else None,
                                       end if model_lines else None)
        if ref is None and not model_lines and p in self.files:
            if symbol:   # p is a planned stop file (code-known); the model's symbol name is not logged
                log(f"  stop in {p}: the named symbol is not in the code map, using the file's first lines")
            ref, problem = file_ref(self.view, p), None if file_ref(self.view, p) else "the file is empty"
        if ref is None:
            # no valid ref: the path and lines are the model's, so the check event gets code-known
            # values only; the model's form goes to the warn line, the retry prompt and `unsupported`
            shown = cut_reason(f"{p}:{start}-{end}" if model_lines else p, 200)
            return {"stop": None, "problem": problem, "label": "(no valid reference)", "ref_text": "",
                    "shown": shown, "file": p, "draft": (title, explanation, technical, symbol)}
        label = p + (f" · {sym['name']}" if sym else "")
        stop = TourStop(title=title, explanation=explanation, technical=technical, ref=ref,
                        symbol=sym["name"] if sym else None,
                        module=self.files[p]["module"] if p in self.files else module_of(p))
        return {"stop": stop, "problem": None, "label": label, "ref_text": ref_text(ref), "shown": ref_text(ref),
                "file": p}

    # ------------------------------------------------------------------ module tours
    def tour_task(self, mid: str):
        item, key, title = f"module_tours\x1f{mid}", self.keys["tours"][mid], f"Tour of {mid}"
        explained = {p: (self.notes.get(p) or {}).get("explained") for p in self.map["modules"][mid]["files"]}
        stop_files, also = W.tour_plan(self.map, mid, explained)
        if not stop_files:
            self.item("module_tours", mid, "dropped", mid, "module_tour", detail="no explained files to stop at")
            return
        complete = all(self.complete.get(self.keys["files"][p]) for p in self.map["modules"][mid]["files"]
                       if self.modes[p] != "skip")
        hit = self.cache_get("tours", key) if complete else None
        if hit:
            try:
                tour = Tour.model_validate(hit["note"])
                if tour.kind != "module" or tour.module != mid or not isinstance(hit["unsupported"], list) or \
                        any(s.ref.file not in self.files or ref_problem(self.view, s.ref) for s in tour.stops):
                    raise ValueError("tour entry does not fit this module")
                hit["note"] = tour.model_dump()
                hit["unsupported"] = [str(u) for u in hit["unsupported"]]
            except (ValidationError, KeyError, TypeError, ValueError, AttributeError) as e:
                self.cache_bad("tours", key, e)
                hit = None
        if hit:
            self.tours[mid] = hit["note"]
            self.note_unsupported(hit["unsupported"])
            with self.lock:
                self.failed_stops += sum(s["check"] == "failed" for s in hit["note"]["stops"])
            self.item("module_tours", mid, "done", mid, "module_tour", detail="reused from cache")
            return
        t0 = time.time()
        self.item("module_tours", mid, "started", mid, "module_tour", detail=f"{len(stop_files)} stops")
        agent = f"guide: {mid}"
        try:
            tour, failed_lines, unchecked = self._write_module_tour(mid, title, stop_files, also, agent, item)
        except REQUEST_ERRORS as e:
            raise_if_setup(e)
            tour, failed_lines, unchecked = None, [f"failed after repeated request failures ({brief(e)})"], True
        secs = round(time.time() - t0, 1)
        if tour is None:
            why = failed_lines[0] if failed_lines else "could not structure the tour"
            self.note_unsupported([f"{title}: dropped, {why}"])
            log(f"  {title}: dropped, {why}", "warn")
            self.item("module_tours", mid, "dropped", mid, "module_tour", detail=why, tokens=self.tokens(item),
                      seconds=secs)
            return
        self.tours[mid] = tour
        self.note_unsupported(failed_lines)
        n_failed = sum(s["check"] == "failed" for s in tour["stops"])
        with self.lock:
            self.failed_stops += n_failed
        if complete and not unchecked:
            self.cache_put("tours", key, tour, failed_lines)
        log(f"  {title}: done, {len(tour['stops'])} stops, {n_failed} failed")
        self.item("module_tours", mid, "done", mid, "module_tour",
                  detail=f"{len(tour['stops'])} stops, {n_failed} failed", tokens=self.tokens(item), seconds=secs)

    def _guide_stop_text(self, i: int, p: str) -> str:
        n = self.notes[p]
        return (f"Stop {i}: {p}\n  What it is: {self.quote(n.get('plain', ''))}\n"
                f"  Technical: {self.quote(n.get('technical', ''), 300)}\n"
                f"  Symbols:\n{self.symbol_list(p, limit=40)}")

    def _write_module_tour(self, mid, title, stop_files, also, agent, item):
        draft = self.call(ModuleTourDraft, P.GUIDE_PROMPT.format(
            module=mid, repo=self.map["root_name"],
            stops="\n\n".join(self._guide_stop_text(i, p) for i, p in enumerate(stop_files, 1)) +
                  f"\n\nWrite exactly {len(stop_files)} stops, one per file, in this order."),
            agent, "work", item)
        if draft is None:
            return None, ["could not structure the tour"], False
        by_file: dict = {}
        for s in draft.stops:
            by_file.setdefault(norm_path(s.file), s)
        stops = []
        for p in stop_files:
            s = by_file.get(p)
            if s is None:                                # the model left this file out: its note stands in
                n = self.notes[p]
                s = StopDraft(file=p, symbol="", title=Path(p).name, explanation=n.get("plain", ""),
                              technical=n.get("technical", ""))
            entry = self._stop_entry(p, s.symbol, s.title, s.explanation, s.technical)
            if entry["stop"] is not None:
                stops.append(entry)
        if not stops:
            return None, ["no stop could be given a reference"], False
        results: list = [None] * len(stops)
        self.item("module_tours", mid, "checking", mid, "module_tour", detail=f"{len(stops)} stops")
        self.check_round(mid, "module", f"checker: {title}", item, stops, results, list(range(len(stops))))
        failed = [i for i, r in enumerate(results) if r[0] == "failed"]
        if failed:
            log(f"  {title}: {len(failed)} stop(s) failed, retrying once")
            self.item("module_tours", mid, "retrying", mid, "module_tour", detail=f"{len(failed)} stop(s) failed")
            blocks = []
            for i in failed:
                st = stops[i]["stop"]
                blocks.append(f"Stop {i + 1}: {stops[i]['file']}\n  You said: {st.title}: {st.explanation}\n"
                              f"  Technical: {st.technical}\n  Why it failed: {results[i][1]}\n"
                              f"  It pointed at {ref_text(st.ref)}:\n{code_at(self.view, st.ref)}\n"
                              f"  Symbols:\n{self.symbol_list(stops[i]['file'], limit=40)}")
            fix = self.call(ModuleTourFix, P.GUIDE_FIX_PROMPT.format(module=mid, failures="\n\n".join(blocks)),
                            agent, "retry", item)
            redo = []
            if fix is not None:
                fixes: dict = {}
                for s in fix.stops:
                    fixes.setdefault(norm_path(s.file), s)
                for i in failed:
                    s = fixes.get(stops[i]["file"])
                    if s is None:
                        continue
                    entry = self._stop_entry(stops[i]["file"], s.symbol, s.title, s.explanation, s.technical)
                    if entry["stop"] is not None:
                        stops[i] = entry
                        redo.append(i)
            if redo:
                self.item("module_tours", mid, "checking", mid, "module_tour",
                          detail=f"{len(redo)} stop(s) again, after the retry")
                self.check_round(mid, "module", f"checker: {title}", item, stops, results, redo)
        failed_lines, out_stops = [], []
        for i, (entry, (status, reason)) in enumerate(zip(stops, results), 1):
            st = entry["stop"].model_copy(update={"check": status,
                                                  "check_reason": reason if status == "failed" else None})
            out_stops.append(st)
            if status == "failed":
                failed_lines.append(f"{title}, stop {i} ({entry['ref_text']}): {reason}")
        unchecked = any(r[0] == "unchecked" for r in results)
        tour = Tour(kind="module", module=mid, title=title, summary=draft.summary, stops=out_stops,
                    also_in_module=also)
        return tour.model_dump(), failed_lines, unchecked

    # ------------------------------------------------------------------ flows
    def run_worker(self, system_prompt: str, text: str, agent: str, step: str, item: str) -> str | None:
        """A tracer's tool loop. Each call gets its own tools with a RepeatGuard (SPEC "Repeated tool
        calls"). At the step limit (GraphRecursionError, checked in langgraph 1.2.24: raised by
        stream() after the last step's state is yielded) it gets one tool-free write-up call from the
        messages so far (step `writeup`); None if that fails too."""
        graph = build_agent(self.model, system_prompt, make_tools(self.view, RepeatGuard()))
        last = None
        try:
            for state in graph.stream({"messages": [HumanMessage(content=text)]},
                                      self.cfg(agent, step, item, recursion_limit=MAX_TOOL_ROUNDS),
                                      stream_mode="values"):
                last = state
        except GraphRecursionError:
            log(f"  {agent}: reached the step limit ({MAX_TOOL_ROUNDS}), writing up what it read", "warn")
            return self.writeup(text, (last or {}).get("messages", []), agent, item)
        msgs = (last or {}).get("messages") or []
        return msgs[-1].text if msgs else None

    def writeup(self, task: str, messages: list, agent: str, item: str) -> str | None:
        parts = []
        for m in messages[1:]:
            if isinstance(m, ToolMessage):
                body = m.text
                parts.append(f"[{m.name} result]\n" + (body if len(body) <= TOOL_RESULT_CHARS
                                                        else body[:TOOL_RESULT_CHARS] + "\n...[cut]"))
            elif isinstance(m, AIMessage):
                calls = ", ".join(f"{c['name']}({json.dumps(c.get('args', {}))})" for c in m.tool_calls or [])
                if m.text:
                    parts.append(f"[your note] {m.text}")
                if calls:
                    parts.append(f"[you called] {calls}")
        transcript = "\n\n".join(parts)
        if len(transcript) > WRITEUP_TRANSCRIPT_CHARS:
            transcript = "...[earlier reading cut]\n" + transcript[-WRITEUP_TRANSCRIPT_CHARS:]
        try:
            out = self.model.invoke(P.WRITEUP_PROMPT.format(task=task, transcript=transcript or "(nothing)"),
                                    self.cfg(agent, "writeup", item))
        except REQUEST_ERRORS as e:
            raise_if_setup(e)
            log(f"  {agent}: the write-up call failed ({brief(e)})", "warn")
            return None
        text = out.text if out is not None else ""
        return text or None

    def plan_task(self):
        self.phases["plan"].start()
        log("planning flows")
        try:
            plan = self.call(FlowPlan, P.FLOW_PLAN_PROMPT.format(
                summary=summary(self.map), entry_points=", ".join(self.map["entry_points"]) or "none found",
                max_flows=W.MAX_FLOWS), "planner", "work", "plan")
            why = "the planner returned no structured plan"
        except REQUEST_ERRORS as e:
            raise_if_setup(e)
            plan, why = None, f"planning failed after repeated request failures ({brief(e)})"
        if plan is None:
            log(f"  {why}, continuing with no flows", "warn")
            self.phases["plan"].close("skipped", why)
            self.phases["flows"].start()
            self.phases["flows"].close("skipped", "no flows planned")
            self.note_unsupported([f"Flows: skipped, {why}"])
            return
        flows, titles = [], set()
        for f in plan.flows:
            entry = norm_path(f.entry_file)
            if entry in self.files and f.title not in titles:
                titles.add(f.title)
                flows.append({"title": f.title, "entry": entry})
        not_in_repo = len(plan.flows) - len(flows)
        over = max(0, len(flows) - W.MAX_FLOWS)
        flows = flows[: W.MAX_FLOWS]
        notes = ([f"{not_in_repo} left out: entry file not in the repo or repeated"] if not_in_repo else []) + \
                ([f"{over} over the cap of {W.MAX_FLOWS} left out"] if over else [])
        for f in flows:
            log(f"  flow planned: {f['title']}  (starts in {f['entry']})")
        self.phases["plan"].total = len(flows)
        self.phases["plan"].close("done", "; ".join(notes) or None)
        ph = self.phases["flows"]
        ph.total = len(flows)
        if not flows:
            ph.start()
            return
        ph.start()
        for k, f in enumerate(flows):
            self.flow_states[k] = None
            self.sched.add(f"trace:{k}", lambda k=k, f=f: self.trace_task(k, f), lane="flows", rank=2)
            # flowcheck:k waits for its own trace and for every earlier flow's check, so de-duplication
            # sees the final outcome of flows 0..k-1 and depends only on plan order and the traces
            self.sched.add(f"flowcheck:{k}", lambda k=k: self.flow_check_task(k),
                           deps=[f"trace:{k}"] + [f"flowcheck:{j}" for j in range(k)], lane="flows", rank=1)

    def trace_task(self, k: int, f: dict):
        title, item = f["title"], f"flows\x1f{f['title']}"
        label = f"tracer: {title}"
        text = f"Question: {title}\nThe path starts in: {f['entry']}"
        self.item("flows", title, "started", "flows", "flow")
        log(f"  flow '{title}': tracing")
        try:
            trace = self.run_worker(P.TRACER_PROMPT, text, label, "work", item)
            if trace is None:
                return self._drop_flow(k, title, item, "the tracer hit its step limit and the write-up failed")
            draft = self.call(FlowDraft, P.TO_FLOW.format(title=title, trace=trace), label, "structure", item)
        except REQUEST_ERRORS as e:
            raise_if_setup(e)
            return self._drop_flow(k, title, item, f"dropped after repeated request failures ({brief(e)})")
        if draft is None or not draft.stops:
            return self._drop_flow(k, title, item, "could not structure the trace")
        self.flow_states[k] = {"title": title, "entry": f["entry"], "task": text, "trace": trace, "draft": draft,
                               "files": {norm_path(s.file) for s in draft.stops}}

    def _drop_flow(self, k, title, item, why, status="dropped"):
        self.flow_states[k] = None
        self.note_unsupported([f"Flow '{title}': {why}"])
        log(f"  flow '{title}': {why}", "warn")
        self.item("flows", title, status, "flows", "flow", detail=why, tokens=self.tokens(item))

    @staticmethod
    def jaccard(a: set, b: set) -> float:
        return len(a & b) / len(a | b) if a | b else 0.0

    def duplicate_of(self, k: int) -> tuple[int, float] | None:
        """Code's de-duplication (SPEC "flows"): flow k's traced stop files against the stop files of
        every earlier flow that was kept (self.flows), in plan order. flowcheck:k runs only after every
        earlier flowcheck has finished (schedule deps), so the set it compares against is final."""
        files = self.flow_states[k]["files"]
        for j in sorted(self.flows):
            if j >= k:
                continue
            kept = {s["ref"]["file"] for s in self.flows[j]["stops"]}
            jac = self.jaccard(files, kept)
            if jac > W.FLOW_DUPLICATE_JACCARD:
                return j, jac
        return None

    def _flow_stops(self, draft: FlowDraft) -> list[dict]:
        return [self._stop_entry(s.file, s.symbol, s.title, s.explanation, s.technical, s.start_line, s.end_line,
                                 model_lines=True) for s in draft.stops]

    def flow_check_task(self, k: int):
        st = self.flow_states.get(k)
        if not st:
            return
        title, item = st["title"], f"flows\x1f{st['title']}"
        dup = self.duplicate_of(k)
        if dup is not None:
            j, jac = dup
            other = self.flows[j]["title"]
            log(f"  flow '{title}': duplicate of '{other}' (stop files overlap {jac:.2f} > "
                f"{W.FLOW_DUPLICATE_JACCARD}), dropped")
            self.item("flows", title, "duplicate", "flows", "flow",
                      detail=f"stop files overlap flow {j + 1}'s by {jac:.2f}", tokens=self.tokens(item))
            return
        t0 = time.time()
        label, agent = f"tracer: {title}", f"checker: {title}"
        try:
            stops = self._flow_stops(st["draft"])
            results: list = [None] * len(stops)
            self.item("flows", title, "checking", "flows", "flow", detail=f"{len(stops)} stops")
            self.check_round(title, "flow", agent, item, stops, results, list(range(len(stops))))
            failed = [i for i, r in enumerate(results) if r[0] == "failed"]
            draft = st["draft"]
            if failed:                                    # one chance to fix, as W07b's writer gets
                log(f"  flow '{title}': {len(failed)} stop(s) failed, retrying once")
                self.item("flows", title, "retrying", "flows", "flow", detail=f"{len(failed)} stop(s) failed")
                lines = [f"Stop {i + 1} '{stops[i]['draft'][0] if stops[i]['stop'] is None else stops[i]['stop'].title}'"
                         f" ({stops[i]['shown']}): {results[i][1]}" for i in failed]
                fix = st["task"] + "\n\nYour previous trace:\n" + st["trace"] + "\n\n" + \
                    P.FIX_FLOW.format(failures="\n".join(lines))
                trace = self.run_worker(P.TRACER_PROMPT, fix, label, "retry", item)
                new = self.call(FlowDraft, P.TO_FLOW.format(title=title, trace=trace), label, "structure", item) \
                    if trace else None
                if trace is None:
                    self.note_unsupported([f"Flow '{title}': the retry hit its step limit and the write-up failed; "
                                           f"kept the first trace"])
                if new is not None and new.stops:
                    draft = new
                    stops = self._flow_stops(draft)
                    results = [None] * len(stops)
                    self.item("flows", title, "checking", "flows", "flow", detail=f"{len(stops)} stops, after the retry")
                    self.check_round(title, "flow", agent, item, stops, results, list(range(len(stops))))
        except REQUEST_ERRORS as e:
            raise_if_setup(e)
            return self._drop_flow(k, title, item, f"dropped after repeated request failures ({brief(e)})")
        out, lost = [], []
        for i, (entry, (status, reason)) in enumerate(zip(stops, results), 1):
            if entry["stop"] is None:                       # its reference failed: never shown as fact
                lost.append(f"Flow '{title}', stop {i} ({entry['shown']}): dropped, {reason}")
                continue
            out.append(entry["stop"].model_copy(update={"check": status,
                                                        "check_reason": reason if status == "failed" else None}))
            if status == "failed":
                lost.append(f"Flow '{title}', stop {i} ({entry['shown']}): {reason}")
        self.note_unsupported(lost)
        n_failed = sum(s.check == "failed" for s in out) + sum(1 for e in stops if e["stop"] is None)
        with self.lock:
            self.failed_stops += n_failed
        if not out:
            return self._drop_flow(k, title, item, "no stop has a valid reference")
        self.flows[k] = Tour(kind="flow", module=None, title=title, summary=draft.summary, stops=out).model_dump()
        log(f"  flow '{title}': done, {len(out)} stops, {n_failed} unsupported")
        self.item("flows", title, "done", "flows", "flow", detail=f"{len(out)} stops, {n_failed} unsupported",
                  tokens=self.tokens(item), seconds=round(time.time() - t0, 1))

    # ------------------------------------------------------------------ assemble
    def assemble_task(self):
        ph = self.phases["assemble"]
        ph.start()
        log("writing the overview, folder guide, glossary and first steps")
        readme = self.view.read_lines(self.map["readme"], 1, 150, numbered=False) if self.map.get("readme") else ""
        readme = "" if readme.startswith("Error:") else readme
        top = [d for d, info in self.map["folders"].items() if info["parent"] == ""]
        folders = "\n".join(f"- {d}/: {self.quote((self.folder_notes.get(d) or {}).get('plain', '')) or 'no note'}"
                            for d in sorted(top)) or "(no folders)"
        mods = []
        for mid in W.module_order(self.map):
            s = self.summaries.get(mid)
            if not s:
                continue
            files = []
            for p in self.map["modules"][mid]["files"][:10]:
                syms = [x["name"] for x in (self.notes.get(p) or {}).get("symbols", []) if x.get("plain")][:6]
                if syms:
                    files.append(f"    {p}: {', '.join(syms)}")
            mods.append(f"## {mid}\n{self.quote(s['plain'])}\n{self.quote(s['technical'], 300)}\n" + "\n".join(files))
        try:
            out = self.call(Assembly, P.ASSEMBLE_PROMPT.format(
                repo=self.map["root_name"], tree=self.map.get("tree", ""), readme=readme, folders=folders,
                modules="\n\n".join(mods) or "(none)"), "assembler", "work", "assemble")
            why = "could not structure the sections, left empty"
        except REQUEST_ERRORS as e:
            raise_if_setup(e)
            out, why = None, f"failed after repeated request failures, sections left empty ({brief(e)})"
        if out is None:
            log(f"  assembly {why}", "warn")
            ph.close("failed", why)
            self.assembly = {}
            return
        known = set(self.map["folders"])
        dirs = [d.model_dump() | {"path": norm_path(d.path)} for d in out.directories if norm_path(d.path) in known]
        terms = []
        for t in out.glossary:
            ref = symbol_ref(self.view, t.file, t.symbol)[0] if t.file and t.symbol else None
            terms.append(Term(term=t.term, meaning=t.meaning, ref=ref).model_dump())
        steps = []
        for s in out.first_steps:
            ref = symbol_ref(self.view, s.file, s.symbol)[0] if s.symbol else None
            ref = ref or file_ref(self.view, s.file)
            steps.append(Pointer(task=s.task, where=s.where, ref=ref).model_dump())
        self.assembly = {"overview": out.overview.model_dump(), "directories": dirs, "glossary": terms,
                         "first_steps": steps}
        ph.close("done")

    # ------------------------------------------------------------------ scheduling
    def schedule(self):
        from .scheduler import Scheduler
        self.sched = Scheduler(self.max_concurrency)
        files, folders = self.files, self.map["folders"]
        order = W.module_order(self.map)
        tours = [m for m in order if any(self.modes[p] != "skip" for p in self.map["modules"][m]["files"])]
        self.phases = {name: _Phase(self.emit, name, total) for name, total in (
            ("plan", None), ("flows", None), ("files", len(files)), ("folders", len(folders)),
            ("modules", len(self.map["modules"])), ("module_tours", len(tours)), ("assemble", None))}
        self.assembly = {}
        self.sched.add("plan", self.plan_task, lane="flows", rank=0)
        # files: skipped ones are listed with their reason at once, at no cost
        for p in sorted(files, key=lambda p: (order.index(files[p]["module"]) if files[p]["module"] in order else 0,
                                              p)):
            if self.modes[p] == "skip":
                self.notes[p] = self.base_note(p, "skipped", files[p].get("skip_reason") or "skipped")
                self.complete[self.keys["files"][p]] = True
                self.item("files", p, "skipped", files[p]["module"], W.file_item_kind(files[p]),
                          detail=files[p].get("skip_reason") or "skipped")
        for mid in order:
            mod = self.map["modules"][mid]
            for p in mod.get("tour_order") or sorted(mod["files"]):
                if p in files and self.modes[p] != "skip":
                    self.sched.add(f"file:{p}", lambda p=p: self.file_task(p), rank=4)
        for p in files:                       # any file a tour_order missed
            if self.modes[p] != "skip" and f"file:{p}" not in self.sched._tasks:
                self.sched.add(f"file:{p}", lambda p=p: self.file_task(p), rank=4)

        def file_deps(paths):
            return [f"file:{p}" for p in paths if p in files and self.modes[p] != "skip"]
        for d in W.bottom_up(self.map):
            info = folders[d]
            self.sched.add(f"folder:{d}", lambda d=d: self.folder_task(d),
                           deps=file_deps(info["files"]) + [f"folder:{s}" for s in info["subfolders"] if s in folders],
                           rank=3)
        for mid in order:
            cover = W.module_cover(self.map, mid)
            deps = [f"folder:{x}" if kind == "folder" else f"file:{x}" for kind, x in cover
                    if kind == "folder" or self.modes[x] != "skip"]
            self.sched.add(f"module:{mid}", lambda m=mid: self.module_task(m), deps=deps, rank=2)
        for mid in tours:                     # a module's tour starts once its files are done
            self.sched.add(f"tour:{mid}", lambda m=mid: self.tour_task(m),
                           deps=file_deps(self.map["modules"][mid]["files"]), rank=1)
        top = [f"folder:{d}" for d, info in folders.items() if info["depth"] <= 1]
        self.sched.add("assemble", self.assemble_task, deps=[f"module:{m}" for m in order] + top, rank=0)
        if not tours:
            self.phases["module_tours"].start()
        self.sched.run()
        for name in ("files", "folders", "modules", "module_tours"):
            if not self.phases[name].closed:       # e.g. a phase with no items
                self.phases[name].start()
                self.phases[name].close("done")

    # ------------------------------------------------------------------ the result
    def result(self, commit, source, visibility, start) -> tuple[dict, dict]:
        m = self.map
        order = list(m["modules"])
        part_names = {mid: f"{DEFAULT_PART_STEM}.part-{i:03d}.json" for i, mid in enumerate(order, 1)}
        counts = W.module_edge_counts(m)
        graph = {"nodes": [{"id": mid, "files": len(mod["files"]), "code_lines": mod.get("code_lines", 0),
                            "isolated": bool(mod.get("isolated", False))} for mid, mod in m["modules"].items()],
                 "edges": [{"from": a, "to": b, "count": n} for (a, b), n in sorted(counts.items())]}
        folders_by_part: dict = {mid: [] for mid in order}
        for d in m["folders"]:
            folders_by_part[W.folder_part_module(m, d)].append(d)
        parts, summaries = [], []
        for mid in order:
            mod = m["modules"][mid]
            tour = self.tours.get(mid)
            inside = set(mod["files"])
            edges = []
            for e in m["edges"]:
                a, b = e["from"], e["to"]
                if a in inside or b in inside:
                    other = b if a in inside else a
                    edges.append({"from": a, "to": b,
                                  "external_module": None if (a in inside and b in inside) else self.files[other]["module"]})
            fnotes = [self.folder_notes.get(d) or {"path": d, "parent": m["folders"][d]["parent"],
                                                   "subfolders": m["folders"][d]["subfolders"],
                                                   "files": m["folders"][d]["files"]}
                      for d in sorted(folders_by_part[mid])]
            files = [self.notes.get(p) or self.base_note(p, "skipped", "not explained") for p in sorted(mod["files"])]
            part = WalkthroughPart(module=mid, folders=fnotes, files=files, tour=tour, file_edges=edges)
            parts.append(part.model_dump(by_alias=True))
            s = self.summaries.get(mid) or {}
            summaries.append(ModuleSummary(module=mid, plain=s.get("plain", ""), how_it_fits=s.get("how_it_fits", ""),
                                           technical=s.get("technical", ""), entry_files=mod.get("entry_files") or [],
                                           file_count=len(mod["files"]), code_lines=mod.get("code_lines", 0),
                                           isolated=bool(mod.get("isolated", False)), part=part_names[mid],
                                           tour_stops=len(tour["stops"]) if tour else 0).model_dump())
        notes = [self.notes.get(p) or {} for p in self.files]
        flows = [self.flows[k] for k in sorted(self.flows)]
        a = self.assembly or {}
        stats = {"files_explained": sum(n.get("explained") == "full" for n in notes),
                 "files_summarized": sum(n.get("explained") == "summary" for n in notes),
                 "files_skipped": sum(n.get("explained") not in ("full", "summary") for n in notes),
                 "folders": sum(1 for n in self.folder_notes.values() if n.get("plain")),
                 "modules": len(self.summaries), "module_tours": len(self.tours), "flows": len(flows),
                 "unsupported_stops": self.failed_stops, "tokens": self.handler.total_tokens,
                 "seconds": round(time.time() - start, 1)}
        index = WalkthroughIndex(
            repo=m["root_name"], source=source, visibility=visibility, commit=commit,
            generated_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), model=self.model_name, stats=stats,
            tree=m.get("tree", ""), graph=graph,
            overview=a.get("overview") or {"summary": "", "stack": [], "how_to_run": []},
            directories=a.get("directories", []), glossary=a.get("glossary", []),
            first_steps=a.get("first_steps", []), modules=summaries, flows=flows,
            unsupported=sorted(set(self.unsupported)),
            parts=[{"module": mid, "file": part_names[mid]} for mid in order])
        return {"index": index.model_dump(by_alias=True), "parts": parts}, stats


def model_label(model) -> str:
    """The model's name for events: e.g. ChatGoogleGenerativeAI.model, ChatOpenAI.model_name."""
    name = getattr(model, "model", None) or getattr(model, "model_name", None)
    return str(name) if isinstance(name, str) and name else type(model).__name__


def run(model, view: RepoView, commit: str = "", cache_dir: str | None = None,
        max_concurrency: int = 3, source: str = "", visibility: str = "unknown",
        sink=None, out: str | None = None) -> tuple[dict, dict]:
    """Build the walkthrough. Returns ({"index": ..., "parts": [...]}, stats). With `out` (the index
    path, e.g. walkthrough.json), it also writes the index and its `<stem>.part-NNN.json` parts there
    through output.write_walkthrough(), and the returned index names the parts as written. Progress goes to sink as SPEC.md "Event contract" events (default
    PrintSink(), which prints the log lines). The caller emits the `scan` phase."""
    sink = sink or PrintSink()
    limiter = getattr(model, "rate_limiter", None)
    rps = getattr(limiter, "requests_per_second", 0) if limiter else 0
    name = model_label(model)
    with active_run(sink):                           # log() in this run, on any thread, goes to sink
        start = time.time()
        est = W.estimate(view.map, str(view.root), max_concurrency)
        sink.emit(event("run_start", repo=view.map["root_name"], commit=commit, source=source, model=name,
                        rpm=round(rps * 60, 3), max_concurrency=max_concurrency, plan=W.run_start_plan(est)))
        try:
            if limiter and not is_timed(limiter):
                log("note: this model's rate limiter does not report when its gate opens, so model_call "
                    "events count the wait as request time", "warn")
            c = est["counts"]
            log(f"plan: {c['files_full']} files in full ({c['files_chunked']} in chunks), {c['files_summary']} "
                f"summarised, {c['files_skipped']} skipped; {c['folders']} folders, {c['modules']} modules, "
                f"{c['module_tours']} module tours, up to {c['flows_max']} flows; about {est['total_calls']} calls")
            handler = make_handler(sink, model=name, timed=is_timed(limiter))
            p = Pipeline(model, view, cache_dir, sink, handler, max_concurrency, name)
            p.schedule()
            result, stats = p.result(commit, source, visibility, start)
            if out:
                from .output import write_walkthrough
                paths = write_walkthrough(result, out)
                result = {"index": json.loads(paths[0].read_text(encoding="utf-8")),
                          "parts": [json.loads(x.read_text(encoding="utf-8")) for x in paths[1:]]}
                log(f"wrote {paths[0].name} and {len(paths) - 1} part(s)")
        except SetupError as e:
            sink.emit(event("run_error", kind="setup", error=brief(e)))
            raise
        except BaseException as e:
            sink.emit(event("run_error", kind="crash", error=brief(e)))
            raise
        sink.emit(event("run_done", modules=stats["modules"], flows=stats["flows"],
                        unsupported=len(result["index"]["unsupported"]), tokens=stats["tokens"],
                        seconds=stats["seconds"]))
        return result, stats

