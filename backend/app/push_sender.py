"""Standalone order alert delivery for installations with a separate worker."""

import asyncio
import logging

from sqlalchemy import func, select

from .config import settings
from .db import SessionLocal
from .models import PushSubscription, PushTest
from .web_push import public_key, push_worker


def main():
    settings.validate()
    if not public_key():
        raise SystemExit("Configure Web Push before starting the sender.")
    with SessionLocal() as db:
        db.execute(select(PushTest.subscription_id).limit(1))
        count = db.scalar(select(func.count()).select_from(PushSubscription))
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    print(f"The Social's | Order alerts running. Registered devices: {count}", flush=True)
    print("Keep this window open. Tap Test in 10 seconds in the bell menu. Ctrl+C stops delivery.", flush=True)
    try:
        asyncio.run(push_worker())
    except KeyboardInterrupt:
        print("Order alert sender stopped.")


if __name__ == "__main__":
    main()
