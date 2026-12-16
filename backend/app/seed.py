from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from .config import settings
from .db import SessionLocal
from .models import Branding, SecurityEvent, Theme, User, UserSession
from .security import password_hash, super_env_marker, valid_password
from .themes import FESTIVAL_HEADERS, PALETTES, festival_tokens, preset_tokens


def seed_palettes(db: Session) -> None:
    existing = set(db.scalars(select(Theme.id)).all())
    for key, (name, primary, secondary, accent, background, foreground, decoration) in PALETTES.items():
        if key in existing:
            continue
        tokens = preset_tokens(primary, secondary, accent, background, foreground)
        if key in FESTIVAL_HEADERS:
            tokens["header"] = FESTIVAL_HEADERS[key]
        db.add(Theme(id=key, name=name, tokens=festival_tokens(key, tokens), decoration=decoration, preset=True, state="published"))


def sync_super_admin(db: Session) -> bool:
    """Keep the super_admin user row synchronized with SUPER_ADMIN_* env settings."""
    if not (settings.super_email and settings.super_password):
        return False
    email = settings.super_email.strip().casefold()
    marker = super_env_marker(email, settings.super_password)
    existing_by_email = db.scalar(select(User).where(User.email == email))
    if existing_by_email and existing_by_email.role != "super_admin":
        raise RuntimeError(f"SUPER_ADMIN_EMAIL ({email}) belongs to a {existing_by_email.role} account.")
    super_admins = db.scalars(select(User).where(User.role == "super_admin").order_by(User.id)).all()
    if existing_by_email:
        target = existing_by_email
    elif super_admins:
        target = super_admins[0]
    else:
        created = User(
            role="super_admin",
            email=email,
            password_hash=password_hash(settings.super_password),
            active=True,
        )
        db.add(created)
        db.flush()
        db.add(SecurityEvent(actor_id=created.id, action="super_env_synced", resource_id=marker))
        return True

    last_sync = db.scalar(
        select(SecurityEvent)
        .where(SecurityEvent.actor_id == target.id, SecurityEvent.action == "super_env_synced")
        .order_by(SecurityEvent.id.desc())
        .limit(1)
    )
    last_pw_change = db.scalar(
        select(SecurityEvent)
        .where(SecurityEvent.actor_id == target.id, SecurityEvent.action == "super_password_changed")
        .order_by(SecurityEvent.id.desc())
        .limit(1)
    )
    env_unchanged = last_sync is not None and last_sync.resource_id == marker
    ui_override_active = env_unchanged and last_pw_change is not None and last_pw_change.id > last_sync.id

    changed = False
    if target.email != email:
        target.email = email
        changed = True
    if not target.password_hash or (not ui_override_active and not valid_password(settings.super_password, target.password_hash)):
        target.password_hash = password_hash(settings.super_password)
        changed = True
    if not target.active:
        target.active = True
        changed = True
    if target.password_change_required:
        target.password_change_required = False
        changed = True

    extras = [row.id for row in super_admins if row.id != target.id and row.active]
    if extras:
        db.execute(update(User).where(User.id.in_(extras)).values(active=False))
        db.execute(delete(UserSession).where(UserSession.user_id.in_(extras)))
    if changed:
        db.execute(delete(UserSession).where(UserSession.user_id == target.id))
    recorded_sync = False
    if not ui_override_active and (last_sync is None or last_sync.resource_id != marker):
        db.add(SecurityEvent(actor_id=target.id, action="super_env_synced", resource_id=marker))
        recorded_sync = True
    return bool(changed or extras or recorded_sync)


def seed() -> None:
    settings.validate()
    with SessionLocal() as db:
        if db.get(Branding, 1) is None:
            db.add(
                Branding(
                    id=1,
                    name="The Socials",
                    tagline="The food court",
                    headline="Good food, good company.",
                    intro="Browse kitchens and order for pickup.",
                )
            )
        seed_palettes(db)
        synced = sync_super_admin(db)
        if db.new or db.dirty or db.deleted or synced:
            db.commit()


if __name__ == "__main__":
    seed()
