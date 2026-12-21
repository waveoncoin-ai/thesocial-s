import re
from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, SecretStr, StringConstraints, field_validator
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from .analytics import Period, build_report
from .api import DB, StaffRole
from .cloudinary_storage import (
    cloudinary_enabled,
    delete_photo,
    extract_public_id,
    upload_photo,
)
from .commerce import (
    NEXT_STATUS,
    craving_json,
    offer_json,
    order_status,
    product_json,
    shop_json,
    shop_order_json,
    vegetarian_labels,
)
from .dish_photos import MAX_PHOTO_BASE64, craving_photo, dish_photo
from .models import (
    Branding,
    Craving,
    Offer,
    Order,
    OrderEvent,
    Product,
    SecurityEvent,
    Shop,
    ShopOrder,
    Theme,
    ThemeEvent,
    ThemeSchedule,
    User,
    UserSession,
    identifier,
    utcnow,
)
from .notifications import notify_customer
from .security import actor, limit, new_password_hash, password_hash, valid_password
from .themes import ThemeInput, current, present, validate_tokens
from .upi import payment_pending

admin = APIRouter(prefix="/api/v1/admin")
ADMINS = {"shop_admin", "super_admin"}
SHOP_ADMINS = {"shop_admin"}
SUPER = {"super_admin"}
INDIA = ZoneInfo("Asia/Kolkata")
BUSINESS_DAY_CUTOFF_HOURS = 3


def current_business_date(now: datetime | None = None) -> date:
    moment = (now or datetime.now(UTC)).astimezone(INDIA)
    return (moment - timedelta(hours=BUSINESS_DAY_CUTOFF_HOURS)).date()


class OrderStatus(BaseModel):
    status: Literal["accepted", "ready"]


class UpiConfirmation(BaseModel):
    bank_reference: Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[A-Za-z0-9]{6,40}$")] | None = None


class UpiSettings(BaseModel):
    upi_id: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*$")] | None
    upi_mcc: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9]{4}$")] | None = None
    current_password: SecretStr = Field(min_length=1, max_length=128)


DishName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
DishDescription = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=600)
]
DishCategory = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
DishPrice = Annotated[int, Field(strict=True, ge=0, le=1_000_000)]
DishPhoto = Annotated[str, Field(min_length=1, max_length=MAX_PHOTO_BASE64)]


class ProductInput(BaseModel):
    name: DishName
    description: DishDescription
    category: DishCategory
    price: DishPrice
    vegetarian: bool = True  # Compatibility with older clients; always vegetarian.
    available: bool = True
    photo_base64: DishPhoto | None = None
    request_id: Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")] | None = None


class ProductUpdate(BaseModel):
    name: DishName | None = None
    description: DishDescription | None = None
    category: DishCategory | None = None
    price: DishPrice | None = None
    vegetarian: bool | None = None
    available: bool | None = None
    photo_base64: DishPhoto | None = None


ShopName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
ShopCuisine = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
ShopStall = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20)]
ShopDescription = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1200)]


class ShopUpdate(BaseModel):
    name: ShopName | None = None
    cuisine: ShopCuisine | None = None
    stall: ShopStall | None = None
    description: ShopDescription | None = None
    active: bool | None = None
    accepting: bool | None = None
    photo_base64: DishPhoto | None = None


class ShopLoginInput(BaseModel):
    login_email: Annotated[str, StringConstraints(
        strip_whitespace=True, max_length=180, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$"
    )]
    initial_password: SecretStr


class ShopInput(ShopLoginInput):
    initial_password: SecretStr = Field(min_length=8, max_length=8)
    name: ShopName
    cuisine: ShopCuisine
    stall: ShopStall
    description: ShopDescription = ""
    active: bool = True
    accepting: bool = True
    photo_base64: DishPhoto | None = None

    @field_validator("initial_password")
    @classmethod
    def password_is_not_blank(cls, value: SecretStr) -> SecretStr:
        if not value.get_secret_value().strip():
            raise ValueError("The initial password cannot be blank.")
        return value


class ShopProfile(BaseModel):
    name: DishName
    cuisine: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    stall: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20)]
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1200)]
    photo_base64: DishPhoto | None = None


class OfferInput(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=600)]
    percent: int = Field(strict=True, ge=1, le=100)
    minimum: int = Field(strict=True, ge=0, le=2_147_483_647)
    active: bool = True


class OfferCreate(OfferInput):
    request_id: Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]


class BrandInput(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    tagline: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    headline: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    intro: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180)]
    shop_label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=14)]


class ScheduleInput(BaseModel):
    theme_id: str = Field(min_length=1, max_length=32)
    starts_at: datetime
    ends_at: datetime


CravingName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
CravingPhotoKey = Annotated[str, Field(min_length=1, max_length=48)]
CravingPrice = Annotated[int, Field(strict=True, ge=0, le=1_000_000)]


class CravingInput(BaseModel):
    name: CravingName
    min_price: CravingPrice | None = None
    sort_order: int = Field(default=0, ge=0, le=9999)
    photo: CravingPhotoKey = "pizza"
    photo_base64: DishPhoto | None = None
    active: bool = True


class CravingUpdate(BaseModel):
    name: CravingName | None = None
    min_price: CravingPrice | None = None
    sort_order: int | None = Field(default=None, ge=0, le=9999)
    photo: CravingPhotoKey | None = None
    photo_base64: DishPhoto | None = None
    active: bool | None = None


def visible(user, shop_id: str) -> bool:
    return user.role == "super_admin" or shop_id == user.shop_id


def order_customer_map(db: DB, order_ids: Sequence[str]) -> dict[str, tuple[str | None, str | None, int | None, date | None]]:
    if not order_ids:
        return {}
    rows = db.execute(
        select(Order.id, Order.customer_name, Order.customer_phone, User.name, User.phone,
               Order.order_number, Order.business_date)
        .join(User, Order.user_id == User.id)
        .where(Order.id.in_(order_ids))
    ).all()
    return {
        order_id: (order_name or user_name, order_phone or user_phone, number, business_date)
        for order_id, order_name, order_phone, user_name, user_phone, number, business_date in rows
    }


def audited_ticket_json(db: DB, ticket: ShopOrder) -> dict:
    name, phone, number, business_date = order_customer_map(db, [ticket.order_id]).get(ticket.order_id, (None, None, None, None))
    return shop_order_json(ticket, audit=True, customer_name=name, customer_phone=phone,
                           order_number=number, business_date=business_date)


def owned_shop(request: Request, db: DB, shop_id: str, *, lock: bool = False) -> Shop:
    user = actor(db, request, SHOP_ADMINS)
    if user.shop_id != shop_id:
        raise HTTPException(404, "Shop not found.")
    shop = db.get(Shop, shop_id, with_for_update=lock)
    if not shop or shop.removed:
        raise HTTPException(404, "Shop not found.")
    return shop


@admin.get("/dashboard")
def dashboard(request: Request, db: DB, expected_role: StaffRole | None = None):
    user = actor(db, request, {expected_role} if expected_role else ADMINS)
    shops = select(Shop).where(Shop.removed.is_(False))
    products = select(Product).join(Shop).where(Product.removed.is_(False), Shop.removed.is_(False))
    today_business_date = current_business_date()
    orders = (
        select(ShopOrder)
        .join(Order, ShopOrder.order_id == Order.id)
        .where(Order.business_date == today_business_date)
    )
    if user.role == "shop_admin":
        shops = shops.where(Shop.id == user.shop_id)
        products = products.where(Product.shop_id == user.shop_id)
        orders = orders.where(ShopOrder.shop_id == user.shop_id)
    result_orders = db.scalars(orders.order_by(ShopOrder.updated_at.desc()).limit(200)).all()
    shop_logins: dict[str, str] = {}
    if user.role == "super_admin":
        for shop_id, email in db.execute(
            select(User.shop_id, User.email).where(
                User.role == "shop_admin", User.active.is_(True),
                User.shop_id.is_not(None), User.email.is_not(None),
            ).order_by(User.email)
        ):
            shop_logins.setdefault(shop_id, email)
    shop_data = []
    for shop in db.scalars(shops.order_by(Shop.stall)):
        row = shop_json(shop)
        if user.role == "shop_admin":
            row.update(upi_id=shop.upi_id, upi_mcc=shop.upi_mcc)
        else:
            row["login_email"] = shop_logins.get(shop.id)
        shop_data.append(row)
    offers = []
    if user.role == "shop_admin":
        offers = [offer_json(row) | {"active": row.active} for row in db.scalars(
            select(Offer).where(Offer.shop_id == user.shop_id, Offer.removed.is_(False)).order_by(Offer.title, Offer.id)
        )]
    customers = order_customer_map(db, [row.order_id for row in result_orders])
    return {
        "shops": shop_data,
        "products": [product_json(row) for row in db.scalars(products.order_by(Product.name))],
        "orders": [
            shop_order_json(
                row,
                audit=True,
                customer_name=customers.get(row.order_id, (None, None, None, None))[0],
                customer_phone=customers.get(row.order_id, (None, None, None, None))[1],
                order_number=customers.get(row.order_id, (None, None, None, None))[2],
                business_date=customers.get(row.order_id, (None, None, None, None))[3],
            )
            for row in result_orders
        ],
        "offers": offers,
        "shop_logins_enabled": True,
        "shop_prep_time_removed": True,
    }


@admin.get("/analytics")
def analytics(request: Request, db: DB, period: Period = "30d", shop_id: str | None = None):
    user = actor(db, request, ADMINS)
    if user.role == "shop_admin":
        if not user.shop_id or (shop_id is not None and shop_id != user.shop_id):
            raise HTTPException(404, "Shop not found.")
        shop_id = user.shop_id
    query = select(Shop).where(Shop.removed.is_(False))
    if shop_id is not None:
        query = query.where(Shop.id == shop_id)
    shops = db.scalars(query).all()
    if shop_id is not None and not shops:
        raise HTTPException(404, "Shop not found.")
    return build_report(db, shops, period, datetime.now(UTC))


@admin.patch("/orders/{shop_order_id}")
def update_order(body: OrderStatus, shop_order_id: str, request: Request, db: DB):
    user = actor(db, request, ADMINS)
    child = db.get(ShopOrder, shop_order_id, with_for_update=True)
    if not child or not visible(user, child.shop_id):
        raise HTTPException(404, "Order not found.")
    if payment_pending(child):
        raise HTTPException(409, "Confirm the UPI payment before accepting this order.")
    previous = child.status
    status = order_status(previous)
    if status == body.status:
        return audited_ticket_json(db, child)
    if NEXT_STATUS.get(status) != body.status:
        raise HTTPException(409, "That order update is out of sequence.")
    changed = db.execute(update(ShopOrder).where(ShopOrder.id == child.id, ShopOrder.status == previous)
                         .values(status=body.status, updated_at=utcnow()))
    if not changed.rowcount:
        db.rollback()
        current = db.get(ShopOrder, shop_order_id)
        if current and order_status(current.status) == body.status:
            return audited_ticket_json(db, current)
        raise HTTPException(409, "That order update is out of sequence.")
    db.add(
        OrderEvent(
            shop_order_id=child.id,
            from_status=previous,
            to_status=body.status,
            actor_id=user.id,
        )
    )
    owner_id = notify_customer(db, child)
    db.commit()
    request.state.realtime_change = {"type": "order", "user_id": owner_id, "shop_id": child.shop_id}
    return audited_ticket_json(db, child)


@admin.post("/orders/{shop_order_id}/confirm-upi")
def confirm_upi_payment(shop_order_id: str, request: Request, db: DB, body: UpiConfirmation | None = None):
    user = actor(db, request, ADMINS)
    ticket = db.get(ShopOrder, shop_order_id, with_for_update=True)
    if not ticket or not visible(user, ticket.shop_id):
        raise HTTPException(404, "Order not found.")
    if not ticket.upi_id:
        raise HTTPException(409, "This order does not need a UPI payment.")
    # Staff must verify the payment in their merchant app before pressing this
    # button. Confirmation and acceptance are one atomic, row-locked action.
    bank_reference = body.bank_reference if body else None
    pending = payment_pending(ticket)
    if not pending and bank_reference is not None and ticket.upi_bank_reference != bank_reference:
        raise HTTPException(409, "This payment was already confirmed with a different bank reference.")
    if not pending and ticket.status != "received":
        return audited_ticket_json(db, ticket)

    now = utcnow()
    try:
        if pending:
            ticket.upi_bank_reference = bank_reference
            ticket.upi_confirmed_at = now
            ticket.upi_confirmed_by = user.id
            db.add(SecurityEvent(actor_id=user.id, action="upi_payment_confirmed", resource_id=ticket.id))
        ticket.updated_at = now
        if ticket.status == "received":
            ticket.status = "accepted"
            db.add(OrderEvent(shop_order_id=ticket.id, from_status="received", to_status="accepted", actor_id=user.id))
            owner_id = notify_customer(db, ticket)
        else:
            owner_id = db.scalar(select(Order.user_id).where(Order.id == ticket.order_id))
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(409, "That payment confirmation could not be saved. Check for a duplicate bank reference.") from error
    request.state.realtime_change = {"type": "order", "user_id": owner_id, "shop_id": ticket.shop_id}
    return audited_ticket_json(db, ticket)


def editable_product(db: DB, request: Request, product_id: str) -> Product:
    user = actor(db, request, ADMINS)
    product = db.get(Product, product_id, with_for_update=True)
    if not product or product.removed or not visible(user, product.shop_id):
        raise HTTPException(404, "Dish not found.")
    return product


def apply_entity_photo(
    target: Shop | Product | Craving,
    encoded: str | None,
    *,
    scope: str,
    decoder=dish_photo,
    ext: str = "webp",
    content_type: str = "image/webp",
) -> str | None:
    """Validate and persist a photo to Cloudinary (when configured) or Postgres fallback."""
    previous_url = target.photo_url
    if not encoded:
        target.photo_data = None
        target.photo_url = None
        target.photo_version = None
        return previous_url
    raw = decoder(encoded)
    if cloudinary_enabled():
        uploaded_url = upload_photo(
            raw,
            scope=scope,
            entity_id=target.id,
            filename=f"{target.id}.{ext}",
            content_type=content_type,
        )
        target.photo_url = uploaded_url
        target.photo_data = None
        target.photo_version = None
        if previous_url and extract_public_id(previous_url) != extract_public_id(uploaded_url):
            return previous_url
        return None
    target.photo_data = raw
    target.photo_url = None
    target.photo_version = identifier()
    return previous_url


def apply_product_fields(product: Product, body: ProductInput | ProductUpdate) -> str | None:
    if body.category and body.category.casefold() == "all":
        raise HTTPException(422, 'Choose a category name other than "All".')
    fields = body.model_dump(
        exclude={"vegetarian", "photo_base64", "request_id"}, exclude_none=True
    )
    for key, value in fields.items():
        setattr(product, key, value)
    product.dietary = vegetarian_labels(product.dietary)
    if "photo_base64" in body.model_fields_set:
        return apply_entity_photo(product, body.photo_base64, scope="products")
    return None


def saved_dish(db: DB, shop_id: str, request_id: str | None) -> Product | None:
    product = db.get(Product, request_id) if request_id else None
    if product and (product.shop_id != shop_id or product.removed):
        raise HTTPException(409, "This dish request has expired. Open Add dish again.")
    return product


@admin.post("/shops/{shop_id}/products", status_code=201)
def create_product(body: ProductInput, shop_id: str, request: Request, db: DB):
    user = actor(db, request, ADMINS)
    shop = db.get(Shop, shop_id)
    if not shop or shop.removed or not visible(user, shop_id):
        raise HTTPException(404, "Shop not found.")
    existing = saved_dish(db, shop_id, body.request_id)
    if existing:
        return product_json(existing)
    product = Product(
        id=body.request_id or identifier(), shop_id=shop.id, photo=shop.photo, dietary=["Vegetarian"]
    )
    stale_url = apply_product_fields(product, body)
    db.add(product)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = saved_dish(db, shop_id, body.request_id)
        if existing:
            return product_json(existing)
        raise
    delete_photo(stale_url)
    return product_json(product)


@admin.patch("/products/{product_id}")
def update_product(body: ProductUpdate, product_id: str, request: Request, db: DB):
    product = editable_product(db, request, product_id)
    stale_url = apply_product_fields(product, body)
    db.commit()
    delete_photo(stale_url)
    return product_json(product)


@admin.delete("/products/{product_id}")
def remove_product(product_id: str, request: Request, db: DB):
    product = editable_product(db, request, product_id)
    stale_url = product.photo_url
    # Keep the dish identity so carts can display and remove existing lines.
    product.removed = True
    product.available = False
    product.photo_data = None
    product.photo_url = None
    product.photo_version = None
    db.commit()
    delete_photo(stale_url)
    return {"ok": True}


def apply_shop_photo(shop: Shop, encoded: str | None) -> str | None:
    return apply_entity_photo(shop, encoded, scope="shops")


def next_shop_id(db: DB, base_id: str) -> str:
    existing = db.get(Shop, base_id)
    if existing and not existing.removed:
        raise HTTPException(409, "A shop with this name already exists.")
    if not existing:
        return base_id
    for index in range(2, 100):
        candidate = f"{base_id[:42]}-{index}"
        row = db.get(Shop, candidate)
        if row and not row.removed:
            continue
        if not row:
            return candidate
    return f"{base_id[:39]}-{identifier()[:8]}"


def require_super_admin(request: Request, db: DB) -> User:
    return actor(db, request, SUPER)


@admin.post("/shops", status_code=201)
def create_shop(body: ShopInput, db: DB, user: Annotated[User, Depends(require_super_admin)]):
    base_id = re.sub(r"[^a-z0-9]+", "-", body.name.casefold()).strip("-")[:48]
    if not base_id:
        raise HTTPException(422, "Enter a name containing a letter or number.")
    shop_id = next_shop_id(db, base_id)
    hashed_password = password_hash(body.initial_password.get_secret_value())
    login = shop_login(db, body.login_email, shop_id, hashed_password)
    login.password_change_required = True
    shop = Shop(id=shop_id, photo="curry", **body.model_dump(exclude={
        "photo_base64", "login_email", "initial_password",
    }))
    if body.photo_base64 is not None:
        apply_shop_photo(shop, body.photo_base64)
    db.add(shop)
    try:
        db.flush()
        db.add(login)
        db.add(SecurityEvent(actor_id=user.id, action="shop_created", resource_id=shop_id))
        db.commit()
    except IntegrityError as error:
        db.rollback()
        if db.scalar(select(User.id).where(User.email == login.email)):
            raise HTTPException(409, "That login email is already in use.") from error
        raise HTTPException(409, "A shop with this name already exists.") from error
    return shop_json(shop) | {"login_email": login.email}


def shop_login(db: DB, login_email: str, shop_id: str, hashed_password: str) -> User:
    email = login_email.casefold()
    if db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(409, "That login email is already in use.")
    return User(role="shop_admin", email=email, shop_id=shop_id, password_hash=hashed_password)


@admin.post("/shops/{shop_id}/login", status_code=201)
def create_existing_shop_login(body: ShopLoginInput, shop_id: str, db: DB, user: Annotated[User, Depends(require_super_admin)]):
    # Lock the shop before checking for an existing login.
    locked = db.execute(update(Shop).where(Shop.id == shop_id, Shop.removed.is_(False)).values(removed=False))
    if not locked.rowcount:
        raise HTTPException(404, "Shop not found.")
    existing = db.scalar(select(User.id).where(
        User.shop_id == shop_id, User.role == "shop_admin", User.active.is_(True), User.email.is_not(None),
    ).limit(1))
    if existing:
        raise HTTPException(409, "This shop already has a login.")
    hashed_password = new_password_hash(body.initial_password.get_secret_value())
    login = shop_login(db, body.login_email, shop_id, hashed_password)
    login.password_change_required = True
    db.add(login)
    db.add(SecurityEvent(actor_id=user.id, action="shop_login_provisioned", resource_id=shop_id))
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(409, "That login email is already in use.") from error
    return {"login_email": login.email}


@admin.patch("/shops/{shop_id}")
def update_shop(body: ShopUpdate, shop_id: str, request: Request, db: DB):
    user = actor(db, request, ADMINS)
    shop = db.get(Shop, shop_id, with_for_update=True)
    if not shop or shop.removed or not visible(user, shop_id):
        raise HTTPException(404, "Shop not found.")
    if user.role == "shop_admin" and (
        any(getattr(body, key) is not None for key in ("active", "name", "cuisine", "stall", "description"))
        or "photo_base64" in body.model_fields_set
    ):
        raise HTTPException(403, "Only Super Admin can change this setting.")
    for key, value in body.model_dump(exclude={"photo_base64"}, exclude_none=True).items():
        setattr(shop, key, value)
    stale_url = apply_shop_photo(shop, body.photo_base64) if "photo_base64" in body.model_fields_set else None
    db.commit()
    delete_photo(stale_url)
    return shop_json(shop)


@admin.delete("/shops/{shop_id}")
def delete_shop(shop_id: str, request: Request, db: DB):
    user = actor(db, request, SUPER)
    shop = db.get(Shop, shop_id, with_for_update=True)
    if not shop or shop.removed:
        raise HTTPException(404, "Shop not found.")
    stale_urls = [
        shop.photo_url,
        *db.scalars(select(Product.photo_url).where(Product.shop_id == shop.id, Product.photo_url.is_not(None))),
    ]
    # Soft-remove the shop and its menu items so historical ShopOrders and customer carts remain valid.
    shop.removed = True
    shop.active = False
    shop.accepting = False
    shop.photo_data = None
    shop.photo_url = None
    shop.photo_version = None
    db.execute(
        update(Product)
        .where(Product.shop_id == shop.id)
        .values(removed=True, available=False, photo_data=None, photo_url=None, photo_version=None)
    )
    db.execute(
        update(Offer)
        .where(Offer.shop_id == shop.id)
        .values(removed=True, active=False)
    )
    shop_users = select(User.id).where(User.shop_id == shop.id, User.role == "shop_admin")
    db.execute(delete(UserSession).where(UserSession.user_id.in_(shop_users)))
    db.execute(
        update(User)
        .where(User.shop_id == shop.id, User.role == "shop_admin")
        .values(shop_id=None, active=False)
    )
    db.add(SecurityEvent(actor_id=user.id, action="shop_removed", resource_id=shop_id))
    db.commit()
    for url in stale_urls:
        delete_photo(url)
    return {"ok": True}


@admin.put("/shops/{shop_id}/upi-settings")
def update_upi_settings(body: UpiSettings, shop_id: str, request: Request, db: DB):
    user = actor(db, request, SHOP_ADMINS)
    if user.shop_id != shop_id:
        raise HTTPException(404, "Shop not found.")
    limit(db, f"upi-settings:{user.id}", 8, 15)
    shop = owned_shop(request, db, shop_id, lock=True)
    db.refresh(user, with_for_update=True)
    if not user.active or user.role != "shop_admin" or user.shop_id != shop_id or user.password_change_required:
        raise HTTPException(403, "This account cannot perform that action.")
    if not user.password_hash or not valid_password(body.current_password.get_secret_value(), user.password_hash):
        raise HTTPException(400, "Current password is incorrect.")
    shop.upi_id = body.upi_id
    shop.upi_mcc = body.upi_mcc if body.upi_id else None
    db.add(SecurityEvent(actor_id=user.id, action="upi_settings_changed", resource_id=shop_id))
    db.commit()
    return {"upi_id": shop.upi_id, "upi_mcc": shop.upi_mcc}


@admin.put("/shops/{shop_id}/profile")
def update_shop_profile(body: ShopProfile, shop_id: str, request: Request, db: DB):
    shop = owned_shop(request, db, shop_id, lock=True)
    for key, value in body.model_dump(exclude={"photo_base64"}).items():
        setattr(shop, key, value)
    stale_url = apply_shop_photo(shop, body.photo_base64) if "photo_base64" in body.model_fields_set else None
    db.commit()
    delete_photo(stale_url)
    return shop_json(shop)


@admin.get("/shops/{shop_id}/photo/{version}")
def shop_photo_preview(shop_id: str, version: str, request: Request, db: DB):
    user = actor(db, request, ADMINS)
    shop = db.get(Shop, shop_id)
    if not shop or shop.removed or not visible(user, shop_id):
        raise HTTPException(404, "Shop not found.")
    if shop.photo_version != version or shop.photo_data is None:
        raise HTTPException(404, "Photo not found.")
    return Response(shop.photo_data, media_type="image/webp", headers={"Cache-Control": "private, no-store"})


def shop_offer(db: DB, shop_id: str, offer_id: str, *, lock: bool = False) -> Offer | None:
    offer = db.get(Offer, offer_id, with_for_update=lock)
    if offer and offer.shop_id != shop_id:
        raise HTTPException(404, "Offer not found.")
    return offer


@admin.post("/shops/{shop_id}/offers", status_code=201)
def create_offer(body: OfferCreate, shop_id: str, request: Request, db: DB):
    owned_shop(request, db, shop_id)
    offer = shop_offer(db, shop_id, body.request_id)
    if not offer:
        offer = Offer(id=body.request_id, shop_id=shop_id, **body.model_dump(exclude={"request_id"}))
        db.add(offer)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            offer = shop_offer(db, shop_id, body.request_id)
            if not offer:
                raise
    if offer.removed:
        raise HTTPException(409, "This offer was removed. Open Add offer again.")
    return offer_json(offer) | {"active": offer.active}


@admin.put("/shops/{shop_id}/offers/{offer_id}")
def update_offer(body: OfferInput, shop_id: str, offer_id: str, request: Request, db: DB):
    owned_shop(request, db, shop_id)
    offer = shop_offer(db, shop_id, offer_id, lock=True)
    if not offer or offer.removed:
        raise HTTPException(404, "Offer not found.")
    for key, value in body.model_dump().items():
        setattr(offer, key, value)
    db.commit()
    return offer_json(offer) | {"active": offer.active}


@admin.delete("/shops/{shop_id}/offers/{offer_id}")
def remove_offer(shop_id: str, offer_id: str, request: Request, db: DB):
    owned_shop(request, db, shop_id)
    offer = shop_offer(db, shop_id, offer_id, lock=True)
    if offer and not offer.removed:
    # Keep the ID so retried requests cannot recreate this offer.
        offer.active = False
        offer.removed = True
        db.commit()
    return {"ok": True}


@admin.put("/branding")
def update_brand(body: BrandInput, request: Request, db: DB):
    actor(db, request, SUPER)
    branding = db.get(Branding, 1, with_for_update=True)
    for key, value in body.model_dump().items():
        setattr(branding, key, value.strip())
    db.commit()
    return body


def local_time(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC).astimezone(INDIA)


def schedule_json(row: ThemeSchedule) -> dict:
    return {
        "id": row.id,
        "theme_id": row.theme_id,
        "starts_at": local_time(row.starts_at).isoformat(),
        "ends_at": local_time(row.ends_at).isoformat(),
    }


@admin.get("/themes")
def themes(request: Request, db: DB):
    actor(db, request, SUPER)
    branding = db.get(Branding, 1)
    rows = db.scalars(select(Theme).order_by(Theme.preset.desc(), Theme.updated_at.desc()))
    events = db.scalars(select(ThemeEvent).order_by(ThemeEvent.created_at.desc()).limit(20))
    schedules = db.scalars(select(ThemeSchedule).order_by(ThemeSchedule.starts_at.desc()).limit(50))
    return {
        "themes": [present(row) for row in rows],
        "active_id": current(db, branding).id,
        "published_id": branding.published_theme_id,
        "schedule_drafts": True,
        "wallpaper_palettes": True,
        "events": [
            {
                "id": row.id,
                "previous_id": row.previous_id,
                "theme_id": row.theme_id,
                "action": row.action,
                "created_at": local_time(row.created_at).isoformat(),
            }
            for row in events
        ],
        "schedules": [schedule_json(row) for row in schedules],
    }


@admin.post("/themes", status_code=201)
def save_theme(body: ThemeInput, request: Request, db: DB):
    actor(db, request, SUPER)
    validate_tokens(body.tokens)
    if body.decoration not in {"", "diya", "garba", "floral", "confetti", "kite"}:
        raise HTTPException(422, "Choose a supported decoration.")
    if body.parent_id and not db.get(Theme, body.parent_id):
        raise HTTPException(404, "The source theme was not found.")
    if not body.name.strip():
        raise HTTPException(422, "Enter a theme name.")
    theme = Theme(**(body.model_dump() | {"name": body.name.strip()}))
    db.add(theme)
    db.commit()
    return present(theme)


def apply_theme(theme_id: str, request: Request, db: DB, action: str) -> dict:
    user = actor(db, request, SUPER)
    theme = db.get(Theme, theme_id, with_for_update=True)
    if not theme:
        raise HTTPException(404, "Theme not found.")
    if action == "restore" and theme.state != "published":
        raise HTTPException(409, "Only published themes can be restored.")
    validate_tokens(theme.tokens)
    branding = db.get(Branding, 1, with_for_update=True)
    if branding.published_theme_id != theme.id:
        db.add(
            ThemeEvent(
                previous_id=branding.published_theme_id,
                theme_id=theme.id,
                actor_id=user.id,
                action=action,
            )
        )
        branding.published_theme_id = theme.id
    theme.state = "published"
    db.commit()
    return present(theme)


@admin.post("/themes/{theme_id}/publish")
def publish_theme(theme_id: str, request: Request, db: DB):
    return apply_theme(theme_id, request, db, "publish")


@admin.post("/themes/{theme_id}/restore")
def restore_theme(theme_id: str, request: Request, db: DB):
    return apply_theme(theme_id, request, db, "restore")


@admin.post("/theme-schedules", status_code=201)
def schedule_theme(body: ScheduleInput, request: Request, db: DB):
    actor(db, request, SUPER)
    theme = db.get(Theme, body.theme_id)
    if not theme:
        raise HTTPException(404, "Palette not found.")
    validate_tokens(theme.tokens)
    if body.starts_at.tzinfo is None or body.ends_at.tzinfo is None:
        raise HTTPException(422, "Include the timezone for both schedule dates.")
    start = body.starts_at.astimezone(UTC).replace(tzinfo=None)
    end = body.ends_at.astimezone(UTC).replace(tzinfo=None)
    if start >= end or end <= utcnow():
        raise HTTPException(422, "Choose an end after the start and in the future.")
    row = ThemeSchedule(theme_id=theme.id, starts_at=start, ends_at=end)
    db.add(row)
    db.commit()
    return schedule_json(row)


@admin.delete("/theme-schedules/{schedule_id}")
def delete_schedule(schedule_id: str, request: Request, db: DB):
    actor(db, request, SUPER)
    row = db.get(ThemeSchedule, schedule_id)
    if not row:
        raise HTTPException(404, "Schedule not found.")
    db.delete(row)
    db.commit()
    return {"ok": True}


@admin.get("/cravings")
def list_cravings(request: Request, db: DB):
    actor(db, request, SUPER)
    rows = db.scalars(select(Craving).order_by(Craving.sort_order, Craving.created_at)).all()
    return [craving_json(row) for row in rows]


@admin.post("/cravings", status_code=201)
def create_craving(body: CravingInput, request: Request, db: DB):
    actor(db, request, SUPER)
    if body.name.casefold() == "all":
        raise HTTPException(422, 'Choose a dish name other than "All".')
    row = Craving(
        id=identifier(),
        name=body.name,
        min_price=body.min_price,
        sort_order=body.sort_order,
        photo=body.photo,
        active=body.active,
    )
    if body.photo_base64:
        apply_entity_photo(
            row,
            body.photo_base64,
            scope="cravings",
            decoder=craving_photo,
            ext="png",
            content_type="image/png",
        )
    db.add(row)
    db.commit()
    return craving_json(row)


@admin.patch("/cravings/{craving_id}")
def update_craving(body: CravingUpdate, craving_id: str, request: Request, db: DB):
    actor(db, request, SUPER)
    row = db.get(Craving, craving_id, with_for_update=True)
    if not row:
        raise HTTPException(404, "Item not found.")
    if body.name and body.name.casefold() == "all":
        raise HTTPException(422, 'Choose a dish name other than "All".')
    for field in ("name", "sort_order", "photo", "active"):
        value = getattr(body, field)
        if value is not None:
            setattr(row, field, value)
    if "min_price" in body.model_fields_set:
        row.min_price = body.min_price
    stale_url = (
        apply_entity_photo(
            row,
            body.photo_base64,
            scope="cravings",
            decoder=craving_photo,
            ext="png",
            content_type="image/png",
        )
        if "photo_base64" in body.model_fields_set
        else None
    )
    db.commit()
    delete_photo(stale_url)
    return craving_json(row)


@admin.delete("/cravings/{craving_id}")
def delete_craving(craving_id: str, request: Request, db: DB):
    actor(db, request, SUPER)
    row = db.get(Craving, craving_id)
    if not row:
        raise HTTPException(404, "Item not found.")
    stale_url = row.photo_url
    db.delete(row)
    db.commit()
    delete_photo(stale_url)
    return {"ok": True}
