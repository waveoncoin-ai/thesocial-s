from datetime import timedelta
from fastapi.testclient import TestClient
from sqlalchemy import event

from app.db import SessionLocal, engine
from app.main import app
from app.models import Order, ShopOrder, User, utcnow


def test_history_bootstraps_private_orders_in_two_queries(customer):
    identity = customer.get("/api/v1/auth/me").json()
    now = utcnow()
    with SessionLocal() as db:
        other = User(role="customer", email="other-history@example.com")
        db.add(other)
        db.flush()
        hidden = Order(user_id=other.id, checkout_key="hidden-history", total=500, subtotal=500, discount=0)
        db.add(hidden)
        db.flush()
        hidden_id = hidden.id
        expected = []
        for index in range(52):
            order = Order(user_id=identity["id"], checkout_key=f"history-{index}", total=500, subtotal=500,
                          discount=0, created_at=now + timedelta(seconds=index))
            db.add(order)
            db.flush()
            expected.append(order.id)
            for shop_id, stall in (("ember-pizza", "A01"), ("chaat-club", "A02")):
                db.add(ShopOrder(order_id=order.id, shop_id=shop_id, shop_name=shop_id,
                                 stall=stall, items=[], subtotal=250, discount=0))
        db.commit()

    statements = []
    def count_select(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)
    event.listen(engine, "before_cursor_execute", count_select)
    try:
        response = customer.get("/api/v1/auth/me?include_orders=true")
    finally:
        event.remove(engine, "before_cursor_execute", count_select)
    assert response.status_code == 200
    bootstrap = response.json()
    assert bootstrap["id"] == identity["id"]
    assert len(statements) == 2, len(statements)
    assert [order["id"] for order in bootstrap["orders"]] == list(reversed(expected[-50:]))
    assert all(len(order["shops"]) == 2 for order in bootstrap["orders"])
    assert hidden_id not in [order["id"] for order in bootstrap["orders"]]
    assert customer.get("/api/v1/orders").json() == bootstrap["orders"]
    older = customer.get("/api/v1/orders", params={"before": expected[2], "size": 20}).json()
    assert [row["id"] for row in older] == expected[1::-1]
    assert customer.get("/api/v1/orders", params={"before": hidden_id}).json() == []
    assert customer.get("/api/v1/orders?size=51").status_code == 422
    assert "orders" not in customer.get("/api/v1/auth/me").json()
    assert response.headers["cache-control"] == "no-store"

    with TestClient(app, base_url="https://testserver") as guest:
        assert guest.get("/api/v1/auth/me?include_orders=true").status_code == 401
        assert guest.get("/api/v1/orders").status_code == 401
        signed = guest.post("/api/v1/auth/admin", json={"email": "ember-pizza@tiffinlane.test", "password": "test-shop-pass"})
        assert signed.status_code == 200
        assert "orders" not in guest.get("/api/v1/auth/me?include_orders=true").json()
        assert guest.get("/api/v1/orders").status_code == 403
