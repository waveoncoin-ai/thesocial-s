"""Enforce the vegetarian-only menu and retain push registration failures."""

import sqlalchemy as sa
from alembic import op

revision = "a9b8c7d6e5f4"
down_revision = "f1a2b3c4d5e6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Retain other dietary labels. All shops in this food court are vegetarian.
    op.execute(sa.text("""
        UPDATE products AS p SET dietary = (
            SELECT COALESCE(jsonb_agg(label ORDER BY ord), '[]'::jsonb)
                   || '["Vegetarian"]'::jsonb
            FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.dietary::jsonb) = 'array'
                                                THEN p.dietary::jsonb ELSE '[]'::jsonb END)
                 WITH ORDINALITY AS labels(label, ord)
            WHERE lower(regexp_replace(label, '[^a-zA-Z]', '', 'g')) NOT IN
                ('vegetarian', 'veg', 'nonvegetarian', 'nonveg', 'meat', 'egg', 'eggs',
                 'containsmeat', 'containsegg', 'containseggs')
        )::json
    """))
    op.alter_column("products", "dietary", server_default=sa.text("'[\"Vegetarian\"]'::json"))
    op.create_check_constraint("ck_products_vegetarian", "products", "dietary::jsonb @> '[\"Vegetarian\"]'::jsonb")
    op.add_column("push_subscriptions", sa.Column("last_error", sa.String(16), nullable=True))


def downgrade() -> None:
    op.drop_column("push_subscriptions", "last_error")
    op.drop_constraint("ck_products_vegetarian", "products", type_="check")
    op.alter_column("products", "dietary", server_default=None)
