"""Daily order references reset at 03:00 Asia/Kolkata."""

import sqlalchemy as sa
from alembic import op

from app.config import settings
from app.order_numbers import numbering_ddl

revision = "e9f1a2b3c4d5"
down_revision = "c7d8e9f0a1b2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("orders", sa.Column("business_date", sa.Date(), nullable=True))
    op.add_column("orders", sa.Column("order_number", sa.Integer(), nullable=True))
    # Existing timestamps are UTC, stored in a timestamp-without-time-zone
    # column named paid_at. Backfill chronologically without replacing any IDs.
    op.execute("""
        WITH ranked AS (
            SELECT id, business_date,
                   ROW_NUMBER() OVER (PARTITION BY business_date ORDER BY paid_at, id) AS number
            FROM (
                SELECT id, paid_at, CAST(
                    (paid_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')
                    - INTERVAL '3 hours' AS date
                ) AS business_date
                FROM orders
            ) AS dated
        )
        UPDATE orders AS o SET business_date = ranked.business_date,
            order_number = ranked.number
        FROM ranked WHERE o.id = ranked.id
    """)
    op.alter_column("orders", "business_date", nullable=False)
    op.alter_column("orders", "order_number", nullable=False)
    op.create_unique_constraint("uq_orders_business_day_number", "orders", ["business_date", "order_number"])
    op.create_check_constraint("ck_orders_positive_number", "orders", "order_number > 0")
    op.create_table(
        "order_daily_counters",
        sa.Column("business_date", sa.Date(), primary_key=True),
        sa.Column("last_number", sa.Integer(), nullable=False),
        sa.CheckConstraint("last_number > 0", name="ck_order_daily_counter_positive"),
    )
    op.execute("""
        INSERT INTO order_daily_counters (business_date, last_number)
        SELECT business_date, MAX(order_number) FROM orders GROUP BY business_date
    """)
    quoted = op.get_bind().dialect.identifier_preparer.quote(settings.database_schema)
    for statement in numbering_ddl(quoted):
        op.execute(statement)


def downgrade() -> None:
    quoted = op.get_bind().dialect.identifier_preparer.quote(settings.database_schema)
    op.execute(f"DROP TRIGGER IF EXISTS daily_order_number ON {quoted}.orders")
    op.execute(f"DROP FUNCTION IF EXISTS {quoted}.assign_daily_order_number()")
    op.drop_table("order_daily_counters")
    op.drop_constraint("ck_orders_positive_number", "orders", type_="check")
    op.drop_constraint("uq_orders_business_day_number", "orders", type_="unique")
    op.drop_column("orders", "order_number")
    op.drop_column("orders", "business_date")
