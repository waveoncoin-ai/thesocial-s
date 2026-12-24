from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.legal import LEGAL_VERSION
from app.main import app
from app.models import SecurityEvent, User

API = "/api/v1"
LEGAL = {"accepted_legal": True, "legal_version": LEGAL_VERSION}


def test_sign_in_requires_explicit_current_acknowledgement(email_outbox):
    email = "legal@example.com"
    with TestClient(app, base_url="https://testserver") as client:
        path = f"{API}/auth/email-code"
        for body in ({}, LEGAL | {"accepted_legal": False}, LEGAL | {"accepted_legal": "true"}, LEGAL | {"legal_version": "old"}):
            assert client.post(path, json={"email": email} | body).status_code == 422
        assert email not in email_outbox
        assert client.post(path, json={"email": email} | LEGAL).status_code == 200
        code = {"email": email, "code": email_outbox[email]}
        assert client.post(f"{path}/verify", json=code).status_code == 422
        assert client.post(f"{path}/verify", json=code | LEGAL | {"accepted_legal": False}).status_code == 422
        assert client.get(f"{API}/auth/me").status_code == 401
        response = client.post(f"{path}/verify", json=code | LEGAL)
        assert response.status_code == 200
        user = response.json()
        assert user["legal_version"] == LEGAL_VERSION and user["legal_accepted_at"]
        assert client.get(f"{API}/auth/me").json()["legal_accepted_at"] == user["legal_accepted_at"]
        assert client.post(f"{API}/auth/legal-acceptance", json=LEGAL).json()["legal_accepted_at"] == user["legal_accepted_at"]
        with SessionLocal() as db:
            events = db.scalars(select(SecurityEvent).where(SecurityEvent.actor_id == user["id"], SecurityEvent.action == "customer_legal_accepted")).all()
            assert len(events) == 1 and events[0].resource_id == LEGAL_VERSION


def test_existing_customer_keeps_history_but_must_accept_before_new_order(customer):
    cart = customer.post(f"{API}/cart/items", json={"product_id": "chaat-club-1"}).json()
    path = f"{API}/checkout/shops/chaat-club"
    placed = customer.post(path, json={"key": uuid4().hex, "expected_total": cart["total"], "method": "cash"})
    assert placed.status_code == 201
    order = placed.json()
    profile = customer.get(f"{API}/auth/me").json()
    with SessionLocal() as db:
        user = db.get(User, profile["id"])
        user.legal_version = "older-release"
        db.commit()
    assert customer.get(f"{API}/orders/{order['id']}").status_code == 200
    cart = customer.post(f"{API}/cart/items", json={"product_id": "chaat-club-1"}).json()
    body = {"key": uuid4().hex, "expected_total": cart["total"], "method": "cash"}
    assert customer.post(path, json=body).status_code == 428
    assert customer.get(f"{API}/cart").json()["count"] == 1
    assert customer.post(f"{API}/auth/legal-acceptance", json=LEGAL | {"legal_version": "old"}).status_code == 422
    assert customer.post(f"{API}/auth/legal-acceptance", json=LEGAL).status_code == 200
    assert customer.post(path, json=body).status_code == 201


def test_acceptance_endpoint_is_not_anonymous_or_staff():
    with TestClient(app, base_url="https://testserver") as client:
        assert client.post(f"{API}/auth/legal-acceptance", json=LEGAL).status_code == 401
        assert client.post(f"{API}/auth/admin", json={"email": "chaat-club@tiffinlane.test", "password": "test-shop-pass"}).status_code == 200
        assert client.post(f"{API}/auth/legal-acceptance", json=LEGAL).status_code == 403
