"""The run's plan, computed by code from the repo map (SPEC "Repo map v2"), with no model calls.

pipeline.py schedules exactly what this plans, and `cli --estimate` and `run_start.plan` report
it, so the estimate and the run cannot drift apart. Everything here is plain code: which files are
explained in full, in chunks, as a summary or not at all; which folders need a model call; what
each module's summary is written from; which files each module tour stops at; the cache keys; and
the estimated calls, tokens and time.
"""
import hashlib
import json
import math
from pathlib import Path

CHUNK_LINES = 500             # files longer than this are explained in chunks, plus one merge call
CHUNK_OVERLAP = 40            # lines each chunk shares with the one before
DOC_HEAD_LINES = 300          # docs, config, notebooks and data: a summary of this many lines
MAX_FILES_EXPLAINED = 1500    # past this many `full` files, the smallest become `summary`
MAX_MODULE_TOUR_STOPS = 12    # a module tour stops at the first 12 files of its tour_order
MAX_FLOWS = 8                 # cross-module flows planned at most; code keeps the cap
FLOW_DUPLICATE_JACCARD = 0.5  # a flow whose stop files overlap an earlier flow's by more is dropped
LAST_MODULES = {"tests", "test", "spec", "__tests__"}  # least useful to a newcomer: scheduled last


# ---------------------------------------------------------------------------- files
def explain_modes(repo_map: dict) -> dict:
    """path -> "full" | "summary" | "skip", from each file's `explain`, with the MAX_FILES_EXPLAINED
    cap applied: past the cap, the smallest `full` files become `summary`."""
    modes = {p: f.get("explain") or "full" for p, f in repo_map["files"].items()}
    full = [p for p, m in modes.items() if m == "full"]
    if len(full) > MAX_FILES_EXPLAINED:
        keep = set(sorted(full, key=lambda p: (-repo_map["files"][p]["lines"], p))[:MAX_FILES_EXPLAINED])
        for p in full:
            if p not in keep:
                modes[p] = "summary"
    return modes


def chunks(lines: int) -> list[tuple[int, int]]:
    """Line ranges (1-based, inclusive) for a file of `lines` lines: one range if it fits in
    CHUNK_LINES, else CHUNK_LINES-line chunks that each share CHUNK_OVERLAP lines with the last."""
    if lines <= CHUNK_LINES:
        return [(1, max(lines, 1))]
    step = CHUNK_LINES - CHUNK_OVERLAP
    out, start = [], 1
    while True:
        end = min(start + CHUNK_LINES - 1, lines)
        out.append((start, end))
        if end >= lines:
            return out
        start += step


def file_item_kind(f: dict) -> str:
    """The item event's kind for a file: `file` for code, `doc` for docs, config, notebooks, data."""
    return "file" if (f.get("kind") or "code") == "code" else "doc"


# ---------------------------------------------------------------------------- folders
def folder_modes(repo_map: dict, modes: dict) -> dict:
    """folder -> "call" (one model call), "reuse" (exactly one file and no subfolders: that file's
    note, no call), "passthrough" (no files and exactly one subfolder: that subfolder's note, no
    call; chains such as src/ -> src/pkg/ -> src/pkg/core/ resolve bottom-up), or "empty" (nothing
    below it is explained: a code-written note, no call)."""
    folders = repo_map["folders"]
    has: dict = {}

    def content(d: str) -> bool:
        if d not in has:
            info = folders[d]
            has[d] = any(modes.get(p) != "skip" for p in info["files"]) or \
                any(content(s) for s in info["subfolders"] if s in folders)
        return has[d]

    out = {}
    for d, info in folders.items():
        if not content(d):
            out[d] = "empty"
        elif len(info["files"]) == 1 and not info["subfolders"]:
            out[d] = "reuse"
        elif not info["files"] and len(info["subfolders"]) == 1:
            out[d] = "passthrough"
        else:
            out[d] = "call"
    return out


def bottom_up(repo_map: dict) -> list[str]:
    """Folders deepest first (SPEC "folders": bottom-up)."""
    return sorted(repo_map["folders"], key=lambda d: (-repo_map["folders"][d]["depth"], d))


def folder_part_module(repo_map: dict, d: str) -> str:
    """The module whose part holds folder d: its own module, or for a folder above the modules
    (such as `src`), its nearest ancestor's, or the first module."""
    mods, folders = repo_map["modules"], repo_map["folders"]
    cur = d
    while cur is not None and cur in folders:
        if folders[cur]["module"] in mods:
            return folders[cur]["module"]
        cur = folders[cur]["parent"]
    return "(root)" if "(root)" in mods else next(iter(mods))


# ---------------------------------------------------------------------------- modules
def module_cover(repo_map: dict, mid: str) -> list[tuple[str, str]]:
    """What a module's summary is written from: ("folder", path) for each top folder that lies
    wholly inside the module, and ("file", path) for the module's own files in a folder it shares
    with other modules (the root folder, or `src/pkg` above its subpackages). Together they cover
    every file of the module exactly once, and nothing outside it."""
    folders, files = repo_map["folders"], repo_map["files"]
    mod = repo_map["modules"][mid]
    mine = [d for d in mod.get("folders") or [] if d in folders]
    mine_set = set(mine)
    whole: dict = {}

    def wholly(d: str) -> bool:
        if d not in whole:
            info = folders[d]
            whole[d] = info["module"] == mid and all(files[p]["module"] == mid for p in info["files"]) and \
                all(s in folders and wholly(s) for s in info["subfolders"])
        return whole[d]

    items: list = []

    def expand(d: str):
        if wholly(d):
            items.append(("folder", d))
            return
        items.extend(("file", p) for p in folders[d]["files"] if files[p]["module"] == mid)
        for s in folders[d]["subfolders"]:
            if s in mine_set:
                expand(s)

    for d in mine:
        if folders[d]["parent"] not in mine_set:
            expand(d)
    covered = set()
    for kind, x in items:
        if kind == "file":
            covered.add(x)
        else:
            covered.update(p for p in mod["files"]
                           if x == "" or files[p]["folder"] == x or files[p]["folder"].startswith(x + "/"))
    items.extend(("file", p) for p in mod["files"] if p not in covered)
    return items


def tour_plan(repo_map: dict, mid: str, explained: dict) -> tuple[list[str], list[str]]:
    """(stop files, also in this module). explained maps path -> "full" | "summary" | other for the
    files that have a note. Stops are the first MAX_MODULE_TOUR_STOPS explained files of the
    module's tour_order; if the module has code explained in full, only those (a tour is about
    code; docs and config still have their own notes). The rest go under "also in this module"."""
    mod = repo_map["modules"][mid]
    order = list(mod.get("tour_order") or sorted(mod["files"]))
    order += [p for p in sorted(mod["files"]) if p not in order]
    noted = [p for p in order if explained.get(p) in ("full", "summary")]
    full = [p for p in noted if explained[p] == "full"]
    stops = (full or noted)[:MAX_MODULE_TOUR_STOPS]
    return stops, [p for p in order if p not in stops]


def module_edge_counts(repo_map: dict) -> dict:
    """(from module, to module) -> number of file-to-file imports between them."""
    files, counts = repo_map["files"], {}
    for e in repo_map["edges"]:
        a, b = files[e["from"]]["module"], files[e["to"]]["module"]
        if a != b:
            counts[(a, b)] = counts.get((a, b), 0) + 1
    return counts


def module_order(repo_map: dict) -> list[str]:
    """Modules in the map's order (largest first), with tests and specs last."""
    return sorted(repo_map["modules"], key=lambda m: m.split("/")[0] in LAST_MODULES)


# ---------------------------------------------------------------------------- cache keys (SPEC "Caching")
def _h(*parts) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()[:32]


def cache_keys(repo_map: dict, notes_version: str, model: str) -> dict:
    """{"files": {...}, "folders": {...}, "modules": {...}, "tours": {...}}, exactly the SPEC keys:
    - file: its sha, its imports_internal and imported_by paths, NOTES_VERSION and the model name;
    - folder: its children's keys (files and subfolders);
    - module: its folders' keys, as module_cover() takes them (a folder shared with other modules,
      like the root, contributes only this module's files, so a change elsewhere does not rebuild it);
    - module tour: its module's key and tour_order."""
    files, folders = repo_map["files"], repo_map["folders"]
    fk = {p: _h("file", f["sha"], sorted(f.get("imports_internal") or []), sorted(f.get("imported_by") or []),
                notes_version, model) for p, f in files.items()}
    dk: dict = {}
    for d in bottom_up(repo_map):
        info = folders[d]
        dk[d] = _h("folder", sorted(fk[p] for p in info["files"] if p in fk),
                   sorted(dk[s] for s in info["subfolders"] if s in dk))
    mk, tk = {}, {}
    for mid, mod in repo_map["modules"].items():
        cover = module_cover(repo_map, mid)
        mk[mid] = _h("module", sorted(dk[x] if kind == "folder" else fk[x] for kind, x in cover))
        tk[mid] = _h("tour", mk[mid], mod.get("tour_order") or sorted(mod["files"]))
    return {"files": fk, "folders": dk, "modules": mk, "tours": tk}


# ---------------------------------------------------------------------------- estimate
# Assumptions, printed with the estimate. Characters / 4 = tokens is the usual rule of thumb for
# English and code; the per-call output sizes are guesses for these prompts' structured replies.
CHARS_PER_TOKEN = 4
NUMBERING_CHARS = 7           # "  123  " in front of every numbered line
PROMPT_CHARS = {"file": 1900, "chunk": 1700, "merge": 1300, "summary": 1100, "folder": 900, "module": 1200,
                "guide": 1500, "guide_retry": 1300, "check": 500, "plan": 1700, "assemble": 1800}
OUTPUT_TOKENS = {"file": 250, "per_symbol": 70, "chunk": 150, "merge": 250, "summary": 200, "folder": 120,
                 "module": 250, "guide": 60, "per_stop": 110, "check": 100, "plan": 300, "assemble": 1500}
NOTE_CHARS = 600              # one file or folder note as later prompts quote it
SYMBOL_LINE_CHARS = 45        # one entry of a symbol list
CHECK_LINES = 40              # lines a check shows, on average (a symbol plus padding)
FAIL_RATE = 0.25              # share of module-tour stops that fail their first check
FLOW_CALLS = {"work": 12, "structure": 1, "check": 6, "retry_share": 0.5, "retry_work": 8}
FLOW_INPUT_PER_WORK = 9000    # tokens: a tracer call re-sends its growing conversation
FLOW_OUTPUT_PER_WORK = 150
LATENCY_S = 5.0               # seconds per model request, on average
RATES = (14, 60, 150, 1000)   # calls per minute to show


def _file_chars(root: Path | None, path: str, lines: int) -> int:
    try:
        return (root / path).stat().st_size if root else lines * 40
    except OSError:
        return lines * 40


def estimate(repo_map: dict, root: str | None = None, max_concurrency: int = 3) -> dict:
    """Planned calls per phase and estimated tokens and time, from the repo map and file sizes
    (os.stat only; no file is read and no model is called)."""
    rootp = Path(root).resolve() if root else None
    files = repo_map["files"]
    modes = explain_modes(repo_map)
    calls = {k: 0 for k in ("plan", "files", "folders", "modules", "module_tours", "flows", "assemble")}
    tin = dict.fromkeys(calls, 0)
    tout = dict.fromkeys(calls, 0)

    def add(phase, n_calls, in_chars, out_tokens):
        calls[phase] += n_calls
        tin[phase] += int(in_chars / CHARS_PER_TOKEN)
        tout[phase] += int(out_tokens)

    # plan
    add("plan", 1, PROMPT_CHARS["plan"] + 80 * len(repo_map["modules"]) + 60 * len(repo_map["entry_points"]),
        OUTPUT_TOKENS["plan"])
    # files
    chunked = 0
    for p, f in files.items():
        mode, n, syms = modes[p], f["lines"], f.get("symbols") or []
        size = _file_chars(rootp, p, n)
        if mode == "skip":
            continue
        if mode == "summary":
            shown = size if n <= DOC_HEAD_LINES else size * DOC_HEAD_LINES / max(n, 1)
            add("files", 1, PROMPT_CHARS["summary"] + shown, OUTPUT_TOKENS["summary"])
            continue
        spans = chunks(n)
        if len(spans) == 1:
            add("files", 1, PROMPT_CHARS["file"] + size + NUMBERING_CHARS * n + SYMBOL_LINE_CHARS * len(syms),
                OUTPUT_TOKENS["file"] + OUTPUT_TOKENS["per_symbol"] * min(30, len(syms)))
            continue
        chunked += 1
        for s, e in spans:
            k = e - s + 1
            in_chunk = sum(1 for x in syms if s <= x["line"] <= e)
            add("files", 1, PROMPT_CHARS["chunk"] + size * k / n + NUMBERING_CHARS * k + SYMBOL_LINE_CHARS * in_chunk,
                OUTPUT_TOKENS["chunk"] + OUTPUT_TOKENS["per_symbol"] * min(15, in_chunk))
        add("files", 1, PROMPT_CHARS["merge"] + len(spans) * NOTE_CHARS, OUTPUT_TOKENS["merge"])
    # folders
    fmodes = folder_modes(repo_map, modes)
    for d, m in fmodes.items():
        if m == "call":
            info = repo_map["folders"][d]
            add("folders", 1, PROMPT_CHARS["folder"] + NOTE_CHARS * (len(info["files"]) + len(info["subfolders"])),
                OUTPUT_TOKENS["folder"])
    # modules and their tours
    explained = {p: m for p, m in modes.items() if m != "skip"}
    tours = 0
    for mid in repo_map["modules"]:
        cover = module_cover(repo_map, mid)
        if not any(explained.get(x) for kind, x in cover if kind == "file") and \
                not any(fmodes.get(x) != "empty" for kind, x in cover if kind == "folder"):
            continue
        add("modules", 1, PROMPT_CHARS["module"] + NOTE_CHARS * len(cover), OUTPUT_TOKENS["module"])
        stops, _ = tour_plan(repo_map, mid, explained)
        if not stops:
            continue
        tours += 1
        n = len(stops)
        sym_chars = sum(SYMBOL_LINE_CHARS * min(40, len(files[p].get("symbols") or [])) for p in stops)
        add("module_tours", 1, PROMPT_CHARS["guide"] + n * NOTE_CHARS + sym_chars,
            OUTPUT_TOKENS["guide"] + OUTPUT_TOKENS["per_stop"] * n)
        avg_line = sum(_file_chars(rootp, p, files[p]["lines"]) / max(files[p]["lines"], 1) for p in stops) / n
        check_chars = PROMPT_CHARS["check"] + 400 + CHECK_LINES * (avg_line + NUMBERING_CHARS)
        add("module_tours", n, n * check_chars, n * OUTPUT_TOKENS["check"])
        failed = math.ceil(n * FAIL_RATE) if n >= 2 else 0
        if failed:
            add("module_tours", 1, PROMPT_CHARS["guide_retry"] + failed * (NOTE_CHARS + check_chars),
                OUTPUT_TOKENS["per_stop"] * failed)
            add("module_tours", failed, failed * check_chars, failed * OUTPUT_TOKENS["check"])
    # flows: the planner decides how many; assume one per two entry points, at least 2, at most MAX_FLOWS
    entries = len(repo_map["entry_points"])
    est_flows = min(MAX_FLOWS, max(2, math.ceil(entries / 2))) if len(repo_map["modules"]) > 1 else 1
    fc = FLOW_CALLS
    per_flow_calls = fc["work"] + fc["structure"] + fc["check"] + \
        fc["retry_share"] * (fc["retry_work"] + fc["structure"] + fc["check"])
    per_flow_in = (fc["work"] * FLOW_INPUT_PER_WORK + 3000 + fc["check"] * 800 +
                   fc["retry_share"] * (fc["retry_work"] * (FLOW_INPUT_PER_WORK + 1000) + 3000 + fc["check"] * 800))
    per_flow_out = (fc["work"] * FLOW_OUTPUT_PER_WORK + 600 + fc["check"] * 100 +
                    fc["retry_share"] * (fc["retry_work"] * FLOW_OUTPUT_PER_WORK + 600 + fc["check"] * 100))
    add("flows", round(est_flows * per_flow_calls), est_flows * per_flow_in * CHARS_PER_TOKEN,
        est_flows * per_flow_out)
    # assemble
    add("assemble", 1, PROMPT_CHARS["assemble"] + len(repo_map.get("tree", "")) + 150 * 60 +
        800 * len(repo_map["modules"]) + 400 * len(repo_map["folders"][""]["subfolders"]
                                                 if "" in repo_map.get("folders", {}) else 0),
        OUTPUT_TOKENS["assemble"])

    total_calls = sum(calls.values())
    total_in, total_out = sum(tin.values()), sum(tout.values())
    per_worker = 60 / LATENCY_S
    times = {}
    longest_chain = (fc["work"] + fc["structure"] + fc["check"] + fc["retry_work"] + fc["structure"] + fc["check"]) \
        * LATENCY_S / 60
    for rpm in RATES:
        rate = min(rpm, max(1, max_concurrency) * per_worker)
        times[rpm] = {"minutes": round(max(total_calls / rate, longest_chain), 1),
                      "bound": "rate limit" if rpm <= max(1, max_concurrency) * per_worker else "concurrency",
                      "effective_calls_per_min": round(rate, 1)}
    counts = {
        "files_full": sum(1 for m in modes.values() if m == "full"),
        "files_summary": sum(1 for m in modes.values() if m == "summary"),
        "files_skipped": sum(1 for m in modes.values() if m == "skip"),
        "files_chunked": chunked,
        "folders": len(repo_map["folders"]),
        "folders_with_call": sum(1 for m in fmodes.values() if m == "call"),
        "modules": len(repo_map["modules"]),
        "module_tours": tours,
        "flows_max": MAX_FLOWS,
        "flows_assumed": est_flows,
    }
    return {"counts": counts, "calls": calls, "input_tokens": tin, "output_tokens": tout,
            "total_calls": total_calls, "total_input_tokens": total_in, "total_output_tokens": total_out,
            "times": times, "max_concurrency": max_concurrency}


def run_start_plan(est: dict) -> dict:
    """SPEC "run_start adds plan": {files_full, files_summary, files_skipped, folders, modules,
    module_tours, flows_max, est_calls, est_tokens}."""
    c = est["counts"]
    return {"files_full": c["files_full"], "files_summary": c["files_summary"], "files_skipped": c["files_skipped"],
            "folders": c["folders"], "modules": c["modules"], "module_tours": c["module_tours"],
            "flows_max": c["flows_max"], "est_calls": est["total_calls"],
            "est_tokens": est["total_input_tokens"] + est["total_output_tokens"]}


ASSUMPTIONS = f"""Assumptions:
- tokens = characters / {CHARS_PER_TOKEN}; file sizes from the file system, numbered lines add {NUMBERING_CHARS} characters each.
- output per call: file {OUTPUT_TOKENS['file']} + {OUTPUT_TOKENS['per_symbol']} per symbol (at most 30), chunk {OUTPUT_TOKENS['chunk']} + {OUTPUT_TOKENS['per_symbol']} per symbol, merge {OUTPUT_TOKENS['merge']}, summary {OUTPUT_TOKENS['summary']}, folder {OUTPUT_TOKENS['folder']}, module {OUTPUT_TOKENS['module']}, tour {OUTPUT_TOKENS['guide']} + {OUTPUT_TOKENS['per_stop']} per stop, check {OUTPUT_TOKENS['check']}, assemble {OUTPUT_TOKENS['assemble']}.
- module tours: {int(FAIL_RATE * 100)}% of stops fail the first check, so a tour with 2+ stops makes one retry call and re-checks those stops.
- flows: the planner picks how many; assumed one per two entry points (at least 2, at most {MAX_FLOWS}), each {FLOW_CALLS['work']} tracer calls + 1 structure + {FLOW_CALLS['check']} checks, and half of them retry once ({FLOW_CALLS['retry_work']} tracer calls + 1 + {FLOW_CALLS['check']}); a tracer call re-sends its conversation, about {FLOW_INPUT_PER_WORK} input tokens.
- time: {LATENCY_S:g} s per request, so each of max_concurrency workers makes at most {60 / LATENCY_S:g} calls a minute; the run takes calls / min(rate, workers x {60 / LATENCY_S:g}) minutes, and never less than the longest flow's chain of calls. Structured-output retries on an empty reply are not counted."""


def format_estimate(est: dict, model: str = "") -> str:
    c = est["counts"]
    lines = [f"Estimate{f' for {model}' if model else ''} (no model calls):",
             f"  files: {c['files_full']} full ({c['files_chunked']} in chunks), {c['files_summary']} summary, "
             f"{c['files_skipped']} skipped",
             f"  folders: {c['folders']} ({c['folders_with_call']} need a call), modules: {c['modules']}, "
             f"module tours: {c['module_tours']}, flows: up to {c['flows_max']} (assumed {c['flows_assumed']})",
             "", f"  {'phase':<14}{'calls':>7}{'input tok':>12}{'output tok':>12}"]
    for phase, n in est["calls"].items():
        lines.append(f"  {phase:<14}{n:>7}{est['input_tokens'][phase]:>12,}{est['output_tokens'][phase]:>12,}")
    lines.append(f"  {'total':<14}{est['total_calls']:>7}{est['total_input_tokens']:>12,}"
                 f"{est['total_output_tokens']:>12,}")
    lines += ["", f"  time with --max-concurrency {est['max_concurrency']}:"]
    for rpm, t in est["times"].items():
        lines.append(f"    at {rpm:>4} calls/min: about {t['minutes']:>7} min "
                     f"({t['bound']}-bound, {t['effective_calls_per_min']} calls/min)")
    return "\n".join(lines) + "\n\n" + ASSUMPTIONS
