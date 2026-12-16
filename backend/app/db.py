from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError
from sqlalchemy.orm import Session, sessionmaker

from .config import settings


def postgres_url(value: str, name: str) -> URL:
    try:
        url = make_url(value)
    except ArgumentError:
        raise RuntimeError(f"Set {name} to a valid postgresql+psycopg connection URL.") from None
    if url.drivername != "postgresql+psycopg":
        raise RuntimeError(f"Use the postgresql+psycopg driver in {name}.")
    if not url.host or not url.database:
        raise RuntimeError(f"Set the PostgreSQL host and database name in {name}.")
    return url


def uses_supabase_transaction_pooler(url: URL) -> bool:
    return (url.host or "").endswith(".pooler.supabase.com") and url.port == 6543


database_url = postgres_url(settings.database_url, "DATABASE_URL")
# Supavisor may assign a different server connection to each transaction.
connect_args = {"connect_timeout": 5}
if uses_supabase_transaction_pooler(database_url):
    connect_args["prepare_threshold"] = None
engine = create_engine(
    database_url,
    connect_args=connect_args,
    execution_options={"schema_translate_map": {None: settings.database_schema}},
    pool_pre_ping=True,
    pool_size=5,
    max_overflow=5,
    pool_timeout=5,
    hide_parameters=True,
)
SessionLocal = sessionmaker(engine, expire_on_commit=False)


def database() -> Iterator[Session]:
    with SessionLocal() as session:
        yield session
