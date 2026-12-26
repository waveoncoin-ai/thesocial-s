import hmac
import re
import secrets
from datetime import UTC, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, Field, SecretStr, StringConstraints, field_validator, model_validator
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .commerce import (
    add_line,
    cart_for,
    craving_json,
    offer_json,
    order_json,
    customer_orders_json,
    product_json,
    quote,
    shop_json,
)
from .catalog_cache import cached_photo, catalog_response, store_catalog_entry
from .config import settings
from .db import SessionLocal, database
from .email_delivery import EmailDeliveryError, send_login_code
from .legal import LEGAL_VERSION, LegalAcceptanceInput, record_legal_acceptance, require_legal_acceptance
from .models import (
    Branding,
    Craving,
    EmailOtp,
    Offer,
    Order,
    Product,
    SecurityEvent,
    Shop,
    ShopOrder,
    User,
    UserSession,
    utcnow,
)
from .notifications import notify_vendor
from .security import (
    SESSION,
    actor,
    digest,
    limit,
    needs_password_rehash,
    new_password_hash,
    password_hash,
    session_digest,
    sign_in,
    super_env_marker,
    super_password_hash,
    valid_password,
)
from .themes import current, present
from .upi import payment_pending, payment_qr, payment_uri

api = APIRouter(prefix="/api/v1")
DB = Annotated[Session, Depends(database)]
Email = Annotated[str, StringConstraints(
    strip_whitespace=True,
    to_lower=True,
    max_length=180,
    pattern=r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$",
)]
CustomerName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
StatusRole = Literal["super_admin", "shop_admin", "customer"]
StaffRole = Literal["shop_admin", "super_admin"]
TIMING_HASH = "$argon2id$v=19$m=19456,t=2,p=1$omuzhQOJ2s/TzC/MmLONRQ$PTryuYNbmi49sIdiEIWLkniC9eOyVbnQ7PNk4fMcd4c"


def normalize_indian_phone(value: str) -> str:
    cleaned = re.sub(r"[\s\-()]+", "", value.strip())
    if cleaned.startswith("+91"):
        digits = cleaned[3:]
    elif len(cleaned) == 12 and cleaned.startswith("91"):
        digits = cleaned[2:]
    else:
        digits = cleaned
    if not re.fullmatch(r"[0-9]{10}", digits):
        raise ValueError("Enter a valid 10-digit mobile number.")
    return f"+91{digits}"


class EmailInput(LegalAcceptanceInput):
    email: Email
    name: CustomerName | None = None
    phone: str | None = None

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return normalize_indian_phone(value)


class EmailOtpInput(EmailInput):
    code: str = Field(pattern=r"^[0-9]{6}$")


class LoginInput(BaseModel):
    email: str = Field(min_length=3, max_length=180)
    password: str = Field(min_length=1, max_length=128)
    expected_role: StaffRole | None = None


class PasswordChange(BaseModel):
    current_password: SecretStr
    new_password: SecretStr
    confirm_password: SecretStr | None = None


class AddInput(BaseModel):
    product_id: str = Field(max_length=60)
    quantity: int = Field(default=1, ge=1, le=20)
    options: list[str] = Field(default_factory=list, max_length=10)
    note: str = Field(default="", max_length=200)


class QuantityInput(BaseModel):
    quantity: int | None = Field(default=None, ge=0, le=20)
    delta: int | None = Field(default=None, ge=-20, le=20)

    @model_validator(mode="after")
    def one_quantity_change(self):
        if (self.quantity is None) == (self.delta is None) or self.delta == 0:
            raise ValueError("Provide either quantity or a non-zero delta.")
        return self


class OrderInput(BaseModel):
    key: str = Field(pattern=r"^[a-zA-Z0-9-]{12,64}$")
    expected_total: int = Field(ge=0)


class CheckoutInput(OrderInput):
    shop_id: str | None = Field(default=None, min_length=1, max_length=48)
    method: Literal["upi", "cash"] = "upi"


class ShopCheckoutInput(OrderInput):
    method: Literal["upi", "cash"] = "upi"


def auth_json(user: User) -> dict:
    return {
        "id": user.id,
        "role": user.role,
        "name": user.name,
        "email": user.email,
        "phone": user.phone,
        "shop_id": user.shop_id,
        "password_change_required": user.password_change_required,
        "legal_version": user.legal_version,
        "legal_accepted_at": user.legal_accepted_at.isoformat() + "Z" if user.legal_accepted_at else None,
    }


@api.get("/health")
def health(db: DB):
    db.execute(select(1))
    return {"status": "ok"}


@api.get("/storefront")
def storefront(db: DB):
    return catalog_response(
        "storefront",
        lambda: storefront_data(db),
        ttl=300,
        soft_ttl=15,
        refresh=_refresh_storefront,
    )


def _refresh_storefront() -> dict:
    with SessionLocal() as bg_db:
        return storefront_data(bg_db)


def storefront_data(db: DB):
    branding = db.get(Branding, 1)
    if not branding:
        raise HTTPException(503, "The storefront is being set up.")
    theme = current(db, branding)
    shops = db.scalars(select(Shop).where(Shop.active.is_(True), Shop.removed.is_(False)).order_by(Shop.stall)).all()
    offers = db.scalars(
        select(Offer)
        .join(Shop)
        .where(Offer.active.is_(True), Offer.removed.is_(False), Shop.active.is_(True), Shop.removed.is_(False))
        .order_by(Shop.stall)
    ).all()
    cravings = db.scalars(
        select(Craving)
        .where(Craving.active.is_(True))
        .order_by(Craving.sort_order, Craving.created_at)
    ).all()
    return {
        "branding": {
            "name": branding.name,
            "tagline": branding.tagline,
            "headline": branding.headline,
            "intro": branding.intro,
            "shop_label": branding.shop_label,
        },
        "theme": present(theme),
        "shops": [shop_json(shop) for shop in shops],
        "offers": [offer_json(offer) for offer in offers],
        "cravings": [craving_json(craving) for craving in cravings],
    }


@api.get("/shops")
def list_directory(db: DB):
    return catalog_response(
        "directory",
        lambda: directory_data(db),
        ttl=300,
        soft_ttl=30,
        refresh=_refresh_directory,
    )


def _refresh_directory() -> dict:
    with SessionLocal() as bg_db:
        return directory_data(bg_db)


def directory_data(db: DB):
    shops = db.scalars(
        select(Shop).where(Shop.active.is_(True), Shop.removed.is_(False)).order_by(Shop.stall)
    ).all()
    if not shops:
        return {"shops": [], "menus": {}}
    shop_ids = [shop.id for shop in shops]
    products_by_shop: dict[str, list[dict]] = {shop.id: [] for shop in shops}
    for product in db.scalars(
        select(Product)
        .where(Product.shop_id.in_(shop_ids), Product.removed.is_(False))
        .order_by(Product.id)
    ):
        products_by_shop[product.shop_id].append(product_json(product))
    offers_by_shop: dict[str, list[dict]] = {shop.id: [] for shop in shops}
    for offer in db.scalars(
        select(Offer)
        .where(Offer.shop_id.in_(shop_ids), Offer.active.is_(True), Offer.removed.is_(False))
    ):
        offers_by_shop[offer.shop_id].append(offer_json(offer))
    menus = {
        shop.id: {
            "shop": shop_json(shop),
            "products": products_by_shop[shop.id],
            "offers": offers_by_shop[shop.id],
        }
        for shop in shops
    }
    for shop_id, menu in menus.items():
        store_catalog_entry(f"shop:{shop_id}", menu, ttl=300, soft_ttl=30)
    return {
        "shops": [menus[shop.id]["shop"] for shop in shops],
        "menus": menus,
    }


@api.get("/shops/{shop_id}")
def get_shop(shop_id: str, db: DB):
    return catalog_response(
        f"shop:{shop_id}",
        lambda: shop_data(db, shop_id),
        ttl=300,
        soft_ttl=30,
        refresh=lambda: _refresh_shop(shop_id),
    )


def _refresh_shop(shop_id: str) -> dict:
    with SessionLocal() as bg_db:
        return shop_data(bg_db, shop_id)


def shop_data(db: DB, shop_id: str):
    shop = db.get(Shop, shop_id)
    if not shop or not shop.active or shop.removed:
        raise HTTPException(404, "This shop is unavailable.")
    products = db.scalars(
        select(Product)
        .where(Product.shop_id == shop_id, Product.removed.is_(False))
        .order_by(Product.id)
    ).all()
    offers = db.scalars(
        select(Offer).where(Offer.shop_id == shop_id, Offer.active.is_(True), Offer.removed.is_(False))
    ).all()
    return {
        "shop": shop_json(shop),
        "products": [product_json(p) for p in products],
        "offers": [offer_json(o) for o in offers],
    }


@api.get("/shops/{shop_id}/photo/{version}")
def shop_photo(shop_id: str, version: str, db: DB):
    response = cached_photo(
        f"photo:shop:{shop_id}:{version}",
        lambda: db.scalar(
            select(Shop.photo_data).where(
                Shop.id == shop_id, Shop.photo_version == version, Shop.active.is_(True), Shop.removed.is_(False)
            )
        ),
        media_type="image/webp",
        cache_control="public, max-age=31536000, immutable",
    )
    if response is None:
        raise HTTPException(404, "Photo not found.")
    return response


@api.get("/products/{product_id}/photo/{version}")
def product_photo(product_id: str, version: str, db: DB):
    response = cached_photo(
        f"photo:product:{product_id}:{version}",
        lambda: db.scalar(
            select(Product.photo_data)
            .join(Shop)
            .where(
                Product.id == product_id,
                Product.photo_version == version,
                Product.removed.is_(False),
                Shop.active.is_(True),
                Shop.removed.is_(False),
            )
        ),
        media_type="image/webp",
        cache_control="public, max-age=31536000, immutable",
    )
    if response is None:
        raise HTTPException(404, "Photo not found.")
    return response


@api.get("/cravings/{craving_id}/photo/{version}")
def get_craving_photo(craving_id: str, version: str, db: DB):
    response = cached_photo(
        f"photo:craving:{craving_id}:{version}",
        lambda: db.scalar(
            select(Craving.photo_data).where(
                Craving.id == craving_id,
                Craving.photo_version == version,
            )
        ),
        media_type="image/png",
        cache_control="public, max-age=31536000, immutable",
    )
    if response is None:
        raise HTTPException(404, "Photo not found.")
    return response


@api.get("/search")
def search(db: DB, q: str = "", category: str = "", veg: bool = False):
    needle = q.strip().casefold()[:80]
    cat_key = category.strip().casefold()[:80]
    return catalog_response(
        f"search:{needle}:{cat_key}",
        lambda: search_data(db, needle, cat_key),
    )


def search_data(db: DB, needle: str, category: str):
    needles = [needle] if needle else []
    if len(needle) > 3 and needle.endswith("s"):
        needles.append(needle[:-1])
    products = db.scalars(
        select(Product)
        .join(Shop)
        .where(Shop.active.is_(True), Shop.removed.is_(False), Product.available.is_(True), Product.removed.is_(False))
        .order_by(Product.name)
    ).all()
    shops = db.scalars(select(Shop).where(Shop.active.is_(True), Shop.removed.is_(False)).order_by(Shop.stall)).all()
    shop_map = {
        shop.id: shop
        for shop in shops
        if not category or category == shop.cuisine.casefold()
    }
    matches = [
        p
        for p in products
        if p.shop_id in shop_map
        and (
            not needles
            or any(
                term in f"{p.name} {p.description} {p.category} {shop_map[p.shop_id].name} {shop_map[p.shop_id].cuisine}".casefold()
                for term in needles
            )
        )
    ]
    product_shops = {p.shop_id for p in matches}
    found = [
        shop
        for shop in shop_map.values()
        if (
            not needles
            or any(term in f"{shop.name} {shop.cuisine}".casefold() for term in needles)
            or shop.id in product_shops
        )
    ]
    return {
        "shops": [shop_json(shop) for shop in found],
        "products": [product_json(p) for p in matches[:60]],
    }


@api.get("/auth/me")
def me(request: Request, db: DB, include_orders: bool = False):
    user = actor(db, request, allow_password_change=True)
    data = auth_json(user)
    # A direct Orders load can bootstrap identity and its private history in
    # one HTTP request. Staff accounts never receive customer order history.
    if include_orders and user.role == "customer" and not user.password_change_required:
        data["orders"] = customer_orders_json(db, user.id)
    return data


def require_deliverable_email(email: str) -> None:
    if email.endswith(".test"):
        raise HTTPException(422, "Enter an email address that can receive your sign-in code.")


@api.post("/auth/email-code")
def request_email_code(body: EmailInput, request: Request, db: DB):
    require_legal_acceptance(body)
    require_deliverable_email(body.email)
    limit(db, f"email-code-ip:{request.client.host}", 60, 15, commit=False)
    try:
        limit(db, f"email-code-address:{body.email}", 5, 15)
    except HTTPException:
        db.commit()  # Count the IP attempt even if the address budget is exhausted.
        raise
    now = utcnow()
    email_key = digest(f"email-code-address:{body.email}")
    code = f"{secrets.randbelow(1_000_000):06}"
    attributes = {
        "digest": digest(f"delivered-email-code:{body.email}:{code}"),
        "expires": now + timedelta(minutes=5),
        "resend_at": now + timedelta(seconds=30),
        "attempts": 0,
    }
    reservation = (
        insert(EmailOtp)
        .values(email_key=email_key, **attributes)
        .on_conflict_do_update(
            index_elements=[EmailOtp.email_key],
            set_=attributes,
            where=EmailOtp.resend_at <= now,
        )
        .returning(EmailOtp.email_key)
    )
    if db.scalar(reservation) is None:
        raise HTTPException(429, "Wait 30 seconds before requesting another code.")
    try:
        send_login_code(body.email, code)
    except EmailDeliveryError:
        db.rollback()
        raise HTTPException(503, "Email delivery is temporarily unavailable.") from None
    db.commit()
    return {"expires_in": 300}


@api.post("/auth/email-code/verify")
def verify_email_code(body: EmailOtpInput, request: Request, response: Response, db: DB):
    require_legal_acceptance(body)
    require_deliverable_email(body.email)
    limit(db, f"email-code-verify-ip:{request.client.host}", 120, 15)
    key = digest(f"email-code-address:{body.email}")
    record = db.get(EmailOtp, key, with_for_update=True)
    if not record or record.expires <= utcnow() or record.attempts >= 5:
        raise HTTPException(401, "Request a fresh code to continue.")
    if not hmac.compare_digest(record.digest, digest(f"delivered-email-code:{body.email}:{body.code}")):
        record.attempts += 1
        db.commit()
        raise HTTPException(401, "That verification code is incorrect.")

    account = select(User).where(User.email == body.email).with_for_update()
    user = db.scalar(account)
    if user is None:
        db.execute(
            insert(User)
            .values(role="customer", email=body.email, name=body.name, phone=body.phone)
            .on_conflict_do_nothing(index_elements=[User.email])
        )
        user = db.scalar(account)
    db.delete(record)
    if user is None or user.role != "customer" or not user.active:
        db.commit()
        raise HTTPException(403, "This email cannot be used for customer sign-in.")
    if body.name is not None:
        user.name = body.name
    if body.phone is not None:
        user.phone = body.phone
    record_legal_acceptance(db, user)
    sign_in(db, request, response, user)
    return auth_json(user)


@api.post("/auth/legal-acceptance")
def accept_legal(body: LegalAcceptanceInput, request: Request, db: DB):
    require_legal_acceptance(body)
    customer = actor(db, request, {"customer"})
    user = db.scalar(select(User).where(User.id == customer.id).with_for_update().execution_options(populate_existing=True))
    if user is None or not user.active or user.role != "customer":
        raise HTTPException(403, "This account cannot perform that action.")
    record_legal_acceptance(db, user)
    db.commit()
    return auth_json(user)


@api.post("/auth/admin")
def admin_login(body: LoginInput, request: Request, response: Response, db: DB):
    email = body.email.strip().casefold()
    limit(db, f"admin-ip:{request.client.host}", 15, 15)
    limit(db, f"admin-email:{email}", 8, 15)
    user = db.scalar(select(User).where(User.email == email).with_for_update())
    encrypted = user.password_hash if user and user.password_hash else TIMING_HASH
    if (
        not valid_password(body.password, encrypted)
        or not user
        or not user.active
        or user.role not in {"shop_admin", "super_admin"}
        or (body.expected_role is not None and user.role != body.expected_role)
    ):
        raise HTTPException(401, "Email or password is incorrect.")
    if needs_password_rehash(encrypted):
        user.password_hash = password_hash(body.password)
    sign_in(db, request, response, user)
    return auth_json(user)


def _change_staff_password(
    body: PasswordChange, request: Request, response: Response, db: Session, *, role: StaffRole
) -> dict:
    user = actor(db, request, {role}, allow_password_change=True)
    host = request.client.host if request.client else "unknown"
    if role == "super_admin":
        limit(db, f"super-password:{user.id}", 5, 15)
        limit(db, f"super-password-ip:{host}", 15, 15)
    else:
        limit(db, f"shop-password:{user.id}", 8, 15)
    current = body.current_password.get_secret_value()
    replacement = body.new_password.get_secret_value()
    if (
        body.confirm_password is not None
        and not hmac.compare_digest(replacement.encode(), body.confirm_password.get_secret_value().encode())
    ):
        raise HTTPException(422, "New passwords do not match.")
    session_token = session_digest(request.cookies[SESSION])
    if not 1 <= len(current) <= 128 or not user.password_hash or not valid_password(current, user.password_hash):
        raise HTTPException(400, "Current password is incorrect.")
    if hmac.compare_digest(current.encode(), replacement.encode()):
        raise HTTPException(422, "Choose a different password.")
    encrypted = (
        super_password_hash(replacement, email=user.email, current=current)
        if role == "super_admin"
        else new_password_hash(replacement)
    )
    signed_in = select(UserSession.token).where(
        UserSession.token == session_token, UserSession.user_id == user.id, UserSession.expires > utcnow()
    ).exists()
    changed = db.execute(update(User).where(
        User.id == user.id, User.role == role, User.active.is_(True), User.password_hash == user.password_hash, signed_in,
    ).values(password_hash=encrypted, password_change_required=False))
    if not changed.rowcount:
        raise HTTPException(409, "Your account changed. Sign in again before changing the password.")
    revoked = db.execute(delete(UserSession).where(UserSession.user_id == user.id, UserSession.token != session_token))
    if role == "super_admin":
        if (
            settings.super_email
            and settings.super_password
            and db.scalar(
                select(SecurityEvent.id)
                .where(SecurityEvent.actor_id == user.id, SecurityEvent.action == "super_env_synced")
                .limit(1)
            ) is None
        ):
            db.add(
                SecurityEvent(
                    actor_id=user.id,
                    action="super_env_synced",
                    resource_id=super_env_marker(settings.super_email, settings.super_password),
                )
            )
            db.flush()
        db.add(SecurityEvent(actor_id=user.id, action="super_password_changed", resource_id=user.id))
    else:
        db.add(SecurityEvent(actor_id=user.id, action="staff_password_changed", resource_id=user.id))
    sign_in(db, request, response, user)
    return {"ok": True, "revoked_other_sessions": int(revoked.rowcount or 0)}


@api.put("/auth/shop-password")
def change_shop_password(body: PasswordChange, request: Request, response: Response, db: DB):
    return _change_staff_password(body, request, response, db, role="shop_admin")


@api.put("/auth/super-password")
def change_super_password(body: PasswordChange, request: Request, response: Response, db: DB):
    return _change_staff_password(body, request, response, db, role="super_admin")


@api.get("/auth/super-security")
def super_security_status(request: Request, db: DB):
    user = actor(db, request, {"super_admin"}, allow_password_change=True)
    active_sessions = db.scalar(
        select(func.count()).select_from(UserSession).where(
            UserSession.user_id == user.id, UserSession.expires > utcnow()
        )
    )
    last_change = db.scalar(
        select(SecurityEvent)
        .where(SecurityEvent.actor_id == user.id, SecurityEvent.action == "super_password_changed")
        .order_by(SecurityEvent.id.desc())
        .limit(1)
    )
    events = db.scalars(
        select(SecurityEvent)
        .where(
            SecurityEvent.actor_id == user.id,
            SecurityEvent.action.in_(("super_password_changed", "super_sessions_revoked", "super_env_synced")),
        )
        .order_by(SecurityEvent.id.desc())
        .limit(8)
    ).all()
    return {
        "email": user.email,
        "active_sessions": int(active_sessions or 0),
        "last_password_change_at": last_change.created_at.replace(tzinfo=UTC).isoformat() if last_change else None,
        "recent_events": [
            {
                "id": event.id,
                "action": event.action,
                "created_at": event.created_at.replace(tzinfo=UTC).isoformat(),
            }
            for event in events
        ],
    }


@api.post("/auth/super-sessions/revoke-others")
def revoke_other_super_sessions(request: Request, response: Response, db: DB):
    user = actor(db, request, {"super_admin"})
    limit(db, f"super-revoke:{user.id}", 10, 15)
    session_token = session_digest(request.cookies[SESSION])
    revoked = db.execute(delete(UserSession).where(UserSession.user_id == user.id, UserSession.token != session_token))
    count = int(revoked.rowcount or 0)
    db.add(SecurityEvent(actor_id=user.id, action="super_sessions_revoked", resource_id=str(count)))
    sign_in(db, request, response, user)
    return {"ok": True, "revoked_other_sessions": count}


@api.post("/auth/logout")
def logout(request: Request, response: Response, db: DB):
    token = request.cookies.get(SESSION)
    record = db.get(UserSession, session_digest(token)) if token else None
    if record:
        db.delete(record)
        db.commit()
    response.delete_cookie(SESSION, path="/", secure=True, httponly=True)
    return {"ok": True}


@api.get("/cart")
def get_cart(request: Request, response: Response, db: DB):
    return quote(db, cart_for(db, request, response))


@api.post("/cart/items")
def add_item(body: AddInput, request: Request, response: Response, db: DB):
    cart = cart_for(db, request, response, create=True)
    add_line(db, cart, body.product_id, body.quantity, body.options, body.note.strip())
    db.commit()
    return quote(db, cart)


@api.patch("/cart/items/{line_id}")
def update_item(line_id: str, body: QuantityInput, request: Request, response: Response, db: DB):
    # Serialize updates with additions and checkout using the same cart row lock.
    cart = cart_for(db, request, response, lock=True)
    item = next((line for line in cart.items if line["id"] == line_id), None) if cart else None
    if not item:
        raise HTTPException(404, "This item is no longer in your cart.")
    quantity = body.quantity if body.quantity is not None else max(0, item["quantity"] + body.delta)
    if quantity > item["quantity"]:
        # Legacy absolute quantity increases must also validate live stock and options.
        add_line(
            db,
            cart,
            item["product_id"],
            quantity - item["quantity"],
            item["options"],
            item["note"],
            move_to_top=False,
        )
    else:
        cart.items = [
            line | {"quantity": quantity} if line["id"] == line_id else line
            for line in cart.items
            if line["id"] != line_id or quantity
        ]
    db.commit()
    return quote(db, cart)


@api.post("/checkout/upi", status_code=201)
def upi_checkout(body: CheckoutInput, request: Request, response: Response, db: DB):
    return place_order(body, request, response, db, shop_id=body.shop_id)


@api.post("/checkout/shops/{shop_id}", status_code=201)
def shop_checkout(
    shop_id: Annotated[str, Path(min_length=1, max_length=48)],
    body: ShopCheckoutInput,
    request: Request,
    response: Response,
    db: DB,
):
    return place_order(body, request, response, db, shop_id=shop_id)


def place_order(
    body: OrderInput, request: Request, response: Response, db: DB, *, shop_id: str | None
):
    user = actor(db, request, {"customer"})
    payment_method = getattr(body, "method", "upi")
    key = digest(
        f"shop-checkout:{payment_method}:{shop_id}:{body.key}"
        if shop_id is not None
        else f"{payment_method}-checkout:{body.key}"
    )
    identity = (Order.user_id == user.id, Order.checkout_key == key)
    # Lock the existing cart before checking idempotency once. Waiting retries
    # then see the committed order without another sequential database read.
    cart = cart_for(db, request, response, lock=True)
    existing = db.scalar(select(Order).where(*identity))
    if existing:
        return order_json(db, existing, payment_links=True)
    if user.legal_version != LEGAL_VERSION or user.legal_accepted_at is None:
        raise HTTPException(428, "Accept the current Terms and Conditions and Privacy Policy before placing an order.")
    if cart is None:
        raise HTTPException(409, "This cart is empty.")
    totals = quote(db, cart, shop_id=shop_id)
    if len(totals["groups"]) > 1:
        raise HTTPException(409, "Choose a shop cart to check out.")
    if not totals["count"]:
        raise HTTPException(409, "This cart is empty.")
    if not totals["ready"]:
        raise HTTPException(409, "Review availability in your cart before checking out.")
    if totals["total"] != body.expected_total:
        raise HTTPException(409, "Your cart total changed. Review the updated total before paying.")
    group = totals["groups"][0]
    shop = db.get(Shop, group["shop"]["id"])
    upi_id, upi_mcc = None, None
    if group["total"] > 0 and payment_method == "upi":
        if not shop.upi_id:
            raise HTTPException(409, f"UPI is not set up for {shop.name}.")
        upi_id, upi_mcc = shop.upi_id, shop.upi_mcc
    order = Order(
        user_id=user.id,
        customer_name=user.name,
        customer_phone=user.phone,
        checkout_key=key,
        subtotal=totals["subtotal"],
        discount=totals["discount"],
        total=totals["total"],
    )
    try:
        db.add(order)
        db.flush()
        ticket = ShopOrder(
            order_id=order.id,
            shop_id=shop.id,
            shop_name=shop.name,
            stall=shop.stall,
            items=group["items"],
            subtotal=group["subtotal"],
            discount=group["discount"],
            upi_id=upi_id,
            upi_mcc=upi_mcc,
        )
        db.add(ticket)
        db.flush()
        notify_vendor(db, ticket, order.order_number)
        purchased = {line["id"] for line in group["items"]}
        cart.items = [line for line in cart.items if line["id"] not in purchased]
        db.commit()
        request.state.realtime_change = {"type": "order", "user_id": user.id, "shop_id": shop.id}
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(Order).where(*identity))
        if existing:
            return order_json(db, existing, payment_links=True)
        raise
    # The committed ticket is already loaded; don't query Supabase again.
    return order_json(db, order, payment_links=True, children=[ticket])


@api.get("/orders")
def orders(request: Request, db: DB, before: Annotated[str | None, Query(min_length=1, max_length=32)] = None,
           size: Annotated[int, Query(ge=1, le=50)] = 50):
    user = actor(db, request, {"customer"})
    return customer_orders_json(db, user.id, before=before, size=size)


@api.get("/orders/{order_id}")
def order_detail(order_id: str, request: Request, db: DB):
    user = actor(db, request, {"customer"})
    order = db.scalar(select(Order).where(Order.id == order_id, Order.user_id == user.id))
    if not order:
        raise HTTPException(404, "Order not found.")
    return order_json(db, order, payment_links=True)


@api.get("/orders/{order_id}/shops/{ticket_id}/upi-qr.png")
def upi_qr(order_id: str, ticket_id: str, request: Request, db: DB):
    user = actor(db, request, {"customer"})
    ticket = db.scalar(
        select(ShopOrder).join(Order).where(
            Order.user_id == user.id, Order.id == order_id, ShopOrder.id == ticket_id
        )
    )
    if not ticket or not payment_pending(ticket):
        raise HTTPException(404, "Payment QR is unavailable.")
    return Response(payment_qr(payment_uri(ticket)), media_type="image/png", headers={"Cache-Control": "no-store"})
