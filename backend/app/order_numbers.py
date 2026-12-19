"""Database-owned daily order numbering (also installed by metadata test fixtures)."""

def numbering_ddl(schema: str) -> tuple[str, ...]:
    # The caller passes an identifier quoted by SQLAlchemy's PostgreSQL dialect.
    # Qualify references and use a restricted search path inside the trigger.
    return (
        f"""
        CREATE OR REPLACE FUNCTION {schema}.assign_daily_order_number()
        RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
        BEGIN
            NEW.paid_at := COALESCE(NEW.paid_at, clock_timestamp() AT TIME ZONE 'UTC');
            NEW.business_date := CAST(
                (NEW.paid_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')
                - INTERVAL '3 hours' AS date
            );
            INSERT INTO {schema}.order_daily_counters AS counter (business_date, last_number)
            VALUES (NEW.business_date, 1)
            ON CONFLICT (business_date) DO UPDATE
            SET last_number = counter.last_number + 1
            RETURNING last_number INTO NEW.order_number;
            RETURN NEW;
        END;
        $$
        """,
        f"DROP TRIGGER IF EXISTS daily_order_number ON {schema}.orders",
        f"""
        CREATE TRIGGER daily_order_number BEFORE INSERT ON {schema}.orders
        FOR EACH ROW EXECUTE FUNCTION {schema}.assign_daily_order_number()
        """,
    )


def install_numbering(target, connection, **kwargs):
    # Alembic installs the equivalent DDL in production; create_all is used by
    # isolated test fixtures. Honor the engine's schema translation.
    if connection.dialect.name != "postgresql":
        return
    tables = kwargs.get("tables")
    if tables is not None and not any(table.name == "orders" for table in tables):
        return
    schema = (connection.get_execution_options().get("schema_translate_map") or {}).get(None)
    schema = schema or connection.dialect.default_schema_name or "public"
    quoted = connection.dialect.identifier_preparer.quote(schema)
    for statement in numbering_ddl(quoted):
        connection.exec_driver_sql(statement)
