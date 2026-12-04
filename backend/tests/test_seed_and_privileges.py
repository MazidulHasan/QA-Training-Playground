"""Seed data determinism, data integrity and restricted database roles."""

import hashlib

import pytest
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.exc import DBAPIError, ProgrammingError

from app.cli import reset_database
from app.core.config import get_settings
from app.models import Cart, CartItem, Order, OrderItem, Product, User

SNAPSHOT_QUERY = """
SELECT string_agg(row_text, '|' ORDER BY row_text) FROM (
  SELECT 'u:' || users.id || username || email || coalesce(persona, '') || created_at AS row_text FROM users
  UNION ALL SELECT 'p:' || products.id || sku || price || inventory.quantity_available
    FROM products JOIN inventory ON inventory.product_id = products.id
  UNION ALL SELECT 'o:' || id || order_number || user_id || status || grand_total || placed_at FROM orders
  UNION ALL SELECT 'r:' || id || product_id || user_id || rating || status FROM reviews
  UNION ALL SELECT 'n:' || id || user_id || title || is_read FROM notifications
) AS snapshot
"""


def _snapshot(db) -> str:
    return hashlib.sha256(db.execute(text(SNAPSHOT_QUERY)).scalar_one().encode()).hexdigest()


def test_seed_meets_minimum_dataset(db):
    assert db.scalar(select(func.count()).select_from(Product)) >= 30
    assert db.scalar(select(func.count()).select_from(Order)) >= 20
    personas = set(db.scalars(select(User.persona).where(User.persona.is_not(None))))
    assert personas == {
        "standard_user",
        "locked_out_user",
        "problem_user",
        "performance_glitch_user",
        "error_user",
        "visual_user",
        "admin_user",
    }


def test_standard_user_starts_with_empty_cart(db):
    standard = db.scalar(select(User).where(User.username == "standard_user"))
    items = db.scalar(
        select(func.count()).select_from(CartItem).join(Cart).where(Cart.user_id == standard.id)
    )
    assert items == 0


def test_orders_keep_purchase_time_prices(db):
    rows = db.execute(
        select(OrderItem.sku, OrderItem.unit_price, Product.price)
        .join(Product, Product.id == OrderItem.product_id)
        .where(OrderItem.unit_price != Product.price)
    ).all()
    assert {row.sku for row in rows} == {"AUD-001", "CLO-001"}


def test_order_numbers_are_sequential(db):
    numbers = db.scalars(select(Order.order_number).order_by(Order.id)).all()
    assert numbers[0] == "ORD-100001"
    assert numbers == [f"ORD-{100001 + i}" for i in range(len(numbers))]


def test_reset_is_deterministic(db):
    # Other tests add data, so compare two consecutive resets.
    reset_database()
    first = _snapshot(db)
    db.close()
    reset_database()
    assert _snapshot(db) == first


# --- Restricted roles --------------------------------------------------------------
def _role_engine(user: str, password: str):
    url = get_settings().database_url.set(username=user, password=password)
    return create_engine(url)


@pytest.fixture(scope="module")
def practice_conn():
    settings = get_settings()
    engine = _role_engine(settings.sql_practice_db_user, settings.sql_practice_db_password.get_secret_value())
    try:
        conn = engine.connect()
    except DBAPIError:
        pytest.skip("SQL practice role is not available in this environment")
    yield conn
    conn.close()
    engine.dispose()


def test_practice_role_can_read_business_tables(practice_conn):
    count = practice_conn.execute(text("SELECT count(*) FROM users")).scalar_one()
    assert count >= 16
    practice_conn.rollback()


@pytest.mark.parametrize(
    "statement",
    [
        "SELECT * FROM user_credentials",
        "SELECT * FROM refresh_tokens",
        "CREATE TABLE intruder (id int)",
        "DROP TABLE orders",
        "INSERT INTO user_roles (user_id, role_id) VALUES (1, 1)",
        "UPDATE application_settings SET value = 'true'",
        "DELETE FROM audit_logs",
    ],
)
def test_practice_role_is_restricted(practice_conn, statement):
    with pytest.raises((ProgrammingError, DBAPIError)):
        practice_conn.execute(text(statement))
    practice_conn.rollback()
