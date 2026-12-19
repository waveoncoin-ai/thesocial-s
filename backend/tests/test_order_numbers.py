from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from uuid import uuid4

from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.models import Order

P = "/api/v1"


def test_daily_number_reset_and_concurrent_checkouts(customer):
    user = customer.get(f"{P}/auth/me").json()["id"]

    def make_order(placed, commit=True):
        with SessionLocal() as db:
            order = Order(user_id=user, checkout_key=uuid4().hex, subtotal=100,
                          discount=0, total=100, created_at=placed)
            db.add(order)
            db.flush()
            value = order.business_date, order.order_number
            if commit:
                db.commit()
            else:
                db.rollback()
            return value

    # 21:30 UTC = 03:00 IST on the next calendar day.
    before = datetime(2026, 12, 19, 21, 29, 59)
    after = datetime(2026, 12, 19, 21, 30)
    assert make_order(before) == (date(2026, 12, 19), 1)
    assert make_order(before) == (date(2026, 12, 19), 2)
    assert make_order(after) == (date(2026, 12, 20), 1)
    assert make_order(after, commit=False) == (date(2026, 12, 20), 2)
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(make_order, [after] * 20))
    assert {day for day, _ in results} == {date(2026, 12, 20)}
    assert sorted(number for _, number in results) == list(range(2, 22))
    assert make_order(datetime(2026, 12, 20, 21, 30)) == (date(2026, 12, 21), 1)


def test_checkout_number_is_stable_across_retries_and_roles(customer):
    def checkout(shop, product):
        cart = customer.post(f"{P}/cart/items", json={"product_id": product})
        assert cart.status_code == 200
        payload = {"key": uuid4().hex, "method": "cash", "expected_total": cart.json()["total"]}
        route = f"{P}/checkout/shops/{shop}"
        order = customer.post(route, json=payload)
        assert order.status_code == 201, order.text
        order = order.json()
        assert customer.post(route, json=payload).json() == order
        assert order["shops"][0]["order_number"] == order["order_number"]
        assert customer.get(f"{P}/orders/{order['id']}").json()["order_number"] == order["order_number"]
        return order

    first = checkout("chaat-club", "chaat-club-1")
    second = checkout("ember-pizza", "ember-pizza-7")
    assert (first["order_number"], second["order_number"]) == (1, 2)
    assert first["business_date"] == second["business_date"]
    assert first["id"] != second["id"]
    assert [order["order_number"] for order in customer.get(f"{P}/orders").json()] == [2, 1]

    with TestClient(app, base_url="https://testserver") as vendor, TestClient(app, base_url="https://testserver") as owner:
        assert vendor.post(f"{P}/auth/admin", json={"email": "chaat-club@tiffinlane.test", "password": "test-shop-pass"}).status_code == 200
        assert owner.post(f"{P}/auth/admin", json={"email": "super@tiffinlane.test", "password": "test-admin-pass"}).status_code == 200
        vendor_history = vendor.get(f"{P}/admin/dashboard").json()["orders"]
        assert [(order["order_id"], order["order_number"]) for order in vendor_history] == [(first["id"], 1)]
        assert {order["order_number"] for order in owner.get(f"{P}/admin/dashboard").json()["orders"]} == {1, 2}
        assert "#001" in vendor.get(f"{P}/notifications").json()["notifications"][0]["message"]

