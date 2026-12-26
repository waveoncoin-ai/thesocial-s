"""Optional shared public catalog and request instrumentation."""
import json
import logging
import os
from collections import defaultdict, deque
from contextlib import nullcontext
from contextvars import ContextVar
from hashlib import sha256
from math import ceil
from threading import Lock
from time import monotonic, perf_counter
from uuid import uuid4

from starlette.responses import Response

from .config import settings

try:
    import brotli
except ImportError:
    brotli = None


class Circuit:
    def __init__(self):
        self.lock = Lock()
        self.failures = 0
        self.until = 0.0

    def call(self, operation, fallback):
        with self.lock:
            if monotonic() < self.until:
                return fallback
            if self.failures >= 3:
                self.until = monotonic() + 15
        try:
            value = operation()
        except Exception:
            with self.lock:
                self.failures += 1
                if self.failures >= 3:
                    self.until = monotonic() + 15
            raise
        with self.lock:
            self.failures = self.until = 0
        return value


cache = None
cache_errors = (OSError,)
breaker = Circuit()
prefix = os.getenv("REDIS_PREFIX", "socials-preview") + ":" + settings.database_schema + ":"
if os.getenv("REDIS_URL"):
    import redis
    cache_errors += (redis.exceptions.RedisError,)
    from redis.backoff import NoBackoff
    from redis.retry import Retry
    cache = redis.Redis.from_url(os.environ["REDIS_URL"], socket_timeout=.15,
                                 socket_connect_timeout=.15, max_connections=20,
                                 retry=Retry(NoBackoff(), 0))


def attempt(operation):
    try:
        return breaker.call(operation, None)
    except cache_errors:
        return None


def invalidate_shared():
    if cache is not None:
        # A failed invalidation must still be attempted during a read outage.
        try:
            cache.set(prefix + "version", uuid4().hex)
        except cache_errors:
            logging.getLogger("uvicorn.error").warning("Catalog invalidation failed")


def shared_payload(key, load):
    def generation():
        current = cache.get(prefix + "version")
        if current is None:
            cache.set(prefix + "version", uuid4().hex, nx=True)
            current = cache.get(prefix + "version")
        return current

    version = attempt(generation)
    if not version:
        return load()
    address = prefix + version.decode() + ":" + sha256(key.encode()).hexdigest()
    payload = attempt(lambda: cache.get(address))
    if payload is None:
        payload = load()
        attempt(lambda: cache.set(address, payload, ex=15))
    return payload


accept_br = ContextVar("accept_br", default=False)


def allows_br(header):
    for token in header.lower().split(","):
        name, _, params = token.partition(";")
        if name.strip() == "br":
            if not params:
                return True
            try:
                return params.strip().startswith("q=") and 0 < float(params.strip()[2:]) <= 1
            except ValueError:
                return False
    return False


def public_response(payload):
    headers = {"Vary": "Accept-Encoding"}
    if brotli and accept_br.get() and len(payload) >= 1024:
        compressed = brotli.compress(payload, quality=4)
        if len(compressed) < len(payload):
            headers["Content-Encoding"] = "br"
            payload = compressed
    return Response(payload, headers=headers, media_type="application/json")


samples = defaultdict(lambda: deque(maxlen=100))
sample_lock = Lock()
tracer = None
if os.getenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"):
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor
    from opentelemetry.trace import SpanKind, StatusCode
    provider = TracerProvider()
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(timeout=3)))
    tracer = provider.get_tracer("socials.api")


async def observe(request, handler):
    request_id = uuid4().hex
    start = perf_counter()
    status = 500
    token = accept_br.set(allows_br(request.headers.get("accept-encoding", "")))
    with (tracer.start_as_current_span("HTTP", kind=SpanKind.SERVER, record_exception=False,
                                      set_status_on_exception=False) if tracer else nullcontext()) as span:
        try:
            response = await handler()
            status = response.status_code
            response.headers["X-Request-ID"] = request_id
            return response
        finally:
            accept_br.reset(token)
            route = getattr(request.scope.get("route"), "path", "unmatched")
            elapsed = round((perf_counter() - start) * 1000, 2)
            with sample_lock:
                window = samples[route]
                window.append(elapsed)
                p95 = sorted(window)[ceil(.95 * len(window)) - 1]
            record = dict(request_id=request_id, route=route, method=request.method,
                          status=status, ms=elapsed, p95_ms=p95)
            if span:
                span.update_name(request.method + " " + route)
                span.set_attributes(record)
                if status >= 500:
                    span.set_status(StatusCode.ERROR)
            logging.getLogger("uvicorn.error").info(json.dumps(record))
