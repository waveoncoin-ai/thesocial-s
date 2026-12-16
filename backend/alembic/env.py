from alembic import context
from sqlalchemy import create_engine, text
from sqlalchemy.pool import NullPool

from app.config import settings
from app.db import engine, postgres_url, uses_supabase_transaction_pooler
from app.models import Base


url = postgres_url(settings.direct_database_url, "DIRECT_URL") if settings.direct_database_url else engine.url
if uses_supabase_transaction_pooler(url):
    raise RuntimeError("Set DIRECT_URL to the Supabase session pooler on port 5432 for migrations.")
schema = settings.database_schema
migration_engine = create_engine(url, poolclass=NullPool, hide_parameters=True)

if context.is_offline_mode():
    context.configure(url=migration_engine.url, target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        quoted_schema = migration_engine.dialect.identifier_preparer.quote(schema)
        context.execute(f"SET LOCAL search_path TO {quoted_schema}")
        context.run_migrations()
else:
    with migration_engine.connect() as connection:
        connection.execute(
            text("SELECT pg_catalog.set_config('search_path', pg_catalog.quote_ident(:schema), false)"),
            {"schema": schema},
        )
        connection.commit()
        connection.dialect.default_schema_name = schema
        context.configure(connection=connection, target_metadata=Base.metadata)
        with context.begin_transaction():
            context.run_migrations()
