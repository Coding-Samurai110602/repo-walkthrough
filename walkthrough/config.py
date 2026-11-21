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
"""
import os

from dotenv import load_dotenv

DEFAULT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_RPM = 14


def make_rate_limiter(rpm: float):
    if not rpm or rpm <= 0:
        return None
    from langchain_core.rate_limiters import InMemoryRateLimiter
    return InMemoryRateLimiter(requests_per_second=rpm / 60, check_every_n_seconds=0.1, max_bucket_size=1)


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
        return ChatGoogleGenerativeAI(model=name, rate_limiter=limiter)
    from langchain.chat_models import init_chat_model
    return init_chat_model(model=name, rate_limiter=limiter)
