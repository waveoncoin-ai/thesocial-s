from base64 import b64decode
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models import OrderEvent, OrderNotification, SecurityEvent, ShopOrder

P = "/api/v1"


def login(client, email, password):
    assert (
        client.post(f"{P}/auth/admin", json={"email": email, "password": password}).status_code
        == 200
    )


def test_upi_checkout_locks_each_shop_amount_and_requires_payment_confirmation(customer):
    with TestClient(app, base_url="https://testserver") as owner, TestClient(app, base_url="https://testserver") as kitchen, TestClient(app, base_url="https://testserver") as other:
        login(owner, "super@tiffinlane.test", "test-admin-pass")
        login(kitchen, "ember-pizza@tiffinlane.test", "test-shop-pass")
        login(other, "chaat-club@tiffinlane.test", "test-shop-pass")
        ember_settings = f"{P}/admin/shops/ember-pizza/upi-settings"
        chaat_settings = f"{P}/admin/shops/chaat-club/upi-settings"
        reauth = {"current_password": "test-shop-pass"}
        assert other.put(chaat_settings, json={"upi_id": None} | reauth).status_code == 200
        ember_payee = {"upi_id": "ember.fixture@banktest", "upi_mcc": "5812"}
        assert owner.put(ember_settings, json=ember_payee | reauth).status_code == 403
        assert other.put(ember_settings, json=ember_payee | reauth).status_code == 404
        assert kitchen.put(ember_settings, json={"upi_id": "malformed"} | reauth).status_code == 422
        assert kitchen.put(ember_settings, json=ember_payee | {"current_password": "wrong"}).status_code == 400
        assert kitchen.put(ember_settings, json=ember_payee | reauth).status_code == 200
        assert kitchen.get(f"{P}/admin/dashboard").json()["shops"][0]["upi_id"] == ember_payee["upi_id"]
        assert all("upi_id" not in shop for shop in owner.get(f"{P}/admin/dashboard").json()["shops"])
        assert "upi_id" not in customer.get(f"{P}/shops/ember-pizza").json()["shop"]

        assert (
            customer.post(f"{P}/cart/items", json={"product_id": "ember-pizza-1"}).status_code
            == 200
        )
        cart = customer.post(f"{P}/cart/items", json={"product_id": "chaat-club-1"}).json()
        solo_totals = {group["shop"]["id"]: group["total"] for group in cart["groups"]}
        request = {"key": "upi-shop-payment-test", "expected_total": cart["total"]}
        assert customer.post(f"{P}/checkout/upi", json=request).status_code == 409
        ember_path = f"{P}/checkout/shops/ember-pizza"
        chaat_path = f"{P}/checkout/shops/chaat-club"
        request["method"] = "upi"
        chaat = request | {"expected_total": solo_totals["chaat-club"]}
        assert customer.post(chaat_path, json=chaat).status_code == 409
        assert customer.get(f"{P}/cart").json()["count"] == 2
        request["expected_total"] = solo_totals["ember-pizza"]
        assert customer.post(ember_path, json=request | {"expected_total": 1}).status_code == 409

        placed = customer.post(ember_path, json=request)
        assert placed.status_code == 201
        order = placed.json()
        assert "prep_minutes" not in order["shops"][0]
        assert order["paid_at"] is None
        assert customer.post(ember_path, json=request).json()["id"] == order["id"]
        remaining = customer.get(f"{P}/cart").json()
        assert [group["shop"]["id"] for group in remaining["groups"]] == ["chaat-club"]
        assert [ticket["shop_id"] for ticket in order["shops"]] == ["ember-pizza"]
        assert order["total"] == solo_totals["ember-pizza"]
        assert order["shops"][0]["payment_status"] == "pending"
        assert (
            other.put(chaat_settings, json={"upi_id": "chaat.fixture@banktest"} | reauth).status_code == 200
        )
        second_order = customer.post(chaat_path, json=chaat).json()
        assert second_order["id"] != order["id"]
        assert [ticket["shop_id"] for ticket in second_order["shops"]] == ["chaat-club"]
        assert second_order["shops"][0]["upi_payment"]["payee"] == "chaat.fixture@banktest"
        assert customer.get(f"{P}/cart").json()["count"] == 0
        assert kitchen.put(ember_settings, json={"upi_id": "ember.new@banktest"} | reauth).status_code == 200
        detail = customer.get(f"{P}/orders/{order['id']}").json()
        first = next(ticket for ticket in detail["shops"] if ticket["shop_id"] == "ember-pizza")
        upi = first["upi_payment"]
        assert upi["payee"] == ember_payee["upi_id"]
        uri = urlsplit(upi["uri"])
        fields = parse_qs(uri.query)
        amount = first["subtotal"] - first["discount"]
        assert (uri.scheme, uri.netloc) == ("upi", "pay")
        assert fields["am"] == [f"{amount // 100}.{amount % 100:02d}"]
        assert fields["tr"] == [first["id"]]
        assert fields["pa"] == [ember_payee["upi_id"]]
        assert fields["mc"] == ["5812"] and fields["cu"] == ["INR"]
        qr = customer.get(upi["qr_url"])
        assert qr.status_code == 200 and qr.headers["content-type"] == "image/png"
        assert qr.content.startswith(b"\x89PNG\r\n\x1a\n")
        inline = order["shops"][0]["upi_payment"]["qr_data_url"]
        assert inline.startswith("data:image/png;base64,")
        assert b64decode(inline.split(",", 1)[1], validate=True) == qr.content
        assert upi["qr_data_url"] == inline
        assert "upi_payment" not in customer.get(f"{P}/orders").json()[0]["shops"][0]
        assert other.get(upi["qr_url"]).status_code == 403

        order_path = f"{P}/admin/orders/{first['id']}"
        confirm = f"{order_path}/confirm-upi"
        receipt = {"bank_reference": "fixture000001"}
        assert kitchen.patch(order_path, json={"status": "accepted"}).status_code == 409
        assert customer.post(confirm, json=receipt).status_code == 403
        assert other.post(confirm, json=receipt).status_code == 404
        confirmed = kitchen.post(confirm, json=receipt).json()
        assert confirmed["payment_status"] == "confirmed" and confirmed["status"] == "accepted"
        assert customer.get(f"{P}/orders/{order['id']}").json()["shops"][0]["status"] == "accepted"
        assert kitchen.post(confirm, json=receipt).status_code == 200
        assert kitchen.post(confirm, json={"bank_reference": "fixture999999"}).status_code == 409
        assert customer.get(upi["qr_url"]).status_code == 404
        assert "upi_payment" not in customer.get(f"{P}/orders/{order['id']}").json()["shops"][0]
        assert kitchen.patch(order_path, json={"status": "accepted"}).status_code == 200
        assert customer.get(f"{P}/orders/{order['id']}").json()["paid_at"] is not None
        assert customer.get(f"{P}/orders/{second_order['id']}").json()["paid_at"] is None

        second = f"{P}/admin/orders/{second_order['shops'][0]['id']}/confirm-upi"
        assert other.post(second, json=receipt).status_code == 409
        assert kitchen.post(second).status_code == 404
        assert customer.post(second).status_code == 403
        assert other.post(second).status_code == 200
        assert owner.post(second, json={}).status_code == 200
        with SessionLocal() as db:
            ticket = db.get(ShopOrder, second_order["shops"][0]["id"])
            assert ticket.upi_bank_reference is None
            assert ticket.upi_confirmed_at is not None and ticket.upi_confirmed_by is not None
            events = db.scalars(select(SecurityEvent).where(
                SecurityEvent.action == "upi_payment_confirmed", SecurityEvent.resource_id == ticket.id,
            )).all()
            assert len(events) == 1 and events[0].actor_id == ticket.upi_confirmed_by
            assert ticket.status == "accepted"
            accepted_events = db.scalars(select(OrderEvent).where(OrderEvent.shop_order_id == ticket.id, OrderEvent.to_status == "accepted")).all()
            assert len(accepted_events) == 1 and accepted_events[0].actor_id == ticket.upi_confirmed_by
            notices = db.scalars(select(OrderNotification).where(OrderNotification.shop_order_id == ticket.id, OrderNotification.kind == "accepted")).all()
            assert len(notices) == 1
        assert customer.get(f"{P}/orders/{second_order['id']}").json()["paid_at"] is not None
