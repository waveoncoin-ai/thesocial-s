"""Add Cloudinary photo_url columns to shops, products, and cravings."""

import sqlalchemy as sa

from alembic import op

revision = "f1a2b3c4d5e6"
down_revision = "e8a4c1d2b309"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("shops", sa.Column("photo_url", sa.String(length=500), nullable=True))
    op.add_column("products", sa.Column("photo_url", sa.String(length=500), nullable=True))
    op.add_column("cravings", sa.Column("photo_url", sa.String(length=500), nullable=True))


def downgrade() -> None:
    op.drop_column("cravings", "photo_url")
    op.drop_column("products", "photo_url")
    op.drop_column("shops", "photo_url")
