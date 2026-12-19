import hashlib
import hmac
import secrets
from datetime import timedelta
from threading import BoundedSemaphore

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import HTTPException, Request, Response
from sqlalchemy import case, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from .config import settings
from .models import LoginLimit, User, UserSession, utcnow

SESSION = "tl_session"
CART = "tl_cart"
PASSWORD_HASHER = PasswordHasher(time_cost=2, memory_cost=19 * 1024, parallelism=1)
HASH_SLOTS = BoundedSemaphore(4)


def digest(value: str) -> str:
    return hmac.new(settings.secret.encode(), value.encode(), hashlib.sha256).hexdigest()


def session_digest(value: str) -> str:
    return digest(f"production-session:{value}")


def password_hash(password: str) -> str:
    with HASH_SLOTS:
        return PASSWORD_HASHER.hash(password)


def valid_password(password: str, encrypted: str) -> bool:
    with HASH_SLOTS:
        if encrypted.startswith("$argon2id$"):
            try:
                return PASSWORD_HASHER.verify(encrypted, password)
            except (VerificationError, InvalidHashError):
                return False
        try:
            salt, _ = encrypted.split(":", 1)
            key = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1)
            return hmac.compare_digest(encrypted, f"{salt}:{key.hex()}")
        except ValueError:
            return False


def needs_password_rehash(encrypted: str) -> bool:
    return not encrypted.startswith("$argon2id$") or PASSWORD_HASHER.check_needs_rehash(encrypted)


def new_password_hash(password: str) -> str:
    if not 8 <= len(password) <= 128 or not password.strip():
        raise HTTPException(422, "Use a password with 8 to 128 characters.")
    return password_hash(password)


def super_env_marker(email: str, password: str) -> str:
    return digest(f"super-env-sync:{email.strip().casefold()}:{password}")


def validate_super_password(password: str, *, email: str | None = None, current: str | None = None) -> None:
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in password):
        raise HTTPException(422, "Remove control characters from your password.")
    if not password.strip() or password != password.strip():
        raise HTTPException(422, "Do not start or end your password with spaces.")
    if not 8 <= len(password) <= 128:
        raise HTTPException(422, "Use a password with 8 to 128 characters.")
    if current is not None and (hmac.compare_digest(current.encode(), password.encode()) or current.casefold() == password.casefold()):
        raise HTTPException(422, "Choose a different password from your current password.")
    if not (
        any(ch.isupper() for ch in password)
        and any(ch.islower() for ch in password)
        and any(ch.isdigit() for ch in password)
        and any(not ch.isalnum() and not ch.isspace() for ch in password)
    ):
        raise HTTPException(422, "Include uppercase, lowercase, a number, and a special character.")
    if len(set(password)) < 5:
        raise HTTPException(422, "Use at least 5 different characters.")
    folded = password.casefold()
    if email:
        addr = email.strip().casefold()
        local = addr.split("@", 1)[0]
        if (addr and addr in folded) or (len(local) >= 4 and local in folded):
            raise HTTPException(422, "Do not include your email address in your password.")
    for weak in ("password", "qwerty", "123456"):
        if weak in folded:
            raise HTTPException(422, "Avoid common words or sequences in your password.")


def super_password_hash(password: str, *, email: str | None = None, current: str | None = None) -> str:
    validate_super_password(password, email=email, current=current)
    return password_hash(password)


def actor(
    db: Session, request: Request, roles: set[str] | None = None, *, allow_password_change: bool = False
) -> User:
    token = request.cookies.get(SESSION, "")
    # Resolve the session and its user in one database round trip.
    user = (
        db.scalar(
            select(User).join(UserSession, UserSession.user_id == User.id).where(
                UserSession.token == session_digest(token), UserSession.expires > utcnow()
            )
        )
        if token
        else None
    )
    if not user or not user.active:
        raise HTTPException(401, "Sign in to continue.")
    if roles is not None and user.role not in roles:
        raise HTTPException(403, "This account cannot perform that action.")
    if user.password_change_required and not allow_password_change:
        raise HTTPException(403, "Change your initial password to continue.")
    return user


def cookie(response: Response, name: str, value: str, lifetime: int) -> None:
    response.set_cookie(
        name,
        value,
        max_age=lifetime,
        secure=True,
        httponly=True,
        samesite="lax",
        path="/",
    )


def sign_in(db: Session, request: Request, response: Response, user: User) -> None:
    prior = request.cookies.get(SESSION)
    if prior:
        existing = db.get(UserSession, session_digest(prior))
        if existing:
            db.delete(existing)
    raw = secrets.token_urlsafe(32)
    if user.password_change_required:
        lifetime = 15 * 60
    else:
        lifetime = 30 * 24 * 60 * 60 if user.role == "customer" else 12 * 60 * 60
    db.add(
        UserSession(
            token=session_digest(raw),
            user_id=user.id,
            expires=utcnow() + timedelta(seconds=lifetime),
        )
    )
    db.commit()
    cookie(response, SESSION, raw, lifetime)


def limit(db: Session, key: str, attempts: int, minutes: int, *, commit: bool = True) -> None:
    key = digest(key)
    now = utcnow()
    expires = now + timedelta(minutes=minutes)
    expired = LoginLimit.expires <= now
    reservation = (
        insert(LoginLimit)
        .values(key=key, expires=expires, attempts=1)
        .on_conflict_do_update(
            index_elements=[LoginLimit.key],
            set_={
                "expires": case((expired, expires), else_=LoginLimit.expires),
                "attempts": case((expired, 1), else_=LoginLimit.attempts + 1),
            },
            where=or_(expired, LoginLimit.attempts < attempts),
        )
        .returning(LoginLimit.key)
    )
    if db.scalar(reservation) is None:
        raise HTTPException(429, "Too many attempts. Try again later.")
    if commit:
        db.commit()
