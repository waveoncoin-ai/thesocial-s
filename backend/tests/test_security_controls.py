import hashlib
from base64 import b64encode
from dataclasses import replace
from datetime import timedelta
from http.cookies import SimpleCookie
from io import BytesIO

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app import api, security
from app.config import settings
from app.db import SessionLocal
from app.dish_photos import dish_photo
from app.email_delivery import EmailDeliveryError
from app.main import app
from app.legal import LEGAL_VERSION
from app.models import EmailOtp, LoginLimit, User, UserSession, utcnow

API = "/api/v1"
LEGAL = {"accepted_legal": True, "legal_version": LEGAL_VERSION}
SHOP_LOGIN = {"email": "ember-pizza@tiffinlane.test", "password": "test-shop-pass"}


def sign_in_customer(client, email, email_outbox):
    issued = client.post(f"{API}/auth/email-code", json=LEGAL | {"email": email})
    assert issued.status_code == 200
    verified = client.post(
        f"{API}/auth/email-code/verify", json=LEGAL | {"email": email, "code": email_outbox[email]}
    )
    assert verified.status_code == 200
    assert verified.json()["role"] == "customer"


def test_admin_login_and_dashboard_enforce_the_requested_role():
    accounts = {
        "shop_admin": SHOP_LOGIN,
        "super_admin": {"email": settings.super_email, "password": "test-admin-pass"},
    }
    for role, credentials in accounts.items():
        wrong_role = "super_admin" if role == "shop_admin" else "shop_admin"
        with TestClient(app, base_url="https://testserver") as client:
            path = f"{API}/auth/admin"
            assert client.post(path, json=credentials | {"expected_role": wrong_role}).status_code == 401
            assert client.get(f"{API}/auth/me").status_code == 401
            assert client.post(path, json=credentials | {"expected_role": role}).json()["role"] == role
            dashboard = f"{API}/admin/dashboard"
            assert client.get(dashboard, params={"expected_role": wrong_role}).status_code == 403
            assert client.get(dashboard, params={"expected_role": role}).status_code == 200


def test_admin_role_boundaries(customer):
    branding = {
        "name": "Audit Court",
        "tagline": "Food together",
        "headline": "Visit today",
        "intro": "Explore local kitchens",
        "shop_label": "Stall",
    }
    global_actions = [
        (
            "POST",
            "/shops",
            {"name": "Test Shop", "cuisine": "Indian", "stall": "S07"},
        ),
        ("PUT", "/branding", branding),
        ("GET", "/themes", None),
        ("POST", "/themes", {"name": "Test draft", "tokens": {}}),
        ("POST", "/themes/default/publish", None),
        ("POST", "/themes/default/restore", None),
        (
            "POST",
            "/theme-schedules",
            {
                "theme_id": "default",
                "starts_at": "2030-01-01T12:00:00+05:30",
                "ends_at": "2030-01-01T13:00:00+05:30",
            },
        ),
        ("DELETE", "/theme-schedules/test-schedule", None),
    ]
    shop_actions = [
        ("GET", "/dashboard", None),
        ("PATCH", "/orders/test-ticket", {"status": "accepted"}),
        (
            "POST",
            "/shops/ember-pizza/products",
            {
                "name": "Audit toast",
                "description": "Toast with butter",
                "category": "Sides",
                "price": 5000,
            },
        ),
        ("PATCH", "/products/ember-pizza-1", {"available": False}),
        ("DELETE", "/products/ember-pizza-1", None),
        ("PATCH", "/shops/ember-pizza", {"accepting": False}),
    ]
    with TestClient(app, base_url="https://testserver") as guest, TestClient(app, base_url="https://testserver") as shop, TestClient(app, base_url="https://testserver") as owner:
        assert shop.post(f"{API}/auth/admin", json=SHOP_LOGIN).status_code == 200
        owner_login = {"email": settings.super_email, "password": "test-admin-pass"}
        assert owner.post(f"{API}/auth/admin", json=owner_login).status_code == 200

        for method, path, body in global_actions + shop_actions:
            route = f"{API}/admin{path}"
            assert guest.request(method, route, json=body).status_code == 401, route
            assert customer.request(method, route, json=body).status_code == 403, route

        for method, path, body in global_actions:
            route = f"{API}/admin{path}"
            assert shop.request(method, route, json=body).status_code == 403, route

        shop_dashboard = shop.get(f"{API}/admin/dashboard").json()
        assert [row["id"] for row in shop_dashboard["shops"]] == ["ember-pizza"]
        assert {row["shop_id"] for row in shop_dashboard["products"]} == {"ember-pizza"}
        assert len(owner.get(f"{API}/admin/dashboard").json()["shops"]) == 6
        assert owner.get(f"{API}/admin/themes").status_code == 200
        assert owner.put(f"{API}/admin/branding", json=branding).status_code == 200

        shop_path = f"{API}/admin/shops"
        assert shop.patch(f"{shop_path}/ember-pizza", json={"accepting": False}).json()["accepting"] is False
        assert shop.patch(f"{shop_path}/ember-pizza", json={"active": False}).status_code == 403
        assert shop.patch(f"{shop_path}/chaat-club", json={"accepting": False}).status_code == 404
        assert owner.patch(f"{shop_path}/chaat-club", json={"accepting": False}).json()["accepting"] is False


def test_sessions_rotate_expire_and_revoke():
    with TestClient(app, base_url="https://testserver") as shop:
        signed_in = shop.post(f"{API}/auth/admin", json=SHOP_LOGIN)
        assert signed_in.status_code == 200
        cookie = SimpleCookie(signed_in.headers["set-cookie"])[security.SESSION]
        assert cookie["httponly"]
        assert cookie["samesite"].lower() == "lax"
        assert cookie["path"] == "/"
        assert int(cookie["max-age"]) == 12 * 60 * 60

        assert shop.post(f"{API}/auth/admin", json=SHOP_LOGIN).status_code == 200
        rotated = shop.cookies[security.SESSION]
        assert rotated != cookie.value
        with SessionLocal() as db:
            assert db.get(UserSession, security.session_digest(cookie.value)) is None
            assert db.get(UserSession, rotated) is None
            session = db.get(UserSession, security.session_digest(rotated))
            assert session is not None
            session.expires = utcnow() - timedelta(seconds=1)
            db.commit()
        assert shop.get(f"{API}/auth/me").status_code == 401

        assert shop.post(f"{API}/auth/admin", json=SHOP_LOGIN).status_code == 200
        active = security.session_digest(shop.cookies[security.SESSION])
        assert shop.post(f"{API}/auth/logout").status_code == 200
        assert security.SESSION not in shop.cookies
        assert shop.get(f"{API}/auth/me").status_code == 401
        with SessionLocal() as db:
            assert db.get(UserSession, active) is None


def test_disabled_admin_loses_access():
    with TestClient(app, base_url="https://testserver") as shop:
        signed_in = shop.post(f"{API}/auth/admin", json=SHOP_LOGIN)
        assert signed_in.status_code == 200
        with SessionLocal() as db:
            token = shop.cookies[security.SESSION]
            session = db.get(UserSession, security.session_digest(token))
            user = db.get(User, session.user_id)
            assert user.password_hash != SHOP_LOGIN["password"]
            assert security.valid_password(SHOP_LOGIN["password"], user.password_hash)
            user.active = False
            db.commit()
        assert shop.get(f"{API}/admin/dashboard").status_code == 401
        assert shop.post(f"{API}/auth/admin", json=SHOP_LOGIN).status_code == 401


def test_staff_login_upgrades_a_legacy_scrypt_hash():
    salt = bytes.fromhex("11111111111111111111111111111111")
    key = hashlib.scrypt(SHOP_LOGIN["password"].encode(), salt=salt, n=16384, r=8, p=1)
    with SessionLocal() as db:
        owner = db.scalar(select(User).where(User.email == SHOP_LOGIN["email"]))
        owner.password_hash = f"{salt.hex()}:{key.hex()}"
        db.commit()
    with TestClient(app, base_url="https://testserver") as client:
        assert client.post(f"{API}/auth/admin", json=SHOP_LOGIN).status_code == 200
    with SessionLocal() as db:
        owner = db.scalar(select(User).where(User.email == SHOP_LOGIN["email"]))
        assert owner.password_hash.startswith("$argon2id$")
        assert security.valid_password(SHOP_LOGIN["password"], owner.password_hash)


@pytest.mark.parametrize("state", ["expired", "attempts exhausted", "used"])
def test_otp_cannot_be_used_after_expiry_limit_or_consumption(state, email_outbox):
    email = "expiry@example.com"
    endpoint = f"{API}/auth/email-code"
    with TestClient(app, base_url="https://testserver") as client:
        response = client.post(endpoint, json=LEGAL | {"email": email})
        assert response.status_code == 200
        assert client.post(endpoint, json=LEGAL | {"email": email}).status_code == 429
        payload = LEGAL | {"email": email, "code": email_outbox[email]}

        if state == "used":
            assert client.post(f"{endpoint}/verify", json=payload).status_code == 200
        else:
            with SessionLocal() as db:
                record = db.get(EmailOtp, security.digest(f"email-code-address:{email}"))
                if state == "expired":
                    record.expires = utcnow() - timedelta(seconds=1)
                else:
                    record.attempts = 5
                db.commit()
        assert client.post(f"{endpoint}/verify", json=payload).status_code == 401


@pytest.mark.parametrize(
    ("bucket", "attempts", "path", "body", "after_reset"),
    [
        (f"admin-email:{SHOP_LOGIN['email']}", 8, "/auth/admin", SHOP_LOGIN, 200),
        ("admin-ip:127.0.0.1", 15, "/auth/admin", SHOP_LOGIN, 200),
        ("email-code-ip:127.0.0.1", 60, "/auth/email-code", LEGAL | {"email": "throttled@example.com"}, 200),
        (
            "email-code-verify-ip:127.0.0.1",
            120,
            "/auth/email-code/verify",
            LEGAL | {"email": "throttled@example.com", "code": "123456"},
            401,
        ),
    ],
)
def test_auth_throttles_refuse_exhausted_budgets_and_reset(
    bucket, attempts, path, body, after_reset
):
    key = security.digest(bucket)
    with SessionLocal() as db:
        db.add(LoginLimit(key=key, attempts=attempts, expires=utcnow() + timedelta(minutes=10)))
        db.commit()

    with TestClient(app, base_url="https://testserver", client=("127.0.0.1", 50000)) as client:
        assert client.post(f"{API}{path}", json=body).status_code == 429
        with SessionLocal() as db:
            db.get(LoginLimit, key).expires = utcnow() - timedelta(seconds=1)
            db.commit()
        assert client.post(f"{API}{path}", json=body).status_code == after_reset


@pytest.mark.parametrize("format_name", ["JPEG", "PNG", "WEBP", "GIF"])
def test_dish_photo_accepts_only_supported_formats_and_normalizes_size(format_name):
    upload = BytesIO()
    Image.new("RGB", (1200, 600), "brown").save(upload, format=format_name)
    encoded = b64encode(upload.getvalue()).decode("ascii")
    if format_name == "GIF":
        with pytest.raises(HTTPException) as rejected:
            dish_photo(encoded)
        assert rejected.value.status_code == 422
    else:
        with Image.open(BytesIO(dish_photo(encoded))) as result:
            assert result.format == "WEBP"
            assert result.size == (1000, 500)


def test_customer_sessions_have_separate_carts_and_order_history(customer, email_outbox):
    cart = customer.post(f"{API}/cart/items", json={"product_id": "ember-pizza-1"}).json()
    with TestClient(app, base_url="https://testserver") as other:
        sign_in_customer(other, "other-customer@example.com", email_outbox)
        assert other.get(f"{API}/cart").json()["count"] == 0
        assert cart["count"] == 1

        placed = customer.post(
            f"{API}/checkout/upi",
            json={
                "key": "audit-customer-isolation",
                "expected_total": cart["total"],
            },
        )
        assert placed.status_code == 201
        order_id = placed.json()["id"]
        assert customer.get(f"{API}/orders/{order_id}").status_code == 200
        assert other.get(f"{API}/orders").json() == []
        assert other.get(f"{API}/orders/{order_id}").status_code == 404


def test_origin_and_private_api_headers(customer, monkeypatch):
    from app import main

    origin = "https://testserver"
    monkeypatch.setattr(main, "settings", replace(settings, allowed_origins=(origin,)))
    headers = {"Origin": origin, "Sec-Fetch-Site": "same-origin"}
    item = {"product_id": "ember-pizza-1"}
    assert customer.post(f"{API}/cart/items", json=item, headers=headers).status_code == 200
    headers["Sec-Fetch-Site"] = "cross-site"
    assert customer.post(f"{API}/cart/items", json=item, headers=headers).status_code == 403
    assert customer.get(f"{API}/cart").json()["count"] == 1
    for path in ("/auth/me", "/cart", "/orders", "/admin/dashboard"):
        response = customer.get(f"{API}{path}")
        assert response.headers["Cache-Control"] == "no-store"
        assert response.headers["X-Content-Type-Options"] == "nosniff"


def test_runtime_requires_email_settings_and_accepts_only_upi():
    with pytest.raises(RuntimeError, match="APP_SECRET"):
        replace(settings, secret="short").validate()
    with pytest.raises(RuntimeError, match="BREVO_API_KEY"):
        replace(settings, brevo_api_key="", resend_api_key="").validate()

    with TestClient(app, base_url="https://testserver") as client:
        assert client.post(f"{API}/auth/otp", json={"phone": "9000000006"}).status_code == 404
        assert client.post(f"{API}/checkout/sandbox", json={}).status_code == 404
        assert client.get(f"{API}/health").json() == {"status": "ok"}
        assert client.post(
            f"{API}/checkout/shops/ember-pizza",
            json={"method": "sandbox", "key": "invalid-payment-method", "expected_total": 100},
        ).status_code == 422
        login = client.post(f"{API}/auth/admin", json=SHOP_LOGIN)
        assert login.status_code == 200
        assert SimpleCookie(login.headers["set-cookie"])[security.SESSION]["secure"]
        assert client.get(f"{API}/auth/me").status_code == 200


def test_email_code_recovers_from_delivery_failure_and_is_single_use(customer, monkeypatch):
    delivered = {}

    def unavailable(email, code):
        raise EmailDeliveryError()

    def send(email, code):
        delivered[email] = code

    monkeypatch.setattr(api, "send_login_code", unavailable)
    with TestClient(app, base_url="https://testserver") as client:
        legacy_token = "legacy-session-fixture"
        with SessionLocal() as db:
            previous = db.scalar(select(User).where(User.email == "customer@example.com"))
            db.add(UserSession(
                token=security.digest(legacy_token), user_id=previous.id,
                expires=utcnow() + timedelta(minutes=10),
            ))
            db.commit()
        client.cookies[security.SESSION] = legacy_token
        assert client.get(f"{API}/auth/me").status_code == 401

        email = "delivery@example.com"
        data = LEGAL | {"email": " Delivery@example.com "}
        path = f"{API}/auth/email-code"
        assert client.post(path, json=data).status_code == 503
        monkeypatch.setattr(api, "send_login_code", send)
        issued = client.post(path, json=data)
        assert issued.status_code == 200
        assert issued.json() == {"expires_in": 300}
        assert client.post(path, json=data).status_code == 429
        code = LEGAL | {"email": email, "code": delivered[email]}
        signed_in = client.post(f"{path}/verify", json=code)
        assert signed_in.status_code == 200
        assert signed_in.json()["email"] == email
        assert SimpleCookie(signed_in.headers["set-cookie"])[security.SESSION]["secure"]
        assert client.get(f"{API}/auth/me").json()["role"] == "customer"
        assert client.post(f"{path}/verify", json=code).status_code == 401


def test_email_verification_cannot_open_a_staff_account(monkeypatch):
    received = {}
    monkeypatch.setattr(api, "send_login_code", received.__setitem__)
    email = "staff@example.com"
    with SessionLocal() as db:
        staff = db.scalar(select(User).where(User.email == SHOP_LOGIN["email"]))
        staff.email = email
        db.commit()
    with TestClient(app, base_url="https://testserver") as client:
        path = f"{API}/auth/email-code"
        assert client.post(path, json=LEGAL | {"email": email}).status_code == 200
        response = client.post(f"{path}/verify", json=LEGAL | {"email": email, "code": received[email]})
        assert response.status_code == 403
        assert client.get(f"{API}/auth/me").status_code == 401


def test_email_codes_require_a_deliverable_address():
    with TestClient(app, base_url="https://testserver") as client:
        path = f"{API}/auth/email-code"
        assert client.post(path, json=LEGAL | {"email": "customer@example.test"}).status_code == 422
        assert client.post(
            f"{path}/verify", json=LEGAL | {"email": "customer@example.test", "code": "123456"}
        ).status_code == 422
