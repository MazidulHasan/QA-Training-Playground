"""Seed fixtures for test automation.

``build_fixtures`` describes the freshly seeded database as plain JSON: accounts (never
passwords), products with ids, prices and stock, categories, historical orders, test cards
and store rules. Automation suites read ``automation/fixtures/seed-data.json`` instead of
hard-coding these values, and ``make fixtures-check`` fails when the seed changes without
the file being regenerated (``make fixtures``).
"""

from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core import pricing
from app.services.payment_gateway import DECLINES
from app.services.settings_service import DEFAULT_SETTINGS

FIXTURES_VERSION = 1


def _plain(value: Any) -> Any:
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, list):
        return [_plain(v) for v in value]
    return value


def _rows(db: Session, sql: str) -> list[dict[str, Any]]:
    return [{k: _plain(v) for k, v in row._mapping.items()} for row in db.execute(text(sql))]


def build_fixtures(db: Session) -> dict[str, Any]:
    users = _rows(
        db,
        """
        SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.persona, u.is_active, u.is_locked,
               array_agg(r.name ORDER BY r.name) AS roles
        FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
        GROUP BY u.id ORDER BY u.id
        """,
    )
    products = _rows(
        db,
        """
        SELECT p.id, p.sku, p.name, p.slug, p.brand, p.price, p.compare_at_price, p.is_active, p.is_featured,
               i.quantity_available, i.low_stock_threshold,
               array_agg(c.slug ORDER BY c.slug) AS categories
        FROM products p
        JOIN inventory i ON i.product_id = p.id
        JOIN product_categories pc ON pc.product_id = p.id
        JOIN categories c ON c.id = pc.category_id
        GROUP BY p.id, i.id ORDER BY p.id
        """,
    )
    categories = _rows(
        db,
        """
        SELECT c.id, c.slug, c.name, parent.slug AS parent,
               (SELECT count(DISTINCT p.id) FROM product_categories pc JOIN products p ON p.id = pc.product_id
                JOIN categories cc ON cc.id = pc.category_id
                WHERE p.is_active AND (cc.id = c.id OR cc.parent_id = c.id)) AS active_product_count
        FROM categories c LEFT JOIN categories parent ON parent.id = c.parent_id
        ORDER BY c.display_order, c.id
        """,
    )
    orders = _rows(
        db,
        """
        SELECT o.id, o.order_number, u.username, o.status, o.grand_total,
               (SELECT sum(quantity) FROM order_items oi WHERE oi.order_id = o.id)::int AS item_count,
               (SELECT array_agg(p.status ORDER BY p.id) FROM payments p WHERE p.order_id = o.id)
                   AS payment_statuses
        FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.id
        """,
    )
    return {
        "version": FIXTURES_VERSION,
        "description": "Deterministic seed data. Regenerate with `make fixtures` after changing the seed.",
        "users": users,
        "products": products,
        "categories": categories,
        "orders": orders,
        "counts": {
            "users": len(users),
            "products": len(products),
            "active_products": sum(1 for p in products if p["is_active"]),
            "categories": len(categories),
            "orders": len(orders),
        },
        "test_cards": {
            "approved": ["4242 4242 4242 4242", "5555 5555 5555 4444", "3782 822463 10005"],
            "declined": {
                " ".join(number[i : i + 4] for i in range(0, 16, 4)): message
                for number, message in DECLINES.items()
            },
            "invalid_luhn": "4242 4242 4242 4241",
        },
        "store_rules": {
            "tax_rate": float(pricing.TAX_RATE),
            "free_shipping_threshold": float(pricing.FREE_SHIPPING_THRESHOLD),
            "standard_shipping_fee": float(pricing.STANDARD_SHIPPING_FEE),
            "max_quantity_per_item": DEFAULT_SETTINGS["store.max_quantity_per_item"],
            "return_window_days": DEFAULT_SETTINGS["store.return_window_days"],
        },
    }
