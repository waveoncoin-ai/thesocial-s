"""Web Push delivery for order events, including when the site is closed."""

import asyncio
import json
import logging
import re
import time
from base64 import b64decode, urlsafe_b64encode
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, timedelta
from functools import lru_cache
from os import urandom
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from sqlalchemy import select, update
from starlette.concurrency import run_in_threadpool

from .config import VENDOR_ADMIN_PATH, settings
from .db import SessionLocal
from .models import OrderNotification, PushDelivery, PushSubscription, PushTest, User, UserSession, utcnow

LOGGER = logging.getLogger(__name__)
TTL = 3600
CURVE_ORDER = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
PUSH_PATHS = {
    "fcm.googleapis.com": re.compile(r"/fcm/send/[A-Za-z0-9_:-]+"),
    "web.push.apple.com": re.compile(r"/[A-Za-z0-9_~-]+"),
}


def encode(data: bytes) -> str:
    return urlsafe_b64encode(data).decode("ascii").rstrip("=")


def decode(value: str) -> bytes:
    return b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)


def push_origin(endpoint: str) -> str | None:
    if any(char.isspace() or ord(char) < 32 for char in endpoint):
        return None
    try:
        parts = urlsplit(endpoint)
        path = PUSH_PATHS.get(parts.netloc)
        if parts.scheme == "https" and path and path.fullmatch(parts.path) and not parts.query and not parts.fragment:
            return f"https://{parts.netloc}"
    except ValueError:
        pass
    return None


def receiver_keys(p256dh: str, auth: str) -> tuple[ec.EllipticCurvePublicKey, bytes]:
    point = decode(p256dh)
    secret = decode(auth)
    if len(point) != 65 or point[0] != 4 or len(secret) != 16:
        raise ValueError("Invalid Web Push subscription keys.")
    return ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), point), secret


def encrypt_payload(payload: bytes, receiver: ec.EllipticCurvePublicKey, auth: bytes) -> bytes:
    # RFC 8291 uses one aes128gcm record, with an ephemeral sender key for each message.
    sender = ec.generate_private_key(ec.SECP256R1())
    sender_point = sender.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    receiver_point = receiver.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    shared = sender.exchange(ec.ECDH(), receiver)
    key_info = b"WebPush: info\x00" + receiver_point + sender_point
    material = HKDF(hashes.SHA256(), 32, auth, key_info).derive(shared)
    salt = urandom(16)
    key = HKDF(hashes.SHA256(), 16, salt, b"Content-Encoding: aes128gcm\x00").derive(material)
    nonce = HKDF(hashes.SHA256(), 12, salt, b"Content-Encoding: nonce\x00").derive(material)
    ciphertext = AESGCM(key).encrypt(nonce, payload + b"\x02", None)
    return salt + (4096).to_bytes(4, "big") + bytes([len(sender_point)]) + sender_point + ciphertext


@lru_cache(maxsize=1)
def credentials() -> tuple[ec.EllipticCurvePrivateKey, str] | None:
    subject = settings.push_subject
    if not subject.startswith(("mailto:", "https://")):
        return None
    raw = settings.push_private_key
    try:
        private = decode(raw)
        if len(private) != 32:
            return None
        number = int.from_bytes(private, "big")
        if not 0 < number < CURVE_ORDER:
            return None
        return ec.derive_private_key(number, ec.SECP256R1()), subject
    except ValueError:
        return None


def public_key() -> str | None:
    config = credentials()
    if not config:
        return None
    return encode(config[0].public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def send_push(endpoint: str, notification_id: int, body: bytes = b"") -> int:
    config = credentials()
    origin = push_origin(endpoint)
    if not config or not origin:
        return 400
    key, subject = config
    claims = {"aud": origin, "exp": int(time.time()) + 8 * 3600, "sub": subject}
    header = encode(b'{"typ":"JWT","alg":"ES256"}')
    token = f"{header}.{encode(json.dumps(claims).encode())}"
    signature = key.sign(token.encode(), ec.ECDSA(hashes.SHA256()))
    r, s = utils.decode_dss_signature(signature)
    token += "." + encode(r.to_bytes(32, "big") + s.to_bytes(32, "big"))
    headers = {
        "Authorization": f"vapid t={token}, k={public_key()}", "TTL": str(TTL if notification_id else 60),
        "Urgency": "high", "Topic": f"order-{notification_id}",
    }
    if body:
        headers["Content-Encoding"] = "aes128gcm"
        headers["Content-Type"] = "application/octet-stream"
    request = Request(endpoint, data=body, headers=headers, method="POST")
    try:
        with build_opener(NoRedirect()).open(request, timeout=4) as response:
            return response.status
    except HTTPError as error:
        return error.code
    except (URLError, TimeoutError, OSError) as error:
        LOGGER.warning("Cannot reach %s (%s). Check the sender's internet access.", origin, type(error).__name__)
        return 503


def enqueue_push(db, notification: OrderNotification) -> None:
    if not credentials():
        return
    subscriptions = db.scalars(
        select(PushSubscription.id).join(UserSession, UserSession.token == PushSubscription.session_token)
        .where(UserSession.user_id == notification.recipient_id, UserSession.expires > utcnow(),
               PushSubscription.last_error.is_(None))
    )
    for subscription_id in subscriptions:
        db.add(PushDelivery(notification_id=notification.id, subscription_id=subscription_id))


def dispatch_tests() -> None:
    now = utcnow()
    with SessionLocal() as db:
        devices = db.scalars(select(PushTest.subscription_id).where(
            PushTest.status == "queued", PushTest.due_at <= now,
        ).limit(8)).all()
    for device in devices:
        with SessionLocal() as db:
            claimed = db.execute(update(PushTest).where(
                PushTest.subscription_id == device, PushTest.status == "queued", PushTest.due_at <= now,
            ).values(status="sending"))
            if not claimed.rowcount:
                continue
            test = db.get(PushTest, device)
            sub = db.get(PushSubscription, device)
            session = db.get(UserSession, sub.session_token) if sub else None
            user = db.get(User, session.user_id) if session else None
            if (not sub or not sub.p256dh or not sub.auth or not session or session.expires <= now
                    or not user or not user.active or user.role not in ("shop_admin", "customer")
                    or test.due_at < now - timedelta(seconds=60)):
                test.status = "expired"
                db.commit()
                continue
            data = {
                "kind": "test", "nonce": test.nonce,
                "href": VENDOR_ADMIN_PATH if user.role == "shop_admin" else "/orders",
            }
            db.commit()
        try:
            payload = encrypt_payload(json.dumps(data).encode(), *receiver_keys(sub.p256dh, sub.auth))
            status = send_push(sub.endpoint, 0, payload)
        except ValueError:
            status = 400
        LOGGER.info("Test alert: %s returned HTTP %s", push_origin(sub.endpoint), status)
        if 200 <= status < 300:
            result = "accepted"
        elif status in (404, 410):
            result = "expired"
        elif status >= 500 or status == 429:
            result = "unreachable"
        else:
            result = "rejected"
        with SessionLocal() as db:
            current = db.get(PushSubscription, device)
            if current and current.session_token == sub.session_token:
                if result in ("rejected", "expired"):
                    current.last_error = result
                elif result == "accepted":
                    current.last_error = None
            # A fast phone may have already confirmed the notification.
            db.execute(update(PushTest).where(
                PushTest.subscription_id == device, PushTest.nonce == test.nonce, PushTest.status == "sending",
            ).values(status=result))
            db.commit()


def dispatch_due() -> None:
    now = utcnow()
    with SessionLocal() as db:
        pending = db.execute(select(PushDelivery.notification_id, PushDelivery.subscription_id)
                             .where(PushDelivery.due_at <= now).order_by(PushDelivery.due_at).limit(8)).all()
    if pending:
        # One slow push gateway must not delay the other devices in the batch.
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda job: _dispatch_one(*job), pending))


def _dispatch_one(notice_id: int, subscription_id: str) -> None:
    now = utcnow()
    with SessionLocal() as db:
        job_key = (notice_id, subscription_id)
        claimed = db.execute(update(PushDelivery).where(
            PushDelivery.notification_id == notice_id, PushDelivery.subscription_id == subscription_id,
            PushDelivery.due_at <= now,
        ).values(due_at=now + timedelta(seconds=90), attempts=PushDelivery.attempts + 1))
        if not claimed.rowcount:
            return
        db.commit()
        job = db.get(PushDelivery, job_key)
        if not job:
            return
        notice = db.get(OrderNotification, notice_id)
        subscription = db.get(PushSubscription, subscription_id)
        session = db.get(UserSession, subscription.session_token) if subscription else None
        recipient = db.get(User, session.user_id) if session else None
        if (not notice or not subscription or not session or not recipient or not recipient.active or recipient.password_change_required
                or subscription.last_error or recipient.id != notice.recipient_id or session.expires <= now
                or notice.created_at + timedelta(seconds=TTL) <= now
                or (notice.kind == "new_order" and (recipient.role != "shop_admin" or recipient.shop_id != notice.shop_id))
                or (notice.kind != "new_order" and recipient.role != "customer")):
            db.delete(job)
            db.commit()
            return
        endpoint = subscription.endpoint
        token = subscription.session_token
        keys = (subscription.p256dh, subscription.auth)
        href = VENDOR_ADMIN_PATH if notice.kind == "new_order" else notice.href
        payload = json.dumps({"id": notice.id, "kind": notice.kind, "href": href,
                              "createdAt": int(notice.created_at.replace(tzinfo=UTC).timestamp() * 1000)},
                             separators=(",", ":")).encode()
    try:
        body = encrypt_payload(payload, *receiver_keys(*keys)) if keys[0] and keys[1] else b""
        status = send_push(endpoint, notice_id, body)
    except ValueError:
        # A corrupt registration must not block the next device for 90 seconds.
        status = 400
    LOGGER.info("Order alert: %s returned HTTP %s", push_origin(endpoint), status)
    with SessionLocal() as db:
        job = db.get(PushDelivery, job_key)
        if not job:
            return
        if status in {429, 503} or status >= 500:
            job.due_at = utcnow() + timedelta(seconds=min(120, 2 ** min(job.attempts, 7)))
        else:
            subscription = db.get(PushSubscription, subscription_id)
            if subscription and subscription.session_token == token:
                if status in {404, 410}:
                    subscription.last_error = "expired"
                elif not 200 <= status < 300:
                    subscription.last_error = "rejected"
                else:
                    subscription.last_error = None
            if not 200 <= status < 300:
                LOGGER.warning("Push service rejected a delivery with HTTP %s; device reconnect required", status)
            db.delete(job)
        db.commit()

_wake: asyncio.Event | None = None


def wake_push_worker() -> None:
    # Called after an order transaction commits. Separate worker processes still
    # poll the durable queue, including after a redeploy or process restart.
    if _wake is not None:
        _wake.set()


async def push_worker() -> None:
    global _wake
    wake = _wake = asyncio.Event()
    try:
        while True:
            wake.clear()
            try:
                await asyncio.gather(run_in_threadpool(dispatch_due), run_in_threadpool(dispatch_tests))
            except Exception:
                LOGGER.exception("Notification delivery processing failed")
            try:
                await asyncio.wait_for(wake.wait(), timeout=2)
            except asyncio.TimeoutError:
                pass
    finally:
        if _wake is wake:
            _wake = None


if __name__ == "__main__":
    key = ec.generate_private_key(ec.SECP256R1())
    print("PUSH_VAPID_PRIVATE_KEY=" + encode(key.private_numbers().private_value.to_bytes(32, "big")))
