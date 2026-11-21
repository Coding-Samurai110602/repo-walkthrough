"""Progress lines and short error text, shared by pipeline.py and check.py (here to avoid a circular import).

log() is a `log` event sent to the current run's sink (events.py); with no run active it
prints `[  12s] message` as it always has.
"""


def log(msg: str, level: str = "info"):
    """Progress line with elapsed time, so a long run is never silent. level: info | warn."""
    from .events import log as emit_log
    emit_log(msg, level)


def brief(e: BaseException, limit: int = 200) -> str:
    """One short line for a caught exception, for the log."""
    text = " ".join(str(e).split())
    return f"{type(e).__name__}: {text[:limit]}{'...' if len(text) > limit else ''}"
