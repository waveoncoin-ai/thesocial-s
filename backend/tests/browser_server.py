"""Run the browser suite against a disposable PostgreSQL schema."""

import os
from hashlib import sha256
from pathlib import Path
from typing import Literal
from uuid import uuid4

import uvicorn
from fastapi import Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.schema import CreateSchema, DropSchema


def run() -> None:
    database_url = os.environ["TEST_DATABASE_URL"]
    mailbox = Path(os.environ["PLAYWRIGHT_MAIL_DIR"]).resolve()
    mailbox.mkdir(parents=True, exist_ok=True)
    schema = f"foodcourt_browser_{uuid4().hex}"
    os.environ.update(
        DATABASE_URL=database_url,
        DIRECT_URL="",
        DATABASE_SCHEMA=schema,
        APP_SECRET="browser-suite-secret-not-for-deployment",
        SUPER_ADMIN_EMAIL="super@tiffinlane.test",
        SUPER_ADMIN_PASSWORD="test-admin-pass",
        BREVO_API_KEY="",
        RESEND_API_KEY="test-sending-key",
        SMTP_HOST="",
        SMTP_USER="",
        SMTP_PASSWORD="",
        OTP_FROM_EMAIL="login@example.com",
        ALLOWED_ORIGINS="https://testserver,http://localhost:3000,http://127.0.0.1:3000",
        PUSH_VAPID_PRIVATE_KEY="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE",
        PUSH_VAPID_SUBJECT="mailto:push@example.com",
        EXTERNAL_PUSH_WORKER="true",
    )

    from app import api
    from app.db import database, engine, uses_supabase_transaction_pooler
    from app.legal import record_legal_acceptance
    from app.main import app
    from app.models import Base, User
    from app.security import sign_in
    from tests.catalog_fixture import seed_catalog

    if uses_supabase_transaction_pooler(engine.url):
        raise RuntimeError("Use a direct or session-mode TEST_DATABASE_URL.")

    def capture_code(email: str, code: str) -> None:
        name = sha256(email.encode()).hexdigest()
        pending = mailbox / f"{name}.tmp"
        pending.write_text(code, encoding="ascii")
        pending.replace(mailbox / f"{name}.txt")

    api.send_login_code = capture_code
    if engine.url.host in {"localhost", "127.0.0.1", "::1"}:
        @app.get("/_test/load-target")
        def load_target():
            return {"isolated_database": True, "profile": "postgresql-fixtures"}

        @app.post("/_test/load-session", status_code=201)
        def load_session(
            request: Request, response: Response,
            role: Literal["customer", "vendor", "super"] = "customer", db=Depends(database),
        ):
            if role == "customer":
                user = User(role="customer", email=f"load-{uuid4().hex}@example.com")
                db.add(user)
                db.flush()
                record_legal_acceptance(db, user)
            else:
                email = "ember-pizza@tiffinlane.test" if role == "vendor" else "super@tiffinlane.test"
                user = db.scalar(select(User).where(User.email == email))
            sign_in(db, request, response, user)
            return {"ok": True}

    with engine.begin() as connection:
        connection.execute(CreateSchema(schema))
    try:
        Base.metadata.create_all(engine)
        seed_catalog()
        uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("BACKEND_PORT", "8000")), access_log=False)
    finally:
        with engine.begin() as connection:
            connection.execute(DropSchema(schema, cascade=True))
        engine.dispose()


if __name__ == "__main__":
    run()
