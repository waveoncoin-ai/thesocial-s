from dataclasses import replace
from datetime import timedelta
from uuid import uuid4

from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import Request
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app import web_push
from app.db import SessionLocal
from app.main import app
from app.models import OrderNotification, PushDelivery, PushSubscription, PushTest, utcnow
from app.notifications import _version
from app.security import SESSION

P = "/api/v1"
INBOX = f"{P}/notifications"
RECEIVER_PUBLIC = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
RECEIVER_AUTH = "BTBZMqHH6r4Tts7J_aSIgg"


def test_push_requires_explicit_credentials(monkeypatch):
    original = web_push.settings
    monkeypatch.setattr(web_push, "settings", replace(original, push_private_key="", push_subject=""))
    web_push.credentials.cache_clear()
    try:
        assert web_push.public_key() is None
        monkeypatch.setattr(web_push, "settings", replace(original, push_subject="mailto:alerts@example.com"))
        web_push.credentials.cache_clear()
        first = web_push.public_key()
        assert first and len(first) == 87
        web_push.credentials.cache_clear()
        assert web_push.public_key() == first
    finally:
        web_push.credentials.cache_clear()


def shop_login(client, shop):
    response = client.post(f"{P}/auth/admin", json={
        "email": f"{shop}@tiffinlane.test", "password": "test-shop-pass",
    })
    assert response.status_code == 200


def place_order(customer):
    cart = customer.post(f"{P}/cart/items", json={"product_id": "ember-pizza-1"}).json()
    payload = {"key": uuid4().hex, "expected_total": cart["total"], "shop_id": "ember-pizza"}
    response = customer.post(f"{P}/checkout/upi", json=payload)
    assert response.status_code == 201, response.text
    assert customer.post(f"{P}/checkout/upi", json=payload).json()["id"] == response.json()["id"]
    return response.json()


def test_vendor_and_customer_get_only_their_order_notifications(customer):
    with TestClient(app, base_url="https://testserver") as vendor, TestClient(app, base_url="https://testserver") as other:
        assert other.get(INBOX).status_code == 401
        assert other.get(f"{INBOX}/stream").status_code == 401
        shop_login(vendor, "ember-pizza")
        shop_login(other, "chaat-club")
        order = place_order(customer)
        alerts = vendor.get(INBOX).json()
        assert alerts["unread"] == 1
        notice, = alerts["notifications"]
        assert notice["kind"] == "new_order"
        assert notice["href"] == "/vendor-admin"
        requests = [
            Request({"type": "http", "headers": [(b"cookie", f"{SESSION}={client.cookies[SESSION]}".encode())]})
            for client in (vendor, other, customer)
        ]
        versions = [_version(request) for request in requests]
        assert versions == [(1, notice["id"], 1), (0, None, 0), (0, None, 0)]
        with SessionLocal() as db:
            db.get(OrderNotification, notice["id"]).href = "/admin"
            db.commit()
        assert vendor.get(INBOX).json()["notifications"][0]["href"] == "/vendor-admin"
        assert order["id"][:6].upper() in notice["message"]
        assert other.get(INBOX).json()["unread"] == 0
        assert other.post(f"{INBOX}/{notice['id']}/read").status_code == 404
        assert customer.get(INBOX).json()["notifications"] == []
        assert vendor.post(f"{INBOX}/{notice['id']}/read").status_code == 200
        assert vendor.get(INBOX).json()["unread"] == 0

        ticket = order["shops"][0]["id"]
        assert vendor.post(
            f"{P}/admin/orders/{ticket}/confirm-upi", json={"bank_reference": "PUSHFLOW001"}
        ).status_code == 200
        for status in ["accepted", "ready", "completed"]:
            payload = {"status": status, "pickup_code": order["pickup_code"]}
            for _ in range(2):
                response = vendor.patch(f"{P}/admin/orders/{ticket}", json=payload)
                assert response.status_code == 200, response.text

        feed = customer.get(INBOX).json()
        assert feed["unread"] == 3
        assert [item["kind"] for item in feed["notifications"]] == ["completed", "ready", "accepted"]
        assert {item["href"] for item in feed["notifications"]} == {f"/orders/{order['id']}"}
        accepted = feed["notifications"][-1]
        assert accepted["title"] == "Your order was accepted"
        with SessionLocal() as db:
            legacy_notice = db.get(OrderNotification, accepted["id"])
            legacy_notice.kind = "preparing"
            legacy_notice.title = "Your order is being prepared"
            db.commit()
        legacy = customer.get(INBOX).json()["notifications"][-1]
        assert (legacy["kind"], legacy["title"]) == ("accepted", accepted["title"])
        assert vendor.get(INBOX).json()["notifications"][0]["read"] is True
        assert customer.post(f"{INBOX}/read-all").status_code == 200
        assert customer.get(INBOX).json()["unread"] == 0


def test_push_is_queued_retried_and_removed_when_the_vendor_signs_out(customer, monkeypatch):
    deliveries = []
    with TestClient(app, base_url="https://testserver") as vendor:
        monkeypatch.setattr(web_push, "settings", replace(web_push.settings, push_subject="mailto:alerts@example.test"))
        web_push.credentials.cache_clear()
        try:
            def send(endpoint, notice_id, body):
                deliveries.append((endpoint, notice_id, body))
                return 503

            monkeypatch.setattr(web_push, "send_push", send)
            shop_login(vendor, "ember-pizza")
            assert vendor.get(INBOX).json()["push_key"]
            endpoint = "https://fcm.googleapis.com/fcm/send/test-subscription"
            assert vendor.put(f"{INBOX}/subscription", json={"endpoint": "https://example.test/alerts"}).status_code == 422
            assert vendor.put(f"{INBOX}/subscription", json={"endpoint": endpoint}).status_code == 200
            assert vendor.get(INBOX).json()["push_upgrade"] is True
            payload = {"endpoint": endpoint, "keys": {"p256dh": RECEIVER_PUBLIC, "auth": RECEIVER_AUTH}, "upgrade_only": True}
            with TestClient(app, base_url="https://testserver") as another_shop:
                shop_login(another_shop, "chaat-club")
                assert another_shop.put(f"{INBOX}/subscription", json=payload).status_code == 409
            assert vendor.put(f"{INBOX}/subscription", json=payload).status_code == 200
            assert vendor.get(INBOX).json()["push_upgrade"] is False
            place_order(customer)
            notice, = vendor.get(INBOX).json()["notifications"]
            web_push.dispatch_due()
            (sent_to, identifier, encrypted), = deliveries
            assert (sent_to, identifier) == (endpoint, notice["id"])
            assert encrypted[16:21] == b"\x00\x00\x10\x00A"
            assert b"new_order" not in encrypted
            with SessionLocal() as db:
                job = db.scalar(select(PushDelivery))
                assert job.attempts == 1
            assert vendor.post(f"{P}/auth/logout").status_code == 200
            with SessionLocal() as db:
                assert db.scalar(select(func.count()).select_from(PushSubscription)) == 0
                assert db.scalar(select(func.count()).select_from(PushDelivery)) == 0
        finally:
            web_push.credentials.cache_clear()


def test_device_check_runs_after_leaving_and_confirms_only_for_signed_in_recipient(customer, monkeypatch):
    sent = []
    monkeypatch.setattr(web_push, "settings", replace(web_push.settings, push_subject="mailto:test@example.org"))
    web_push.credentials.cache_clear()
    try:
        monkeypatch.setattr(web_push, "send_push", lambda *args: sent.append(args) or 201)
        endpoint = "https://fcm.googleapis.com/fcm/send/example"
        body = {"endpoint": endpoint, "keys": {"p256dh": RECEIVER_PUBLIC, "auth": RECEIVER_AUTH}}
        assert customer.post(f"{INBOX}/test").status_code == 409
        owner = customer.get(INBOX).json()["push_account"]
        assert customer.put(f"{INBOX}/subscription", json={**body, "account": "0" * 64}).status_code == 409
        assert customer.put(f"{INBOX}/subscription", json={**body, "account": owner}).status_code == 200
        assert customer.post(f"{INBOX}/test").status_code == 202
        assert customer.post(f"{INBOX}/test").status_code == 409
        assert customer.get(INBOX).json()["push_test"] == "queued"
        web_push.dispatch_tests()
        assert not sent
        with SessionLocal() as db:
            test = db.scalar(select(PushTest))
            test.due_at = utcnow() - timedelta(seconds=1)
            nonce = test.nonce
            db.commit()
        web_push.dispatch_tests()
        web_push.dispatch_tests()
        assert len(sent) == 1 and sent[0][:2] == (endpoint, 0)
        assert sent[0][2] and nonce.encode() not in sent[0][2]
        assert customer.get(INBOX).json()["push_test"] == "accepted"
        with TestClient(app, base_url="https://testserver") as other:
            shop_login(other, "chaat-club")
            assert other.post(f"{INBOX}/test/received", json={"nonce": nonce}).status_code == 404
        assert customer.post(f"{INBOX}/test/received", json={"nonce": nonce}).status_code == 200
        assert customer.get(INBOX).json()["push_test"] == "received"
        assert customer.get(INBOX).json()["unread"] == 0
        old = customer.get(INBOX).json()["push_device"]
        change = {**body, "endpoint": endpoint + "-new", "previous_device": old}
        assert customer.put(f"{INBOX}/subscription", json=change).status_code == 200
        assert customer.put(f"{INBOX}/subscription", json=change).status_code == 409
        assert customer.get(INBOX).json()["push_test"] is None
    finally:
        web_push.credentials.cache_clear()


def test_web_push_encryption_matches_rfc_8291(monkeypatch):
    private_number = int.from_bytes(web_push.decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), "big")
    sender = ec.derive_private_key(private_number, ec.SECP256R1())
    monkeypatch.setattr(ec, "generate_private_key", lambda _: sender)
    monkeypatch.setattr(web_push, "urandom", lambda _: web_push.decode("DGv6ra1nlYgDCS1FRnbzlw"))
    plaintext = web_push.decode("V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24")
    expected = web_push.decode(
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml"
        "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"
    ) + web_push.decode(
        "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs"
        "bI_0LpXMuGvnzQ"
    )
    assert web_push.encrypt_payload(plaintext, *web_push.receiver_keys(RECEIVER_PUBLIC, RECEIVER_AUTH)) == expected


def test_rejected_device_reports_reconnect_and_does_not_block_other_devices(customer, monkeypatch):
    sent = []
    monkeypatch.setattr(web_push, "settings", replace(web_push.settings, push_subject="mailto:alerts@example.test"))
    web_push.credentials.cache_clear()
    try:
        with TestClient(app, base_url="https://testserver") as first, TestClient(app, base_url="https://testserver") as second:
            for client, name in [(first, "expired-device"), (second, "working-device")]:
                shop_login(client, "ember-pizza")
                body = {"endpoint": "https://fcm.googleapis.com/fcm/send/" + name,
                        "keys": {"p256dh": RECEIVER_PUBLIC, "auth": RECEIVER_AUTH}}
                assert client.put(f"{INBOX}/subscription", json=body).status_code == 200
            def send(endpoint, notice_id, body):
                sent.append(endpoint)
                return 410 if endpoint.endswith("expired-device") else 201
            monkeypatch.setattr(web_push, "send_push", send)
            place_order(customer)
            web_push.dispatch_due()
            assert len(sent) == 2
            assert first.get(INBOX).json()["push_error"] == "expired"
            assert second.get(INBOX).json()["push_error"] is None
            assert first.post(f"{INBOX}/test").status_code == 409
            with SessionLocal() as db:
                assert db.scalar(select(func.count()).select_from(PushDelivery)) == 0
            new = {"endpoint": "https://fcm.googleapis.com/fcm/send/reconnected-device", "keys": {"p256dh": RECEIVER_PUBLIC, "auth": RECEIVER_AUTH}}
            assert first.put(f"{INBOX}/subscription", json=new).status_code == 200
            assert first.get(INBOX).json()["push_error"] is None
            place_order(customer)
            web_push.dispatch_due()
            assert len(sent) == 4 and sent.count(new["endpoint"]) == 1
    finally:
        web_push.credentials.cache_clear()
