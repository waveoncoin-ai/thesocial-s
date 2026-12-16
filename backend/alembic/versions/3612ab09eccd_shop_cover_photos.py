"""Store storefront cover photos and retain removed offers."""

import sqlalchemy as sa

from alembic import op

revision = "3612ab09eccd"
down_revision = "5fe703fc91c2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("shops", sa.Column("photo_version", sa.String(32)))
    op.add_column("shops", sa.Column("photo_data", sa.LargeBinary()))
    op.add_column("offers", sa.Column("removed", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("offers", "removed")
    op.drop_column("shops", "photo_data")
    op.drop_column("shops", "photo_version")
