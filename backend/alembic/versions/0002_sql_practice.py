"""SQL Practice: query history table and table comments for the schema explorer

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-05 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Shown in the SQL Practice table explorer (and by `\dt+` in psql).
TABLE_COMMENTS = {
    "users": "Customer and staff accounts. Passwords live in user_credentials (hidden).",
    "user_credentials": "Password hashes and login counters. Hidden from restricted roles.",
    "refresh_tokens": "Hashed refresh tokens. Hidden from restricted roles.",
    "roles": "Roles: customer, support, admin.",
    "permissions": "Permission codes checked by the API, e.g. orders:place.",
    "role_permissions": "Which permissions each role has (many-to-many).",
    "user_roles": "Which roles each user has (many-to-many).",
    "addresses": "Saved shipping addresses. At most one default per user.",
    "categories": "Product categories; parent_id builds a two-level tree.",
    "products": "Catalogue products. Prices are NUMERIC(10,2).",
    "product_categories": "Which categories each product belongs to (many-to-many).",
    "inventory": "Stock per product. version supports optimistic locking.",
    "reviews": "Product reviews; only status = 'published' is public.",
    "carts": "Shopping carts; one active cart per user.",
    "cart_items": "Lines of a cart.",
    "orders": "Placed orders with totals and a shipping address snapshot.",
    "order_items": "Order lines with the price paid at purchase time.",
    "payments": "Payment attempts for orders (simulated gateway).",
    "return_requests": "Customer return requests (RMA numbers).",
    "notifications": "In-app notifications.",
    "audit_logs": "Audit trail of business and admin actions.",
    "application_settings": "Feature flags and runtime configuration (JSONB values).",
    "sql_query_history": "SQL Practice query history. Hidden from restricted roles.",
}


def upgrade() -> None:
    op.create_table(
        "sql_query_history",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("sql", sa.Text(), nullable=False),
        sa.Column("statement_type", sa.String(length=20), nullable=True),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("rows_returned", sa.Integer(), nullable=True),
        sa.Column("rows_affected", sa.Integer(), nullable=True),
        sa.Column("duration_ms", sa.Float(), nullable=True),
        sa.Column("committed", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("error_code", sa.String(length=50), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "status IN ('success', 'error', 'rejected')", name=op.f("ck_sql_query_history_status_valid")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_sql_query_history_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sql_query_history")),
    )
    op.create_index(
        "ix_sql_query_history_user_id_created_at", "sql_query_history", ["user_id", "created_at"], unique=False
    )
    for table, comment in TABLE_COMMENTS.items():
        op.create_table_comment(table, comment)


def downgrade() -> None:
    for table in TABLE_COMMENTS:
        if table != "sql_query_history":
            op.drop_table_comment(table)
    op.drop_index("ix_sql_query_history_user_id_created_at", table_name="sql_query_history")
    op.drop_table("sql_query_history")
