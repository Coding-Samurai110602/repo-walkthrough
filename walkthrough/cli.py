"""Generate a walkthrough for a repo.

    python -m walkthrough.cli path/to/repo                    # writes walkthrough.json
    python -m walkthrough.cli path/to/repo --scan-only        # map only, no model calls
    python -m walkthrough.cli path/to/repo --estimate         # planned calls, tokens and time, no model calls
    python -m walkthrough.cli path/to/repo --cache .walkthrough-cache --commit $GITHUB_SHA

--commit and --source default to the scanned repo's HEAD and origin remote.
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

from .events import PrintSink, event
from .scan import scan, summary
from .tools import RepoView


# Git lookups for the CLI only. These are not tools: no agent can reach them, and
# they run fixed git commands (no shell) on the repo the user pointed us at.
GITHUB_REMOTE = re.compile(
    r"^(?:https?://(?:[^@/]+@)?github\.com/|ssh://git@github\.com/|git@github\.com:)"
    r"(?P<owner>[\w.-]+)/(?P<repo>[\w.-]+?)(?:\.git)?/?$")


def _git(repo: str, *args: str) -> str:
    """Output of one git command in repo, or "" if git is missing, it is not a repo, or it fails."""
    try:
        out = subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return ""
    return out.stdout.strip() if out.returncode == 0 else ""


def github_source(remote_url: str) -> str:
    """'owner/repo' from a GitHub remote URL (https or ssh, with or without .git); "" otherwise."""
    m = GITHUB_REMOTE.match(remote_url.strip())
    return f"{m['owner']}/{m['repo']}" if m else ""


def git_commit(repo: str) -> str:
    return _git(repo, "rev-parse", "HEAD")


def git_source(repo: str) -> str:
    return github_source(_git(repo, "config", "--get", "remote.origin.url"))


def enable_http_logging():
    """INFO logging for the HTTP client, which logs one line per request with its status code.
    google-genai 3.6 defaults to the httpx2 fork when it is installed (it is here) and falls
    back to httpx; each logs under its own name, so turn on both. The Gemini key travels in
    a header, not the URL, so these lines do not print it."""
    import logging
    logging.basicConfig(format="%(asctime)s %(name)s %(message)s", datefmt="%H:%M:%S")
    for name in ("httpx", "httpx2"):
        logging.getLogger(name).setLevel(logging.INFO)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Build a newcomer's walkthrough of a repository.")
    ap.add_argument("repo", help="path to the repository")
    ap.add_argument("--out", default="walkthrough.json")
    ap.add_argument("--model", default=None, help="overrides WALKTHROUGH_MODEL")
    ap.add_argument("--cache", default=None, help="folder that keeps module notes between runs")
    ap.add_argument("--commit", default="", help="commit the walkthrough describes (default: the repo's HEAD)")
    ap.add_argument("--source", default="",
                    help="GitHub 'owner/repo' (default: parsed from the repo's origin remote)")
    ap.add_argument("--visibility", choices=["public", "private", "unknown"], default="unknown",
                    help="whether the repo is public; set by CI from the repository's settings")
    ap.add_argument("--max-concurrency", type=int, default=3)
    ap.add_argument("--rpm", type=float, default=None,
                    help="model calls per minute (default 14, or WALKTHROUGH_RPM); 0 turns the limit off")
    ap.add_argument("--scan-only", action="store_true")
    ap.add_argument("--estimate", action="store_true",
                    help="print the planned calls per phase, estimated tokens and time; no model calls")
    ap.add_argument("--debug", action="store_true",
                    help="print every HTTP request and its status code, and one line per model and tool call")
    args = ap.parse_args(argv)

    if args.debug:
        enable_http_logging()
    sink = PrintSink(debug=args.debug)

    sink.emit(event("phase", phase="scan", status="started", total=None))
    try:
        repo_map = scan(args.repo)
    except Exception as e:
        from .progress import brief
        sink.emit(event("phase", phase="scan", status="failed", total=None, detail=brief(e)))
        raise
    sink.emit(event("phase", phase="scan", status="done", total=len(repo_map["files"])))
    print(summary(repo_map))
    if repo_map["skipped_secrets"]:
        print(f"\nSkipped {len(repo_map['skipped_secrets'])} file(s) that may hold secrets.")
    if args.scan_only:
        Path(args.out).write_text(json.dumps(repo_map, indent=2))
        print(f"\nWrote the map to {args.out}")
        return
    if args.estimate:
        import os
        from dotenv import load_dotenv
        from .config import DEFAULT_MODEL
        from .workplan import estimate, format_estimate
        load_dotenv()
        print()
        print(format_estimate(estimate(repo_map, args.repo, args.max_concurrency),
                              args.model or os.getenv("WALKTHROUGH_MODEL", DEFAULT_MODEL)))
        return

    commit = args.commit or git_commit(args.repo)
    source = args.source or git_source(args.repo)
    if not commit:
        print("Note: no --commit and no git HEAD found; commit left empty.", file=sys.stderr)
    if not source:
        print("Note: no --source and no GitHub origin remote found; source left empty.", file=sys.stderr)

    from .config import SetupError, get_model
    from .pipeline import run

    try:
        result, stats = run(get_model(args.model, args.rpm), RepoView(args.repo, repo_map), commit=commit,
                            cache_dir=args.cache, max_concurrency=args.max_concurrency,
                            source=source, visibility=args.visibility, sink=sink, out=args.out)
    except SetupError as e:                    # 401/403/404: every call would fail, so stop now
        print(f"\nStopped: {e}", file=sys.stderr)
        return 1
    index = result["index"]
    print(f"\nWrote {args.out} and {len(index['parts'])} part(s): {stats['files_explained']} files explained, "
          f"{stats['files_summarized']} summarised, {stats['files_skipped']} skipped; {stats['modules']} modules, "
          f"{stats['module_tours']} module tours, {stats['flows']} flows, {stats['unsupported_stops']} unsupported "
          f"stops, {stats['tokens']} tokens, {stats['seconds']} s")
    for line in index["unsupported"]:
        print("  unsupported:", line)


if __name__ == "__main__":
    sys.exit(main())
