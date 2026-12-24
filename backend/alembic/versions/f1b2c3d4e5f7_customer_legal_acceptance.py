"""Track explicit versioned acceptance without backfilling consent."""

import sqlalchemy as sa
from alembic import op

revision = "f1b2c3d4e5f7"
down_revision = "e9f1a2b3c4d5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("legal_version", sa.String(length=32), nullable=True))
    op.add_column("users", sa.Column("legal_accepted_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "legal_accepted_at")
    op.drop_column("users", "legal_version")
