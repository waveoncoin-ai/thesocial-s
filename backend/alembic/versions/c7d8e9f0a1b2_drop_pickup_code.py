"""Remove pickup_code column from orders."""

import sqlalchemy as sa

from alembic import op

revision = "c7d8e9f0a1b2"
down_revision = "a9b8c7d6e5f4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_column("orders", "pickup_code", if_exists=True)


def downgrade() -> None:
    op.add_column(
        "orders",
        sa.Column("pickup_code", sa.String(length=6), nullable=False, server_default="0000"),
        if_not_exists=True,
    )
