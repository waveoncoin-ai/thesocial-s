"""Store merchant UPI settings and payment confirmations per shop order."""

import sqlalchemy as sa

from alembic import op

revision = "5fe703fc91c2"
down_revision = "a1b2c3d4e5f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("shops", sa.Column("upi_id", sa.String(100)))
    op.add_column("shops", sa.Column("upi_mcc", sa.String(4)))
    op.add_column("shop_orders", sa.Column("upi_id", sa.String(100)))
    op.add_column("shop_orders", sa.Column("upi_mcc", sa.String(4)))
    op.add_column("shop_orders", sa.Column("upi_confirmed_at", sa.DateTime()))
    op.add_column("shop_orders", sa.Column("upi_confirmed_by", sa.String(32)))
    op.add_column("shop_orders", sa.Column("upi_bank_reference", sa.String(40)))
    op.create_index(
        "uq_shop_orders_upi_bank_reference", "shop_orders", ["upi_bank_reference"], unique=True
    )


def downgrade() -> None:
    op.drop_index("uq_shop_orders_upi_bank_reference", table_name="shop_orders")
    for column in (
        "upi_bank_reference",
        "upi_confirmed_by",
        "upi_confirmed_at",
        "upi_mcc",
        "upi_id",
    ):
        op.drop_column("shop_orders", column)
    op.drop_column("shops", "upi_mcc")
    op.drop_column("shops", "upi_id")
