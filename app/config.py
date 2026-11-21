"""Limits and paths for the local progress app (SPEC.md "App contract")."""
from pathlib import Path

MAX_REPO_KB = 100_000        # GitHub API `size` (KB) above which a repo is refused before cloning
CLONE_TIMEOUT_S = 120        # seconds for clone, ls-tree and checkout together
MAX_CHECKOUT_MB = 200        # size of the clone on disk, checked after cloning
MAX_FILES = 20_000           # files in the clone, checked after cloning
REV_PARSE_TIMEOUT_S = 10     # seconds for `git rev-parse HEAD`
GITHUB_API_TIMEOUT_S = 10    # seconds for the public check
MAX_CONCURRENCY = 3          # pipeline.run(max_concurrency=...)
SWEEP_MIN_AGE_S = 30         # a clone folder with a free lock is swept on startup only when older than this
SWEEP_NO_LOCK_AGE_S = 300    # a clone folder with no lock file is swept only when older than this

HOST = "127.0.0.1"           # the app never binds to anything else
DEFAULT_PORT = 8000

ROOT = Path(__file__).resolve().parent.parent
JOBS_DIR = ROOT / "app-jobs"
VIEWER_INDEX = ROOT / "viewer" / "index.html"
PAGE = Path(__file__).resolve().parent / "static" / "index.html"
