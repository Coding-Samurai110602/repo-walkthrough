"""Progress events: the pipeline's side of SPEC.md "Event contract" (Phase 1b).

Every event is a plain JSON-serialisable dict with the envelope {v, type, t}. A sink
receives them through one thread-safe `emit(event)`:

- PrintSink: prints `log` events as `[  12s] message` (the old log() format), and with
  debug on one line per finished model_call / tool_call.
- QueueSink(q): puts each event on a queue.Queue (the app reads it).
- TeeSink(*sinks): sends each event to every sink it holds.

Events never carry keys, headers, environment variables, prompts, model output, tool
results or file contents: only names, ids, timings, counts and short argument forms
built by code (see `tool_args`). Errors go through progress.brief().

EventHandler is a LangChain callback handler (langchain_core.callbacks.BaseCallbackHandler,
checked in the installed langchain-core 1.8.4: callbacks/base.py on_chat_model_start L311,
on_llm_end L90, on_llm_error L109, on_tool_start L409, on_tool_end L244, on_tool_error L261).
Sync handlers run inline on the calling thread (callbacks/manager.py handle_event), which is
what lets it pair a call with the rate-limiter gate on the same thread (SPEC "Timing").
"""
import contextvars
import json
import queue
import sys
import threading
import time
from typing import Any

from .progress import brief

VERSION = 1
ARG_VALUE_MAX = 120
ARGS_MAX = 200


def event(type_: str, **fields) -> dict:
    """An event with the contract's envelope. The pipeline never sets `seq` or `job`."""
    return {"v": VERSION, "type": type_, "t": time.time(), **fields}


# ---------------------------------------------------------------------------- sinks
class PrintSink:
    """Prints `log` events exactly as log() always has, with elapsed seconds since the run started
    (reset by each run_start event; before one, since the sink was made)."""

    def __init__(self, debug: bool = False, stream=None):
        self.debug = debug
        self.stream = stream
        self._start = time.time()
        self._lock = threading.Lock()

    def _line(self, t: float, text: str):
        print(f"[{t - self._start:6.0f}s] {text}", file=self.stream or sys.stdout, flush=True)

    def emit(self, ev: dict):
        with self._lock:
            kind = ev.get("type")
            if kind == "run_start":
                self._start = ev["t"]
            elif kind == "log":
                self._line(ev["t"], ev["msg"])
            elif self.debug and kind == "model_call" and ev["stage"] in ("done", "error"):
                self._line(ev["t"], _model_line(ev))
            elif self.debug and kind == "tool_call" and ev["stage"] == "done":
                self._line(ev["t"], _tool_line(ev))


def _secs(x) -> str:
    return "-" if x is None else f"{x:.2f}s"


def _model_line(ev: dict) -> str:
    tok = ev.get("tokens") or {}
    tail = (f"{tok.get('input', 0)}+{tok.get('output', 0)} tokens" if tok else "no token count")
    if ev["stage"] == "error":
        tail = f"ERROR {ev['error']}"
    step = f"{ev['step']} {ev['part']}" if ev.get("part") else ev["step"]
    return (f"    model  {ev['agent']} [{step}] gate {_secs(ev['gate_wait_s'])}, "
            f"request {_secs(ev['duration_s'])}, {tail}")


def _tool_line(ev: dict) -> str:
    flag = {"ok": "", "repeated": " (repeated, not run)"}.get(ev["status"], " (error result)")
    return (f"    tool   {ev['agent']} {ev['tool']}({ev['args']}) {_secs(ev['duration_s'])}, "
            f"{ev['output_chars']} chars{flag}")


class QueueSink:
    """Puts each event on a queue.Queue, which is itself thread-safe."""

    def __init__(self, q: queue.Queue):
        self.q = q

    def emit(self, ev: dict):
        self.q.put(ev)


class TeeSink:
    """Sends each event to every sink, in order. One failing sink does not starve the others."""

    def __init__(self, *sinks):
        self.sinks = sinks

    def emit(self, ev: dict):
        for s in self.sinks:
            try:
                s.emit(ev)
            except Exception as e:                    # noqa: BLE001 - a broken sink must not stop the run
                print(f"event sink {type(s).__name__} failed: {brief(e)}", file=sys.stderr, flush=True)


# ---------------------------------------------------------------------------- the current run
# log() finds the run's sink through a ContextVar. LangGraph runs each node under copy_context()
# (langgraph/pregel/_executor.py BackgroundExecutor.submit), so nodes on its worker threads see it.
# If a thread was started without the context, log() falls back to the only active run, if
# exactly one is active, and otherwise prints as before.
_current: contextvars.ContextVar = contextvars.ContextVar("walkthrough_sink", default=None)
_active: list = []
_active_lock = threading.Lock()
_PROCESS_START = time.time()


class active_run:
    """`with active_run(sink): ...` routes log() to sink for the duration of one run."""

    def __init__(self, sink):
        self.sink = sink

    def __enter__(self):
        self._token = _current.set(self.sink)
        with _active_lock:
            _active.append(self.sink)
        return self.sink

    def __exit__(self, *exc):
        _current.reset(self._token)
        with _active_lock:
            _active.remove(self.sink)
        return False


def current_sink():
    sink = _current.get()
    if sink is None:
        with _active_lock:
            sink = _active[0] if len(_active) == 1 else None
    return sink


def log(msg: str, level: str = "info"):
    """A `log` event to the current run's sink; with no run active, the old printed line."""
    sink = current_sink()
    if sink is None:
        print(f"[{time.time() - _PROCESS_START:6.0f}s] {msg}", flush=True)
    else:
        sink.emit(event("log", level=level, msg=msg))


# ---------------------------------------------------------------------------- tool arguments
def _cut(value: Any, limit: int = ARG_VALUE_MAX) -> str:
    text = " ".join(str(value).split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def tool_args(tool: str, inputs: dict | None) -> str:
    """SPEC "Tool arguments": a short form of the call's arguments only, built by code."""
    a = inputs or {}
    if tool == "list_dir":
        p = _cut(str(a.get("path") or "").strip().strip("/"))
        out = f"{p}/" if p and p != "." else "/"
    elif tool == "read_file":
        start, end = a.get("start_line", 1), a.get("end_line", 0)
        out = f"{_cut(a.get('path', ''))}:{_cut(start)}-{'end' if end in (0, None) else _cut(end)}"
    elif tool == "grep":
        out = f"/{_cut(a.get('pattern', ''))}/"
        if a.get("path_prefix"):
            out += f" in {_cut(a['path_prefix'])}"
    elif tool == "file_info":
        out = _cut(a.get("path", ""))
    else:
        out = ", ".join(f"{k}={_cut(v)}" for k, v in a.items())
    return out if len(out) <= ARGS_MAX else out[: ARGS_MAX - 1] + "…"


# ---------------------------------------------------------------------------- rate-limiter gate
# The limiter (config.TimedRateLimiter) calls gate_opened() on the thread whose acquire() just
# returned. on_chat_model_start registered that thread's call before acquire() (langchain-core
# 1.8.4 chat_models.py: generate() L1711 then _generate_with_cache() L1978; stream() L816 then
# L829), so the oldest call waiting on this thread is the one that just passed the gate.
_gate = threading.local()


def _waiting() -> list:
    if not hasattr(_gate, "calls"):
        _gate.calls = []
    return _gate.calls


def gate_opened(t: float):
    calls = _waiting()
    if calls:
        handler, run_id = calls.pop(0)
        handler._sent(run_id, t)


def _unwait(run_id):
    calls = _waiting()
    calls[:] = [c for c in calls if c[1] != run_id]


# ---------------------------------------------------------------------------- callback handler
def _make_handler_class():
    from langchain_core.callbacks import BaseCallbackHandler

    class EventHandler(BaseCallbackHandler):
        """Emits model_call and tool_call events. The agent label and step come from the run
        config's metadata ("agent", "step", and "part" for chunks), set by code in pipeline.py.
        It also adds up each call's tokens under the config's metadata "item" (never emitted),
        so the pipeline can report tokens per item and per run."""

        def __init__(self, sink, model: str = "", timed: bool = False):
            self.sink = sink
            self.model = model
            self.timed = timed            # True when the model's limiter reports its gate (config.py)
            self._calls: dict = {}
            self._items: dict = {}           # run_id -> metadata "item", for token totals
            self._tools: dict = {}
            self._lock = threading.Lock()
            self.item_tokens: dict = {}      # item key -> total tokens
            self.total_tokens = 0

        # ---- model calls
        def _emit_call(self, c: dict):
            gate = dur = None
            if c["sent_at"] is not None:
                gate = round(c["sent_at"] - c["queued_at"], 3)
                if c["ended_at"] is not None:
                    dur = round(c["ended_at"] - c["sent_at"], 3)
            elif c["ended_at"] is not None:        # ended without passing the gate
                gate = round(c["ended_at"] - c["queued_at"], 3)
            self.sink.emit(event("model_call", **c, gate_wait_s=gate, duration_s=dur))

        def on_chat_model_start(self, serialized, messages, *, run_id, parent_run_id=None,
                                tags=None, metadata=None, **kwargs):
            md = metadata or {}
            now = time.time()
            c = {"call_id": str(run_id), "agent": md.get("agent", "unknown"), "step": md.get("step", "work"),
                 "model": md.get("ls_model_name") or self.model, "stage": "queued", "queued_at": now,
                 "sent_at": None, "ended_at": None, "tokens": None, "error": None}
            if md.get("part"):
                c["part"] = str(md["part"])
            with self._lock:
                self._calls[run_id] = c
                if md.get("item"):
                    self._items[run_id] = str(md["item"])
            self._emit_call(dict(c))
            if self.timed:
                _waiting().append((self, run_id))
            else:                                  # no limiter: sent_at = queued_at
                self._sent(run_id, now)

        def _sent(self, run_id, t: float):
            with self._lock:
                c = self._calls.get(run_id)
                if c is None or c["sent_at"] is not None:
                    return
                c.update(stage="sent", sent_at=t)
                snap = dict(c)
            self._emit_call(snap)

        def _end(self, run_id, **fields):
            _unwait(run_id)
            with self._lock:
                c = self._calls.pop(run_id, None)
                item = self._items.pop(run_id, None)
                total = (fields.get("tokens") or {}).get("total", 0) if c is not None else 0
                self.total_tokens += total
                if item:
                    self.item_tokens[item] = self.item_tokens.get(item, 0) + total
            if c is None:
                return
            c.update(ended_at=time.time(), **fields)
            self._emit_call(c)

        def tokens_of_item(self, item: str) -> int:
            """Tokens reported so far by calls whose config carried metadata item == item."""
            with self._lock:
                return self.item_tokens.get(item, 0)

        def on_llm_end(self, response, *, run_id, parent_run_id=None, **kwargs):
            tokens = None
            try:
                msg = response.generations[0][0].message
                u = getattr(msg, "usage_metadata", None)
                if u:
                    tokens = {"input": u.get("input_tokens", 0), "output": u.get("output_tokens", 0),
                              "total": u.get("total_tokens", 0)}
            except (IndexError, AttributeError, TypeError):
                pass
            self._end(run_id, stage="done", tokens=tokens)

        def on_llm_error(self, error, *, run_id, parent_run_id=None, **kwargs):
            self._end(run_id, stage="error", error=brief(error))

        # ---- tool calls
        def on_tool_start(self, serialized, input_str, *, run_id, parent_run_id=None, tags=None,
                          metadata=None, inputs=None, **kwargs):
            md = metadata or {}
            name = (serialized or {}).get("name") or kwargs.get("name") or "tool"
            if inputs is None:                     # input_str is the args as text; parse it, never pass it on
                try:
                    inputs = json.loads(input_str)
                except (TypeError, ValueError):
                    inputs = {}
                inputs = inputs if isinstance(inputs, dict) else {}
            c = {"call_id": str(run_id), "agent": md.get("agent", "unknown"), "tool": name,
                 "args": tool_args(name, inputs), "stage": "started", "started_at": time.time(),
                 "ended_at": None, "duration_s": None, "status": None, "output_chars": None}
            with self._lock:
                self._tools[run_id] = c
            self.sink.emit(event("tool_call", **c))

        def _tool_end(self, run_id, status: str, chars: int):
            with self._lock:
                c = self._tools.pop(run_id, None)
            if c is None:
                return
            now = time.time()
            c.update(stage="done", ended_at=now, duration_s=round(now - c["started_at"], 3),
                     status=status, output_chars=chars)
            self.sink.emit(event("tool_call", **c))

        def on_tool_end(self, output, *, run_id, parent_run_id=None, **kwargs):
            text = getattr(output, "content", output)   # ToolNode passes a ToolMessage
            text = text if isinstance(text, str) else str(text)
            from .tools import REPEATED_PREFIX
            status = ("error_result" if text.startswith("Error:") else
                      "repeated" if text.startswith(REPEATED_PREFIX) else "ok")
            self._tool_end(run_id, status, len(text))

        def on_tool_error(self, error, *, run_id, parent_run_id=None, **kwargs):
            # our tools never raise; this is a bad call (e.g. invalid arguments) that ToolNode
            # turns into an error message for the model
            self._tool_end(run_id, "error_result", 0)

    return EventHandler


_HANDLER_CLASS = None


def make_handler(sink, model: str = "", timed: bool = False):
    global _HANDLER_CLASS
    if _HANDLER_CLASS is None:
        _HANDLER_CLASS = _make_handler_class()
    return _HANDLER_CLASS(sink, model=model, timed=timed)


def agent_config(agent: str, step: str, *, item: str | None = None, part: str | None = None,
                 callbacks: list | None = None, **extra) -> dict:
    """Run config that labels every model and tool call under it (SPEC "Agent labels"). item keys the
    token count (never emitted); part is "k/n" for chunk calls; callbacks carry the event handler."""
    md = {"agent": agent, "step": step}
    if item:
        md["item"] = item
    if part:
        md["part"] = part
    cfg = {"metadata": md, "tags": [agent, f"step:{step}"], **extra}
    if callbacks:
        cfg["callbacks"] = callbacks
    return cfg
