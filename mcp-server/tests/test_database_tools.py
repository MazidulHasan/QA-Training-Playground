"""Database tools: schema discovery, domain lookups and the read-only query guarantees."""

import json

import pytest

from qa_mcp.database import first_keyword
from tests.conftest import call, call_error

pytestmark = pytest.mark.anyio

HIDDEN = {"user_credentials", "refresh_tokens", "sql_query_history"}


async def test_list_tables_hides_secrets(client):
    body = await call(client, "list_tables")
    names = {t["table"] for t in body["tables"]}
    assert {"users", "orders", "order_items", "products", "inventory", "payments"} <= names
    assert not names & HIDDEN
    products = next(t for t in body["tables"] if t["table"] == "products")
    assert products["row_count"] >= 30 and products["description"]


async def test_database_schema_has_columns_and_relationships(client):
    body = await call(client, "get_database_schema")
    order_columns = {c["column"]: c for c in body["tables"]["orders"]["columns"]}
    assert order_columns["id"]["primary_key"] is True
    assert order_columns["grand_total"]["type"].startswith("numeric")
    edges = {(r["from_table"], r["to_table"]) for r in body["relationships"]}
    assert ("orders", "users") in edges and ("order_items", "orders") in edges
    assert not set(body["tables"]) & HIDDEN


async def test_table_structure(client):
    body = await call(client, "get_table_structure", table="inventory")
    assert {c["column"] for c in body["columns"]} >= {"product_id", "quantity_available", "version"}
    assert any(c["type"] == "CHECK" for c in body["constraints"])
    assert any(fk["to_table"] == "products" for fk in body["foreign_keys"])
    assert body["indexes"]


@pytest.mark.parametrize("table", ["user_credentials", "no_such_table", "pg_authid"])
async def test_hidden_or_unknown_table(client, table):
    message = await call_error(client, "get_table_structure", table=table)
    assert "Unknown or hidden table" in message


async def test_table_relationships(client):
    body = await call(client, "get_table_relationships", table="order_items")
    assert {r["to_table"] for r in body["relationships"] if r["from_table"] == "order_items"} >= {
        "orders",
        "products",
    }
    everything = await call(client, "get_table_relationships")
    assert everything["count"] > body["count"]


async def test_read_query_returns_typed_json(client):
    body = await call(
        client,
        "execute_read_query",
        sql="-- totals\nSELECT order_number, grand_total, placed_at FROM orders ORDER BY id LIMIT 3",
    )
    assert body["columns"] == ["order_number", "grand_total", "placed_at"]
    number, total, placed = body["rows"][0]
    assert number.startswith("ORD-") and isinstance(total, float) and "T" in placed
    assert body["row_count"] == 3 and body["truncated"] is False


async def test_row_limit_truncates(client):
    body = await call(client, "execute_read_query", sql="SELECT id FROM products", max_rows=5)
    assert body["row_count"] == 5 and body["truncated"] is True


async def test_like_with_percent_signs_works(client):
    body = await call(
        client, "execute_read_query", sql="SELECT name FROM products WHERE name LIKE '%Wireless%'"
    )
    assert body["row_count"] >= 1


@pytest.mark.parametrize(
    "sql",
    [
        "UPDATE products SET price = 1",
        "DELETE FROM orders",
        "INSERT INTO categories (name, slug) VALUES ('x', 'x')",
        "DROP TABLE orders",
        "TRUNCATE orders",
        "GRANT ALL ON orders TO PUBLIC",
        "SET default_transaction_read_only = off",
        "",
    ],
)
async def test_non_read_statements_are_rejected(client, sql):
    message = await call_error(client, "execute_read_query", sql=sql)
    assert "Only read statements" in message or "empty" in message


async def test_multiple_statements_are_rejected_by_postgres(client):
    message = await call_error(
        client, "execute_read_query", sql="SELECT 1; COMMIT; SET default_transaction_read_only = off"
    )
    assert "multiple commands" in message


async def test_write_hidden_in_a_cte_is_blocked_by_the_database(client):
    message = await call_error(
        client,
        "execute_read_query",
        sql="WITH gone AS (DELETE FROM reviews RETURNING id) SELECT count(*) FROM gone",
    )
    assert "25006" in message or "42501" in message  # read-only transaction / permission denied


async def test_secret_tables_are_not_readable(client):
    message = await call_error(client, "execute_read_query", sql="SELECT * FROM user_credentials")
    assert "42501" in message  # permission denied


async def test_slow_queries_are_cancelled(client, role):
    role("reader", MCP_QUERY_TIMEOUT_MS="300")
    message = await call_error(client, "execute_read_query", sql="SELECT pg_sleep(2)")
    assert "cancelled" in message


def test_first_keyword_skips_comments():
    assert first_keyword("  /* note */ -- x\n  select 1") == "select"
    assert first_keyword("WITH x AS (SELECT 1) SELECT * FROM x") == "with"
    assert first_keyword("") == ""


# --- Domain lookups ---------------------------------------------------------------------------
async def test_user_by_email(client):
    email = (
        await call(
            client, "execute_read_query", sql="SELECT email FROM users WHERE username = 'problem_user'"
        )
    )["rows"][0][0]
    body = await call(client, "get_user_by_email", email=email.upper())
    assert body["username"] == "problem_user" and body["persona"] == "problem_user"
    assert body["roles"] == ["customer"]
    assert "password" not in json.dumps(body).lower()
    assert "No user" in await call_error(client, "get_user_by_email", email="nobody@example.com")


async def test_order_details_by_number_and_id(client):
    first = (
        await call(
            client, "execute_read_query", sql="SELECT id, order_number FROM orders ORDER BY id LIMIT 1"
        )
    )["rows"][0]
    by_number = await call(client, "get_order_details", order=first[1].lower())
    by_id = await call(client, "get_order_details", order=str(first[0]))
    assert by_number["id"] == by_id["id"] == first[0]
    assert by_number["items"] and by_number["payments"]
    assert by_number["shipping_address"]["city"]
    assert "No order" in await call_error(client, "get_order_details", order="ORD-999999")


async def test_product_inventory(client):
    body = await call(client, "get_product_inventory", product="aud-004")
    assert body["count"] == 1
    product = body["products"][0]
    assert product["sku"] == "AUD-004" and product["stock_status"] in {
        "low_stock",
        "in_stock",
        "out_of_stock",
    }
    low = await call(client, "get_product_inventory", low_stock_only=True)
    assert all(p["quantity_available"] <= p["low_stock_threshold"] for p in low["products"])
    assert "No product" in await call_error(client, "get_product_inventory", product="zzz-no-such")
