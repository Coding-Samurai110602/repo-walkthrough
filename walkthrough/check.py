"""References and the grounding check: the walkthrough's version of W07b's citation check.

References come from code (AGENTS.md section 3). A model names a symbol; symbol_ref() looks it
up in the scanner's symbol table and builds the Ref from the table's lines. Only for a symbol the
scanner did not find may a model give line numbers, and those are checked by ref_problem() and
dropped if they fail.

For every tour stop:
1. Does the file exist, and are the lines inside it? A lookup, no model call (ref_problem).
2. Does the code there support the claim? One structured yes/no call, with the reasoning
   written before the verdict (W05b.1).

A checker that fails to return the structure is a failure of the checker, not evidence against
the claim, so None does not count as unsupported (W07b). A checker request that fails after the
SDK's retries is treated the same way.
"""
from pydantic import ValidationError
from langchain_core.exceptions import OutputParserException

from .config import REQUEST_ERRORS, raise_if_setup
from .progress import brief, log
from .prompts import CHECK_PROMPT
from .schema import Ref, Support
from .tools import RepoView

REASON_MAX = 300          # check_reason and the check event's reason: cut by code to this many characters
CODE_AT_MAX_LINES = 400   # the most lines one check shows the checker
FILE_REF_LINES = 80       # a stop about a whole file points at its first lines, at most this many


def cut_reason(text: str | None, limit: int = REASON_MAX) -> str:
    """One line of at most `limit` characters, cut by code (SPEC "check" event)."""
    flat = " ".join(str(text or "").split())
    return flat if len(flat) <= limit else flat[: limit - 1] + "…"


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


def norm_path(path: str) -> str:
    p = str(path or "").strip().strip("/")
    while p.startswith("./"):
        p = p[2:]
    return p


def find_symbol(file_entry: dict, name: str) -> dict | None:
    """The scanner's symbol for a model-given name: 'name' or 'Parent.name', with stray '()' or a
    'def '/'class ' prefix tolerated. Top-level symbols win over methods of the same name."""
    n = str(name or "").strip().removesuffix("()").strip()
    for prefix in ("def ", "async def ", "class ", "function ", "func ", "fn "):
        if n.startswith(prefix):
            n = n[len(prefix):].strip()
    if not n:
        return None
    syms = file_entry.get("symbols") or []
    parent, _, short = n.rpartition(".")
    if parent:
        for s in syms:
            if s["name"] == short and (s.get("parent") or "") == parent:
                return s
    exact = [s for s in syms if s["name"] == n]
    if not exact and parent:
        exact = [s for s in syms if s["name"] == short]
    if not exact:
        return None
    return next((s for s in exact if not s.get("parent")), exact[0])


def symbol_ref(view: RepoView, path: str, name: str, start: int | None = None,
               end: int | None = None) -> tuple[Ref | None, dict | None, str | None]:
    """(ref, scanner symbol or None, problem or None) for a model-named symbol.
    - The symbol is in the scanner's table: the ref is the table's lines (set by code).
    - It is not, but the model gave lines: those lines, if ref_problem passes; else dropped.
    - Neither: no ref, with the reason."""
    p = norm_path(path)
    f = view.map["files"].get(p)
    if f is None:
        return None, None, f"{path} is not a file in the repo"
    sym = find_symbol(f, name) if name else None
    if sym is not None:
        ref = Ref(file=p, start_line=int(sym["line"]), end_line=int(sym["end_line"]))
        problem = ref_problem(view, ref)
        return (None, sym, f"the code map's lines for {name} are wrong: {problem}") if problem else (ref, sym, None)
    if start is not None and end is not None:
        try:
            ref = Ref(file=p, start_line=int(start), end_line=int(end))
        except (TypeError, ValueError):
            return None, None, f"{path}: the lines given for {name or 'the code'} are not numbers"
        problem = ref_problem(view, ref)
        return (None, None, problem) if problem else (ref, None, None)
    if name:
        return None, None, f"'{name}' is not a symbol the code map found in {p}"
    return None, None, f"no symbol or lines given in {p}"


def file_ref(view: RepoView, path: str, max_lines: int = FILE_REF_LINES) -> Ref | None:
    """A ref for a stop about a file as a whole: its first lines. None for an empty file."""
    p = norm_path(path)
    f = view.map["files"].get(p)
    if f is None or f["lines"] < 1:
        return None
    return Ref(file=p, start_line=1, end_line=min(f["lines"], max_lines))


def code_at(view: RepoView, ref, pad: int = 3) -> str:
    start = max(1, ref.start_line - pad)
    end = min(ref.end_line + pad, start + CODE_AT_MAX_LINES - 1)
    return view.read_lines(ref.file, start, end)


def supports(model, view: RepoView, claim: str, ref, config: dict) -> tuple[bool | None, str]:
    """(verdict, reasoning). verdict is None if the checker gave none: it returned no structure,
    or its request failed after the SDK's retries. Both are failures of the checker, not of the
    claim. config labels the call ("checker: <tour title>", step check), set by code."""
    checker = model.with_structured_output(Support)
    try:
        out = checker.invoke(CHECK_PROMPT.format(claim=claim, file=ref.file, start=ref.start_line,
                                                 end=ref.end_line, code=code_at(view, ref)), config)
    except REQUEST_ERRORS as e:
        raise_if_setup(e)
        log(f"  check {ref.file}:{ref.start_line}-{ref.end_line}: request failed, stop left unchecked "
            f"({brief(e)})", "warn")
        return None, ""
    except (OutputParserException, ValidationError):
        return None, ""
    if out is None:
        return None, ""
    return out.supported == "yes", out.reasoning


def claim_of(stop) -> str:
    """What the checker verifies: the explanation, plus the technical note when there is one."""
    tech = getattr(stop, "technical", "") or ""
    return stop.explanation + (f"\nTechnical note: {tech}" if tech else "")


def check_stop(model, view: RepoView, stop, config: dict) -> tuple[str, str | None]:
    """One stop's result: ("passed" | "failed" | "unchecked", reason). The reason is the
    ref_problem text or the checker's reasoning cut to REASON_MAX characters, for failed stops;
    a short code-written note for unchecked ones; None for passed ones."""
    problem = ref_problem(view, stop.ref)
    if problem:
        return "failed", cut_reason(problem)
    verdict, reasoning = supports(model, view, claim_of(stop), stop.ref, config)
    if verdict is None:
        return "unchecked", "the checker gave no verdict"
    if verdict is False:
        return "failed", cut_reason(reasoning) or "the checker found the code does not show this"
    return "passed", None


def ref_text(ref) -> str:
    return f"{ref.file}:{ref.start_line}-{ref.end_line}"
