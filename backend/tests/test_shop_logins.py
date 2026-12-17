from fastapi.testclient import TestClient
from sqlalchemy import select

from app.db import SessionLocal
from app.main import app
from app.models import Shop, User
from app.security import valid_password

API = "/api/v1"
SHOPS = f"{API}/admin/shops"
PASSWORD = f"{API}/auth/shop-password"
LOGIN = {"email": "spice-route@example.test", "password": "Z7!m2AbX"}
SHOP = {"name": "Spice Route", "cuisine": "Indian", "stall": "B04"}
CREDENTIALS = {"login_email": " Spice-Route@example.test ", "initial_password": LOGIN["password"]}


def sign_in_super(client):
    assert client.post(f"{API}/auth/admin", json={
        "email": "super@tiffinlane.test", "password": "test-admin-pass",
    }).status_code == 200


def test_super_admin_provisions_shop_login_and_owner_can_change_it(customer):
    with TestClient(app, base_url="https://testserver") as super_admin, TestClient(app, base_url="https://testserver") as owner, TestClient(app, base_url="https://testserver") as other_session:
        sign_in_super(super_admin)
        assert super_admin.post(SHOPS, json=SHOP).status_code == 422
        for invalid in ("abc1234", "abc123456", " " * 8):
            rejected = super_admin.post(SHOPS, json=SHOP | CREDENTIALS | {"initial_password": invalid})
            assert rejected.status_code == 422
        created = super_admin.post(SHOPS, json=SHOP | CREDENTIALS)
        assert created.status_code == 201, created.text
        shop_id = created.json()["id"]
        assert created.json()["login_email"] == LOGIN["email"]
        assert LOGIN["password"] not in created.text
        with SessionLocal() as db:
            account = db.scalar(select(User).where(User.email == LOGIN["email"]))
            assert account.role == "shop_admin" and account.shop_id == shop_id
            assert account.password_hash != LOGIN["password"]
            assert valid_password(LOGIN["password"], account.password_hash)
        duplicate = super_admin.post(SHOPS, json=SHOP | CREDENTIALS | {"name": "Uncreated"})
        assert duplicate.status_code == 409
        with SessionLocal() as db:
            assert db.get(Shop, "uncreated") is None

        assert owner.post(f"{API}/auth/admin", json=LOGIN).status_code == 200
        assert other_session.post(f"{API}/auth/admin", json=LOGIN).status_code == 200
        assert owner.get(f"{API}/auth/me").json()["password_change_required"] is True
        assert owner.get(f"{API}/admin/dashboard").status_code == 403
        assert owner.post(SHOPS, json=SHOP | CREDENTIALS).status_code == 403
        for client in (super_admin, customer):
            assert client.put(PASSWORD, json={
                "current_password": LOGIN["password"], "new_password": "Replacement test password 456",
            }).status_code == 403

        new_password = "Replacement test password 456"
        assert owner.put(PASSWORD, json={"current_password": "wrong", "new_password": new_password}).status_code == 400
        malformed = owner.put(PASSWORD, json={"current_password": [LOGIN["password"]], "new_password": new_password})
        assert malformed.status_code == 422 and LOGIN["password"] not in malformed.text
        assert owner.put(PASSWORD, json={"current_password": LOGIN["password"], "new_password": "short"}).status_code == 422
        assert owner.put(PASSWORD, json={"current_password": LOGIN["password"], "new_password": new_password}).status_code == 200
        assert owner.get(f"{API}/auth/me").status_code == 200
        own_shops = owner.get(f"{API}/admin/dashboard").json()["shops"]
        assert [shop["id"] for shop in own_shops] == [shop_id]
        assert "login_email" not in own_shops[0]
        assert "login_email" not in customer.get(f"{API}/shops/{shop_id}").json()["shop"]
        assert owner.get(f"{API}/auth/me").json()["password_change_required"] is False
        assert other_session.get(f"{API}/auth/me").status_code == 401
        assert other_session.post(f"{API}/auth/admin", json=LOGIN).status_code == 401
        assert other_session.post(f"{API}/auth/admin", json=LOGIN | {"password": new_password}).status_code == 200
        assert super_admin.delete(f"{SHOPS}/{shop_id}").status_code == 200
        assert owner.get(f"{API}/auth/me").status_code == 401
        assert other_session.post(f"{API}/auth/admin", json=LOGIN | {"password": new_password}).status_code == 401


def test_super_admin_can_provision_a_shop_with_no_existing_login():
    with SessionLocal() as db:
        db.add(Shop(id="legacy", name="Legacy Shop", cuisine="Indian", stall="B09", photo="curry"))
        db.commit()
    with TestClient(app, base_url="https://testserver") as super_admin:
        sign_in_super(super_admin)
        credentials = CREDENTIALS | {"initial_password": "Initial test password 123"}
        assert super_admin.post(f"{SHOPS}/ember-pizza/login", json=credentials).status_code == 409
        assert super_admin.post(f"{SHOPS}/legacy/login", json=CREDENTIALS | {"initial_password": "Z7!m2Ab"}).status_code == 422
        assert super_admin.post(f"{SHOPS}/legacy/login", json=CREDENTIALS).status_code == 201
        assert super_admin.post(f"{SHOPS}/legacy/login", json=credentials).status_code == 409
        shops = super_admin.get(f"{API}/admin/dashboard").json()["shops"]
        assert next(shop for shop in shops if shop["id"] == "legacy")["login_email"] == LOGIN["email"]
