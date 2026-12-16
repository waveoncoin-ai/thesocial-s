"""Require temporary password replacement and record sensitive changes."""

import sqlalchemy as sa

from alembic import op

revision = "d1f317fc8cd1"
down_revision = "7d61e3b95a24"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("password_change_required", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.create_table(
        "security_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("actor_id", sa.String(32), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("action", sa.String(48), nullable=False),
        sa.Column("resource_id", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.execute("ALTER TABLE security_events ENABLE ROW LEVEL SECURITY")
    op.create_index("ix_security_events_actor_id", "security_events", ["actor_id"])
    op.create_index("ix_security_events_created_at", "security_events", ["created_at"])
    op.create_index("ix_users_shop_id", "users", ["shop_id"])
    op.create_index("ix_orders_user_recent", "orders", ["user_id", "paid_at"])
    op.create_index("ix_shop_orders_shop_recent", "shop_orders", ["shop_id", "updated_at"])


def downgrade() -> None:
    op.drop_index("ix_shop_orders_shop_recent", table_name="shop_orders")
    op.drop_index("ix_orders_user_recent", table_name="orders")
    op.drop_index("ix_users_shop_id", table_name="users")
    op.drop_table("security_events")
    op.drop_column("users", "password_change_required")
