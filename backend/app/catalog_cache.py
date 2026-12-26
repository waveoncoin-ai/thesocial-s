from collections import OrderedDict
from collections.abc import Callable
from threading import Lock, Thread
from time import monotonic

from fastapi.encoders import jsonable_encoder
from starlette.responses import JSONResponse, Response

from . import preview_ops

CATALOG_TTL = 300.0
CATALOG_SOFT_TTL = 30.0
MAX_CATALOG_ENTRIES = 256
PHOTO_TTL = 600.0
MAX_PHOTO_BYTES = 12 * 1024 * 1024
_entries: OrderedDict[str, tuple[float, float, bytes]] = OrderedDict()
_photos: OrderedDict[str, tuple[float, bytes]] = OrderedDict()
_photo_bytes = 0
_lock = Lock()
_load_locks = tuple(Lock() for _ in range(16))
_refreshing: set[str] = set()
_generation = 0


def invalidate_catalog() -> None:
    global _generation, _photo_bytes
    with _lock:
        _entries.clear()
        _photos.clear()
        _photo_bytes = 0
        _generation += 1


def _read_catalog(key: str) -> tuple[bytes | None, bool]:
    now = monotonic()
    with _lock:
        entry = _entries.get(key)
        if entry is None:
            return None, False
        soft_expires, hard_expires, payload = entry
        if hard_expires <= now:
            del _entries[key]
            return None, False
        _entries.move_to_end(key)
        return payload, soft_expires <= now


def _store_catalog_bytes(key: str, payload: bytes, *, generation: int, hard_ttl: float, soft_ttl: float) -> None:
    now = monotonic()
    with _lock:
        if generation != _generation:
            return
        _entries[key] = (now + soft_ttl, now + hard_ttl, payload)
        _entries.move_to_end(key)
        if len(_entries) > MAX_CATALOG_ENTRIES:
            _entries.popitem(last=False)


def store_catalog_entry(
    key: str,
    data: dict,
    *,
    ttl: float = CATALOG_TTL,
    soft_ttl: float = CATALOG_SOFT_TTL,
    generation: int | None = None,
) -> None:
    hard_seconds = max(1.0, ttl)
    soft_seconds = min(hard_seconds, max(0.5, soft_ttl))
    with _lock:
        target_gen = _generation if generation is None else generation
        if target_gen != _generation:
            return
    payload = JSONResponse(jsonable_encoder(data)).body
    _store_catalog_bytes(key, payload, generation=target_gen, hard_ttl=hard_seconds, soft_ttl=soft_seconds)


def _background_refresh(key: str, refresh: Callable[[], dict], *, hard_ttl: float, soft_ttl: float) -> None:
    with _lock:
        if key in _refreshing:
            return
        _refreshing.add(key)
        generation = _generation
    try:
        data = refresh()
        payload = JSONResponse(jsonable_encoder(data)).body
        _store_catalog_bytes(key, payload, generation=generation, hard_ttl=hard_ttl, soft_ttl=soft_ttl)
    except Exception:
        pass
    finally:
        with _lock:
            _refreshing.discard(key)


def catalog_response(
    key: str,
    load: Callable[[], dict],
    *,
    ttl: float | None = None,
    soft_ttl: float | None = None,
    refresh: Callable[[], dict] | None = None,
) -> Response:
    if preview_ops.cache is not None:
        payload = preview_ops.shared_payload(key, lambda: JSONResponse(jsonable_encoder(load())).body)
        return preview_ops.public_response(payload)
    hard_seconds = CATALOG_TTL if ttl is None else max(1.0, ttl)
    soft_seconds = min(
        hard_seconds,
        CATALOG_SOFT_TTL if soft_ttl is None else max(0.5, soft_ttl),
    )
    payload, stale = _read_catalog(key)
    if payload is not None:
        if stale and refresh is not None:
            Thread(
                target=_background_refresh,
                args=(key, refresh),
                kwargs={"hard_ttl": hard_seconds, "soft_ttl": soft_seconds},
                daemon=True,
            ).start()
        return preview_ops.public_response(payload)

    with _load_locks[hash(key) % len(_load_locks)]:
        payload, _ = _read_catalog(key)
        if payload is None:
            with _lock:
                generation = _generation
            payload = JSONResponse(jsonable_encoder(load())).body
            _store_catalog_bytes(key, payload, generation=generation, hard_ttl=hard_seconds, soft_ttl=soft_seconds)
    return preview_ops.public_response(payload)


def _read_photo(key: str) -> bytes | None:
    global _photo_bytes
    with _lock:
        entry = _photos.get(key)
        if entry is None:
            return None
        expires, payload = entry
        if expires <= monotonic():
            del _photos[key]
            _photo_bytes = max(0, _photo_bytes - len(payload))
            return None
        _photos.move_to_end(key)
        return payload


def cached_photo(key: str, load: Callable[[], bytes | None], *, media_type: str, cache_control: str) -> Response | None:
    global _photo_bytes
    payload = _read_photo(key)
    if payload is None:
        with _load_locks[hash(key) % len(_load_locks)]:
            payload = _read_photo(key)
            if payload is None:
                with _lock:
                    generation = _generation
                payload = load()
                if payload is None:
                    return None
                if len(payload) <= MAX_PHOTO_BYTES // 4:
                    with _lock:
                        if generation == _generation:
                            old = _photos.pop(key, None)
                            if old is not None:
                                _photo_bytes = max(0, _photo_bytes - len(old[1]))
                            _photos[key] = (monotonic() + PHOTO_TTL, payload)
                            _photo_bytes += len(payload)
                            while _photo_bytes > MAX_PHOTO_BYTES and _photos:
                                _, (_, evicted) = _photos.popitem(last=False)
                                _photo_bytes = max(0, _photo_bytes - len(evicted))
    return Response(payload, media_type=media_type, headers={"Cache-Control": cache_control})
