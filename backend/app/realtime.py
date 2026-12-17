"""Live invalidations; all actual data is still read through authorized REST APIs."""

import asyncio
import hashlib
import hmac
import json
import logging
import re
import time
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass
from threading import Event, Lock
from uuid import uuid4

import psycopg
from fastapi import APIRouter, Request, WebSocket, WebSocketDisconnect
from sqlalchemy import select, text
from starlette.concurrency import run_in_threadpool

from .catalog_cache import invalidate_catalog
from .config import settings
from .db import SessionLocal, database_url, postgres_url, uses_supabase_transaction_pooler
from .models import User, UserSession, utcnow
from .security import SESSION, digest, session_digest

router = APIRouter(prefix="/api/v1/realtime")
logger = logging.getLogger(__name__)
CHANNEL = "socials_live_" + hashlib.sha256(settings.database_schema.encode()).hexdigest()[:24]
PROCESS = uuid4().hex
TICKET_TTL = 60
MAX_CONNECTIONS = 1000


@dataclass(frozen=True)
class Identity:
    user_id: str
    role: str
    shop_id: str | None


def identity_for(token: str) -> Identity | None:
    with SessionLocal() as db:
        row = db.execute(select(User.id, User.role, User.shop_id)
                         .join(UserSession, UserSession.user_id == User.id)
                         .where(UserSession.token == token, UserSession.expires > utcnow(),
                                User.active.is_(True), User.password_change_required.is_(False))).one_or_none()
        return Identity(*row) if row else None


@router.post("/ticket")
def issue_ticket(request: Request):
    # The secret session cookie stays on the frontend origin. The socket receives
    # only a short-lived, purpose-signed proof; never a cookie or database key.
    cookie = request.cookies.get(SESSION)
    if not cookie:
        return {"ticket": None}
    value = f"{session_digest(cookie)}.{int(time.time()) + TICKET_TTL}"
    return {"ticket": f"{value}.{digest('realtime:' + value)}"}


def verify_ticket(ticket: str) -> str | None:
    if not re.fullmatch(r"[a-f0-9]{64}\.[0-9]{1,12}\.[a-f0-9]{64}", ticket):
        return None
    token, expires, signature = ticket.split(".")
    if not int(time.time()) <= int(expires) <= int(time.time()) + TICKET_TTL:
        return None
    return token if hmac.compare_digest(signature, digest(f"realtime:{token}.{expires}")) else None


@dataclass(eq=False)
class Peer:
    loop: asyncio.AbstractEventLoop
    queue: asyncio.Queue[str]
    identity: Identity | None


_peers: set[Peer] = set()
_lock = Lock()


def event_for(event: dict, identity: Identity | None) -> str | None:
    kind = event.get("type")
    if kind in {"catalog", "resync"}:
        return kind
    if not identity:
        return None
    if kind == "order" and (
        identity.role == "super_admin"
        or identity.role == "shop_admin" and identity.shop_id and identity.shop_id == event.get("shop_id")
        or identity.role == "customer" and identity.user_id == event.get("user_id")
    ):
        return "order"
    if kind == "inbox" and identity.user_id == event.get("user_id"):
        return "inbox"
    return None


def _enqueue(peer: Peer, kind: str) -> None:
    if peer.queue.full():
        while not peer.queue.empty():
            peer.queue.get_nowait()
        kind = "resync"
    peer.queue.put_nowait(kind)


def broadcast(event: dict) -> None:
    with _lock:
        peers = tuple(_peers)
    for peer in peers:
        kind = event_for(event, peer.identity)
        if kind:
            with suppress(RuntimeError):
                peer.loop.call_soon_threadsafe(_enqueue, peer, kind)


async def _send(websocket: WebSocket, kind: str) -> None:
    await asyncio.wait_for(websocket.send_json({"type": kind}), timeout=5)


@router.websocket("/ws")
async def live_socket(websocket: WebSocket):
    if websocket.headers.get("origin") not in settings.allowed_origins:
        await websocket.close(code=1008)
        return
    # Bound the number of handshakes as well as established sockets.
    peer = Peer(asyncio.get_running_loop(), asyncio.Queue(maxsize=8), None)
    with _lock:
        admitted = len(_peers) < MAX_CONNECTIONS
        if admitted:
            _peers.add(peer)
    if not admitted:
        await websocket.close(code=1013)
        return
    receiver = outgoing = None
    try:
        await websocket.accept()
        raw = await asyncio.wait_for(websocket.receive_text(), timeout=8)
        if len(raw) > 512:
            await websocket.close(code=1008)
            return
        hello = json.loads(raw)
        if not isinstance(hello, dict) or "ticket" not in hello:
            await websocket.close(code=1008)
            return
        token = None
        ticket = hello["ticket"]
        if ticket is not None:
            token = verify_ticket(ticket) if isinstance(ticket, str) else None
            identity = await run_in_threadpool(identity_for, token) if token else None
            if identity is None:
                await websocket.close(code=4401)
                return
            peer.identity = identity
        await _send(websocket, "ready")
        receiver = asyncio.create_task(websocket.receive())
        outgoing = asyncio.create_task(peer.queue.get())
        last_ping = last_check = time.monotonic()
        while True:
            done, _ = await asyncio.wait({receiver, outgoing}, timeout=20, return_when=asyncio.FIRST_COMPLETED)
            if receiver in done:
                # This endpoint is receive-only after the authenticated greeting.
                if receiver.result()["type"] != "websocket.disconnect":
                    await websocket.close(code=1008)
                return
            if outgoing in done:
                await _send(websocket, outgoing.result())
                outgoing = asyncio.create_task(peer.queue.get())
            now = time.monotonic()
            if token and now - last_check >= 60:
                if await run_in_threadpool(identity_for, token) != peer.identity:
                    await websocket.close(code=4401)
                    return
                last_check = now
            if now - last_ping >= 20:
                await _send(websocket, "heartbeat")
                last_ping = now
    except (WebSocketDisconnect, asyncio.TimeoutError, OSError, ValueError, RuntimeError):
        with suppress(Exception):
            await websocket.close()
    finally:
        for task in (receiver, outgoing):
            if task:
                task.cancel()
                with suppress(asyncio.CancelledError, Exception):
                    await task
        with _lock:
            _peers.discard(peer)


def _relay_batch(events: list[dict]) -> None:
    # NOTIFY is transaction-safe on the application pooler. No table, extra
    # per-browser database connection, or Supabase public grants are required.
    with SessionLocal() as db:
        for event in events:
            db.execute(text("SELECT pg_notify(:channel, :payload)"), {
                "channel": CHANNEL, "payload": json.dumps({**event, "process": PROCESS}),
            })
        db.commit()


async def _relay_sender(queue: asyncio.Queue[dict]) -> None:
    while True:
        first = await queue.get()
        batch = [first]
        while not queue.empty() and len(batch) < 100:
            batch.append(queue.get_nowait())
        unique = list({json.dumps(event, sort_keys=True): event for event in batch}.values())
        try:
            await asyncio.to_thread(_relay_batch, unique)
        except Exception:
            logger.warning("Realtime database relay publish failed; local updates remain active.")


def _relay_listener(url, stopped: Event) -> None:
    dsn = url.set(drivername="postgresql").render_as_string(hide_password=False)
    while not stopped.is_set():
        try:
            with psycopg.connect(dsn, autocommit=True, connect_timeout=5) as connection:
                connection.execute(psycopg.sql.SQL("LISTEN {}").format(psycopg.sql.Identifier(CHANNEL)))
                invalidate_catalog()
                broadcast({"type": "resync"})
                while not stopped.is_set():
                    for note in connection.notifies(timeout=1):
                        event = json.loads(note.payload)
                        if not isinstance(event, dict) or event.get("process") == PROCESS:
                            continue
                        if event.get("type") in {"catalog", "resync"}:
                            invalidate_catalog()
                        broadcast(event)
        except Exception:
            logger.warning("Realtime database listener disconnected; reconnecting.")
            stopped.wait(5)


_relay_queues: dict[asyncio.AbstractEventLoop, asyncio.Queue[dict]] = {}


@asynccontextmanager
async def realtime_relay():
    # LISTEN requires a session-mode connection; never use the transaction pooler
    # for the persistent listener. Existing DIRECT_URL is the migration/session URL.
    url = postgres_url(settings.direct_database_url, "DIRECT_URL") if settings.direct_database_url else database_url
    if uses_supabase_transaction_pooler(url):
        logger.warning("Realtime cross-worker relay needs DIRECT_URL in session mode; local WebSockets remain active.")
        yield
        return
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[dict] = asyncio.Queue(maxsize=512)
    _relay_queues[loop] = queue
    stopped = Event()
    tasks = [asyncio.create_task(_relay_sender(queue)), asyncio.create_task(asyncio.to_thread(_relay_listener, url, stopped))]
    try:
        yield
    finally:
        _relay_queues.pop(loop, None)
        stopped.set()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


def emit(event: dict) -> None:
    """Call after commit, from the HTTP middleware's event loop."""
    broadcast(event)
    queue = _relay_queues.get(asyncio.get_running_loop())
    if queue is not None:
        if queue.full():
            while not queue.empty():
                queue.get_nowait()
            queue.put_nowait({"type": "resync"})
        else:
            queue.put_nowait(event)
