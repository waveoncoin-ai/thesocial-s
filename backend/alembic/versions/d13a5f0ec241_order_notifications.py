"""Persist order notifications, Web Push subscriptions, and delivery retries."""

import sqlalchemy as sa

from alembic import op

revision = "d13a5f0ec241"
down_revision = "b2c3d4e5f6a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "order_notifications",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("recipient_id", sa.String(32), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("shop_order_id", sa.String(32), sa.ForeignKey("shop_orders.id", ondelete="CASCADE"), nullable=False),
        sa.Column("shop_id", sa.String(48), sa.ForeignKey("shops.id"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("title", sa.String(100), nullable=False),
        sa.Column("message", sa.String(220), nullable=False),
        sa.Column("href", sa.String(80), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("read_at", sa.DateTime()),
        sa.UniqueConstraint("recipient_id", "shop_order_id", "kind"),
    )
    op.create_index("ix_order_notifications_recipient_id", "order_notifications", ["recipient_id", "id"])
    op.create_table(
        "push_subscriptions",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("session_token", sa.String(64), sa.ForeignKey("sessions.token", ondelete="CASCADE"), nullable=False),
        sa.Column("endpoint", sa.String(2048), nullable=False),
    )
    op.create_index("ix_push_subscriptions_session_token", "push_subscriptions", ["session_token"])
    op.create_table(
        "push_deliveries",
        sa.Column("notification_id", sa.Integer(), sa.ForeignKey("order_notifications.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("subscription_id", sa.String(64), sa.ForeignKey("push_subscriptions.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("due_at", sa.DateTime(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
    )
    op.create_index("ix_push_deliveries_due_at", "push_deliveries", ["due_at"])


def downgrade() -> None:
    op.drop_table("push_deliveries")
    op.drop_table("push_subscriptions")
    op.drop_table("order_notifications")
