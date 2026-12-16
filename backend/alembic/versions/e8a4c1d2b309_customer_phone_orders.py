"""Store customer name and unverified +91 phone across users and orders."""

import sqlalchemy as sa

from alembic import op

revision = "e8a4c1d2b309"
down_revision = "d1f317fc8cd1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        DO $$
        DECLARE
          constraint_name text;
        BEGIN
          FOR constraint_name IN
            SELECT con.conname
            FROM pg_constraint con
            JOIN pg_class rel ON rel.oid = con.conrelid
            JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
            WHERE nsp.nspname = current_schema()
              AND rel.relname = 'users'
              AND con.contype = 'u'
              AND array_length(con.conkey, 1) = 1
              AND EXISTS (
                SELECT 1 FROM pg_attribute att
                WHERE att.attrelid = rel.oid
                  AND att.attnum = con.conkey[1]
                  AND att.attname = 'phone'
              )
          LOOP
            EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'users', constraint_name);
          END LOOP;
        END $$;
        """
    )
    op.add_column("users", sa.Column("name", sa.String(length=100), nullable=True))
    op.alter_column(
        "users",
        "phone",
        existing_type=sa.String(length=10),
        type_=sa.String(length=20),
        existing_nullable=True,
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_users_phone ON users (phone)")
    op.execute("UPDATE users SET phone = '+91' || phone WHERE phone ~ '^[0-9]{10}$'")
    op.add_column("orders", sa.Column("customer_name", sa.String(length=100), nullable=True))
    op.add_column("orders", sa.Column("customer_phone", sa.String(length=20), nullable=True))


def downgrade() -> None:
    op.drop_column("orders", "customer_phone")
    op.drop_column("orders", "customer_name")
    op.drop_index("ix_users_phone", table_name="users")
    op.execute("UPDATE users SET phone = substr(phone, 4) WHERE phone ~ '^\\+91[0-9]{10}$'")
    op.alter_column(
        "users",
        "phone",
        existing_type=sa.String(length=20),
        type_=sa.String(length=10),
        existing_nullable=True,
    )
    op.create_unique_constraint("users_phone_key", "users", ["phone"])
    op.drop_column("users", "name")
