"""SQL Practice: execution, statement guard, database-role restrictions, history, schema, exercises."""

from collections.abc import Iterator

import pytest

from app.core.config import get_settings
from app.services import sql_guard
from app.services.sql_exercises import EXERCISES
from tests.conftest import admin_headers, new_customer

EXECUTE = "/api/v1/sql-practice/execute"


def run(client, headers, sql, **extra):
    return client.post(EXECUTE, json={"sql": sql, **extra}, headers=headers)


def set_setting(client, key, value):
    response = client.put(
        f"/api/v1/admin/settings/{key}", json={"value": value}, headers=admin_headers(client)
    )
    assert response.status_code == 200, response.text


def reset_setting(client, key):
    response = client.delete(f"/api/v1/admin/settings/{key}", headers=admin_headers(client))
    assert response.status_code == 200, response.text


@pytest.fixture
def student(client) -> dict:
    return new_customer(client, with_address=False)


@pytest.fixture
def setting(client) -> Iterator:
    """Change settings inside a test; they are reset afterwards even if the test fails."""
    changed: list[str] = []

    def change(key, value):
        changed.append(key)
        set_setting(client, key, value)

    yield change
    for key in changed:
        reset_setting(client, key)


# --- Access -----------------------------------------------------------------------------------
def test_requires_authentication(client):
    response = run(client, {}, "SELECT 1")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "NOT_AUTHENTICATED"


def test_status_reports_limits(client, student):
    body = client.get("/api/v1/sql-practice/status", headers=student["headers"]).json()
    assert body["enabled"] is True
    assert body["read_only"] is False
    assert body["max_rows"] == 500
    assert body["database_role"] == get_settings().sql_practice_db_user
    assert "SELECT" in body["allowed_statements"]


# --- Reads ------------------------------------------------------------------------------------
def test_select_returns_columns_types_and_rows(client, student):
    response = run(
        client, student["headers"], "SELECT sku, price, is_active FROM products WHERE sku = 'ACC-005'"
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "success"
    assert body["statement_type"] == "SELECT"
    assert body["is_write"] is False
    assert body["committed"] is False
    assert [c["name"] for c in body["columns"]] == ["sku", "price", "is_active"]
    assert [c["type"] for c in body["columns"]] == ["character varying", "numeric", "boolean"]
    assert body["rows"] == [["ACC-005", "0.00", True]]  # NUMERIC keeps its precision as a string
    assert body["row_count"] == 1
    assert body["truncated"] is False
    assert body["duration_ms"] >= 0


@pytest.mark.parametrize(
    "sql",
    [
        "WITH c AS (SELECT COUNT(*) AS n FROM orders) SELECT n FROM c",
        "SELECT status, COUNT(*) FROM orders GROUP BY status ORDER BY status",
        "SELECT p.sku FROM products p WHERE p.price > (SELECT AVG(price) FROM products)",
        "SELECT o.order_number, u.username FROM orders o JOIN users u ON u.id = o.user_id",
        "VALUES (1, 'a'), (2, 'b')",
        "TABLE categories",
        "EXPLAIN SELECT * FROM products WHERE sku = 'ACC-005'",
        "SHOW statement_timeout",
        "  -- a comment first\nSELECT 1;  ",
    ],
)
def test_read_statement_types(client, student, sql):
    response = run(client, student["headers"], sql)
    assert response.status_code == 200, response.text
    assert response.json()["rows"]


def test_timestamps_are_utc_iso_strings(client, student):
    body = run(client, student["headers"], "SELECT placed_at FROM orders ORDER BY id LIMIT 1").json()
    assert body["rows"][0][0].endswith("+00:00")


def test_row_limit_truncates(client, student, setting):
    setting("sql_practice.max_rows", 5)
    body = run(client, student["headers"], "SELECT * FROM generate_series(1, 100)").json()
    assert body["row_count"] == 5
    assert body["truncated"] is True
    assert "limited to the first 5" in body["message"]


def test_reads_run_in_a_read_only_transaction(client, student):
    response = run(client, student["headers"], "SELECT nextval('order_number_seq')")
    assert response.status_code == 400
    error = response.json()["error"]
    assert error["code"] == "READ_ONLY_TRANSACTION"
    assert error["details"][0]["sqlstate"] == "25006"


# --- Statement guard ----------------------------------------------------------------------------
@pytest.mark.parametrize(
    ("sql", "code"),
    [
        ("   ", "EMPTY_QUERY"),
        ("-- only a comment", "EMPTY_QUERY"),
        ("SELECT 1; SELECT 2", "MULTIPLE_STATEMENTS"),
        ("SELECT 1; DROP TABLE users", "MULTIPLE_STATEMENTS"),
        ("DROP TABLE users", "STATEMENT_NOT_ALLOWED"),
        ("CREATE TABLE hack (id int)", "STATEMENT_NOT_ALLOWED"),
        ("CREATE TEMP TABLE hack (id int)", "STATEMENT_NOT_ALLOWED"),
        ("ALTER TABLE users ADD COLUMN x int", "STATEMENT_NOT_ALLOWED"),
        ("TRUNCATE orders", "STATEMENT_NOT_ALLOWED"),
        ("GRANT ALL ON users TO PUBLIC", "STATEMENT_NOT_ALLOWED"),
        ("SET statement_timeout = 0", "STATEMENT_NOT_ALLOWED"),
        ("SET ROLE qa_app", "STATEMENT_NOT_ALLOWED"),
        ("BEGIN", "STATEMENT_NOT_ALLOWED"),
        ("COPY users TO STDOUT", "STATEMENT_NOT_ALLOWED"),
        ("DO $$ BEGIN END $$", "STATEMENT_NOT_ALLOWED"),
        ("VACUUM", "STATEMENT_NOT_ALLOWED"),
        ("LOCK TABLE orders", "STATEMENT_NOT_ALLOWED"),
        ("SELECT set_config('statement_timeout', '0', false)", "FUNCTION_NOT_ALLOWED"),
        ("SELECT pg_catalog.set_config('statement_timeout', '0', false)", "FUNCTION_NOT_ALLOWED"),
        ("SELECT pg_terminate_backend(1)", "FUNCTION_NOT_ALLOWED"),
        ("SELECT pg_read_file('/etc/passwd')", "FUNCTION_NOT_ALLOWED"),
        ("SELECT pg_advisory_lock(1)", "FUNCTION_NOT_ALLOWED"),
        ("SELECT query_to_xml('select 1', true, true, '')", "FUNCTION_NOT_ALLOWED"),
        ("SELECT 'unterminated", "SQL_SYNTAX_ERROR"),
        ("hello world", "STATEMENT_NOT_ALLOWED"),
    ],
)
def test_guard_rejects(client, student, sql, code):
    response = run(client, student["headers"], sql)
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == code


def test_keywords_inside_strings_and_comments_are_ignored(client, student):
    sql = "SELECT 'DROP TABLE users; --' AS a, $$ ; DELETE $$ AS b /* ; TRUNCATE */"
    response = run(client, student["headers"], sql)
    assert response.status_code == 200, response.text
    assert response.json()["rows"] == [["DROP TABLE users; --", " ; DELETE "]]


def test_guard_classifies_writes():
    assert sql_guard.analyze("WITH d AS (DELETE FROM x WHERE id = 1 RETURNING *) SELECT * FROM d").is_write
    assert not sql_guard.analyze("SELECT * FROM orders FOR UPDATE").is_write
    insert = sql_guard.analyze("INSERT INTO t VALUES (1) ON CONFLICT (id) DO UPDATE SET a = 1")
    assert insert.statement_type == "INSERT"
    assert insert.is_write
    assert sql_guard.analyze("select 1 ; -- trailing").sql == "select 1"


# --- Database role restrictions (enforced by PostgreSQL, not by the guard) ----------------------
@pytest.mark.parametrize(
    "sql",
    [
        "SELECT * FROM user_credentials",
        "SELECT * FROM refresh_tokens",
        "SELECT * FROM sql_query_history",
        "UPDATE roles SET name = 'boss' WHERE name = 'customer'",
        "INSERT INTO user_roles (user_id, role_id) VALUES (1, 1)",
        "UPDATE application_settings SET value = 'false' WHERE key = 'features.sql_practice_enabled'",
        "DELETE FROM audit_logs WHERE id = 1",
    ],
)
def test_role_cannot_touch_protected_tables(client, student, sql):
    response = run(client, student["headers"], sql)
    assert response.status_code == 403, response.text
    error = response.json()["error"]
    assert error["code"] == "SQL_PERMISSION_DENIED"
    assert error["details"][0]["sqlstate"] == "42501"


def test_select_into_cannot_create_tables(client, student):
    response = run(client, student["headers"], "SELECT * INTO stolen_users FROM users")
    assert response.status_code in (400, 403)
    assert run(client, student["headers"], "SELECT * FROM stolen_users").status_code == 400


# --- Writes -------------------------------------------------------------------------------------
def test_insert_is_committed_and_visible_through_the_api(client, student):
    user_id = student["user"]["id"]
    sql = (
        "INSERT INTO notifications (user_id, type, title, message) "
        f"VALUES ({user_id}, 'system', 'Hello from SQL', 'Inserted in SQL Practice')"
    )
    body = run(client, student["headers"], sql).json()
    assert body["statement_type"] == "INSERT"
    assert body["rows_affected"] == 1
    assert body["committed"] is True
    assert "committed" in body["message"]
    titles = [
        n["title"] for n in client.get("/api/v1/notifications", headers=student["headers"]).json()["items"]
    ]
    assert "Hello from SQL" in titles


def test_dry_run_rolls_back(client, student):
    user_id = student["user"]["id"]
    sql = f"UPDATE users SET first_name = 'Changed' WHERE id = {user_id} RETURNING first_name"
    body = run(client, student["headers"], sql, mode="rollback").json()
    assert body["rows_affected"] == 1
    assert body["rows"] == [["Changed"]]
    assert body["committed"] is False
    assert "rolled back" in body["message"]
    me = client.get("/api/v1/users/me", headers=student["headers"]).json()
    assert me["first_name"] == "Test"


def test_full_table_write_needs_confirmation(client, student):
    response = run(client, student["headers"], "DELETE FROM cart_items")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "FULL_TABLE_WRITE_NOT_CONFIRMED"
    confirmed = run(
        client, student["headers"], "DELETE FROM cart_items", confirm_full_table_write=True, mode="rollback"
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["committed"] is False


def test_constraint_violation_names_the_constraint(client, student):
    sql = "UPDATE inventory SET quantity_available = -1 WHERE id = 1"
    response = run(client, student["headers"], sql, mode="rollback")
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "CONSTRAINT_VIOLATION"
    assert error["details"][0]["constraint"] == "ck_inventory_quantity_available_non_negative"
    assert error["details"][0]["sqlstate"] == "23514"


def test_syntax_error_reports_position(client, student):
    response = run(client, student["headers"], "SELECT * FORM products")
    assert response.status_code == 400
    error = response.json()["error"]
    assert error["code"] == "SQL_SYNTAX_ERROR"
    assert error["details"][0]["position"] > 0


def test_error_position_counts_leading_comments(client, student):
    sql = "-- find products\nSELECT * FORM products"
    position = run(client, student["headers"], sql).json()["error"]["details"][0]["position"]
    assert sql[position - 1 :].startswith("FORM products")


def test_unknown_table(client, student):
    response = run(client, student["headers"], "SELECT * FROM no_such_table")
    assert response.status_code == 400
    assert response.json()["error"]["details"][0]["sqlstate"] == "42P01"


def test_statement_timeout(client, student, setting):
    setting("sql_practice.timeout_ms", 200)
    response = run(client, student["headers"], "SELECT pg_sleep(2)")
    assert response.status_code == 400
    error = response.json()["error"]
    assert error["code"] == "QUERY_TIMEOUT"
    assert "200 ms" in error["message"]


def test_committed_write_is_audited_with_request_id(client, student):
    user_id = student["user"]["id"]
    headers = {**student["headers"], "X-Request-ID": "sql-practice-audit-test"}
    sql = f"UPDATE users SET phone = '+15550001' WHERE id = {user_id}"
    assert run(client, headers, sql).status_code == 200
    logs = client.get(
        "/api/v1/admin/audit-logs",
        params={"request_id": "sql-practice-audit-test"},
        headers=admin_headers(client),
    ).json()["items"]
    assert [log["action"] for log in logs] == ["sql_practice.write"]
    assert logs[0]["details"]["rows_affected"] == 1


# --- Feature flag and modes ---------------------------------------------------------------------
def test_read_only_mode_blocks_writes(client, student, setting):
    setting("sql_practice.read_only", True)
    response = run(client, student["headers"], "DELETE FROM notifications WHERE id = -1")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "READ_ONLY_MODE"
    assert run(client, student["headers"], "SELECT 1").status_code == 200


def test_feature_flag_disables_everything(client, student, setting):
    setting("features.sql_practice_enabled", False)
    for method, path in [
        ("post", EXECUTE),
        ("get", "/api/v1/sql-practice/schema"),
        ("get", "/api/v1/sql-practice/history"),
        ("get", "/api/v1/sql-practice/exercises"),
    ]:
        kwargs = {"json": {"sql": "SELECT 1"}} if method == "post" else {}
        response = getattr(client, method)(path, headers=student["headers"], **kwargs)
        assert response.status_code == 403, path
        assert response.json()["error"]["code"] == "FEATURE_DISABLED"
    status = client.get("/api/v1/sql-practice/status", headers=student["headers"]).json()
    assert status["enabled"] is False
    public = client.get("/api/v1/config/public").json()["settings"]
    assert public["features.sql_practice_enabled"] is False


def test_unavailable_in_production(client, student, monkeypatch):
    monkeypatch.setattr(get_settings(), "environment", "production")
    response = run(client, student["headers"], "SELECT 1")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "SQL_PRACTICE_UNAVAILABLE"


# --- History ------------------------------------------------------------------------------------
def test_history_records_every_run_per_user(client, student):
    headers = student["headers"]
    run(client, headers, "SELECT 1 AS first")
    run(client, headers, "DROP TABLE users")
    run(client, headers, "SELECT * FROM no_such_table")
    body = client.get("/api/v1/sql-practice/history", headers=headers).json()
    assert body["total"] == 3
    assert [entry["status"] for entry in body["items"]] == ["error", "rejected", "success"]
    assert body["items"][1]["error_code"] == "STATEMENT_NOT_ALLOWED"
    assert body["items"][2]["rows_returned"] == 1

    rejected = client.get(
        "/api/v1/sql-practice/history", params={"status": "rejected"}, headers=headers
    ).json()
    assert rejected["total"] == 1

    other = new_customer(client, with_address=False)
    assert client.get("/api/v1/sql-practice/history", headers=other["headers"]).json()["total"] == 0
    entry_id = body["items"][0]["id"]
    assert (
        client.delete(f"/api/v1/sql-practice/history/{entry_id}", headers=other["headers"]).status_code == 404
    )

    assert client.delete(f"/api/v1/sql-practice/history/{entry_id}", headers=headers).status_code == 204
    assert client.delete("/api/v1/sql-practice/history", headers=headers).json() == {"deleted": 2}
    assert client.get("/api/v1/sql-practice/history", headers=headers).json()["total"] == 0


# --- Schema explorer ------------------------------------------------------------------------------
def test_schema_lists_only_permitted_tables(client, student):
    body = client.get("/api/v1/sql-practice/schema", headers=student["headers"]).json()
    names = {table["name"] for table in body["tables"]}
    assert {"users", "orders", "products", "inventory", "roles"} <= names
    assert not names & {"user_credentials", "refresh_tokens", "sql_query_history"}
    tables = {table["name"]: table for table in body["tables"]}
    assert tables["roles"]["read_only"] is True
    assert tables["orders"]["privileges"] == ["SELECT", "INSERT", "UPDATE", "DELETE"]
    assert tables["products"]["row_count"] >= 39
    assert tables["products"]["comment"]
    relationships = {(r["table"], r["references_table"]) for r in body["relationships"]}
    assert ("orders", "users") in relationships
    assert ("order_items", "products") in relationships


def test_table_structure(client, student):
    body = client.get("/api/v1/sql-practice/schema/tables/orders", headers=student["headers"]).json()
    assert body["primary_key"] == ["id"]
    columns = {column["name"]: column for column in body["columns"]}
    assert columns["id"]["is_primary_key"] is True
    assert columns["user_id"]["references"] == {"table": "users", "column": "id"}
    assert columns["grand_total"]["data_type"] == "numeric(10,2)"
    fk = next(fk for fk in body["foreign_keys"] if fk["references_table"] == "users")
    assert fk["name"] == "fk_orders_user_id_users"
    assert fk["on_delete"] == "RESTRICT"
    assert any(check["name"] == "ck_orders_grand_total_consistent" for check in body["check_constraints"])
    assert any(index["is_primary"] for index in body["indexes"])
    users = client.get("/api/v1/sql-practice/schema/tables/users", headers=student["headers"]).json()
    assert any(ref["table"] == "orders" for ref in users["referenced_by"])


@pytest.mark.parametrize("table", ["user_credentials", "does_not_exist"])
def test_hidden_or_unknown_table_is_404(client, student, table):
    response = client.get(f"/api/v1/sql-practice/schema/tables/{table}", headers=student["headers"])
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "TABLE_NOT_FOUND"


# --- Exercises ------------------------------------------------------------------------------------
def test_exercises_cover_every_topic(client, student):
    body = client.get("/api/v1/sql-practice/exercises", headers=student["headers"]).json()
    assert len(body) == len(EXERCISES)
    topics = {exercise["topic"] for exercise in body}
    assert topics >= {"WHERE", "ORDER BY", "JOIN", "GROUP BY", "Subquery", "INSERT", "UPDATE", "DELETE"}
    assert all(exercise["solution"] for exercise in body)


@pytest.mark.parametrize("exercise", EXERCISES, ids=lambda e: e.slug)
def test_reference_solutions_pass(client, student, exercise):
    response = client.post(
        f"/api/v1/sql-practice/exercises/{exercise.slug}/check",
        json={"sql": exercise.solution},
        headers=student["headers"],
    )
    assert response.status_code == 200, response.text
    assert response.json()["passed"] is True, response.json()


def test_wrong_answers_explain_why(client, student):
    def check(slug, sql):
        response = client.post(
            f"/api/v1/sql-practice/exercises/{slug}/check", json={"sql": sql}, headers=student["headers"]
        )
        assert response.status_code == 200, response.text
        return response.json()

    columns = check("orders-per-status", "SELECT status FROM orders GROUP BY status")
    assert columns["passed"] is False
    assert "column" in columns["message"]

    rows = check(
        "orders-per-status", "SELECT status, COUNT(*) FROM orders WHERE status = 'delivered' GROUP BY status"
    )
    assert rows["passed"] is False
    assert rows["actual_rows"] == 1

    order = check(
        "active-products-by-price", "SELECT sku, name, price FROM products WHERE is_active ORDER BY price"
    )
    assert order["passed"] is False
    assert "order" in order["message"]

    change = check(
        "restock-product",
        "UPDATE inventory SET quantity_available = 50 "
        "WHERE product_id = (SELECT id FROM products WHERE sku = 'HOM-003')",
    )
    assert change["passed"] is False


def test_checking_a_change_exercise_changes_nothing(client, student):
    before = run(client, student["headers"], "SELECT COUNT(*) FROM addresses").json()["rows"]
    exercise = next(e for e in EXERCISES if e.slug == "add-address")
    client.post(
        "/api/v1/sql-practice/exercises/add-address/check",
        json={"sql": exercise.solution},
        headers=student["headers"],
    )
    assert run(client, student["headers"], "SELECT COUNT(*) FROM addresses").json()["rows"] == before


def test_exercise_errors(client, student):
    wrong_type = client.post(
        "/api/v1/sql-practice/exercises/orders-per-status/check",
        json={"sql": "DELETE FROM orders WHERE id = -1"},
        headers=student["headers"],
    )
    assert wrong_type.status_code == 422
    assert wrong_type.json()["error"]["code"] == "WRONG_STATEMENT_TYPE"
    missing = client.get("/api/v1/sql-practice/exercises/nope", headers=student["headers"])
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "EXERCISE_NOT_FOUND"
