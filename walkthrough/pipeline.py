"""The walkthrough pipeline, built from the course's patterns:

    scan (code) -> plan flows -> [explain each module | trace each flow]  in parallel
                              -> assemble -> walkthrough.json

- Fan-out with Send and operator.add reducers: W07a.2's plan-and-workers team.
- Each worker is the Week 4 tool loop, compiled so it can be a node: W07b's build_agent.
- Agent writes text, then a structured-output call turns it into a schema: W07b's reviewer.
- Each tour is checked against the code and gets one chance to fix: W07b's writer.
- Workers get only their own task, never the whole run: context isolation from W07a/W09a.

Why a fixed graph and not a supervisor or deep agent: every repo needs the same
steps, and W07b's rule is that a supervisor earns its cost only when the path
depends on the request. W09a.2 also measured the deep-agent lead starting at a
few thousand tokens per call. For very large repos, a deep agent lead with a
`task` tool is the next step (see AGENTS.md).
"""
import json
import operator
import threading
import time
from pathlib import Path
from typing import Annotated, TypedDict

from langchain.messages import HumanMessage, SystemMessage
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition
from langgraph.types import Send

from . import prompts as P
from .check import check_flow, clean_module, failures_of
from .config import REQUEST_ERRORS, SetupError, is_timed, raise_if_setup
from .events import PrintSink, active_run, agent_config, event, make_handler
from .progress import brief, log
from .scan import module_of, summary
from .schema import Assembly, Flow, FlowPlan, ModuleExplanation, ModuleNote, Tour, Walkthrough
from .tools import RepoView, make_tools

MAX_MODULES = 12          # explain the largest modules first; the rest are listed in the tree
MAX_TOOL_ROUNDS = 30      # recursion limit for one worker (about 15 tool calls)
LAST_MODULES = {"tests", "test", "spec", "__tests__"}  # least useful to a newcomer: explained last


def tokens_of(messages):
    """Total tokens the model reported across a run (from research_team.py)."""
    return sum((m.usage_metadata or {}).get("total_tokens", 0)
               for m in messages if getattr(m, "usage_metadata", None))


def build_agent(model, system_prompt, tools):
    """The Week 4 loop: assistant -> tools -> assistant until no more tool calls."""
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


class RunState(TypedDict):
    flow_plan: list
    module_notes: Annotated[list, operator.add]
    flows: Annotated[list, operator.add]
    unsupported: Annotated[list, operator.add]
    tokens: Annotated[int, operator.add]
    assembly: dict


class ModuleTask(TypedDict):
    module: str


class FlowTask(TypedDict):
    title: str
    entry_file: str


def module_task_text(repo_map: dict, module_id: str) -> str:
    m = repo_map["modules"][module_id]
    files = "\n".join(f"- {p} ({repo_map['files'][p]['language']}, {repo_map['files'][p]['lines']} lines)"
                      for p in m["files"])
    return (f"Module: {module_id}\nFiles:\n{files}\n"
            f"Uses modules: {', '.join(m['depends_on']) or 'none'}\n"
            f"Used by modules: {', '.join(m['used_by']) or 'none'}")


def build_pipeline(model, view: RepoView, cache_dir: str | None = None, sink=None):
    repo_map = view.map
    tools = make_tools(view)
    explainer = build_agent(model, P.EXPLAINER_PROMPT, tools)
    tracer = build_agent(model, P.TRACER_PROMPT, tools)
    cache = Path(cache_dir) if cache_dir else None
    if cache:
        cache.mkdir(parents=True, exist_ok=True)
    emit = sink.emit if sink else (lambda ev: None)
    phases: dict[str, _PhaseCount] = {}

    def item(phase, id_, status, **fields):
        emit(event("item", phase=phase, id=id_, status=status, **fields))
        if status in ITEM_FINISHED[phase]:
            phases[phase].finished()

    def run_worker(agent, text, label):
        """The agent's tool loop, labelled so its model and tool calls show who made them."""
        out = agent.invoke({"messages": [HumanMessage(content=text)]},
                           agent_config(label, "work", recursion_limit=MAX_TOOL_ROUNDS))["messages"]
        return out[-1].text, tokens_of(out)

    def structured(schema, prompt, label):
        """with_structured_output can return None; try once more before giving up."""
        call = model.with_structured_output(schema)
        config = agent_config(label, "structure")
        return call.invoke(prompt, config) or call.invoke(prompt, config)

    # ------------------------------------------------------------------ nodes
    def plan_flows(state: RunState) -> dict:
        emit(event("phase", phase="plan", status="started", total=None))
        log("planning tours")
        try:
            plan = structured(FlowPlan, P.FLOW_PLAN_PROMPT.format(
                summary=summary(repo_map), entry_points=", ".join(repo_map["entry_points"]) or "none found"),
                "planner")
        except REQUEST_ERRORS as e:                  # one failed piece never crashes the run
            raise_if_setup(e)
            log(f"  planning failed after repeated request failures, continuing with no tours ({brief(e)})",
                "warn")
            emit(event("phase", phase="plan", status="skipped", total=None,
                       detail=f"planning failed after repeated request failures ({brief(e)})"))
            return {"flow_plan": [], "unsupported": ["Tours: skipped, planning failed after repeated "
                                                     "request failures"]}
        if plan is None:
            emit(event("phase", phase="plan", status="skipped", total=None,
                       detail="the planner returned no structured plan"))
            return {"flow_plan": []}
        flows = [f for f in plan.flows if f.entry_file in repo_map["files"]]
        for f in flows:
            log(f"  tour planned: {f.title}  (starts in {f.entry_file})")
        left_out = len(plan.flows) - len(flows)
        emit(event("phase", phase="plan", status="done", total=len(flows),
                   **({"detail": f"{left_out} planned tour(s) left out: entry file not in the repo"}
                      if left_out else {})))
        return {"flow_plan": [f.model_dump() for f in flows]}

    def fan_out(state: RunState):
        modules = [m for m, info in repo_map["modules"].items() if info["code_lines"] > 0]
        modules = sorted(modules, key=lambda m: m.split("/")[0] in LAST_MODULES)[:MAX_MODULES]
        log(f"starting {len(modules)} module explainers and {len(state['flow_plan'])} tour tracers")
        phases["explain"] = _PhaseCount(emit, "explain", len(modules))
        phases["trace"] = _PhaseCount(emit, "trace", len(state["flow_plan"]),
                                      skip_detail="no tours planned")
        sends = [Send("explain", {"module": m}) for m in modules]
        sends += [Send("trace", f) for f in state["flow_plan"]]
        return sends

    def explain(task: ModuleTask) -> dict:
        module = task["module"]
        sha = repo_map["modules"][module]["sha"]
        cached = cache / f"module-{module.replace('/', '_')}-{sha}.json" if cache else None
        if cached and cached.exists():               # unchanged since last merge: reuse it
            log(f"  module {module}: unchanged, using cache")
            # re-stamp the id: older cache files may hold a model-written module name
            note = stored_note(json.loads(cached.read_text()), module).model_dump()
            item("explain", module, "cached")
            return {"module_notes": [note]}
        t0 = time.time()
        item("explain", module, "started")
        log(f"  module {module}: reading")
        label = f"explainer: {module}"
        used = 0
        try:
            notes, used = run_worker(explainer, module_task_text(repo_map, module), label)
            note = structured(ModuleExplanation, P.TO_MODULE_NOTE.format(module=module, notes=notes), label)
        except REQUEST_ERRORS as e:
            raise_if_setup(e)
            log(f"  module {module}: skipped after repeated request failures ({brief(e)})", "warn")
            item("explain", module, "skipped", detail="skipped after repeated request failures",
                 tokens=used, seconds=round(time.time() - t0, 1))
            return {"unsupported": [f"{module}: skipped after repeated request failures"]}
        if note is None:
            item("explain", module, "skipped", detail="could not structure the module notes",
                 tokens=used, seconds=round(time.time() - t0, 1))
            return {"unsupported": [f"{module}: could not structure the module notes"], "tokens": used}
        note, dropped = clean_module(view, stored_note(note, module))
        data = note.model_dump()
        if cached:
            cached.write_text(json.dumps(data))
        log(f"  module {module}: done in {time.time() - t0:.0f}s, {used} tokens")
        item("explain", module, "done", tokens=used, seconds=round(time.time() - t0, 1),
             **({"detail": f"{len(dropped)} reference(s) dropped"} if dropped else {}))
        return {"module_notes": [data], "unsupported": dropped, "tokens": used}

    def trace(task: FlowTask) -> dict:
        t0 = time.time()
        progress = {"tokens": 0}                     # what trace_flow had used when it failed
        try:
            return trace_flow(task, t0, progress)
        except REQUEST_ERRORS as e:                  # drop the whole tour, even if the first pass worked
            raise_if_setup(e)
            log(f"  tour '{task['title']}': dropped after repeated request failures ({brief(e)})", "warn")
            item("trace", task["title"], "dropped", detail="dropped after repeated request failures",
                 tokens=progress["tokens"], seconds=round(time.time() - t0, 1))
            return {"unsupported": [f"Tour '{task['title']}': dropped after repeated request failures"]}

    def trace_flow(task: FlowTask, t0: float, progress: dict) -> dict:
        title = task["title"]
        label = f"tracer: {title}"
        text = f"Question: {title}\nThe path starts in: {task['entry_file']}"
        item("trace", title, "started")
        log(f"  tour '{title}': tracing")
        trace_text, used = run_worker(tracer, text, label)
        progress["tokens"] = used
        flow = structured(Flow, P.TO_FLOW.format(title=title, trace=trace_text), label)
        if flow is None:
            item("trace", title, "dropped", detail="could not structure the trace", tokens=used,
                 seconds=round(time.time() - t0, 1))
            return {"unsupported": [f"Tour '{title}': could not structure the trace"], "tokens": used}
        log(f"  tour '{title}': checking {len(flow.stops)} stops against the code")
        item("trace", title, "checking", detail=f"{len(flow.stops)} stops")
        results = check_flow(model, view, flow, title)
        failures = failures_of(results)
        if failures:                                  # one chance to fix, as W07b's writer gets
            log(f"  tour '{title}': {len(failures)} stop(s) failed, retrying once")
            item("trace", title, "retrying", detail=f"{len(failures)} stop(s) failed")
            fix = text + "\n\nYour previous trace:\n" + trace_text + "\n\n" + \
                  P.FIX_FLOW.format(failures="\n".join(failures))
            trace_text, more = run_worker(tracer, fix, label)
            used += more
            progress["tokens"] = used
            flow = structured(Flow, P.TO_FLOW.format(title=title, trace=trace_text), label) or flow
            item("trace", title, "checking", detail=f"{len(flow.stops)} stops, after the retry")
            results = check_flow(model, view, flow, title)
            failures = failures_of(results)
        log(f"  tour '{title}': done in {time.time() - t0:.0f}s, {len(failures)} unsupported")
        item("trace", title, "done", detail=f"{len(flow.stops)} stops, {len(failures)} unsupported",
             tokens=used, seconds=round(time.time() - t0, 1))
        return {"flows": [stored_tour(flow, [status for status, _ in results])], "unsupported": failures,
                "tokens": used}

    def assemble(state: RunState) -> dict:
        emit(event("phase", phase="assemble", status="started", total=None))
        log("writing the overview, folder guide, glossary and first steps")
        readme = view.read_file(repo_map["readme"], 1, 150) if repo_map["readme"] else ""
        notes = "\n\n".join(f"## {n['module']}\n{n['purpose']}\n{n['how_it_fits']}\n" +
                            "\n".join(f"- {f['path']}: {f['purpose']}" for f in n["files"])
                            for n in state["module_notes"])
        try:
            out = structured(Assembly, P.ASSEMBLE_PROMPT.format(
                repo=repo_map["root_name"], tree=repo_map["tree"], readme=readme, module_notes=notes),
                "assembler")
        except REQUEST_ERRORS as e:                  # run() fills in empty sections
            raise_if_setup(e)
            log(f"  assembly failed after repeated request failures, sections left empty ({brief(e)})", "warn")
            emit(event("phase", phase="assemble", status="failed", total=None,
                       detail=f"failed after repeated request failures, sections left empty ({brief(e)})"))
            return {"assembly": {}}
        if out is None:
            emit(event("phase", phase="assemble", status="failed", total=None,
                       detail="could not structure the sections, left empty"))
            return {"assembly": {}}
        emit(event("phase", phase="assemble", status="done", total=None))
        return {"assembly": out.model_dump()}

    g = StateGraph(RunState)
    g.add_node("plan_flows", plan_flows)
    g.add_node("explain", explain)
    g.add_node("trace", trace)
    g.add_node("assemble", assemble)
    g.add_edge(START, "plan_flows")
    g.add_conditional_edges("plan_flows", fan_out, ["explain", "trace"])
    g.add_edge("explain", "assemble")
    g.add_edge("trace", "assemble")
    g.add_edge("assemble", END)
    return g.compile()


# An item is finished at these statuses (SPEC "Event contract", item).
ITEM_FINISHED = {"explain": {"cached", "done", "skipped"}, "trace": {"done", "dropped"}}


class _PhaseCount:
    """Sends a phase's started event with its total, and done when its last item finishes.
    explain and trace items finish on LangGraph's worker threads, hence the lock."""

    def __init__(self, emit, phase: str, total: int, skip_detail: str | None = None):
        self.emit, self.phase, self.total, self.finished_count = emit, phase, total, 0
        self._lock = threading.Lock()
        if total == 0 and skip_detail:
            emit(event("phase", phase=phase, status="skipped", total=0, detail=skip_detail))
            return
        emit(event("phase", phase=phase, status="started", total=total))
        if total == 0:
            emit(event("phase", phase=phase, status="done", total=0))

    def finished(self):
        with self._lock:
            self.finished_count += 1
            last = self.finished_count == self.total
        if last:
            self.emit(event("phase", phase=self.phase, status="done", total=self.total))


def stored_note(note: ModuleExplanation | dict, module: str) -> ModuleNote:
    """The stored module note: its module is the repo map's id that the worker was given, set
    here by code and never by the model, so it always matches a graph node (e.g. '(root)')."""
    data = note if isinstance(note, dict) else note.model_dump()
    return ModuleNote.model_validate({**data, "module": module})


def stored_tour(flow: Flow, checks: list[str]) -> dict:
    """The stored tour: each stop gets its module from the scanner's rule and its check result
    from check_flow, never from the model. Validated against schema.Tour so the shape is the contract's."""
    data = flow.model_dump()
    for stop, check in zip(data["stops"], checks, strict=True):
        stop["module"] = module_of(stop["ref"]["file"].strip().lstrip("/"))
        stop["check"] = check
    return Tour.model_validate(data).model_dump()


def module_graph(repo_map: dict) -> dict:
    """The map view's data: modules as nodes, module-to-module imports as edges."""
    nodes = [{"id": m["id"], "files": len(m["files"]), "code_lines": m["code_lines"]}
             for m in repo_map["modules"].values()]
    edges = sorted({(repo_map["files"][e["from"]]["module"], repo_map["files"][e["to"]]["module"])
                    for e in repo_map["edges"]
                    if repo_map["files"][e["from"]]["module"] != repo_map["files"][e["to"]]["module"]})
    return {"nodes": nodes, "edges": [{"from": a, "to": b} for a, b in edges]}


def model_label(model) -> str:
    """The model's name for events: e.g. ChatGoogleGenerativeAI.model, ChatOpenAI.model_name."""
    name = getattr(model, "model", None) or getattr(model, "model_name", None)
    return str(name) if isinstance(name, str) and name else type(model).__name__


def run(model, view: RepoView, commit: str = "", cache_dir: str | None = None,
        max_concurrency: int = 3, source: str = "", visibility: str = "unknown",
        sink=None) -> tuple[dict, dict]:
    """Build the walkthrough. Progress goes to sink as SPEC.md "Event contract" events
    (default PrintSink(), which prints the log lines). The caller emits the `scan` phase."""
    sink = sink or PrintSink()
    limiter = getattr(model, "rate_limiter", None)
    rps = getattr(limiter, "requests_per_second", 0) if limiter else 0
    name = model_label(model)
    with active_run(sink):                           # log() in this run, on any thread, goes to sink
        start = time.time()
        sink.emit(event("run_start", repo=view.map["root_name"], commit=commit, source=source, model=name,
                        rpm=round(rps * 60, 3), max_concurrency=max_concurrency))
        try:
            if limiter and not is_timed(limiter):
                log("note: this model's rate limiter does not report when its gate opens, so model_call "
                    "events count the wait as request time", "warn")
            handler = make_handler(sink, model=name, timed=is_timed(limiter))
            walkthrough, stats = _run(model, view, commit, cache_dir, max_concurrency, source, visibility,
                                      sink, handler, start)
        except SetupError as e:
            sink.emit(event("run_error", kind="setup", error=brief(e)))
            raise
        except BaseException as e:
            sink.emit(event("run_error", kind="crash", error=brief(e)))
            raise
        sink.emit(event("run_done", modules=stats["modules"], flows=stats["flows"],
                        unsupported=stats["unsupported"], tokens=stats["tokens"], seconds=stats["seconds"]))
        return walkthrough, stats


def _run(model, view, commit, cache_dir, max_concurrency, source, visibility, sink, handler, start):
    graph = build_pipeline(model, view, cache_dir, sink)
    result = graph.invoke({"flow_plan": [], "module_notes": [], "flows": [], "unsupported": [], "tokens": 0},
                          {"max_concurrency": max_concurrency, "callbacks": [handler]})
    a = result.get("assembly") or {}
    empty_overview = {"summary": "", "stack": [], "how_to_run": []}
    order = list(view.map["modules"])
    notes = sorted(result["module_notes"], key=lambda n: order.index(n["module"]) if n["module"] in order else 999)
    walkthrough = Walkthrough(
        repo=view.map["root_name"], source=source, visibility=visibility, commit=commit,
        generated_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        tree=view.map["tree"], graph=module_graph(view.map),
        overview=a.get("overview", empty_overview), directories=a.get("directories", []),
        modules=notes, flows=result["flows"], glossary=a.get("glossary", []),
        first_steps=a.get("first_steps", []), unsupported=result["unsupported"],
    )
    stats = {"tokens": result["tokens"], "seconds": round(time.time() - start, 1),
             "modules": len(notes), "flows": len(result["flows"]), "unsupported": len(result["unsupported"])}
    return walkthrough.model_dump(), stats
