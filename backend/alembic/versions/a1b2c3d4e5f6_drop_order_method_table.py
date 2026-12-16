"""Remove ordering method and table_number from orders."""

import sqlalchemy as sa

from alembic import op

revision = "a1b2c3d4e5f6"
down_revision = "9c4f2a8b1d10"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_column("orders", "table_number", if_exists=True)
    op.drop_column("orders", "method", if_exists=True)


def downgrade() -> None:
    op.add_column(
        "orders",
        sa.Column("method", sa.String(20), nullable=False, server_default="takeaway"),
        if_not_exists=True,
    )
    op.add_column("orders", sa.Column("table_number", sa.Integer(), nullable=True), if_not_exists=True)
