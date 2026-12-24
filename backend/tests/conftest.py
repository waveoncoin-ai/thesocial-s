import os
from uuid import uuid4

import pytest
from sqlalchemy.schema import CreateSchema, DropSchema

test_database_url = os.getenv("TEST_DATABASE_URL", "").strip()
if not test_database_url:
    pytest.exit("Set TEST_DATABASE_URL to a test PostgreSQL database using its session pooler or direct connection.")

test_schema = f"foodcourt_test_{uuid4().hex}"

os.environ.update(
    DATABASE_URL=test_database_url,
    DIRECT_URL="",
    DATABASE_SCHEMA=test_schema,
    APP_SECRET="test-secret-not-for-deployment-aaaaaaaaaaaa",
    BREVO_API_KEY="",
    RESEND_API_KEY="test-sending-key",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    OTP_FROM_EMAIL="login@example.com",
    PUSH_VAPID_SUBJECT="disabled",
    PUSH_VAPID_PRIVATE_KEY="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE",
    EXTERNAL_PUSH_WORKER="true",
    ALLOWED_ORIGINS="https://testserver",
    SUPER_ADMIN_EMAIL="super@tiffinlane.test",
    SUPER_ADMIN_PASSWORD="test-admin-pass",
    CLOUDINARY_URL="",
    CLOUDINARY_CLOUD_NAME="",
    CLOUDINARY_API_KEY="",
    CLOUDINARY_API_SECRET="",
)

from fastapi.testclient import TestClient

from app import api
from app.catalog_cache import invalidate_catalog
from app.db import engine, uses_supabase_transaction_pooler
from app.main import app
from app.legal import LEGAL_VERSION
from app.models import Base
from tests.catalog_fixture import seed_catalog


@pytest.fixture(scope="session")
def postgres_test_schema():
    if uses_supabase_transaction_pooler(engine.url):
        pytest.exit("TEST_DATABASE_URL must use a PostgreSQL session pooler or direct connection.")
    with engine.begin() as connection:
        connection.execute(CreateSchema(test_schema))
    try:
        yield
    finally:
        with engine.begin() as connection:
            connection.execute(DropSchema(test_schema, cascade=True))
        engine.dispose()


@pytest.fixture(autouse=True)
def seeded_database(postgres_test_schema):
    invalidate_catalog()
    Base.metadata.create_all(engine)
    try:
        seed_catalog()
        yield
    finally:
        Base.metadata.drop_all(engine)


@pytest.fixture(autouse=True)
def email_outbox(monkeypatch):
    messages = {}
    monkeypatch.setattr(api, "send_login_code", messages.__setitem__)
    return messages


@pytest.fixture
def customer(email_outbox):
    with TestClient(app, base_url="https://testserver") as client:
        response = client.post("/api/v1/auth/email-code", json={"email": "customer@example.com", "accepted_legal": True, "legal_version": LEGAL_VERSION})
        assert response.status_code == 200
        signed_in = client.post(
            "/api/v1/auth/email-code/verify",
            json={
                "email": "customer@example.com",
                "code": email_outbox["customer@example.com"],
                "accepted_legal": True,
                "legal_version": LEGAL_VERSION,
            },
        )
        assert signed_in.json()["role"] == "customer"
        yield client
