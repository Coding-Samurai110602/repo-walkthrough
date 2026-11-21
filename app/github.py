"""The three steps that touch GitHub: the URL check, the public check, and the clone.

Safety (SPEC.md "App contract", AGENTS.md section 3):
- The URL is matched as a whole string, and the clone URL is rebuilt from owner and repo.
  The user's string is never passed to git or used as a URL.
- The repo must be public and small according to the public GitHub API before it is cloned.
- git runs with a fixed argument list, no shell, a timeout and a minimal environment.
  Nothing in the clone is executed: no hooks, no submodules, no LFS, no symlinks.
"""
import fcntl
import os
import re
import shutil
import signal
import stat
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx

from . import config

OWNER = r"[A-Za-z0-9-]{1,39}"
REPO = r"[A-Za-z0-9._-]{1,100}?"
# re.fullmatch with \Z-like semantics: fullmatch never lets a trailing "\n" slip past `$`.
GITHUB_URL = re.compile(rf"https://github\.com/(?P<owner>{OWNER})/(?P<repo>{REPO})(?:\.git)?/?")
FULL_NAME = re.compile(rf"(?P<owner>{OWNER})/(?P<repo>[A-Za-z0-9._-]{{1,100}})")
COMMIT = re.compile(r"[0-9a-f]{40}|[0-9a-f]{64}")
MAX_URL_CHARS = 200          # a valid URL is at most 19 + 39 + 1 + 100 + 5 characters


class AppError(Exception):
    """A failure with an HTTP status and a message that is safe to show the user."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def parse_github_url(url) -> tuple[str, str]:
    """(owner, repo) from a GitHub repo URL, or AppError(400). Only the contract's exact form passes."""
    if not isinstance(url, str) or len(url) > MAX_URL_CHARS:
        raise AppError(400, "Enter a GitHub repository URL like https://github.com/owner/repo.")
    m = GITHUB_URL.fullmatch(url)
    if not m or m["repo"] in (".", ".."):
        raise AppError(400, "Enter a GitHub repository URL like https://github.com/owner/repo "
                            "(https only, no query, fragment or extra path).")
    return m["owner"], m["repo"]


@dataclass
class PublicRepo:
    full_name: str       # "owner/repo" as GitHub spells it; used as `source` and in the clone URL
    size_kb: int


GITHUB_API = "https://api.github.com/repos/{owner}/{repo}"
API_HEADERS = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
               "User-Agent": "repo-walkthrough-local-app"}
NOT_FOUND = "Repository not found, or it is private. This app only reads public repositories."


def check_public(owner: str, repo: str, client: httpx.Client | None = None) -> PublicRepo:
    """Ask the public GitHub API (unauthenticated, 60 requests/hour per IP) whether the repo is
    public and small enough. One request, plus at most one redirect for a renamed repo; no retries."""
    url = GITHUB_API.format(owner=owner, repo=repo)
    own = client is None
    client = client or httpx.Client(timeout=config.GITHUB_API_TIMEOUT_S, follow_redirects=False)
    try:
        r = client.get(url, headers=API_HEADERS)
        if r.status_code in (301, 302, 307, 308):       # renamed repo: follow once, only to api.github.com
            loc = urlsplit(r.headers.get("location", ""))
            if loc.scheme != "https" or loc.hostname != "api.github.com" or loc.port is not None:
                raise AppError(502, "GitHub API returned an unexpected redirect.")
            r = client.get(loc.geturl(), headers=API_HEADERS)
    except httpx.HTTPError:
        raise AppError(502, "Could not reach the GitHub API. Check your connection and try again.") from None
    finally:
        if own:
            client.close()

    if r.status_code == 404:
        raise AppError(404, NOT_FOUND)
    if r.status_code in (403, 429) and r.headers.get("x-ratelimit-remaining") == "0":
        raise AppError(502, "GitHub API rate limit reached (60 requests per hour without a token). "
                            "Try again later.")
    if r.status_code != 200:
        raise AppError(502, f"GitHub API answered {r.status_code}. Try again later.")
    try:
        data = r.json()
    except ValueError:
        raise AppError(502, "GitHub API returned something that is not JSON.") from None
    if not isinstance(data, dict) or data.get("private") is not False:
        raise AppError(404, NOT_FOUND)                   # private, or not clearly public: same answer
    full_name = data.get("full_name")
    m = FULL_NAME.fullmatch(full_name) if isinstance(full_name, str) else None
    if not m or m["repo"] in (".", ".."):
        raise AppError(502, "GitHub API returned an unexpected repository name.")
    size = data.get("size")
    if not isinstance(size, int) or size < 0:
        raise AppError(502, "GitHub API did not report the repository's size.")
    if size > config.MAX_REPO_KB:
        raise AppError(413, f"Repository is too large: {size:,} KB, the limit is {config.MAX_REPO_KB:,} KB.")
    return PublicRepo(full_name=full_name, size_kb=size)


# Git's global -c options. They are not saved into the clone, so every command repeats them.
GITCFG = ["-c", "core.symlinks=false", "-c", "core.hooksPath=/dev/null",
          "-c", "protocol.allow=never", "-c", "protocol.https.allow=always"]


def clone_argv(full_name: str, dest: str) -> list[str]:
    """Step 3.1: fetch history without writing any files. full_name has passed FULL_NAME."""
    if not FULL_NAME.fullmatch(full_name):
        raise ValueError("bad full_name")
    return ["git", *GITCFG, "clone", "--no-checkout", "--depth", "1", "--single-branch", "--no-tags",
            "--no-recurse-submodules", f"https://github.com/{full_name}.git", dest]


def ls_tree_argv(dest: str) -> list[str]:
    """Step 3.2: every path with its blob size, NUL-separated."""
    return ["git", *GITCFG, "-C", dest, "ls-tree", "-r", "-l", "-z", "HEAD"]


def checkout_argv(dest: str) -> list[str]:
    """Step 3.3: write the files."""
    return ["git", *GITCFG, "-C", dest, "checkout", "--quiet", "--force", "HEAD"]


def rev_parse_argv(dest: str) -> list[str]:
    """Step 4: the commit."""
    return ["git", *GITCFG, "-C", dest, "rev-parse", "HEAD"]


def git_env(home: str) -> dict[str, str]:
    """The contract's environment for every git command, and nothing else from os.environ, so
    the user's git config, credential helpers and URL rewrites never apply and no key is passed."""
    return {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": home, "LANG": "C",
            "GIT_TERMINAL_PROMPT": "0", "GIT_LFS_SKIP_SMUDGE": "1",
            "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull}


class TreeCounter:
    """Running (bytes, entries) over `ls-tree -r -l -z` output fed in chunks:
    "<mode> <type> <object> <size>\\t<path>\\0". Entries with no size ("-", such as submodule
    commits) count as files of size 0."""

    def __init__(self):
        self.total, self.count, self._rest = 0, 0, b""

    def feed(self, chunk: bytes) -> None:
        *entries, self._rest = (self._rest + chunk).split(b"\0")
        for entry in entries:
            self._entry(entry)

    def close(self) -> None:
        self._entry(self._rest)
        self._rest = b""

    def _entry(self, entry: bytes) -> None:
        if not entry:
            return
        self.count += 1
        meta = entry.split(b"\t", 1)[0].split()
        if len(meta) == 4 and meta[3].isdigit():
            self.total += int(meta[3])


def tree_usage(ls_tree_z: bytes) -> tuple[int, int]:
    """(bytes, entries) from a whole `ls-tree -r -l -z` output."""
    c = TreeCounter()
    c.feed(ls_tree_z)
    c.close()
    return c.total, c.count


class GitTimeout(Exception):
    pass


def _popen(argv: list[str], env: dict, cwd: str, stderr) -> subprocess.Popen:
    return subprocess.Popen(argv, env=env, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=stderr, start_new_session=True)


def run_git(argv: list[str], env: dict, cwd: str, timeout: float) -> subprocess.CompletedProcess:
    """One fixed git command: list argv, no shell, stdin closed, its own process group. On timeout
    the whole group is killed (git clone starts helpers such as git-remote-https and index-pack)
    and the leader is waited for, so nothing is left writing into the folder we then delete.
    Popen rather than subprocess.run, because run() kills only the leader and hides its pid."""
    if timeout <= 0:
        raise GitTimeout()
    p = _popen(argv, env, cwd, subprocess.PIPE)
    try:
        out, err = p.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        kill_group(p)
        raise GitTimeout() from None
    except BaseException:
        kill_group(p)
        raise
    return subprocess.CompletedProcess(argv, p.returncode, out, err)


def measure_tree(argv: list[str], env: dict, cwd: str, timeout: float, max_bytes: int,
                 max_files: int) -> tuple[int, int, int | None]:
    """Run ls-tree and count its output as it streams, without buffering it. Stops (kills the
    group) as soon as a limit is passed. Returns (bytes, entries, returncode or None if stopped)."""
    if timeout <= 0:
        raise GitTimeout()
    p = _popen(argv, env, cwd, subprocess.DEVNULL)          # stderr unread, so not a pipe
    fired = threading.Event()

    def on_timeout():                                       # the read below blocks, so a timer kills
        fired.set()
        _kill_quietly(p)

    timer = threading.Timer(timeout, on_timeout)
    timer.start()
    counter = TreeCounter()
    stopped = False
    try:
        while True:
            chunk = p.stdout.read1(65536)
            if not chunk:
                break
            counter.feed(chunk)
            if counter.total > max_bytes or counter.count > max_files:
                stopped = True
                break
        if stopped:
            kill_group(p)
        else:
            counter.close()
            p.wait()
    except BaseException:
        kill_group(p)
        raise
    finally:
        timer.cancel()
        p.stdout.close()
    if fired.is_set() and not stopped:
        kill_group(p)                                       # reap any helper the timer's kill left
        raise GitTimeout()
    return counter.total, counter.count, None if stopped else p.returncode


def _kill_quietly(p: subprocess.Popen) -> None:
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


def kill_group(p: subprocess.Popen) -> bool:
    """SIGKILL the process group led by p, reap p, then wait until no member is left (up to 5 s).
    True when the group is gone. If it is not, say so on the console; the caller still deletes the
    folder (rmtree never follows symlinks), and a survivor writing into it gets errors, not access
    to anything else."""
    _kill_quietly(p)
    try:
        p.communicate(timeout=5)
    except (subprocess.TimeoutExpired, ValueError):
        pass
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            os.killpg(p.pid, 0)                       # still someone in the group?
        except (ProcessLookupError, PermissionError):
            return True
        time.sleep(0.05)
    print(f"warning: git process group {p.pid} still has members 5 s after SIGKILL; "
          f"deleting the clone anyway", flush=True)
    return False


def worktree_usage(root: str, max_bytes: int, max_files: int) -> tuple[int, int]:
    """(bytes, files) in the checked-out working tree, without the top-level .git and without
    following symlinks. Stops early once a limit is passed."""
    total, files = 0, 0
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        if dirpath == root:
            dirnames[:] = [d for d in dirnames if d != ".git"]
        names = filenames + [d for d in dirnames if os.path.islink(os.path.join(dirpath, d))]
        for name in names:
            try:
                st = os.lstat(os.path.join(dirpath, name))
            except OSError:
                continue
            total += st.st_size
            files += 1
            if total > max_bytes or files > max_files:
                return total, files
    return total, files


@dataclass
class Clone:
    tmp: str             # the temporary folder; delete it with remove_clone()
    path: str            # the checkout inside it, named after the repo so scan() reports that name
    commit: str
    argv: list[list[str]]    # every git command run, in order


TEMP_PREFIX = "walkthrough-clone-"
LOCK_NAME = "@lock"              # "@" cannot appear in a repo name
NO_CONVERSION_ATTRS = b"* -text -eol -ident -filter -working-tree-encoding\n"
_locks: dict[str, int] = {}      # tmp folder -> fd holding its flock for as long as it exists
_locks_guard = threading.Lock()


def make_temp() -> str:
    """A fresh mkdtemp() folder with an exclusive flock on <tmp>/@lock, held until remove_clone().
    The kernel drops the lock when this process dies, which is how a sweep tells a live clone
    (lock held, skip) from one left by a dead server (lock free, delete)."""
    tmp = tempfile.mkdtemp(prefix=TEMP_PREFIX)
    fd = os.open(os.path.join(tmp, LOCK_NAME), os.O_RDWR | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    with _locks_guard:
        _locks[tmp] = fd
    return tmp


def clone(full_name: str, tmp: str) -> Clone:
    """Clone without checkout, measure the tree, check out, re-measure, read HEAD (SPEC.md "App
    contract" steps 3-4). Raises AppError; the caller deletes tmp in a `finally` whatever happens."""
    repo = full_name.split("/", 1)[1]
    home = os.path.join(tmp, "@home")    # "@" cannot appear in a repo name, so no clash with dest
    os.mkdir(home)
    dest = os.path.join(tmp, repo)
    env = git_env(home)
    deadline = time.monotonic() + config.CLONE_TIMEOUT_S     # one budget for clone, ls-tree, checkout
    max_bytes = config.MAX_CHECKOUT_MB * 1024 * 1024
    ran: list[list[str]] = []
    timed_out = f"did not finish within {config.CLONE_TIMEOUT_S} s and was stopped."

    def git(argv, what, timeout=None):
        ran.append(argv)
        try:
            r = run_git(argv, env, tmp, deadline - time.monotonic() if timeout is None else timeout)
        except GitTimeout:
            raise AppError(504, f"git {what} {timed_out}") from None
        except OSError:
            raise AppError(500, "Could not run git. Is git installed?") from None
        if r.returncode != 0:
            raise AppError(502, f"git {what} failed (exit code {r.returncode}).")
        return r

    def refuse_if_over(size, files, when):
        if size > max_bytes:
            raise AppError(413, f"Checkout {when} over {config.MAX_CHECKOUT_MB} MB; that is the limit.")
        if files > config.MAX_FILES:
            raise AppError(413, f"Checkout {when} over {config.MAX_FILES:,} files; that is the limit.")

    git(clone_argv(full_name, dest), "clone")

    argv = ls_tree_argv(dest)
    ran.append(argv)
    try:
        size, files, rc = measure_tree(argv, env, tmp, deadline - time.monotonic(), max_bytes, config.MAX_FILES)
    except GitTimeout:
        raise AppError(504, f"git ls-tree {timed_out}") from None
    except OSError:
        raise AppError(500, "Could not run git. Is git installed?") from None
    refuse_if_over(size, files, "would be")                  # before any file is written
    if rc != 0:
        raise AppError(502, f"git ls-tree failed (exit code {rc}).")

    write_no_conversion_attributes(dest)                     # never check out without it
    git(checkout_argv(dest), "checkout")
    # Second guard: the repo's own .gitattributes (ident, eol=crlf, working-tree-encoding) can
    # make checkout write several times what ls-tree reported. Measure what was really written.
    refuse_if_over(*worktree_usage(dest, max_bytes, config.MAX_FILES), "is")

    commit = git(rev_parse_argv(dest), "rev-parse", timeout=config.REV_PARSE_TIMEOUT_S).stdout.decode("ascii", "replace").strip()
    if not COMMIT.fullmatch(commit):
        raise AppError(500, "git rev-parse HEAD returned something that is not a commit.")
    return Clone(tmp=tmp, path=dest, commit=commit, argv=ran)


def write_no_conversion_attributes(dest: str) -> None:
    """Write <dest>/.git/info/attributes so checkout writes every blob byte for byte (SPEC.md step 3).
    info/attributes outranks every in-tree .gitattributes and [attr] macro, so ident, eol/crlf,
    text and working-tree-encoding can't make checkout write more than ls-tree measured. Refuses
    (AppError) if anything is odd: .git or .git/info not a real folder, or the file already there."""
    git_dir = os.path.join(dest, ".git")
    info = os.path.join(git_dir, "info")
    try:
        if not stat.S_ISDIR(os.lstat(git_dir).st_mode):
            raise OSError("not a folder: .git")
        try:
            os.mkdir(info, 0o700)
        except FileExistsError:
            pass
        if not stat.S_ISDIR(os.lstat(info).st_mode):               # a symlink is not followed
            raise OSError("not a folder: .git/info")
        fd = os.open(os.path.join(info, "attributes"),
                     os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            if os.write(fd, NO_CONVERSION_ATTRS) != len(NO_CONVERSION_ATTRS):
                raise OSError("short write")
        finally:
            os.close(fd)
    except OSError:
        raise AppError(500, "Could not prepare the clone for a safe checkout (.git/info/attributes); "
                            "refused.") from None


def cleanup_leftovers() -> list[str]:
    """Delete walkthrough-clone-* folders in the system temp dir that no live process owns: only
    that prefix, only directly in tempfile.gettempdir(), never through a symlink. A folder whose
    @lock another process (another server on any port, or this one) holds is never deleted.
    A folder is deleted only if its lock is free and it is older than SWEEP_MIN_AGE_S (covers the
    moment between mkdtemp() and flock()), or it has no lock file and is older than
    SWEEP_NO_LOCK_AGE_S. Age comes from the folder's own mtime, read without following symlinks."""
    removed = []
    base = tempfile.gettempdir()
    for entry in os.scandir(base):
        if not entry.name.startswith(TEMP_PREFIX) or not entry.is_dir(follow_symlinks=False):
            continue
        with _locks_guard:
            if entry.path in _locks:
                continue
        try:
            age = time.time() - entry.stat(follow_symlinks=False).st_mtime
        except OSError:
            continue
        try:
            fd = os.open(os.path.join(entry.path, LOCK_NAME), os.O_RDWR | os.O_NOFOLLOW)
        except FileNotFoundError:
            if age > config.SWEEP_NO_LOCK_AGE_S and _rmtree(entry.path):
                removed.append(entry.path)
            continue
        except OSError:
            continue                                  # a symlink or unreadable: leave it alone
        try:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                continue                              # a live server owns it
            if age <= config.SWEEP_MIN_AGE_S:
                continue                              # may be a moment old: mkdtemp() done, flock() not yet
            if _rmtree(entry.path):                   # holding the lock while deleting
                removed.append(entry.path)
        finally:
            os.close(fd)
    return removed


def _rmtree(path: str) -> bool:
    def _retry(func, p, _exc):                  # read-only pack files: make writable, try again
        try:
            os.chmod(p, 0o700)
            func(p)
        except OSError:
            pass
    shutil.rmtree(path, onexc=_retry)
    return not os.path.exists(path)


def remove_clone(tmp: str) -> bool:
    """Delete the temporary folder, then release its lock. True when it is gone."""
    gone = _rmtree(tmp)
    with _locks_guard:
        fd = _locks.pop(tmp, None)
    if fd is not None:
        os.close(fd)
    return gone
