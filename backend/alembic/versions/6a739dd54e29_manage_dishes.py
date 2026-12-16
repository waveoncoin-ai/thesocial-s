"""Store uploaded dish photos and track removed dishes."""

import sqlalchemy as sa

from alembic import op

revision = "6a739dd54e29"
down_revision = "c1fa7c37c97c"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("products", sa.Column("photo_version", sa.String(32), nullable=True))
    op.add_column("products", sa.Column("photo_data", sa.LargeBinary(), nullable=True))
    op.add_column(
        "products", sa.Column("removed", sa.Boolean(), server_default=sa.false(), nullable=False)
    )


def downgrade() -> None:
    op.drop_column("products", "removed")
    op.drop_column("products", "photo_data")
    op.drop_column("products", "photo_version")
