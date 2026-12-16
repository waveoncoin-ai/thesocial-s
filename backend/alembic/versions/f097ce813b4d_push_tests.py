"""One scheduled background delivery check per browser."""

import sqlalchemy as sa

from alembic import op

revision = "f097ce813b4d"
down_revision = "e4f2a3b6c178"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "push_tests",
        sa.Column("subscription_id", sa.String(64), sa.ForeignKey("push_subscriptions.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("nonce", sa.String(32), nullable=False),
        sa.Column("due_at", sa.DateTime(), nullable=False, index=True),
        sa.Column("status", sa.String(16), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("push_tests")
