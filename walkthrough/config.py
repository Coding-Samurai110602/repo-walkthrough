"""Model setup, following the course's Section 0 cells, plus a rate limiter.

WALKTHROUGH_MODEL picks the model; Gemini is the default for the GDG event.

Every model call in the pipeline goes through one rate limiter, so the run
stays under the API's requests-per-minute limit instead of hitting 429 errors
and waiting out retries. The Gemini free tier allows about 15 calls per minute
(W09a.1), so the default is 14, one below it for safety. Set WALKTHROUGH_RPM or
pass --rpm to change it, or 0 to turn it off (for a paid tier or a local model).

How it works: LangChain's InMemoryRateLimiter is a token bucket. It refills at
rpm/60 tokens per second and holds at most one, so calls leave evenly spaced
instead of in bursts. A call that finds the bucket empty waits until a token
arrives. bind_tools() and with_structured_output() wrap the same model object,
so the explainers, tracers, checker and assembler all share this one limiter,
even when they run in parallel.

Timeouts: some Gemini requests hang until the HTTP client's ~600 s default, then
succeed on retry. So each Gemini request gets GEMINI_TIMEOUT seconds and the SDK
retries it. Checked in the installed langchain-google-genai 4.5.2: `timeout`
(alias `request_timeout`) is seconds, passed to google-genai as HttpOptions in
ms; `max_retries` (alias `retries`, default 6) becomes HttpRetryOptions(attempts=),
which counts the first request, so 3 means up to two retries. google-genai
treats an httpx timeout as transient and retries it.
"""
import os
import time

from dotenv import load_dotenv

DEFAULT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_RPM = 14
GEMINI_TIMEOUT = 60      # seconds per request
GEMINI_ATTEMPTS = 3      # max_retries: total attempts including the first


def _request_errors() -> tuple[type[BaseException], ...]:
    """Exceptions a model request raises once the SDK's own retries are used up, and nothing else.
    The pipeline catches only these, so programming errors (KeyError, TypeError, ...) still crash.
    Checked in the installed packages:
    - google-genai: HTTP errors are errors.APIError (ClientError 4xx, ServerError 5xx); its tenacity
      retry re-raises the last httpx/httpx2 timeout or connect error as-is (reraise=True).
    - langchain-google-genai: re-raises ClientError as ChatGoogleGenerativeAIError subclasses
      (GoogleGenerativeAIError) and ServerError as GoogleAPIError (an APIError and a ModelError).
    - langchain-core: ModelError is the provider-neutral base for model failures.
    Each import is optional, so a missing package only narrows the tuple."""
    errors: list[type[BaseException]] = []
    try:
        from langchain_core.exceptions import ModelError
        errors.append(ModelError)
    except ImportError:
        pass
    try:
        from google.genai.errors import APIError
        errors.append(APIError)
    except ImportError:
        pass
    try:
        from langchain_google_genai._common import GoogleGenerativeAIError
        errors.append(GoogleGenerativeAIError)
    except ImportError:
        pass
    for mod in ("httpx", "httpx2"):        # TransportError covers TimeoutException, ConnectError, ReadError
        try:
            errors.append(__import__(mod).TransportError)
        except (ImportError, AttributeError):
            pass
    return tuple(errors)


REQUEST_ERRORS = _request_errors()


class SetupError(RuntimeError):
    """The model rejected the key, the permission or the model name. Every call would fail the
    same way, so the run stops instead of skipping each piece."""


def _setup_errors() -> tuple[type[BaseException], ...]:
    """401, 403 and 404 as langchain-core classifies them. Checked in the installed packages:
    langchain-google-genai's GoogleAuthenticationError, GooglePermissionDeniedError and
    GoogleModelNotFoundError subclass these, so other providers that classify errors match too."""
    try:
        from langchain_core.exceptions import (ModelAuthenticationError, ModelNotFoundError,
                                               ModelPermissionDeniedError)
    except ImportError:
        return ()
    return ModelAuthenticationError, ModelPermissionDeniedError, ModelNotFoundError


SETUP_ERRORS = _setup_errors()


def raise_if_setup(e: BaseException) -> None:
    """Call first in every `except REQUEST_ERRORS` handler: setup problems stop the run."""
    if isinstance(e, SETUP_ERRORS):
        from .progress import brief
        raise SetupError(f"The model rejected the request ({brief(e)}). Check GOOGLE_API_KEY, its "
                         f"permissions, and the model name (WALKTHROUGH_MODEL or --model).") from e


def _timed_limiter_class():
    """InMemoryRateLimiter that reports when its gate opens, for SPEC "Timing".

    Checked in the installed langchain-core 1.8.4: BaseChatModel.generate() fires
    on_chat_model_start (chat_models.py L1711), then _generate_with_cache() calls
    rate_limiter.acquire(blocking=True) (L1978) on the same thread before sending the request;
    stream() does the same (L816, L829). Nothing is called back when the gate opens, so this
    subclass tells events.gate_opened() on the calling thread when acquire() returns, and the
    callback handler pairs that with the call the thread started. acquire() itself is unchanged
    (rate_limiters.py L195: a token bucket polled every check_every_n_seconds)."""
    from langchain_core.rate_limiters import InMemoryRateLimiter

    class TimedRateLimiter(InMemoryRateLimiter):
        reports_gate = True

        def acquire(self, *, blocking: bool = True) -> bool:
            ok = super().acquire(blocking=blocking)
            if ok:
                from .events import gate_opened
                gate_opened(time.time())
            return ok

    return TimedRateLimiter


def make_rate_limiter(rpm: float):
    if not rpm or rpm <= 0:
        return None
    return _timed_limiter_class()(requests_per_second=rpm / 60, check_every_n_seconds=0.1, max_bucket_size=1)


def is_timed(limiter) -> bool:
    """True if the limiter reports when its gate opens (made by make_rate_limiter)."""
    return getattr(limiter, "reports_gate", False) is True


def get_model(name: str | None = None, rpm: float | None = None):
    load_dotenv()
    name = name or os.getenv("WALKTHROUGH_MODEL", DEFAULT_MODEL)
    if rpm is None:
        rpm = float(os.getenv("WALKTHROUGH_RPM", DEFAULT_RPM))
    if name.startswith("ollama:"):
        from langchain_ollama import ChatOllama
        return ChatOllama(model=name.split(":", 1)[1], reasoning=False)   # local: no API limit
    limiter = make_rate_limiter(rpm)
    print(f"Model: {name}, " + (f"limited to {rpm:g} calls per minute" if limiter else "no rate limit"), flush=True)
    if name.startswith("gemini"):
        from langchain_google_genai import ChatGoogleGenerativeAI
        assert os.getenv("GOOGLE_API_KEY"), "No GOOGLE_API_KEY found. Copy example.env to .env and fill it in."
        return ChatGoogleGenerativeAI(model=name, rate_limiter=limiter,
                                      timeout=GEMINI_TIMEOUT, max_retries=GEMINI_ATTEMPTS)
    from langchain.chat_models import init_chat_model
    return init_chat_model(model=name, rate_limiter=limiter)
