from datetime import UTC, date, datetime
from uuid import uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    FetchedValue,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    false,
    event,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from .order_numbers import install_numbering


def utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def identifier() -> str:
    return uuid4().hex


class Base(DeclarativeBase):
    pass


class Shop(Base):
    __tablename__ = "shops"

    id: Mapped[str] = mapped_column(String(48), primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    cuisine: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(Text, default="")
    stall: Mapped[str] = mapped_column(String(20))
    photo: Mapped[str] = mapped_column(String(48))
    photo_url: Mapped[str | None] = mapped_column(String(500))
    photo_version: Mapped[str | None] = mapped_column(String(32))
    photo_data: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    # Keep the legacy non-null column so existing databases work without a migration.
    prep_minutes: Mapped[int] = mapped_column(Integer, default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    accepting: Mapped[bool] = mapped_column(Boolean, default=True)
    removed: Mapped[bool] = mapped_column(Boolean, default=False)
    upi_id: Mapped[str | None] = mapped_column(String(100))
    upi_mcc: Mapped[str | None] = mapped_column(String(4))


class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint("price >= 0"),
        CheckConstraint("dietary::jsonb @> '[\"Vegetarian\"]'::jsonb", name="ck_products_vegetarian"),
    )

    id: Mapped[str] = mapped_column(String(60), primary_key=True)
    shop_id: Mapped[str] = mapped_column(ForeignKey("shops.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    description: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(50))
    price: Mapped[int] = mapped_column(Integer)
    dietary: Mapped[list] = mapped_column(JSON, default=lambda: ["Vegetarian"], server_default=text("'[\"Vegetarian\"]'::json"))
    options: Mapped[list] = mapped_column(JSON, default=list)
    photo: Mapped[str] = mapped_column(String(48))
    photo_url: Mapped[str | None] = mapped_column(String(500))
    photo_version: Mapped[str | None] = mapped_column(String(32))
    photo_data: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    available: Mapped[bool] = mapped_column(Boolean, default=True)
    removed: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())


class Offer(Base):
    __tablename__ = "offers"

    id: Mapped[str] = mapped_column(String(60), primary_key=True)
    shop_id: Mapped[str] = mapped_column(ForeignKey("shops.id"), index=True)
    title: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(Text)
    percent: Mapped[int] = mapped_column(Integer)
    minimum: Mapped[int] = mapped_column(Integer)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    removed: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=identifier)
    role: Mapped[str] = mapped_column(String(20), index=True)
    name: Mapped[str | None] = mapped_column(String(100))
    email: Mapped[str | None] = mapped_column(String(180), unique=True)
    phone: Mapped[str | None] = mapped_column(String(20), index=True)
    password_hash: Mapped[str | None] = mapped_column(String(180))
    password_change_required: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    shop_id: Mapped[str | None] = mapped_column(ForeignKey("shops.id"), index=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    legal_version: Mapped[str | None] = mapped_column(String(32))
    legal_accepted_at: Mapped[datetime | None] = mapped_column(DateTime)


class UserSession(Base):
    __tablename__ = "sessions"

    token: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    expires: Mapped[datetime] = mapped_column(DateTime, index=True)


class SecurityEvent(Base):
    __tablename__ = "security_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    actor_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    action: Mapped[str] = mapped_column(String(48))
    resource_id: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)


class Otp(Base):
    __tablename__ = "otps"

    phone: Mapped[str] = mapped_column(String(10), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64))
    expires: Mapped[datetime] = mapped_column(DateTime)
    resend_at: Mapped[datetime] = mapped_column(DateTime)
    attempts: Mapped[int] = mapped_column(Integer, default=0)


class EmailOtp(Base):
    __tablename__ = "email_otps"

    email_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64))
    expires: Mapped[datetime] = mapped_column(DateTime)
    resend_at: Mapped[datetime] = mapped_column(DateTime)
    attempts: Mapped[int] = mapped_column(Integer, default=0)


class LoginLimit(Base):
    __tablename__ = "login_limits"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    expires: Mapped[datetime] = mapped_column(DateTime)
    attempts: Mapped[int] = mapped_column(Integer, default=0)


class Cart(Base):
    __tablename__ = "carts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    items: Mapped[list] = mapped_column(JSON, default=list)


class OrderDailyCounter(Base):
    __tablename__ = "order_daily_counters"
    __table_args__ = (CheckConstraint("last_number > 0", name="ck_order_daily_counter_positive"),)

    business_date: Mapped[date] = mapped_column(Date, primary_key=True)
    last_number: Mapped[int] = mapped_column(Integer)


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        UniqueConstraint("user_id", "checkout_key"),
        Index("ix_orders_user_recent", "user_id", "paid_at"),
        UniqueConstraint("business_date", "order_number", name="uq_orders_business_day_number"),
        CheckConstraint("order_number > 0", name="ck_orders_positive_number"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=identifier)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    customer_name: Mapped[str | None] = mapped_column(String(100))
    customer_phone: Mapped[str | None] = mapped_column(String(20))
    checkout_key: Mapped[str] = mapped_column(String(64))
    subtotal: Mapped[int] = mapped_column(Integer)
    discount: Mapped[int] = mapped_column(Integer)
    total: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column("paid_at", DateTime, default=utcnow)
    business_date: Mapped[date] = mapped_column(Date, server_default=FetchedValue())
    order_number: Mapped[int] = mapped_column(Integer, server_default=FetchedValue())


class ShopOrder(Base):
    __tablename__ = "shop_orders"
    __table_args__ = (
        Index("uq_shop_orders_upi_bank_reference", "upi_bank_reference", unique=True),
        Index("ix_shop_orders_shop_recent", "shop_id", "updated_at"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=identifier)
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id"), index=True)
    shop_id: Mapped[str] = mapped_column(ForeignKey("shops.id"), index=True)
    shop_name: Mapped[str] = mapped_column(String(100))
    stall: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="received")
    items: Mapped[list] = mapped_column(JSON)
    subtotal: Mapped[int] = mapped_column(Integer)
    discount: Mapped[int] = mapped_column(Integer)
    prep_minutes: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    upi_id: Mapped[str | None] = mapped_column(String(100))
    upi_mcc: Mapped[str | None] = mapped_column(String(4))
    upi_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime)
    upi_confirmed_by: Mapped[str | None] = mapped_column(String(32))
    upi_bank_reference: Mapped[str | None] = mapped_column(String(40))


class OrderEvent(Base):
    __tablename__ = "order_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    shop_order_id: Mapped[str] = mapped_column(ForeignKey("shop_orders.id"), index=True)
    from_status: Mapped[str] = mapped_column(String(20))
    to_status: Mapped[str] = mapped_column(String(20))
    actor_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class OrderNotification(Base):
    __tablename__ = "order_notifications"
    __table_args__ = (
        UniqueConstraint("recipient_id", "shop_order_id", "kind"),
        Index("ix_order_notifications_recipient_id", "recipient_id", "id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    recipient_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    shop_order_id: Mapped[str] = mapped_column(ForeignKey("shop_orders.id", ondelete="CASCADE"))
    shop_id: Mapped[str] = mapped_column(ForeignKey("shops.id"))
    kind: Mapped[str] = mapped_column(String(20))
    title: Mapped[str] = mapped_column(String(100))
    message: Mapped[str] = mapped_column(String(220))
    href: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    read_at: Mapped[datetime | None] = mapped_column(DateTime)


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_token: Mapped[str] = mapped_column(ForeignKey("sessions.token", ondelete="CASCADE"), index=True)
    endpoint: Mapped[str] = mapped_column(String(2048))
    p256dh: Mapped[str | None] = mapped_column(String(88))
    auth: Mapped[str | None] = mapped_column(String(24))
    last_error: Mapped[str | None] = mapped_column(String(16))


class PushTest(Base):
    __tablename__ = "push_tests"

    subscription_id: Mapped[str] = mapped_column(ForeignKey("push_subscriptions.id", ondelete="CASCADE"), primary_key=True)
    nonce: Mapped[str] = mapped_column(String(32), default=identifier)
    due_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    status: Mapped[str] = mapped_column(String(16), default="queued")


class PushDelivery(Base):
    __tablename__ = "push_deliveries"

    notification_id: Mapped[int] = mapped_column(ForeignKey("order_notifications.id", ondelete="CASCADE"), primary_key=True)
    subscription_id: Mapped[str] = mapped_column(ForeignKey("push_subscriptions.id", ondelete="CASCADE"), primary_key=True)
    due_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)


class Branding(Base):
    __tablename__ = "branding"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(60))
    tagline: Mapped[str] = mapped_column(String(120))
    headline: Mapped[str] = mapped_column(String(100))
    intro: Mapped[str] = mapped_column(String(180))
    shop_label: Mapped[str] = mapped_column(String(14), default="Shops")
    published_theme_id: Mapped[str] = mapped_column(String(32), default="default")


class Theme(Base):
    __tablename__ = "themes"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=identifier)
    name: Mapped[str] = mapped_column(String(60))
    tokens: Mapped[dict] = mapped_column(JSON)
    decoration: Mapped[str] = mapped_column(String(24), default="")
    parent_id: Mapped[str | None] = mapped_column(String(32))
    preset: Mapped[bool] = mapped_column(Boolean, default=False)
    state: Mapped[str] = mapped_column(String(20), default="draft")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ThemeSchedule(Base):
    __tablename__ = "theme_schedules"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=identifier)
    theme_id: Mapped[str] = mapped_column(ForeignKey("themes.id"))
    starts_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    ends_at: Mapped[datetime] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ThemeEvent(Base):
    __tablename__ = "theme_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    previous_id: Mapped[str] = mapped_column(String(32))
    theme_id: Mapped[str] = mapped_column(String(32))
    actor_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(20))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Craving(Base):
    __tablename__ = "cravings"

    id: Mapped[str] = mapped_column(String(60), primary_key=True, default=identifier)
    name: Mapped[str] = mapped_column(String(60))
    min_price: Mapped[int | None] = mapped_column(Integer)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    photo: Mapped[str] = mapped_column(String(48), default="pizza")
    photo_url: Mapped[str | None] = mapped_column(String(500))
    photo_version: Mapped[str | None] = mapped_column(String(32))
    photo_data: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


# Production uses Alembic; metadata-created disposable databases need the same trigger.
event.listen(Base.metadata, "after_create", install_numbering)
