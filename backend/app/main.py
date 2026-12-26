import asyncio
import logging
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError, TimeoutError as PoolTimeout
from starlette.types import ASGIApp, Receive, Scope, Send

from .admin import admin
from .api import api, directory_data, storefront_data
from .catalog_cache import invalidate_catalog, store_catalog_entry
from .config import settings
from .preview_ops import invalidate_shared, observe, cache
from .db import SessionLocal
from .notifications import router as notifications
from .realtime import emit, realtime_relay, router as realtime
from .request_limits import RequestBodyLimit
from .web_push import public_key, push_worker, wake_push_worker


def _warm_public_catalog() -> None:
    try:
        with SessionLocal() as db:
            store_catalog_entry("storefront", storefront_data(db), ttl=300, soft_ttl=15)
            store_catalog_entry("directory", directory_data(db), ttl=300, soft_ttl=30)
    except Exception:
        pass


@asynccontextmanager
async def lifespan(_):
    settings.validate()
    push_configured = bool(public_key())
    worker = asyncio.create_task(push_worker()) if push_configured and not settings.external_push_worker else None
    logger = logging.getLogger(__name__)
    if not push_configured:
        logger.warning("Web Push is disabled: configure the VAPID private key and contact on this server.")
    elif settings.external_push_worker:
        logger.info("Web Push configured; an external notification worker must be running.")
    else:
        logger.info("Web Push configured; API notification worker started.")
    warm = asyncio.create_task(asyncio.to_thread(_warm_public_catalog)) if not settings.external_push_worker else None
    try:
        async with realtime_relay():
            yield
    finally:
        if warm:
            warm.cancel()
            with suppress(asyncio.CancelledError):
                await warm
        if worker:
            worker.cancel()
            with suppress(asyncio.CancelledError):
                await worker


class StreamAwareGZip(GZipMiddleware):
    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["path"] == "/api/v1/notifications/stream":
            await self.app(scope, receive, send)
            return
        await super().__call__(scope, receive, send)


app = FastAPI(
    title="Food Court API", version="0.1.0", lifespan=lifespan,
    docs_url=None, redoc_url=None, openapi_url=None,
)
app.add_middleware(StreamAwareGZip, minimum_size=500)
app.add_middleware(RequestBodyLimit)
app.include_router(api)
app.include_router(admin)
app.include_router(notifications)
app.include_router(realtime)


@app.api_route("/health", methods=["GET", "HEAD"])
def health_check():
    return {
        "success": True,
        "message": "Server is healthy",
        "timestamp": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
    }


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, error: RequestValidationError):
    details = [{key: issue[key] for key in ("loc", "msg", "type")} for issue in error.errors()]
    return JSONResponse({"detail": details}, status_code=422)


@app.exception_handler(OperationalError)
@app.exception_handler(PoolTimeout)
async def unavailable(_request: Request, _error: Exception):
    return JSONResponse(
        {"detail": "The database is temporarily unavailable. Try again shortly."},
        status_code=503,
        headers={"Retry-After": "5"},
    )


@app.middleware("http")
async def web_safety(request: Request, call_next):
    return await observe(request, lambda: handle_request(request, call_next))


async def handle_request(request, call_next):
    if request.method in {"POST", "PATCH", "DELETE", "PUT"}:
        origin = request.headers.get("origin")
        allowed = settings.allowed_origins
        if (
            request.headers.get("sec-fetch-site") == "cross-site"
            or origin
            and origin not in allowed
        ):
            response = JSONResponse({"detail": "Request origin is not allowed."}, status_code=403)
        else:
            response = await call_next(request)
    else:
        response = await call_next(request)
    path = request.url.path
    if (request.method in {"POST", "PATCH", "DELETE", "PUT"} and 200 <= response.status_code < 300
        and path.startswith("/api/v1/admin/") and not path.startswith("/api/v1/admin/orders/")):
        invalidate_catalog()
        if cache is not None:
            await asyncio.to_thread(invalidate_shared)
        emit({"type": "catalog"})
    if 200 <= response.status_code < 300:
        change = getattr(request.state, "realtime_change", None)
        if change:
            if change.get("type") == "order":
                wake_push_worker()
            emit(change)
    if path.startswith("/api/v1"):
        response.headers.setdefault("Cache-Control", "no-store")
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response
