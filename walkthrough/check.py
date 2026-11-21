"""The grounding check: the walkthrough's version of W07b's citation check.

For every reference a claim makes:
1. Does the file exist, and are the lines inside it? A lookup, no model call.
2. Does the code there support the claim? One structured yes/no call, with
   the reasoning written before the verdict (W05b.1).

A checker that fails to return the structure is a failure of the checker, not
evidence against the claim, so None does not count as unsupported (W07b).
"""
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


def supports(model, view: RepoView, claim: str, ref) -> bool | None:
    checker = model.with_structured_output(Support)
    out = checker.invoke(CHECK_PROMPT.format(claim=claim, file=ref.file, start=ref.start_line,
                                             end=ref.end_line, code=code_at(view, ref)))
    if out is None:
        return None
    return out.supported == "yes"


def check_flow(model, view: RepoView, flow) -> list[str]:
    """Failed stops of one tour, as readable lines. Empty means it passed."""
    failures = []
    for stop in flow.stops:
        problem = ref_problem(view, stop.ref)
        if problem:
            failures.append(f"Stop '{stop.title}': {problem}")
            continue
        if supports(model, view, stop.explanation, stop.ref) is False:
            failures.append(f"Stop '{stop.title}': {stop.ref.file}:{stop.ref.start_line}-"
                            f"{stop.ref.end_line} does not show what the stop says")
    return failures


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
