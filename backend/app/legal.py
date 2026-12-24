"""Versioned customer acknowledgement of the published service policies."""

from fastapi import HTTPException
from pydantic import BaseModel, Field, StrictBool
from sqlalchemy.orm import Session

from .models import SecurityEvent, User, utcnow

# Match frontend/lib/legal.ts. Publish a new version when policies change.
LEGAL_VERSION = "2026-12-24"


class LegalAcceptanceInput(BaseModel):
    accepted_legal: StrictBool
    legal_version: str = Field(min_length=1, max_length=32)


def require_legal_acceptance(body: LegalAcceptanceInput) -> None:
    if not body.accepted_legal or body.legal_version != LEGAL_VERSION:
        raise HTTPException(422, "Review and accept the current Terms and Conditions and Privacy Policy to continue.")


def record_legal_acceptance(db: Session, user: User) -> None:
    # The caller holds the user row lock. Never overwrite the timestamp of an
    # already accepted version; preserve historical versions in the audit log.
    if user.legal_version == LEGAL_VERSION and user.legal_accepted_at is not None:
        return
    now = utcnow()
    user.legal_version = LEGAL_VERSION
    user.legal_accepted_at = now
    db.add(SecurityEvent(actor_id=user.id, action="customer_legal_accepted", resource_id=LEGAL_VERSION, created_at=now))
