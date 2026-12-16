"""Store the browser's encryption keys for background notifications."""

import sqlalchemy as sa

from alembic import op

revision = "e4f2a3b6c178"
down_revision = "d13a5f0ec241"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("push_subscriptions", sa.Column("p256dh", sa.String(88)))
    op.add_column("push_subscriptions", sa.Column("auth", sa.String(24)))


def downgrade() -> None:
    with op.batch_alter_table("push_subscriptions") as subscriptions:
        subscriptions.drop_column("auth")
        subscriptions.drop_column("p256dh")
