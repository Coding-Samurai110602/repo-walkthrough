"""Jobs: one at a time, each a thread that clones, scans and runs the pipeline, and an event log
that server-sent-event streams replay and follow.

Threads and asyncio: the pipeline runs in a worker thread and emits into a QueueSink. The job
thread drains that queue into Job.add(), which stores the event (memory + events.jsonl) under a
threading lock and wakes each SSE stream through loop.call_soon_threadsafe(event.set), the
thread-safe way to touch an asyncio object from another thread. SSE streams only read the stored
list, so a slow or closed browser never blocks the pipeline.
"""
import asyncio
import json
import os
import queue
import re
import stat
import threading
import time
from pathlib import Path

from . import config
from .github import FULL_NAME, AppError, PublicRepo, clone, make_temp, remove_clone

JOB_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
EVENT_TYPE = re.compile(r"[a-z_]{1,32}")
TERMINAL = ("job_done", "job_failed")
SECRET_ENV = ("GOOGLE_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY")


def redact(text: str) -> str:
    """Remove any API key value from text. Events never carry keys by contract; this is a second
    guard for error messages that come from libraries."""
    for name in SECRET_ENV:
        value = os.environ.get(name, "")
        if len(value) >= 8 and value in text:
            text = text.replace(value, "[redacted]")
    return text


def brief(e: BaseException, limit: int = 200) -> str:
    text = " ".join(str(e).split())
    return redact(f"{type(e).__name__}: {text[:limit]}{'...' if len(text) > limit else ''}")


def event(type_: str, **fields) -> dict:
    return {"v": 1, "type": type_, "t": time.time(), **fields}


# ---------------------------------------------------------------- walkthrough data v2 on disk
INDEX_NAME = "walkthrough.json"
PART_FILE = re.compile(r"walkthrough\.part-[0-9]{3,4}\.json")   # SPEC "<stem>.part-NNN.json", stem "walkthrough"
MAX_INDEX_BYTES = 64 * 1024 * 1024
_parts_cache: dict[str, tuple[tuple[int, int], frozenset]] = {}
_parts_lock = threading.Lock()


def listed_parts(index: Path) -> frozenset:
    """The part file names a job's index lists in `parts` (SPEC.md "Walkthrough data v2"), keeping
    only names of the form walkthrough.part-NNN.json. A v1 index, a missing or unreadable index:
    none. Cached per index by (mtime, size), so serving a part doesn't re-parse a large index."""
    try:
        if index.is_symlink():
            return frozenset()
        st = index.stat()
        key = (st.st_mtime_ns, st.st_size)
        with _parts_lock:
            hit = _parts_cache.get(str(index))
        if hit and hit[0] == key:
            return hit[1]
        if st.st_size > MAX_INDEX_BYTES:
            return frozenset()
        data = json.loads(index.read_text(encoding="utf-8"))
        parts = data.get("parts") if isinstance(data, dict) and data.get("schema_version") == 2 else None
        names = frozenset(p["file"] for p in parts or ()
                          if isinstance(p, dict) and isinstance(p.get("file"), str) and PART_FILE.fullmatch(p["file"]))
        with _parts_lock:
            if len(_parts_cache) > 256:
                _parts_cache.clear()
            _parts_cache[str(index)] = (key, names)
        return names
    except Exception:                                         # noqa: BLE001 - unreadable: serve nothing
        return frozenset()


def redact_outputs(job_dir: Path) -> None:
    """Second guard: the pipeline never writes a key, but if a value ever got into a file it wrote
    in the job folder (walkthrough*.json: index, parts, or an index set aside), remove it. Runs on
    success and on failure. Never follows a symlink."""
    for path in job_dir.glob("walkthrough*.json"):
        try:
            if path.is_symlink() or not path.is_file():
                continue
            text = path.read_text(encoding="utf-8", errors="surrogateescape")
            clean = redact(text)
            if clean != text:
                path.write_text(clean, encoding="utf-8", errors="surrogateescape")
        except OSError as e:
            print(f"could not check {path.name} for keys: {brief(e)}", flush=True)


def out_kwargs(run_fn, index: Path) -> dict:
    """How the job asks pipeline.run to write the index and its parts (SPEC.md "Walkthrough data
    v2": the index at the out path, `<stem>.part-NNN.json` next to it). The contract names only
    the CLI's `--out`; until the pipeline's keyword is confirmed, pass `out=` when run() takes it.
    This is the single place to change if the pipeline names it differently."""
    import inspect
    try:
        params = inspect.signature(run_fn).parameters
    except (TypeError, ValueError):
        return {}
    return {"out": str(index)} if "out" in params else {}


def save_result(job_dir: Path, result, add_log) -> None:
    """Make sure job_dir holds walkthrough.json and every part its index lists.
    - If the pipeline wrote the index (v2, given `out`), check it: each listed part must be a
      walkthrough.part-NNN.json file in job_dir. Problems are logged; the viewer skips a missing part.
    - Otherwise write the returned walkthrough (v1, or a pipeline without `out`).
    Every walkthrough file in the folder then goes through the key redaction."""
    index = job_dir / INDEX_NAME
    if not index.is_file():
        walkthrough = result[0] if isinstance(result, tuple) and result else result
        if not isinstance(walkthrough, dict):
            raise RuntimeError("the pipeline returned no walkthrough")
        index.write_text(json.dumps(walkthrough, indent=2), encoding="utf-8")
    redact_outputs(job_dir)
    data = json.loads(index.read_text(encoding="utf-8"))
    files = [index]
    if isinstance(data, dict) and data.get("schema_version") == 2:
        listed = data.get("parts") if isinstance(data.get("parts"), list) else []
        bad = missing = 0
        for p in listed:
            name = p.get("file") if isinstance(p, dict) else None
            if not isinstance(name, str) or not PART_FILE.fullmatch(name):
                bad += 1
            elif not (job_dir / name).is_file() or (job_dir / name).is_symlink():
                missing += 1
            else:
                files.append(job_dir / name)
        add_log("info", f"saved the walkthrough: index and {len(files) - 1} of {len(listed)} part(s)")
        if bad or missing:
            add_log("warn", f"walkthrough parts: {bad} with a bad name, {missing} missing; the viewer will skip them")


# ---------------------------------------------------------------- persistent cache (SPEC "App changes")
CACHE_NAME = ".cache"            # can't match JOB_ID (first character must be a letter or digit)


def cache_dir_for(full_name: str) -> Path:
    """app-jobs/.cache/<owner>__<repo>/ for one repo source, created 0700. The parts come from the
    GitHub API's full_name and are re-checked against the URL pattern's owner/repo rules; owner
    can't contain "_", so "__" can't make two sources share a folder. Raises ValueError if the
    name is odd, if any folder on the way (app-jobs, .cache, the repo folder) is a symlink or not
    a folder, or if the result resolves outside app-jobs/.cache."""
    m = FULL_NAME.fullmatch(full_name or "")
    if not m or m["repo"] in (".", ".."):
        raise ValueError("the repo name is not a plain owner/repo")
    jobs_dir = config.JOBS_DIR
    root = jobs_dir / CACHE_NAME
    leaf = root / f"{m['owner']}__{m['repo']}"
    jobs_dir.mkdir(parents=True, exist_ok=True)
    for d in (jobs_dir, root, leaf):
        try:
            os.mkdir(d, 0o700)
        except FileExistsError:
            pass
        st = os.lstat(d)                                      # never follows a symlink
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
            raise ValueError(f"{d.name} is not a plain folder")
    for d in (root, leaf):
        os.chmod(d, 0o700)                                    # checked above: a real folder, not a link
    real_root = root.resolve(strict=True)
    real_leaf = leaf.resolve(strict=True)
    if real_leaf.parent != real_root or real_root.parent != jobs_dir.resolve(strict=True):
        raise ValueError("the cache folder resolves outside app-jobs/.cache")
    return leaf


def redact_tree(top: Path) -> int:
    """The key-redaction pass over every regular file under `top` (the cache), as for job output.
    Follows no symlinks. Returns how many files it changed."""
    changed = 0
    for dirpath, dirnames, filenames in os.walk(top, followlinks=False):
        for name in filenames:
            path = os.path.join(dirpath, name)
            try:
                if not stat.S_ISREG(os.lstat(path).st_mode):
                    continue
                with open(path, encoding="utf-8", errors="surrogateescape") as f:
                    text = f.read()
                clean = redact(text)
                if clean != text:
                    with open(path, "w", encoding="utf-8", errors="surrogateescape") as f:
                        f.write(clean)
                    changed += 1
            except OSError as e:
                print(f"could not check a cache file for keys: {brief(e)}", flush=True)
    return changed


class RedactedSink:
    """Wraps a sink and removes API key values from every event first. Events never carry keys by
    contract; this keeps a library error message from printing one to the server console."""

    def __init__(self, sink):
        self._sink = sink

    def emit(self, ev: dict) -> None:
        try:
            # Lone surrogates (from odd file names) become "?" so printing them can't raise.
            text = json.dumps(ev, default=str, ensure_ascii=False).encode("utf-8", "replace").decode("utf-8")
            self._sink.emit(json.loads(redact(text)))
        except Exception as e:                                # noqa: BLE001 - the console is best effort
            print(f"console sink skipped one event: {brief(e)}", flush=True)


class Job:
    def __init__(self, job_id: str, owner: str, repo: str, public: PublicRepo):
        self.id = job_id
        self.owner, self.repo = owner, repo
        self.source = public.full_name
        self.size_kb = public.size_kb
        self.status = "queued"
        self.commit = ""
        self.viewer_url = None
        self.error = None
        self.dir = config.JOBS_DIR / job_id
        self.dir.mkdir(parents=True, exist_ok=False)
        self._events: list[tuple[int, str, str]] = []      # (seq, type, json line)
        self._lock = threading.Lock()
        self._waiters: set[tuple[asyncio.AbstractEventLoop, asyncio.Event]] = set()
        self.finished = False
        self.cache_dir: str | None = None                   # server-side only; never in info() or events
        self.open_phases: dict[str, None] = {}              # phases started and not yet ended, in order
        self._file_warned = False

    def info(self) -> dict:
        return {"job_id": self.id, "status": self.status, "source": self.source, "commit": self.commit,
                "viewer_url": self.viewer_url, "error": self.error}

    def add(self, ev) -> None:
        """Store one event with the app's `seq` and `job`, then wake the streams. Any thread.
        Never raises: an event that can't be serialised is replaced by a `log` warning, and a
        failed file write leaves the event in memory (SPEC.md "App contract", Rules)."""
        with self._lock:
            seq = len(self._events) + 1
            try:
                ev = dict(ev)
                ev.pop("seq", None)
                ev.pop("job", None)
                etype = ev["type"] if isinstance(ev.get("type"), str) and EVENT_TYPE.fullmatch(ev["type"]) else "unknown"
                ev["seq"], ev["job"] = seq, self.id
                # ensure_ascii: lone surrogates and other odd characters become \\u escapes, so
                # the line is plain ASCII for both the file and the stream.
                line = redact(json.dumps(ev, default=str, ensure_ascii=True))
            except Exception as e:                            # noqa: BLE001 - one event never ends a job
                etype = "log"
                ev = event("log", level="warn", msg=f"one event could not be saved: {brief(e)}")
                ev["seq"], ev["job"] = seq, self.id
                line = json.dumps(ev, ensure_ascii=True)
            self._events.append((seq, etype, line))
            try:
                with open(self.dir / "events.jsonl", "a", encoding="ascii") as f:
                    f.write(line + "\n")
            except Exception as e:                            # noqa: BLE001 - memory copy still streams
                if not self._file_warned:
                    self._file_warned = True
                    print(f"events.jsonl write failed for {self.id}: {brief(e)}", flush=True)
            if etype == "phase" and isinstance(ev.get("phase"), str):
                if ev.get("status") == "started":
                    self.open_phases[ev["phase"]] = None
                else:
                    self.open_phases.pop(ev["phase"], None)
            if etype in TERMINAL:
                self.finished = True
            waiters = list(self._waiters)
        for loop, waiter in waiters:
            try:
                loop.call_soon_threadsafe(waiter.set)
            except RuntimeError:                              # that loop has closed
                pass

    def since(self, after: int) -> list[tuple[int, str, str]]:
        with self._lock:
            return self._events[max(after, 0):]

    def set_status(self, status: str, detail: str = "") -> None:
        self.status = status
        self.add(event("job", status=status, detail=detail))

    async def stream(self, after: int):
        """SSE lines: everything after seq `after`, then live events; ends after job_done/job_failed."""
        loop = asyncio.get_running_loop()
        waiter = asyncio.Event()
        key = (loop, waiter)
        with self._lock:
            self._waiters.add(key)
        try:
            sent = after
            while True:
                waiter.clear()
                batch = self.since(sent)
                for seq, etype, line in batch:
                    yield f"id: {seq}\nevent: {etype}\ndata: {line}\n\n"
                    sent = seq
                    if etype in TERMINAL:
                        return
                if batch:
                    continue
                if self.finished:                             # replay started after the end
                    return
                try:
                    await asyncio.wait_for(waiter.wait(), timeout=15)
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
        finally:
            with self._lock:
                self._waiters.discard(key)


class Busy(AppError):
    def __init__(self):
        super().__init__(409, "A job is already running. Wait for it to finish.")


class JobManager:
    """One job at a time. The model is created once, on the first job, and reused, so every job
    shares one rate limiter (SPEC.md "App contract" step 5)."""

    def __init__(self, model_factory=None):
        self.jobs: dict[str, Job] = {}
        self._busy = False
        self._lock = threading.Lock()
        self._model = None
        self._model_lock = threading.Lock()
        self._model_factory = model_factory

    def reserve(self) -> None:
        with self._lock:
            if self._busy:
                raise Busy()
            self._busy = True

    def release(self) -> None:
        with self._lock:
            self._busy = False

    def model(self):
        with self._model_lock:
            if self._model is None:
                factory = self._model_factory
                if factory is None:
                    from walkthrough.config import get_model
                    factory = get_model
                self._model = factory()
            return self._model

    def new_job_id(self, owner: str, repo: str) -> str:
        # ".." is legal inside a repo name but the viewer refuses it in ?data=, so collapse it.
        # ".part-" is reserved for walkthrough parts in /viewer/<id>.part-NNN.json, so a repo named
        # "x.part-001" can't make its index URL look like a part.
        base = re.sub(r"\.{2,}", ".", f"{time.strftime('%Y%m%d-%H%M%S')}-{owner}-{repo}")
        base = re.sub(r"\.part-", "-part-", base, flags=re.IGNORECASE)
        job_id, n = base, 2
        while job_id in self.jobs or (config.JOBS_DIR / job_id).exists():
            job_id, n = f"{base}-{n}", n + 1
        assert JOB_ID.fullmatch(job_id)
        return job_id

    def start(self, owner: str, repo: str, public: PublicRepo) -> Job:
        """Create the job and its thread. The caller has reserved the slot."""
        job = Job(self.new_job_id(owner, repo), owner, repo, public)
        self.jobs[job.id] = job
        job.add(event("job", status="queued", detail=f"{public.full_name} is public, {public.size_kb:,} KB"))
        threading.Thread(target=self._run, args=(job,), name=f"job-{job.id}", daemon=True).start()
        return job

    # ------------------------------------------------------------------ the job thread
    def _run(self, job: Job) -> None:
        from walkthrough.events import PrintSink, QueueSink, TeeSink

        q: queue.Queue = queue.Queue()
        sink = TeeSink(RedactedSink(PrintSink()), QueueSink(q))   # Job.add() redacts the queue side
        tmp = None
        worker = None
        ok = False

        def drain():
            while True:
                try:
                    job.add(q.get_nowait())
                except queue.Empty:
                    return

        def wait_for_worker():
            """Pump events until the pipeline thread has ended. It can't be cancelled, so the
            clone and the slot are only given up after it returns."""
            while worker is not None and worker.is_alive():
                try:
                    job.add(q.get(timeout=0.2))
                except queue.Empty:
                    pass
            drain()

        try:
            try:
                model = self.model()
            except Exception as e:
                raise AppError(500, f"Could not set up the model: {brief(e)}") from None

            job.set_status("cloning", f"cloning {job.source}")
            job.add(event("phase", phase="clone", status="started", total=None,
                          detail=f"https://github.com/{job.source}.git"))
            started = time.time()
            tmp = make_temp()
            cl = clone(job.source, tmp)
            job.commit = cl.commit
            job.add(event("phase", phase="clone", status="done", total=None,
                          detail=f"commit {cl.commit[:12]} in {time.time() - started:.1f} s"))

            from walkthrough.scan import scan
            from walkthrough.tools import RepoView
            sink.emit(event("phase", phase="scan", status="started", total=None))
            drain()
            repo_map = scan(cl.path)
            sink.emit(event("phase", phase="scan", status="done", total=len(repo_map.get("files", {})),
                            detail=f"{len(repo_map.get('files', {}))} files, "
                                   f"{len(repo_map.get('modules', {}))} modules"))
            drain()

            job.set_status("running", "running the pipeline")
            from walkthrough import pipeline
            result: dict = {}

            # Step 6: the pipeline writes the index and its parts straight into the job folder.
            out = out_kwargs(pipeline.run, job.dir / INDEX_NAME)
            # The pipeline's own cache (as the CLI's --cache), one folder per repo source, kept
            # between jobs so a re-run only redoes what changed. Unsafe or unavailable: run without.
            try:
                cache_dir = str(cache_dir_for(job.source))
            except Exception as e:                            # noqa: BLE001 - the job runs uncached
                cache_dir = None
                job.add(event("log", level="warn", msg=f"running without the cache: {brief(e)}"))
            job.cache_dir = cache_dir

            def work():
                try:
                    result["value"] = pipeline.run(model, RepoView(cl.path, repo_map), commit=cl.commit,
                                                   cache_dir=cache_dir, max_concurrency=config.MAX_CONCURRENCY,
                                                   source=job.source, visibility="public", sink=sink, **out)
                except BaseException as e:                    # handed to the job thread below
                    result["error"] = e

            worker = threading.Thread(target=work, name=f"pipeline-{job.id}", daemon=True)
            worker.start()
            wait_for_worker()
            if "error" in result:
                raise result["error"]
            save_result(job.dir, result["value"],
                        lambda level, msg: job.add(event("log", level=level, msg=msg)))
            ok = True
        except AppError as e:
            job.error = redact(e.message)
        except Exception as e:
            from walkthrough.config import SetupError
            job.error = redact(str(e)) if isinstance(e, SetupError) else f"The run stopped: {brief(e)}"
        finally:
            try:
                try:
                    wait_for_worker()                         # never delete a clone the pipeline still reads
                    if job.cache_dir:                         # same key pass as job output, after the writer ended
                        try:
                            n = redact_tree(Path(job.cache_dir))
                        except Exception as e:                # noqa: BLE001 - never ends the job
                            n = 0
                            print(f"cache key pass failed: {brief(e)}", flush=True)
                        if n:
                            job.add(event("log", level="warn", msg=f"removed a key value from {n} cache file(s)"))
                    if not ok:                                # close every ring left on "started"
                        for p in list(job.open_phases):
                            job.add(event("phase", phase=p, status="failed", total=None,
                                          detail=job.error or "the run stopped"))
                        # An index the pipeline wrote before failing is not served as a result.
                        index = job.dir / INDEX_NAME
                        if index.is_file() and not index.is_symlink():
                            try:
                                index.replace(job.dir / "walkthrough.incomplete.json")
                            except OSError as e:
                                print(f"could not set aside the index of {job.id}: {brief(e)}", flush=True)
                        redact_outputs(job.dir)
                finally:
                    if tmp:                                   # step 7: the clone goes, success or not
                        gone = remove_clone(tmp)
                        job.add(event("log", level="info" if gone else "warn",
                                      msg="deleted the clone" if gone else "could not delete the clone"))
            finally:
                self.release()
            if ok:
                job.viewer_url = f"/viewer/?data={job.id}.json"
                job.status = "done"
                job.add(event("job_done", viewer_url=job.viewer_url))
            else:
                job.error = job.error or "The run stopped."
                job.status = "failed"
                job.add(event("job_failed", error=job.error))
