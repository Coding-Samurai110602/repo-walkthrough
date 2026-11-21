"""Progress lines with elapsed time, shared by pipeline.py and check.py (here to avoid a circular import)."""
import time

_START = time.time()


def log(msg: str):
    """Progress line with elapsed time, so a long run is never silent."""
    print(f"[{time.time() - _START:6.0f}s] {msg}", flush=True)


def brief(e: BaseException, limit: int = 200) -> str:
    """One short line for a caught exception, for the log."""
    text = " ".join(str(e).split())
    return f"{type(e).__name__}: {text[:limit]}{'...' if len(text) > limit else ''}"
