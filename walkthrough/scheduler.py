"""A small dependency scheduler for the pipeline's tasks, bounded by max_concurrency.

Why not LangGraph's Send fan-out, as Phase 1b used (W07a.2)? A StateGraph runs in supersteps: every
node started in a step must finish before any node of the next step starts. SPEC Phase 1c needs
finer overlap than that: `plan` and `flows` run alongside `files`, a folder starts as soon as its
own children are done, and a module's tour starts once that module's files are done. With
supersteps, every folder would wait for the slowest file in the repo and every module tour for the
slowest module. So the run is a set of tasks with dependencies, run on `workers` threads; each task
that needs an agent still runs the course's tool loop (pipeline.build_agent, W07b), and every model
call still goes through the model's one shared rate limiter (config.py).

Two lanes share the workers: "flows" (plan, tracers, flow checks) and "deep" (files, folders,
modules, module tours, assemble). When both have work ready, the flows lane gets at most
max(1, workers // 2) workers, so a long tracer never starves the files and the files never starve
the tracers. Within a lane, lower `rank` goes first, then the order tasks were added.

A task that raises stops the run: no new task starts, running ones finish, and run() re-raises the
first error. The pipeline catches every per-piece failure itself (SPEC "No single piece crashes the
run"), so what reaches here is a SetupError or a programming error, both of which should stop it.
"""
import contextvars
import heapq
import itertools
import threading


class Scheduler:
    def __init__(self, workers: int):
        self.workers = max(1, int(workers))
        self.flow_share = max(1, self.workers // 2)
        self._cv = threading.Condition()
        self._tasks: dict = {}               # key -> (fn, deps, lane, rank)
        self._waiting: dict = {}             # key -> set of unfinished deps
        self._dependents: dict = {}          # key -> keys waiting on it
        self._ready = {"flows": [], "deep": []}
        self._running = {"flows": 0, "deep": 0}
        self._done: set = set()
        self.results: dict = {}
        self._seq = itertools.count()
        self._error: BaseException | None = None
        self._last_lane = "deep"
        self.max_running_seen = 0

    def add(self, key: str, fn, deps=(), lane: str = "deep", rank: int = 0):
        """Add a task. fn() runs once every key in deps has finished (keys may be added later)."""
        ctx = contextvars.copy_context()      # log() finds the run's sink through a ContextVar
        with self._cv:
            if key in self._tasks:
                raise ValueError(f"duplicate task {key}")
            self._tasks[key] = (ctx, fn, lane, rank)
            pending = {d for d in deps if d not in self._done}
            self._waiting[key] = pending
            for d in pending:
                self._dependents.setdefault(d, []).append(key)
            if not pending:
                self._make_ready(key)
            self._cv.notify_all()

    def _make_ready(self, key):
        _, _, lane, rank = self._tasks[key]
        heapq.heappush(self._ready[lane], (rank, next(self._seq), key))

    def _pick(self):
        """The next task to run, or None. Called with the lock held."""
        if self._error is not None:
            return None
        if sum(self._running.values()) >= self.workers:
            return None
        flows, deep = self._ready["flows"], self._ready["deep"]
        lane = None
        if flows and deep:
            if self._running["flows"] < self.flow_share and (self.workers > 1 or self._last_lane == "deep"):
                lane = "flows"
            else:
                lane = "deep"
        elif flows:
            lane = "flows"
        elif deep:
            lane = "deep"
        if lane is None:
            return None
        _, _, key = heapq.heappop(self._ready[lane])
        self._running[lane] += 1
        self._last_lane = lane
        self.max_running_seen = max(self.max_running_seen, sum(self._running.values()))
        return key

    def _finished(self, key, result):
        with self._cv:
            _, _, lane, _ = self._tasks[key]
            self._running[lane] -= 1
            self._done.add(key)
            self.results[key] = result
            for k in self._dependents.pop(key, []):
                self._waiting[k].discard(key)
                if not self._waiting[k]:
                    self._make_ready(k)
            self._cv.notify_all()

    def _failed(self, key, error):
        with self._cv:
            _, _, lane, _ = self._tasks[key]
            self._running[lane] -= 1
            if self._error is None:
                self._error = error
            self._cv.notify_all()

    def _all_done(self) -> bool:
        return len(self._done) == len(self._tasks)

    def _worker(self):
        while True:
            with self._cv:
                while True:
                    if self._error is not None or self._all_done():
                        self._cv.notify_all()
                        return
                    key = self._pick()
                    if key is not None:
                        break
                    if not any(self._running.values()) and not any(self._ready.values()):
                        # nothing runs and nothing is ready, but tasks remain: their deps never come
                        missing = {k: sorted(v) for k, v in self._waiting.items() if v and k not in self._done}
                        self._error = RuntimeError(f"scheduler stuck: tasks wait on unknown keys {missing}")
                        self._cv.notify_all()
                        return
                    self._cv.wait()
                ctx, fn, _, _ = self._tasks[key]
            try:
                result = ctx.run(fn)
            except BaseException as e:            # noqa: BLE001 - handed to run()'s caller
                self._failed(key, e)
            else:
                self._finished(key, result)

    def run(self):
        threads = [threading.Thread(target=self._worker, name=f"walkthrough-{i}", daemon=True)
                   for i in range(self.workers)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        if self._error is not None:
            raise self._error
