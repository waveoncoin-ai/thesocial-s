from collections.abc import Sequence
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, time, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from .commerce import order_status
from .models import Order, Shop, ShopOrder

Period = Literal["today", "7d", "30d", "90d", "all"]
INDIA = ZoneInfo("Asia/Kolkata")
DAYS = {"today": 1, "7d": 7, "30d": 30, "90d": 90}


@dataclass
class Totals:
    orders: int = 0
    completed: int = 0
    paid_orders: int = 0
    pending_orders: int = 0
    unrecorded_payment_orders: int = 0
    order_value: int = 0
    sales: int = 0
    pending_value: int = 0
    paid_discounts: int = 0
    units_sold: int = 0

    def add(self, *, status: str, payment: str, total: int, discount: int, units: int) -> None:
        self.orders += 1
        self.completed += status in {"ready", "completed"}
        self.order_value += total
        if payment == "confirmed":
            self.paid_orders += 1
            self.sales += total
            self.paid_discounts += discount
            self.units_sold += units
        elif payment == "pending":
            self.pending_orders += 1
            self.pending_value += total
        elif payment == "unrecorded":
            self.unrecorded_payment_orders += 1


def _trend(period: Period, now: datetime):
    today = now.date()
    if period == "today":
        labels = [f"{hour:02}:00" for hour in range(0, 24, 4)]
        return labels, lambda placed: placed.hour // 4
    if period == "all":
        month = today.year * 12 + today.month - 1
        first = month - 11
        labels = [datetime(index // 12, index % 12 + 1, 1).strftime("%b %Y") for index in range(first, month + 1)]
        return labels, lambda placed: placed.year * 12 + placed.month - 1 - first
    days = DAYS[period]
    start = today - timedelta(days=days - 1)
    step = {"7d": 1, "30d": 5, "90d": 10}[period]
    labels = [(start + timedelta(days=offset)).strftime("%d %b") for offset in range(0, days, step)]
    return labels, lambda placed: (placed.date() - start).days // step


def _rank_products(products: dict[tuple[str, str], dict]) -> list[dict]:
    return sorted(products.values(), key=lambda item: (-item["units"], -item["subtotal"], item["name"].casefold(), item["id"]))[:10]


def build_report(db: Session, shops: Sequence[Shop], period: Period, now: datetime) -> dict:
    local_now = now.astimezone(INDIA)
    today = local_now.date()
    first_day = None if period == "all" else today - timedelta(days=DAYS[period] - 1)
    labels, trend_index = _trend(period, local_now)
    trend = [{"label": label, "orders": 0, "sales": 0} for label in labels]
    totals = Totals()
    shop_totals = {shop.id: Totals() for shop in shops}
    shop_names = {shop.id: shop.name for shop in shops}
    products: dict[tuple[str, str], dict] = {}
    ordered_products: dict[tuple[str, str], dict] = {}
    recent = []

    query = (
        select(
            ShopOrder.id, ShopOrder.order_id, ShopOrder.shop_id, ShopOrder.status, ShopOrder.items,
            ShopOrder.subtotal, ShopOrder.discount, ShopOrder.upi_id.is_not(None).label("has_upi"),
            ShopOrder.upi_confirmed_at, Order.created_at, Order.order_number, Order.business_date,
        )
        .join(Order, ShopOrder.order_id == Order.id)
        .where(ShopOrder.shop_id.in_(shop_totals), Order.created_at <= now.astimezone(UTC).replace(tzinfo=None))
        .order_by(Order.created_at.desc(), ShopOrder.id)
    )
    if first_day:
        start = datetime.combine(first_day, time.min, INDIA).astimezone(UTC).replace(tzinfo=None)
        query = query.where(Order.created_at >= start)

    for row in db.execute(query).yield_per(200):
        total = row.subtotal - row.discount
        if row.has_upi:
            payment = "confirmed" if row.upi_confirmed_at is not None else "pending"
        else:
            payment = "unrecorded" if total > 0 else "no_charge"
        units = sum(item["quantity"] for item in row.items) if payment == "confirmed" else 0
        counts = dict(status=row.status, payment=payment, total=total, discount=row.discount, units=units)
        totals.add(**counts)
        shop_totals[row.shop_id].add(**counts)
        placed = row.created_at.replace(tzinfo=UTC).astimezone(INDIA)
        index = trend_index(placed)
        if 0 <= index < len(trend):
            trend[index]["orders"] += 1
            if payment == "confirmed":
                trend[index]["sales"] += total
        if len(recent) < 10:
            recent.append({
                "id": row.id, "order_id": row.order_id, "order_number": row.order_number,
                "business_date": row.business_date.isoformat(), "shop_name": shop_names[row.shop_id],
                "status": order_status(row.status), "payment": payment, "total": total,
                "placed_at": row.created_at.isoformat() + "Z",
            })
        rankings = (ordered_products, products) if payment == "confirmed" else (ordered_products,)
        for item in row.items:
            key = (row.shop_id, item["product_id"])
            for ranking in rankings:
                product = ranking.setdefault(key, {
                    "id": item["product_id"], "shop_id": row.shop_id, "shop_name": shop_names[row.shop_id],
                    "name": item["name"], "units": 0, "subtotal": 0,
                })
                product["units"] += item["quantity"]
                product["subtotal"] += item["total"]

    return {
        "start": first_day.isoformat() if first_day else None,
        "end": today.isoformat(),
        "totals": asdict(totals),
        "shops": [
            {"id": shop.id, "name": shop.name, "stall": shop.stall, **asdict(shop_totals[shop.id])}
            for shop in sorted(shops, key=lambda shop: (-shop_totals[shop.id].sales, -shop_totals[shop.id].orders, shop.name.casefold(), shop.id))
        ],
        "trend": trend,
        "products": _rank_products(products),
        "ordered_products": _rank_products(ordered_products),
        "recent": recent,
    }
