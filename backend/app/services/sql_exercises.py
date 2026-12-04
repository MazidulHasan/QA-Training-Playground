"""SQL Practice exercises.

Each exercise is checked against the *current* data, so it stays correct after
students change rows:

* ``result`` exercises run the student's query and the reference solution in a
  read-only transaction and compare the rows (column names are ignored);
* ``change`` exercises run the student's statement, then ``verify_sql``, in a
  transaction that is always rolled back. ``before_sql`` can capture a value
  first, available to ``verify_sql`` as ``%(before)s``.
"""

from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class Exercise:
    slug: str
    title: str
    topic: Literal[
        "SELECT", "WHERE", "ORDER BY", "JOIN", "GROUP BY", "Subquery", "INSERT", "UPDATE", "DELETE"
    ]
    difficulty: Literal["beginner", "intermediate", "advanced"]
    description: str
    hint: str
    solution: str
    check: Literal["result", "change"] = "result"
    ordered: bool = False
    verify_sql: str | None = None
    before_sql: str | None = None


EXERCISES: list[Exercise] = [
    Exercise(
        slug="active-products-by-price",
        title="Most expensive products first",
        topic="ORDER BY",
        difficulty="beginner",
        description=(
            "List the `sku`, `name` and `price` of all **active** products, most expensive first. "
            "Products with the same price are sorted by `sku`."
        ),
        hint="Filter on `is_active` and sort with `ORDER BY price DESC, sku`.",
        solution="SELECT sku, name, price\nFROM products\nWHERE is_active\nORDER BY price DESC, sku;",
        ordered=True,
    ),
    Exercise(
        slug="brand-price-range",
        title="Filter by brand and price",
        topic="WHERE",
        difficulty="beginner",
        description="Find the `sku`, `name` and `price` of products from the brand **Nexa** that cost between $20 and $200.",
        hint="Combine two conditions with `AND`; `BETWEEN` includes both ends.",
        solution="SELECT sku, name, price\nFROM products\nWHERE brand = 'Nexa' AND price BETWEEN 20 AND 200;",
    ),
    Exercise(
        slug="search-product-names",
        title="Case-insensitive search",
        topic="WHERE",
        difficulty="beginner",
        description="Find the `sku` and `name` of every product whose name contains **pro**, in any letter case.",
        hint="PostgreSQL's `ILIKE` is a case-insensitive `LIKE`; `%` matches any text.",
        solution="SELECT sku, name\nFROM products\nWHERE name ILIKE '%pro%';",
    ),
    Exercise(
        slug="delivered-orders-with-customers",
        title="Orders with their customers",
        topic="JOIN",
        difficulty="beginner",
        description=(
            "For every **delivered** order, show the `order_number`, the customer's `username` "
            "and the order's `grand_total`."
        ),
        hint="Join `orders` to `users` on `users.id = orders.user_id`.",
        solution=(
            "SELECT o.order_number, u.username, o.grand_total\n"
            "FROM orders o\nJOIN users u ON u.id = o.user_id\nWHERE o.status = 'delivered';"
        ),
    ),
    Exercise(
        slug="order-lines",
        title="Lines of one order",
        topic="JOIN",
        difficulty="beginner",
        description=(
            "Show the current product `name`, the `quantity` and the `unit_price` paid for every line "
            "of order **ORD-100002**."
        ),
        hint="`order_items` links `orders` and `products`. Filter on `orders.order_number`.",
        solution=(
            "SELECT p.name, oi.quantity, oi.unit_price\n"
            "FROM order_items oi\n"
            "JOIN orders o ON o.id = oi.order_id\n"
            "JOIN products p ON p.id = oi.product_id\n"
            "WHERE o.order_number = 'ORD-100002';"
        ),
    ),
    Exercise(
        slug="low-stock-report",
        title="Low-stock report",
        topic="JOIN",
        difficulty="intermediate",
        description=(
            "List the `sku`, `name` and `quantity_available` of products whose stock is **above zero** "
            "but **at or below** their `low_stock_threshold`."
        ),
        hint="Stock lives in `inventory` (one row per product). Compare two columns of the same row.",
        solution=(
            "SELECT p.sku, p.name, i.quantity_available\n"
            "FROM products p\nJOIN inventory i ON i.product_id = p.id\n"
            "WHERE i.quantity_available > 0\n  AND i.quantity_available <= i.low_stock_threshold;"
        ),
    ),
    Exercise(
        slug="products-per-category",
        title="Products per category",
        topic="GROUP BY",
        difficulty="intermediate",
        description=(
            "Show every category `name` with the number of products in it. "
            "Categories without products must appear with **0**."
        ),
        hint="Products and categories are linked by `product_categories`. Use `LEFT JOIN` and `COUNT(column)`.",
        solution=(
            "SELECT c.name, COUNT(pc.product_id) AS products\n"
            "FROM categories c\nLEFT JOIN product_categories pc ON pc.category_id = c.id\n"
            "GROUP BY c.id, c.name;"
        ),
    ),
    Exercise(
        slug="orders-per-status",
        title="Orders per status",
        topic="GROUP BY",
        difficulty="beginner",
        description="Count the orders in each `status`.",
        hint="`GROUP BY status` with `COUNT(*)`.",
        solution="SELECT status, COUNT(*) AS orders\nFROM orders\nGROUP BY status;",
    ),
    Exercise(
        slug="top-customers",
        title="Best customers",
        topic="GROUP BY",
        difficulty="intermediate",
        description=(
            "For **delivered** orders, show each customer's `username` and the sum of their `grand_total`, "
            "only for customers who spent **more than $100**. Highest total first, ties by username."
        ),
        hint="Filter groups with `HAVING SUM(...) > 100`, not `WHERE`.",
        solution=(
            "SELECT u.username, SUM(o.grand_total) AS total_spent\n"
            "FROM orders o\nJOIN users u ON u.id = o.user_id\n"
            "WHERE o.status = 'delivered'\n"
            "GROUP BY u.username\nHAVING SUM(o.grand_total) > 100\n"
            "ORDER BY total_spent DESC, u.username;"
        ),
        ordered=True,
    ),
    Exercise(
        slug="rating-summary",
        title="Rating summary",
        topic="GROUP BY",
        difficulty="intermediate",
        description=(
            "For every product with at least one **published** review, show the product `name`, "
            "the number of published reviews and the average rating rounded to **1 decimal**."
        ),
        hint="Filter reviews on `status = 'published'` before grouping; use `ROUND(AVG(rating), 1)`.",
        solution=(
            "SELECT p.name, COUNT(*) AS reviews, ROUND(AVG(r.rating), 1) AS avg_rating\n"
            "FROM reviews r\nJOIN products p ON p.id = r.product_id\n"
            "WHERE r.status = 'published'\nGROUP BY p.id, p.name;"
        ),
    ),
    Exercise(
        slug="above-average-price",
        title="Above the average price",
        topic="Subquery",
        difficulty="intermediate",
        description=(
            "List the `sku`, `name` and `price` of **active** products that cost more than the "
            "average price of all active products."
        ),
        hint="Compare with a scalar subquery: `price > (SELECT AVG(price) FROM ...)`.",
        solution=(
            "SELECT sku, name, price\nFROM products\n"
            "WHERE is_active\n  AND price > (SELECT AVG(price) FROM products WHERE is_active);"
        ),
    ),
    Exercise(
        slug="never-ordered-products",
        title="Products nobody ordered",
        topic="Subquery",
        difficulty="intermediate",
        description="Find the `sku` and `name` of products that do not appear in any order.",
        hint="`NOT EXISTS (SELECT 1 FROM order_items WHERE ...)` or a `LEFT JOIN ... WHERE ... IS NULL`.",
        solution=(
            "SELECT p.sku, p.name\nFROM products p\n"
            "WHERE NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.product_id = p.id);"
        ),
    ),
    Exercise(
        slug="users-without-orders",
        title="Users without orders",
        topic="Subquery",
        difficulty="intermediate",
        description="Find the `username` of every user who has never placed an order.",
        hint="Watch out: `NOT IN` behaves unexpectedly when the subquery returns NULLs; `NOT EXISTS` does not.",
        solution=(
            "SELECT u.username\nFROM users u\n"
            "WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id);"
        ),
    ),
    Exercise(
        slug="add-address",
        title="Add an address",
        topic="INSERT",
        difficulty="beginner",
        description=(
            "Add an address for **standard_user** with label `Gym`, full name `Standard User`, "
            "line1 `1 Fitness Way`, city `Springfield`, postal code `62704` and country `US`."
        ),
        hint="Look up the user's id with `INSERT INTO addresses (...) SELECT id, ... FROM users WHERE ...`.",
        solution=(
            "INSERT INTO addresses (user_id, label, full_name, line1, city, postal_code, country)\n"
            "SELECT id, 'Gym', 'Standard User', '1 Fitness Way', 'Springfield', '62704', 'US'\n"
            "FROM users WHERE username = 'standard_user';"
        ),
        check="change",
        verify_sql=(
            "SELECT EXISTS (SELECT 1 FROM addresses a JOIN users u ON u.id = a.user_id "
            "WHERE u.username = 'standard_user' AND a.label = 'Gym' AND a.full_name = 'Standard User' "
            "AND a.line1 = '1 Fitness Way' AND a.city = 'Springfield' AND a.postal_code = '62704' "
            "AND a.country = 'US')"
        ),
    ),
    Exercise(
        slug="restock-product",
        title="Restock with optimistic locking",
        topic="UPDATE",
        difficulty="intermediate",
        description=(
            "Set the stock of **HOM-003** (AeroCrisp Air Fryer) to **50** and increase its inventory "
            "`version` by 1, in one statement. The back office uses `version` to detect concurrent edits."
        ),
        hint="`UPDATE inventory SET ..., version = version + 1 WHERE product_id = (SELECT id FROM products WHERE ...)`.",
        solution=(
            "UPDATE inventory\nSET quantity_available = 50, version = version + 1\n"
            "WHERE product_id = (SELECT id FROM products WHERE sku = 'HOM-003');"
        ),
        check="change",
        before_sql=(
            "SELECT i.version FROM inventory i JOIN products p ON p.id = i.product_id WHERE p.sku = 'HOM-003'"
        ),
        verify_sql=(
            "SELECT i.quantity_available = 50 AND i.version = %(before)s + 1 "
            "FROM inventory i JOIN products p ON p.id = i.product_id WHERE p.sku = 'HOM-003'"
        ),
    ),
    Exercise(
        slug="mark-notifications-read",
        title="Mark notifications as read",
        topic="UPDATE",
        difficulty="beginner",
        description=(
            "Mark all **unread** notifications of **standard_user** as read, and set `read_at` to the current time."
        ),
        hint="Set two columns: `is_read = true, read_at = now()`. Only touch that user's unread rows.",
        solution=(
            "UPDATE notifications\nSET is_read = true, read_at = now()\n"
            "WHERE is_read = false\n  AND user_id = (SELECT id FROM users WHERE username = 'standard_user');"
        ),
        check="change",
        verify_sql=(
            "SELECT NOT EXISTS (SELECT 1 FROM notifications n JOIN users u ON u.id = n.user_id "
            "WHERE u.username = 'standard_user' AND (n.is_read = false OR n.read_at IS NULL)) "
            "AND EXISTS (SELECT 1 FROM notifications n JOIN users u ON u.id = n.user_id "
            "WHERE u.username = 'standard_user')"
        ),
    ),
    Exercise(
        slug="delete-read-notifications",
        title="Clean up read notifications",
        topic="DELETE",
        difficulty="intermediate",
        description=(
            "Delete the notifications of **liam_oconnor** that have already been read. "
            "His unread notifications must stay."
        ),
        hint="Filter on both the user and `is_read = true`. An apostrophe in the name? Use the username.",
        solution=(
            "DELETE FROM notifications\n"
            "WHERE is_read = true\n  AND user_id = (SELECT id FROM users WHERE username = 'liam_oconnor');"
        ),
        check="change",
        before_sql=(
            "SELECT COUNT(*) FROM notifications n JOIN users u ON u.id = n.user_id "
            "WHERE u.username = 'liam_oconnor' AND n.is_read = false"
        ),
        verify_sql=(
            "SELECT COUNT(*) FILTER (WHERE n.is_read) = 0 AND COUNT(*) FILTER (WHERE NOT n.is_read) = %(before)s "
            "FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = 'liam_oconnor'"
        ),
    ),
]

EXERCISES_BY_SLUG = {exercise.slug: exercise for exercise in EXERCISES}
