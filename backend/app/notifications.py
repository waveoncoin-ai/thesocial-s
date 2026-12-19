import asyncio
import hashlib
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from .config import VENDOR_ADMIN_PATH
from .db import SessionLocal, database
from .models import (
    Order, OrderNotification, PushDelivery, PushSubscription, PushTest, ShopOrder, User,
    UserSession, identifier, utcnow,
)
from .security import SESSION, actor, digest, limit, session_digest
from .upi import payment_pending
from .web_push import enqueue_push, public_key, push_origin, receiver_keys

router = APIRouter(prefix="/api/v1/notifications")
DB = Annotated[Session, Depends(database)]
RECIPIENTS = {"customer", "shop_admin"}
CUSTOMER_UPDATES = {
    "accepted": ("Order received", "{shop} received your order."),
    "ready": ("Your order is ready", "Pick up your order from {shop}, stand {stall}."),
    "completed": ("Your order has been collected", "Your order from {shop} is complete."),
}


class PushKeys(BaseModel):
    p256dh: str = Field(min_length=87, max_length=88)
    auth: str = Field(min_length=22, max_length=24)


class SubscriptionInput(BaseModel):
    endpoint: str = Field(min_length=1, max_length=2048)
    keys: PushKeys | None = None
    upgrade_only: bool = False
    previous_device: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")
    account: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")


def _publish(db: Session, ticket: ShopOrder, recipient_id: str, kind: str, title: str, message: str, href: str) -> None:
    notice = OrderNotification(
        recipient_id=recipient_id, shop_order_id=ticket.id, shop_id=ticket.shop_id,
        kind=kind, title=title, message=message, href=href,
    )
    db.add(notice)
    db.flush()
    enqueue_push(db, notice)


def notify_vendor(db: Session, ticket: ShopOrder, order_number: int) -> None:
    vendors = db.scalars(select(User.id).where(
        User.role == "shop_admin", User.active.is_(True), User.shop_id == ticket.shop_id
    )).all()
    reference = f"{order_number:03d}"
    message = f"Order #{reference} is awaiting UPI confirmation." if payment_pending(ticket) else f"Order #{reference} is in your order queue."
    for vendor_id in vendors:
        _publish(db, ticket, vendor_id, "new_order", "New order received", message, VENDOR_ADMIN_PATH)


def notify_customer(db: Session, ticket: ShopOrder) -> str | None:
    update_text = CUSTOMER_UPDATES.get(ticket.status)
    if not update_text:
        return None
    parent = db.execute(select(Order.user_id, Order.order_number).where(Order.id == ticket.order_id)).one_or_none()
    if parent:
        owner_id, number = parent
        title, message = update_text
        message = f"Order #{number:03d}: " + message.format(shop=ticket.shop_name, stall=ticket.stall)
        _publish(db, ticket, owner_id, ticket.status, title, message, f"/orders/{ticket.order_id}")
        return owner_id
    return None


def _scope(user: User):
    scope = OrderNotification.recipient_id == user.id
    if user.role == "shop_admin":
        return scope & (OrderNotification.shop_id == user.shop_id) & (OrderNotification.kind == "new_order")
    return scope & (OrderNotification.kind != "new_order")


def notification_json(notice: OrderNotification) -> dict:
    kind, title, message = notice.kind, notice.title, notice.message
    if kind == "preparing":
        kind = "accepted"
        title = CUSTOMER_UPDATES[kind][0]
        message = "The kitchen accepted your order."
    return {
        "id": notice.id, "kind": kind, "title": title, "message": message,
        "href": VENDOR_ADMIN_PATH if kind == "new_order" else notice.href,
        "created_at": notice.created_at.isoformat() + "Z", "read": notice.read_at is not None,
    }


@router.get("")
def inbox(request: Request, db: DB):
    user = actor(db, request, RECIPIENTS)
    scope = _scope(user)
    notices = db.scalars(select(OrderNotification).where(scope).order_by(OrderNotification.id.desc()).limit(50)).all()
    unread = db.scalar(select(func.count(OrderNotification.id)).where(scope, OrderNotification.read_at.is_(None)))
    token = session_digest(request.cookies[SESSION])
    subscription = db.scalar(select(PushSubscription).where(PushSubscription.session_token == token).limit(1))
    test = db.get(PushTest, subscription.id) if subscription else None
    result = test.status if test else None
    if test and test.due_at < utcnow() - timedelta(seconds=30):
        if result in ("queued", "sending"):
            result = "stalled"
        elif result == "accepted":
            result = "unconfirmed"
    return {
        "notifications": [notification_json(notice) for notice in notices],
        "unread": unread,
        "push_key": public_key(),
        "push_account": digest("push-account:" + user.id),
        "push_device": subscription.id if subscription else None,
        "push_test": result,
        "push_error": subscription.last_error if subscription else None,
        "subscribed": subscription is not None,
        "push_upgrade": subscription is not None and not (subscription.p256dh and subscription.auth),
    }


def _version(request: Request):
    token = request.cookies.get(SESSION, "")
    if not token:
        return None
    token_hash = session_digest(token)
    with SessionLocal() as db:
        notice_scope = and_(
            OrderNotification.recipient_id == User.id,
            or_(
                and_(
                    User.role == "shop_admin",
                    OrderNotification.shop_id == User.shop_id,
                    OrderNotification.kind == "new_order",
                ),
                and_(User.role == "customer", OrderNotification.kind != "new_order"),
            ),
        )
        return db.execute(
            select(
                func.count(OrderNotification.id),
                func.max(OrderNotification.id),
                func.count(OrderNotification.id).filter(OrderNotification.read_at.is_(None)),
            )
            .select_from(User)
            .join(UserSession, UserSession.user_id == User.id)
            .outerjoin(OrderNotification, notice_scope)
            .where(
                UserSession.token == token_hash,
                UserSession.expires > utcnow(),
                User.active.is_(True),
                User.password_change_required.is_(False),
                User.role.in_(RECIPIENTS),
            )
            .group_by(User.id)
        ).one_or_none()


@router.get("/stream")
def stream(request: Request):
    initial = _version(request)
    if initial is None:
        raise HTTPException(401, "Sign in to receive updates.")

    async def changes():
        last = initial
        yield "event: inbox\ndata: changed\n\n"
        while not await request.is_disconnected():
            await asyncio.sleep(2.5)
            current = await run_in_threadpool(_version, request)
            if current is None:
                return
            if current != last:
                last = current
                yield "event: inbox\ndata: changed\n\n"
            else:
                yield ": heartbeat\n\n"

    return StreamingResponse(changes(), media_type="text/event-stream", headers={
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
    })


@router.post("/read-all")
def read_all(request: Request, db: DB):
    user = actor(db, request, RECIPIENTS)
    scope = _scope(user)
    db.execute(update(OrderNotification).where(scope, OrderNotification.read_at.is_(None)).values(read_at=utcnow()))
    db.commit()
    request.state.realtime_change = {"type": "inbox", "user_id": user.id}
    return {"ok": True}


@router.post("/{notification_id}/read")
def read_one(notification_id: int, request: Request, db: DB):
    user = actor(db, request, RECIPIENTS)
    scope = _scope(user)
    written = db.execute(update(OrderNotification).where(OrderNotification.id == notification_id, scope)
                         .values(read_at=func.coalesce(OrderNotification.read_at, utcnow())))
    if not written.rowcount:
        raise HTTPException(404, "Notification not found.")
    db.commit()
    request.state.realtime_change = {"type": "inbox", "user_id": user.id}
    return {"ok": True}


@router.put("/subscription")
def subscribe(body: SubscriptionInput, request: Request, db: DB):
    user = actor(db, request, RECIPIENTS)
    if body.account and body.account != digest("push-account:" + user.id):
        raise HTTPException(409, "The signed-in account changed. Please refresh.")
    if not public_key():
        raise HTTPException(503, "Background alerts are unavailable on this server.")
    if not push_origin(body.endpoint):
        raise HTTPException(422, "This browser's background notifications are unsupported.")
    if body.keys:
        try:
            receiver_keys(body.keys.p256dh, body.keys.auth)
        except ValueError as error:
            raise HTTPException(422, "Reconnect this device's background notifications.") from error
    elif body.upgrade_only:
        raise HTTPException(422, "Notification keys are required.")
    token = session_digest(request.cookies[SESSION])
    subscription_id = hashlib.sha256(body.endpoint.encode()).hexdigest()

    def save():
        if body.previous_device:
            old = db.get(PushSubscription, body.previous_device, with_for_update=True)
            if not old or old.session_token != token or not body.keys:
                raise HTTPException(409, "Reconnect this device's background notifications.")
        subscription = db.get(PushSubscription, subscription_id, with_for_update=True)
        if body.previous_device and subscription and subscription.session_token != token:
            raise HTTPException(409, "Reconnect this device's background notifications.")
        if body.upgrade_only and (subscription is None or subscription.session_token != token):
            raise HTTPException(409, "Reconnect this device's background notifications.")
        if subscription is None:
            subscription = PushSubscription(id=subscription_id, session_token=token, endpoint=body.endpoint)
            db.add(subscription)
        elif subscription.session_token != token:
            db.execute(delete(PushDelivery).where(PushDelivery.subscription_id == subscription_id))
            db.execute(delete(PushTest).where(PushTest.subscription_id == subscription_id))
            subscription.session_token = token
        if body.keys:
            if not body.upgrade_only:
                # A new registration (even if a browser reused the endpoint)
                # must not inherit the previous registration's failed test.
                db.execute(delete(PushTest).where(PushTest.subscription_id == subscription_id))
            subscription.last_error = None
            subscription.p256dh = body.keys.p256dh
            subscription.auth = body.keys.auth
        db.execute(delete(PushSubscription).where(
            PushSubscription.session_token == token, PushSubscription.id != subscription_id,
        ))
        db.commit()

    try:
        save()
    except IntegrityError:
        db.rollback()
        save()
    return {"ok": True}


@router.delete("/subscription")
def unsubscribe(request: Request, db: DB):
    actor(db, request, RECIPIENTS)
    db.execute(delete(PushSubscription).where(PushSubscription.session_token == session_digest(request.cookies[SESSION])))
    db.commit()
    return {"ok": True}


@router.post("/test", status_code=202)
def schedule_test(request: Request, db: DB):
    user = actor(db, request, RECIPIENTS)
    if not public_key():
        raise HTTPException(503, "Web Push is not configured on this server.")
    limit(db, "push-test:" + user.id, 5, 1)
    token = session_digest(request.cookies[SESSION])
    subscription = db.scalar(select(PushSubscription).where(PushSubscription.session_token == token).with_for_update())
    if not subscription or subscription.last_error or not subscription.p256dh or not subscription.auth:
        raise HTTPException(409, "Enable browser alerts on this device first.")
    test = db.get(PushTest, subscription.id)
    if test and test.due_at > utcnow():
        raise HTTPException(409, "An alert is already scheduled. Switch apps now.")
    db.merge(PushTest(subscription_id=subscription.id, nonce=identifier(),
                      due_at=utcnow() + timedelta(seconds=10), status="queued"))
    db.commit()
    return {"ok": True}


@router.post("/test/received")
def received_test(body: dict[str, str], request: Request, db: DB):
    actor(db, request, RECIPIENTS)
    device = select(PushSubscription.id).where(PushSubscription.session_token == session_digest(request.cookies[SESSION]))
    written = db.execute(update(PushTest).where(
        PushTest.subscription_id.in_(device), PushTest.nonce == body.get("nonce"),
        PushTest.status.in_(("sending", "accepted", "unreachable")),
    ).values(status="received"))
    if not written.rowcount:
        raise HTTPException(404, "No matching test.")
    db.commit()
    return {"ok": True}
