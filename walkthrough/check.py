"""The grounding check: the walkthrough's version of W07b's citation check.

For every reference a claim makes:
1. Does the file exist, and are the lines inside it? A lookup, no model call.
2. Does the code there support the claim? One structured yes/no call, with
   the reasoning written before the verdict (W05b.1).

A checker that fails to return the structure is a failure of the checker, not
evidence against the claim, so None does not count as unsupported (W07b). A
checker request that fails after the SDK's retries is treated the same way.
"""
from .config import REQUEST_ERRORS, raise_if_setup
from .events import agent_config
from .progress import brief, log
from .prompts import CHECK_PROMPT
from .schema import Support
from .tools import RepoView


def ref_problem(view: RepoView, ref) -> str | None:
    """Why a reference cannot be right, or None if it points at real code."""
    f = view.map["files"].get(ref.file.strip().lstrip("/"))
    if f is None:
        return f"{ref.file} is not a file in the repo"
    if ref.start_line < 1 or ref.end_line < ref.start_line:
        return f"{ref.file}:{ref.start_line}-{ref.end_line} is not a valid line range"
    if ref.end_line > f["lines"]:
        return f"{ref.file} has {f['lines']} lines, but the claim cites up to line {ref.end_line}"
    return None


def code_at(view: RepoView, ref, pad: int = 3) -> str:
    return view.read_file(ref.file, max(1, ref.start_line - pad), ref.end_line + pad)


def supports(model, view: RepoView, claim: str, ref, agent: str = "checker") -> bool | None:
    """True or False from the checker, or None if it gave no verdict: it returned no structure,
    or its request failed after the SDK's retries. Both are failures of the checker, not of the claim.
    agent labels the call's progress events ("checker: <tour title>"), set by code."""
    checker = model.with_structured_output(Support)
    try:
        out = checker.invoke(CHECK_PROMPT.format(claim=claim, file=ref.file, start=ref.start_line,
                                                 end=ref.end_line, code=code_at(view, ref)),
                             agent_config(agent, "check"))
    except REQUEST_ERRORS as e:
        raise_if_setup(e)
        log(f"  check {ref.file}:{ref.start_line}-{ref.end_line}: request failed, stop left unchecked "
            f"({brief(e)})", "warn")
        return None
    if out is None:
        return None
    return out.supported == "yes"


def check_stop(model, view: RepoView, stop, agent: str = "checker") -> tuple[str, str | None]:
    """One stop's result: ("passed" | "failed" | "unchecked", the failure as a readable line or None).
    "unchecked" is a checker that returned no verdict, which is not a failed claim (W07b)."""
    problem = ref_problem(view, stop.ref)
    if problem:
        return "failed", f"Stop '{stop.title}': {problem}"
    verdict = supports(model, view, stop.explanation, stop.ref, agent)
    if verdict is None:
        return "unchecked", None
    if verdict is False:
        return "failed", (f"Stop '{stop.title}': {stop.ref.file}:{stop.ref.start_line}-"
                          f"{stop.ref.end_line} does not show what the stop says")
    return "passed", None


def check_flow(model, view: RepoView, flow, title: str | None = None) -> list[tuple[str, str | None]]:
    """Per-stop results of one tour, in stop order, as check_stop returns them. title is the tour's
    planned title, for the "checker: <title>" label (defaults to the flow's own title)."""
    agent = f"checker: {title if title is not None else flow.title}"
    return [check_stop(model, view, stop, agent) for stop in flow.stops]


def failures_of(results: list[tuple[str, str | None]]) -> list[str]:
    """The readable failure lines from check_flow's results. Empty means the tour passed."""
    return [line for status, line in results if status == "failed"]


def clean_module(view: RepoView, note) -> tuple[object, list[str]]:
    """Drop symbols whose references point at nothing. Lookups only, no model calls,
    because a module note can cite dozens of lines."""
    dropped = []
    for f in note.files:
        keep = []
        for s in f.key_symbols:
            problem = ref_problem(view, s.ref)
            if problem:
                dropped.append(f"{note.module}: dropped '{s.name}' ({problem})")
            else:
                keep.append(s)
        f.key_symbols = keep
    note.files = [f for f in note.files if f.path in view.map["files"]]
    return note, dropped
