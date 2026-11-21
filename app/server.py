"""HTTP API and pages (SPEC.md "App contract").

Checked in the installed FastAPI 0.165.0 / Starlette 1.10.0 / uvicorn 0.54.0:
- StreamingResponse takes an async generator. uvicorn 0.54 reports ASGI spec_version 2.3, so
  Starlette runs the stream next to listen_for_disconnect() in a task group and cancels the
  generator when the browser goes away (starlette/responses.py StreamingResponse.__call__).
- starlette.concurrency.run_in_threadpool runs the blocking GitHub check off the event loop.
- TrustedHostMiddleware matches the Host header without its port, which stops DNS rebinding.
- FileResponse serves the two fixed files, each job's walkthrough.json, and the parts that
  job's index lists (walkthrough data v2).
"""
import json
import re

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import config
from .github import AppError, check_public, parse_github_url
from .jobs import JOB_ID, JobManager, listed_parts, redact

MAX_BODY = 4096
PART_NNN = re.compile(r"[0-9]{3,4}")       # SPEC "^\d{3,4}$", ASCII digits only (Python's \d is Unicode)
PAGE_CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; "
            "font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; "
            "base-uri 'none'; form-action 'self'; frame-ancestors 'none'")


def error(status: int, message: str) -> JSONResponse:
    return JSONResponse({"error": redact(message)}, status_code=status)


def create_app(manager: JobManager | None = None, allowed_hosts=("127.0.0.1", "localhost")) -> FastAPI:
    app = FastAPI(title="Repo Walkthrough", docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(allowed_hosts))
    app.state.jobs = manager or JobManager()

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request, exc):
        return error(exc.status_code, "Not found." if exc.status_code == 404 else "Request refused.")

    @app.middleware("http")
    async def no_sniff(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.get("/")
    async def page():
        return FileResponse(config.PAGE, media_type="text/html; charset=utf-8",
                            headers={"Content-Security-Policy": PAGE_CSP, "Cache-Control": "no-store"})

    @app.post("/api/jobs")
    async def create_job(request: Request):
        # JSON only: a cross-site <form> cannot send application/json without a CORS preflight,
        # which this server never answers.
        if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            return error(400, "Send JSON: {\"url\": \"https://github.com/owner/repo\"}.")
        # Check the size before reading: Content-Length when given, and a running cap while
        # streaming either way (a chunked body has no Content-Length, and the header can lie).
        length = request.headers.get("content-length")
        if length is not None and (not length.isdigit() or int(length) > MAX_BODY):
            return error(400, "Request too large.")
        chunks, size = [], 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > MAX_BODY:
                return error(400, "Request too large.")
            chunks.append(chunk)
        body = b"".join(chunks)
        try:
            data = json.loads(body)
        except ValueError:
            return error(400, "Send JSON: {\"url\": \"https://github.com/owner/repo\"}.")
        manager: JobManager = app.state.jobs
        try:
            owner, repo = parse_github_url(data.get("url") if isinstance(data, dict) else None)
            manager.reserve()
        except AppError as e:
            return error(e.status, e.message)
        try:
            public = await run_in_threadpool(check_public, owner, repo)
            job = manager.start(owner, repo, public)
        except AppError as e:
            manager.release()
            return error(e.status, e.message)
        except Exception:
            manager.release()
            raise
        return JSONResponse({"job_id": job.id}, status_code=202)

    def find(job_id: str):
        if not JOB_ID.fullmatch(job_id):
            return None
        return app.state.jobs.jobs.get(job_id)

    @app.get("/api/jobs/{job_id}")
    async def job_info(job_id: str):
        job = find(job_id)
        return JSONResponse(job.info()) if job else error(404, "No such job.")

    @app.get("/api/jobs/{job_id}/events")
    async def job_events(job_id: str, request: Request):
        job = find(job_id)
        if not job:
            return error(404, "No such job.")
        last = request.headers.get("last-event-id", "")
        after = int(last) if re.fullmatch(r"[0-9]{1,9}", last) else 0
        return StreamingResponse(job.stream(after), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})

    @app.get("/viewer/")
    async def viewer():
        return FileResponse(config.VIEWER_INDEX, media_type="text/html; charset=utf-8",
                            headers={"Cache-Control": "no-store"})

    # Registered before the index route: Starlette tries routes in order, and its `{job_id}` is
    # `[^/]+`, so "<id>.part-001.json" would otherwise match "{job_id}.json" (checked in Starlette
    # 1.10.0 routing.compile_path). Job ids never contain ".part-" (JobManager.new_job_id).
    @app.get("/viewer/{job_id}.part-{nnn}.json")
    async def viewer_part(job_id: str, nnn: str):
        """A part of a v2 walkthrough (SPEC.md "App changes"): only a name the job's own index
        lists, only `walkthrough.part-NNN.json` inside that job's folder."""
        if not JOB_ID.fullmatch(job_id) or ".." in job_id or not PART_NNN.fullmatch(nnn):
            return error(404, "Not found.")
        jobs_dir = config.JOBS_DIR.resolve()
        job_dir = jobs_dir / job_id
        name = f"walkthrough.part-{nnn}.json"
        if name not in await run_in_threadpool(listed_parts, job_dir / "walkthrough.json"):
            return error(404, "Not found.")
        raw = job_dir / name
        path = raw.resolve()
        if raw.is_symlink() or path.parent != job_dir or path.parent.parent != jobs_dir or not path.is_file():
            return error(404, "Not found.")
        return FileResponse(path, media_type="application/json", headers={"Cache-Control": "no-store"})

    @app.get("/viewer/{job_id}.json")
    async def viewer_data(job_id: str):
        if not JOB_ID.fullmatch(job_id) or ".." in job_id:
            return error(404, "Not found.")
        jobs_dir = config.JOBS_DIR.resolve()
        path = (jobs_dir / job_id / "walkthrough.json").resolve()
        if path.parent.parent != jobs_dir or not path.is_file():
            return error(404, "Not found.")
        return FileResponse(path, media_type="application/json", headers={"Cache-Control": "no-store"})

    return app
