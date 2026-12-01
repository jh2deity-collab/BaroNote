"""BaroNote API entry point: CORS, lifespan (DB init), routers, error mapping."""

import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.db import init_db
from app.errors import NotConfigured, ProviderError
from app.routers import actions, devices, directory, live, sessions

log = logging.getLogger("baronote.http")


@asynccontextmanager
async def lifespan(_: FastAPI):
    get_settings().upload_dir.mkdir(parents=True, exist_ok=True)
    await init_db()
    yield


app = FastAPI(title="BaroNote API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_origin_regex=get_settings().cors_origin_regex,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID", "Server-Timing"],
)


@app.middleware("http")
async def request_context(request: Request, call_next):
    """Attach a request id and timing to every response; log server errors with that id."""
    request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        log.exception("unhandled error id=%s %s %s", request_id, request.method, request.url.path)
        raise
    elapsed_ms = (time.perf_counter() - started) * 1000
    response.headers["X-Request-ID"] = request_id
    response.headers["Server-Timing"] = f"app;dur={elapsed_ms:.1f}"
    if response.status_code >= 500:
        log.error("id=%s %s %s -> %s", request_id, request.method, request.url.path, response.status_code)
    return response


app.include_router(sessions.router)
app.include_router(actions.router)
app.include_router(directory.router)
app.include_router(live.router)
app.include_router(devices.router)


@app.exception_handler(NotConfigured)
async def not_configured_handler(_: Request, exc: NotConfigured):
    return JSONResponse(status_code=503, content={"detail": str(exc)})


@app.exception_handler(ProviderError)
async def provider_error_handler(_: Request, exc: ProviderError):
    return JSONResponse(status_code=502, content={"detail": str(exc)})


@app.get("/api/health")
async def health():
    """What the app can do right now. The UI uses this to choose cloud or offline behaviour."""
    settings = get_settings()
    if settings.deepgram_ready and settings.openai_ready:
        mode = "cloud"
    elif settings.deepgram_ready or settings.openai_ready:
        mode = "hybrid"
    else:
        mode = "offline"
    return {
        "status": "ok",
        "mode": mode,
        "deepgram_configured": settings.deepgram_ready,
        "openai_configured": settings.openai_ready,
        # Live capture: Deepgram streaming when keyed, otherwise the browser's built-in speech recognition.
        "live_engine": "deepgram" if settings.deepgram_ready else "browser",
        # Analysis: OpenAI when keyed, otherwise the offline rule engine.
        "analysis_engine": "openai" if settings.openai_ready else "local-rules",
        "file_transcription": settings.deepgram_ready,
    }
