"""Generate a walkthrough for a repo.

    python -m walkthrough.cli path/to/repo                    # writes walkthrough.json
    python -m walkthrough.cli path/to/repo --scan-only        # map only, no model calls
    python -m walkthrough.cli path/to/repo --cache .walkthrough-cache --commit $GITHUB_SHA

--commit and --source default to the scanned repo's HEAD and origin remote.
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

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
    args = ap.parse_args(argv)

    repo_map = scan(args.repo)
    print(summary(repo_map))
    if repo_map["skipped_secrets"]:
        print(f"\nSkipped {len(repo_map['skipped_secrets'])} file(s) that may hold secrets.")
    if args.scan_only:
        Path(args.out).write_text(json.dumps(repo_map, indent=2))
        print(f"\nWrote the map to {args.out}")
        return

    commit = args.commit or git_commit(args.repo)
    source = args.source or git_source(args.repo)
    if not commit:
        print("Note: no --commit and no git HEAD found; commit left empty.", file=sys.stderr)
    if not source:
        print("Note: no --source and no GitHub origin remote found; source left empty.", file=sys.stderr)

    from .config import get_model
    from .pipeline import run

    walkthrough, stats = run(get_model(args.model, args.rpm), RepoView(args.repo, repo_map), commit=commit,
                             cache_dir=args.cache, max_concurrency=args.max_concurrency,
                             source=source, visibility=args.visibility)
    Path(args.out).write_text(json.dumps(walkthrough, indent=2))
    print(f"\nWrote {args.out}: {stats['modules']} modules, {stats['flows']} tours, "
          f"{stats['unsupported']} unsupported claims, {stats['tokens']} worker tokens, {stats['seconds']} s")
    for line in walkthrough["unsupported"]:
        print("  unsupported:", line)


if __name__ == "__main__":
    sys.exit(main())
