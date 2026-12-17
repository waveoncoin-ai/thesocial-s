from contextlib import ExitStack
from json import dumps
from threading import Event, Thread

from fastapi.testclient import TestClient
from sqlalchemy import text
from starlette.websockets import WebSocketDisconnect

from app import realtime
from app.db import SessionLocal, database_url
from app.main import app
from app.realtime import Identity, event_for

P = "/api/v1"
HEADERS = {"Origin": "https://testserver"}


def connect(stack, client, *, authenticated=False):
    ticket = client.post(f"{P}/realtime/ticket").json()["ticket"] if authenticated else None
    ws = stack.enter_context(client.websocket_connect(f"{P}/realtime/ws", headers=HEADERS))
    ws.send_json({"ticket": ticket})
    assert ws.receive_json() == {"type": "ready"}
    return ws


def receive_change(ws):
    while True:
        message = ws.receive_json()
        if message["type"] not in {"heartbeat", "resync"}:
            return message


def sign_in(client, email, password):
    assert client.post(f"{P}/auth/admin", json={"email": email, "password": password}).status_code == 200


def test_realtime_catalog_and_order_scope(customer):
    with ExitStack() as stack:
        guest, vendor, other, owner = [stack.enter_context(TestClient(app, base_url="https://testserver")) for _ in range(4)]
        sign_in(vendor, "ember-pizza@tiffinlane.test", "test-shop-pass")
        sign_in(other, "chaat-club@tiffinlane.test", "test-shop-pass")
        sign_in(owner, "super@tiffinlane.test", "test-admin-pass")
        public_ws = connect(stack, guest)
        customer_ws = connect(stack, customer, authenticated=True)
        vendor_ws = connect(stack, vendor, authenticated=True)
        other_ws = connect(stack, other, authenticated=True)
        owner_ws = connect(stack, owner, authenticated=True)
        viewers = (public_ws, customer_ws, vendor_ws, other_ws, owner_ws)

        assert vendor.patch(f"{P}/admin/products/ember-pizza-1", json={"price": 310}).status_code == 200
        for ws in viewers:
            assert receive_change(ws) == {"type": "catalog"}
        products = guest.get(f"{P}/shops/ember-pizza").json()["products"]
        assert next(dish for dish in products if dish["id"] == "ember-pizza-1")["price"] == 310

        cart = customer.post(f"{P}/cart/items", json={"product_id": "ember-pizza-1"}).json()
        order = customer.post(f"{P}/checkout/shops/ember-pizza", json={
            "key": "websocket-order-lifecycle", "method": "upi", "expected_total": cart["total"],
        }).json()
        path = f"{P}/admin/orders/{order['shops'][0]['id']}"
        for ws in (customer_ws, vendor_ws, owner_ws):
            assert receive_change(ws) == {"type": "order"}
        assert vendor.post(f"{path}/confirm-upi").status_code == 200
        for ws in (customer_ws, vendor_ws, owner_ws):
            assert receive_change(ws) == {"type": "order"}
        for status in ("accepted", "ready", "completed"):
            assert vendor.patch(path, json={"status": status, "pickup_code": order["pickup_code"]}).status_code == 200
            for ws in (customer_ws, vendor_ws, owner_ws):
                assert receive_change(ws) == {"type": "order"}

        # A marker event must be the next message for guests and other shops;
        # never any of the private order events above.
        assert vendor.patch(f"{P}/admin/products/ember-pizza-1", json={"available": False}).status_code == 200
        for ws in viewers:
            assert receive_change(ws) == {"type": "catalog"}


def test_realtime_rejects_untrusted_origins_and_invalid_tickets(customer):
    with TestClient(app, base_url="https://testserver") as outsider:
        try:
            with outsider.websocket_connect(f"{P}/realtime/ws", headers={"Origin": "https://untrusted.test"}):
                raise AssertionError("Untrusted origin connected")
        except WebSocketDisconnect as error:
            assert error.code == 1008
        with outsider.websocket_connect(f"{P}/realtime/ws", headers=HEADERS) as ws:
            ws.send_json({"ticket": "fake"})
            try:
                ws.receive_json()
                raise AssertionError("Invalid ticket connected")
            except WebSocketDisconnect as error:
                assert error.code == 4401
        ticket = customer.post(f"{P}/realtime/ticket").json()["ticket"]
        assert customer.post(f"{P}/auth/logout").status_code == 200
        with outsider.websocket_connect(f"{P}/realtime/ws", headers=HEADERS) as ws:
            ws.send_json({"ticket": ticket})
            try:
                ws.receive_json()
                raise AssertionError("Revoked session connected")
            except WebSocketDisconnect as error:
                assert error.code == 4401

    change = {"type": "order", "user_id": "customer-a", "shop_id": "shop-a"}
    assert event_for(change, Identity("customer-b", "customer", None)) is None
    assert event_for(change, Identity("staff-b", "shop_admin", "shop-b")) is None


def test_database_relay_receives_changes_from_another_worker(monkeypatch):
    listening, received, stopped = Event(), Event(), Event()

    def capture(event):
        if event["type"] == "resync":
            listening.set()
        elif event["type"] == "catalog":
            received.set()

    monkeypatch.setattr(realtime, "broadcast", capture)
    listener = Thread(target=realtime._relay_listener, args=(database_url, stopped), daemon=True)
    listener.start()
    try:
        assert listening.wait(10), "PostgreSQL LISTEN did not connect"
        with SessionLocal() as db:
            db.execute(text("SELECT pg_notify(:channel, :payload)"), {
                "channel": realtime.CHANNEL, "payload": dumps({"type": "catalog", "process": "other-worker"}),
            })
            db.commit()
        assert received.wait(5), "PostgreSQL NOTIFY did not reach the listener"
    finally:
        stopped.set()
        listener.join(3)
