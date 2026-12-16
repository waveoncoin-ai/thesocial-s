from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import settings
from app.db import SessionLocal
from app.main import app
from app.models import LoginLimit, SecurityEvent, User, UserSession
from app.security import SESSION, session_digest, valid_password
from app.seed import seed

API = "/api/v1"
SUPER_PASSWORD_PATH = f"{API}/auth/super-password"
SUPER_SECURITY_PATH = f"{API}/auth/super-security"
REVOKE_OTHERS_PATH = f"{API}/auth/super-sessions/revoke-others"
SHOP_LOGIN = {"email": "ember-pizza@tiffinlane.test", "password": "test-shop-pass"}


def sign_in_super(client: TestClient) -> None:
    response = client.post(
        f"{API}/auth/admin",
        json={"email": settings.super_email, "password": settings.super_password, "expected_role": "super_admin"},
    )
    assert response.status_code == 200, response.text


def test_super_admin_password_policy_rotation_and_seed_persistence(customer):
    with (
        TestClient(app, base_url="https://testserver") as super_primary,
        TestClient(app, base_url="https://testserver") as super_secondary,
        TestClient(app, base_url="https://testserver") as shop_client,
    ):
        sign_in_super(super_primary)
        sign_in_super(super_secondary)
        assert shop_client.post(f"{API}/auth/admin", json=SHOP_LOGIN).status_code == 200

        for client in (customer, shop_client):
            assert client.put(
                SUPER_PASSWORD_PATH,
                json={
                    "current_password": SHOP_LOGIN["password"],
                    "new_password": "Strong#SuperPass2026",
                    "confirm_password": "Strong#SuperPass2026",
                },
            ).status_code == 403
            assert client.get(SUPER_SECURITY_PATH).status_code == 403
            assert client.post(REVOKE_OTHERS_PATH).status_code == 403

        assert super_primary.get(SUPER_SECURITY_PATH).json()["active_sessions"] == 2

        for bad_new in (
            "short1!A",
            "nonumberorspecial",
            "MissingNumber!",
            "missingsymbol123",
            "Super@tiffinlane.test!1",
            "ContainsPassword!1",
            " LeadingSpace!12",
            settings.super_password,
        ):
            with SessionLocal() as db:
                db.query(LoginLimit).delete()
                db.commit()
            rejected = super_primary.put(
                SUPER_PASSWORD_PATH,
                json={
                    "current_password": settings.super_password,
                    "new_password": bad_new,
                    "confirm_password": bad_new,
                },
            )
            assert rejected.status_code == 422

        with SessionLocal() as db:
            db.query(LoginLimit).delete()
            db.commit()

        assert super_primary.put(
            SUPER_PASSWORD_PATH,
            json={
                "current_password": "wrong-password",
                "new_password": "Strong#SuperPass2026",
                "confirm_password": "Strong#SuperPass2026",
            },
        ).status_code == 400

        prior_token = super_primary.cookies[SESSION]
        updated = super_primary.put(
            SUPER_PASSWORD_PATH,
            json={
                "current_password": settings.super_password,
                "new_password": "Strong#SuperPass2026",
                "confirm_password": "Strong#SuperPass2026",
            },
        )
        assert updated.status_code == 200
        assert updated.json()["revoked_other_sessions"] == 1
        assert super_primary.cookies[SESSION] != prior_token
        assert super_secondary.get(SUPER_SECURITY_PATH).status_code == 401

        with SessionLocal() as db:
            account = db.scalar(select(User).where(User.email == settings.super_email))
            assert account and valid_password("Strong#SuperPass2026", account.password_hash)
            assert db.get(UserSession, session_digest(prior_token)) is None
            events = db.scalars(
                select(SecurityEvent.action).where(SecurityEvent.actor_id == account.id)
            ).all()
            assert "super_password_changed" in events

        # Seed restart with unchanged env must not overwrite the UI-updated password.
        seed()
        assert super_secondary.post(
            f"{API}/auth/admin",
            json={"email": settings.super_email, "password": settings.super_password, "expected_role": "super_admin"},
        ).status_code == 401
        assert super_secondary.post(
            f"{API}/auth/admin",
            json={"email": settings.super_email, "password": "Strong#SuperPass2026", "expected_role": "super_admin"},
        ).status_code == 200
        assert super_primary.get(SUPER_SECURITY_PATH).json()["active_sessions"] == 2
        revoked = super_primary.post(REVOKE_OTHERS_PATH)
        assert revoked.status_code == 200 and revoked.json()["revoked_other_sessions"] == 1
        assert super_secondary.get(SUPER_SECURITY_PATH).status_code == 401
