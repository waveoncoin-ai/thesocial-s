from fastapi.testclient import TestClient
from sqlalchemy import select

from app import api
from app.db import SessionLocal
from app.main import app
from app.legal import LEGAL_VERSION
from app.models import LoginLimit, User

API = "/api/v1"
SHOP_LOGIN = {"email": "ember-pizza@tiffinlane.test", "password": "test-shop-pass"}


def test_customer_phone_with_prefix_passes_to_shop_and_super_admin(monkeypatch):
    inbox: dict[str, str] = {}
    monkeypatch.setattr(api, "send_login_code", lambda email, code: inbox.__setitem__(email, code))

    with (
        TestClient(app, base_url="https://testserver") as cust1,
        TestClient(app, base_url="https://testserver") as cust2,
        TestClient(app, base_url="https://testserver") as vendor,
        TestClient(app, base_url="https://testserver") as owner,
    ):
        for bad_phone in ("123456789", "09876543210", "+19876543210", "abcdefghij", ""):
            assert cust1.post(
                f"{API}/auth/email-code",
                json={"accepted_legal": True, "legal_version": LEGAL_VERSION, "email": "first@example.com", "name": "Harsh", "phone": bad_phone},
            ).status_code == 422

        assert cust1.post(
            f"{API}/auth/email-code",
            json={"accepted_legal": True, "legal_version": LEGAL_VERSION, "email": "first@example.com", "name": "Harsh Rao", "phone": "9876543210"},
        ).status_code == 200
        verified1 = cust1.post(
            f"{API}/auth/email-code/verify",
            json={
                "email": "first@example.com",
                "accepted_legal": True,
                "legal_version": LEGAL_VERSION,
                "code": inbox["first@example.com"],
                "name": "Harsh Rao",
                "phone": "9876543210",
            },
        )
        assert verified1.status_code == 200
        assert verified1.json()["name"] == "Harsh Rao"
        assert verified1.json()["phone"] == "+919876543210"

        # Another customer email can enter the same unverified phone number without error.
        assert cust2.post(
            f"{API}/auth/email-code",
            json={"accepted_legal": True, "legal_version": LEGAL_VERSION, "email": "second@example.com", "name": "Second Guest", "phone": "+91 98765 43210"},
        ).status_code == 200
        verified2 = cust2.post(
            f"{API}/auth/email-code/verify",
            json={
                "email": "second@example.com",
                "accepted_legal": True,
                "legal_version": LEGAL_VERSION,
                "code": inbox["second@example.com"],
                "name": "Second Guest",
                "phone": "+91 98765 43210",
            },
        )
        assert verified2.status_code == 200 and verified2.json()["phone"] == "+919876543210"

        cart = cust1.post(f"{API}/cart/items", json={"product_id": "ember-pizza-1"}).json()
        placed = cust1.post(
            f"{API}/checkout/upi",
            json={"key": "customer-phone-order-1", "expected_total": cart["total"]},
        )
        assert placed.status_code == 201
        ticket_id = placed.json()["shops"][0]["id"]

        with SessionLocal() as db:
            user = db.scalar(select(User).where(User.email == "first@example.com"))
            assert user and user.phone == "+919876543210" and user.name == "Harsh Rao"
            db.query(LoginLimit).delete()
            db.commit()

        assert vendor.post(f"{API}/auth/admin", json=SHOP_LOGIN | {"expected_role": "shop_admin"}).status_code == 200
        assert owner.post(
            f"{API}/auth/admin",
            json={"email": "super@tiffinlane.test", "password": "test-admin-pass", "expected_role": "super_admin"},
        ).status_code == 200

        for client in (vendor, owner):
            orders = client.get(f"{API}/admin/dashboard").json()["orders"]
            matching = next(row for row in orders if row["id"] == ticket_id)
            assert matching["customer_name"] == "Harsh Rao"
            assert matching["customer_phone"] == "+919876543210"

        order_path = f"{API}/admin/orders/{ticket_id}"
        assert vendor.patch(order_path, json={"status": "accepted"}).status_code == 409
        assert vendor.post(
            f"{order_path}/confirm-upi", json={"bank_reference": "customerphone001"}
        ).status_code == 200
        response = vendor.patch(order_path, json={"status": "accepted"})
        assert response.status_code == 200
        accepted = response.json()
        assert accepted["customer_name"] == "Harsh Rao"
        assert accepted["customer_phone"] == "+919876543210"
