from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models import Order, ShopOrder, User

REPORT = "/api/v1/admin/analytics"
EMBER = "ember-pizza"
CHAAT = "chaat-club"


def login(client, email, password):
    assert client.post("/api/v1/auth/admin", json={"email": email, "password": password}).status_code == 200


def test_order_analytics_separates_paid_pending_and_unrecorded_and_scopes_by_shop(customer):
    india = ZoneInfo("Asia/Kolkata")
    today = datetime.now(india).date()
    midnight = datetime.combine(today, time.min, india).astimezone(UTC).replace(tzinfo=None)
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == "customer@example.com"))

        def ticket(label, shop, placed, subtotal, discount=0, payment="unrecorded", quantity=1, order=None):
            if order is None:
                order = Order(user_id=user.id, created_at=placed, checkout_key=label, subtotal=subtotal,
                              discount=discount, total=subtotal - discount, pickup_code="118011")
                db.add(order)
                db.flush()
            db.add(ShopOrder(
                order_id=order.id, shop_id=shop, shop_name="Historical name", stall="A01",
            subtotal=subtotal, discount=discount,
                updated_at=midnight, status="completed" if payment == "confirmed" else "received",
                upi_id=None if payment == "unrecorded" else "analytics.fixture@banktest",
                upi_confirmed_at=midnight if payment == "confirmed" else None,
                items=[{"product_id": f"{shop}-1", "name": "Paneer pizza" if shop == EMBER else "Chaat", "quantity": quantity, "total": subtotal}],
            ))
            return order

        paid = ticket("paid-in-both-shops", EMBER, midnight, 28000, 3000, "confirmed", 2)
        ticket("same-customer-order", CHAAT, midnight, 9000, payment="confirmed", order=paid)
        ticket("awaiting-ember", EMBER, midnight, 16000, 1000, "pending", 5)
        ticket("yesterday-unrecorded", EMBER, midnight - timedelta(seconds=1), 12900)
        ticket("historical-sale", EMBER, midnight - timedelta(days=31), 5300, payment="confirmed", quantity=3)
        for index in range(76):
            ticket(f"historical-unrecorded-{index}", EMBER, midnight - timedelta(days=32), 100)
        db.commit()

    with TestClient(app, base_url="https://testserver") as guest, TestClient(app, base_url="https://testserver") as ember, TestClient(app, base_url="https://testserver") as super_admin:
        login(ember, "ember-pizza@tiffinlane.test", "test-shop-pass")
        login(super_admin, "super@tiffinlane.test", "test-admin-pass")
        assert guest.get(REPORT).status_code == 401
        assert customer.get(REPORT).status_code == 403
        assert ember.get(REPORT, params={"shop_id": CHAAT}).status_code == 404
        assert super_admin.get(REPORT, params={"shop_id": "unknown"}).status_code == 404

        own = ember.get(REPORT, params={"period": "today"}).json()
        assert own["start"] == own["end"] == today.isoformat()
        assert [row["id"] for row in own["shops"]] == [EMBER]
        assert own["totals"] == {
            "orders": 2, "completed": 1, "paid_orders": 1, "pending_orders": 1, "unrecorded_payment_orders": 0,
            "order_value": 40000, "pending_value": 15000, "sales": 25000, "paid_discounts": 3000, "units_sold": 2,
        }
        assert [(product["name"], product["units"], product["subtotal"]) for product in own["products"]] == [("Paneer pizza", 2, 28000)]
        assert [(product["name"], product["units"], product["subtotal"]) for product in own["ordered_products"]] == [("Paneer pizza", 7, 44000)]
        assert own["trend"][0] == {"label": "00:00", "orders": 2, "sales": 25000}
        assert {order["payment"] for order in own["recent"]} == {"confirmed", "pending"}
        assert all("upi_id" not in order and "customer" not in order for order in own["recent"])

        recent = ember.get(REPORT, params={"period": "7d"}).json()
        assert recent["totals"]["orders"] == 3 and recent["totals"]["unrecorded_payment_orders"] == 1
        assert recent["totals"]["sales"] == 25000
        history = ember.get(REPORT, params={"period": "all"}).json()
        assert history["totals"]["orders"] == 80
        assert history["totals"]["sales"] == 30300
        assert history["products"][0]["units"] == 5
        assert len(history["recent"]) == 10

        overall = super_admin.get(REPORT, params={"period": "today"}).json()
        assert overall["totals"]["orders"] == 3 and overall["totals"]["sales"] == 34000
        assert [shop["id"] for shop in overall["shops"][:2]] == [EMBER, CHAAT]
        assert any(shop["orders"] == 0 for shop in overall["shops"])
        other = super_admin.get(REPORT, params={"shop_id": CHAAT, "period": "today"}).json()
        assert other["totals"]["orders"] == 1 and other["totals"]["sales"] == 9000
        assert [product["name"] for product in other["products"]] == ["Chaat"]
