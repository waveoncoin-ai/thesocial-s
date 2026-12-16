"""Store What's on your mind horizontal dish cards."""

import sqlalchemy as sa

from alembic import op

revision = "9c4f2a8b1d10"
down_revision = "6a739dd54e29"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "cravings",
        sa.Column("id", sa.String(60), nullable=False),
        sa.Column("name", sa.String(60), nullable=False),
        sa.Column("min_price", sa.Integer(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("photo", sa.String(48), server_default="pizza", nullable=False),
        sa.Column("photo_version", sa.String(32), nullable=True),
        sa.Column("photo_data", sa.LargeBinary(), nullable=True),
        sa.Column("active", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade() -> None:
    op.drop_table("cravings")
