"""Read-only database access for the MCP tools.

Every query runs as the ``qa_readonly`` role (SELECT only, no access to credentials,
refresh tokens or SQL history), inside a ``READ ONLY`` transaction with its own
``statement_timeout``, and is always rolled back. ``execute_read_query`` adds:

1. an allow-list of statement types (``SELECT``, ``WITH``, ``VALUES``, ``TABLE``, ``EXPLAIN``, ``SHOW``);
2. ``prepare=True``: the statement is sent with the extended protocol, so PostgreSQL itself
   refuses more than one statement (no ``SELECT 1; COMMIT; ...`` tricks);
3. a row cap: only ``max_rows`` rows are fetched, however many the query produces.

The guarantees come from the database (role privileges and read-only transactions);
the allow-list only produces clearer error messages.
"""

import datetime as dt
import decimal
import re
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import psycopg
from mcp.server.mcpserver.exceptions import ToolError
from psycopg.rows import dict_row

from qa_mcp.config import get_settings

ALLOWED_STATEMENTS = ("select", "with", "values", "table", "explain", "show")
_LEADING_NOISE = re.compile(r"^(\s+|--[^\n]*(\n|$)|/\*.*?\*/)+", re.DOTALL)


class QueryError(ToolError):
    """A query the agent should fix; the message explains what went wrong."""


def json_safe(value: Any) -> Any:
    if isinstance(value, decimal.Decimal):
        return float(value)
    if isinstance(value, dt.datetime | dt.date | dt.time):
        return value.isoformat()
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, bytes | memoryview):
        return f"<{len(bytes(value))} bytes>"
    if isinstance(value, dict):
        return {k: json_safe(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [json_safe(v) for v in value]
    return value


@contextmanager
def read_only_cursor(timeout_ms: int | None = None) -> Iterator[psycopg.Cursor]:
    settings = get_settings()
    timeout = timeout_ms or settings.query_timeout_ms
    with psycopg.connect(settings.dsn, connect_timeout=5, row_factory=dict_row) as conn:
        conn.read_only = True
        with conn.cursor() as cur:
            cur.execute("SELECT set_config('statement_timeout', %s, true)", (f"{timeout}ms",))
            try:
                yield cur
            finally:
                conn.rollback()


def fetch_all(sql: str, params: dict[str, Any] | tuple = ()) -> list[dict[str, Any]]:
    """Run one of the server's own (trusted, parameterised) catalogue queries."""
    with read_only_cursor() as cur:
        cur.execute(sql, params)
        return [json_safe(dict(row)) for row in cur.fetchall()]


def first_keyword(sql: str) -> str:
    stripped = _LEADING_NOISE.sub("", sql)
    match = re.match(r"[A-Za-z]+", stripped)
    return match.group(0).lower() if match else ""


def execute_read_query(sql: str, max_rows: int) -> dict[str, Any]:
    if not sql or not sql.strip():
        raise QueryError("The query is empty.")
    if len(sql) > 20000:
        raise QueryError("The query is longer than 20,000 characters.")
    keyword = first_keyword(sql)
    if keyword not in ALLOWED_STATEMENTS:
        raise QueryError(
            f"Only read statements are allowed ({', '.join(s.upper() for s in ALLOWED_STATEMENTS)}); "
            f"got {keyword.upper() or 'nothing'}. This tool never changes data."
        )
    started = time.perf_counter()
    try:
        with read_only_cursor() as cur:
            cur.execute(sql.strip().rstrip(";"), prepare=True)
            columns = [d.name for d in cur.description or []]
            rows = cur.fetchmany(max_rows + 1)
    except psycopg.errors.QueryCanceled as exc:
        raise QueryError(
            f"The query took longer than {get_settings().query_timeout_ms} ms and was cancelled."
        ) from exc
    except psycopg.Error as exc:
        diag = exc.diag
        detail = f" Hint: {diag.message_hint}" if diag and diag.message_hint else ""
        raise QueryError(f"PostgreSQL error {exc.sqlstate}: {str(exc).splitlines()[0]}.{detail}") from exc
    truncated = len(rows) > max_rows
    rows = rows[:max_rows]
    return {
        "columns": columns,
        "rows": [json_safe([row[c] for c in columns]) for row in rows],
        "row_count": len(rows),
        "truncated": truncated,
        "max_rows": max_rows,
        "duration_ms": round((time.perf_counter() - started) * 1000, 1),
    }


# --- Catalogue queries (only tables the read-only role may SELECT are visible) -------------------
_VISIBLE = """
    c.relkind IN ('r', 'p') AND n.nspname = 'public'
    AND has_table_privilege(current_user, c.oid, 'SELECT')
"""

TABLES_SQL = f"""
SELECT c.relname AS table, obj_description(c.oid, 'pg_class') AS description,
       c.reltuples::bigint AS estimated_rows
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE {_VISIBLE}
ORDER BY c.relname
"""

COLUMNS_SQL = f"""
SELECT c.relname AS table, a.attname AS column, format_type(a.atttypid, a.atttypmod) AS type,
       NOT a.attnotnull AS nullable, pg_get_expr(d.adbin, d.adrelid) AS default,
       col_description(c.oid, a.attnum) AS description,
       EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary
               AND a.attnum = ANY (i.indkey)) AS primary_key
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
WHERE {_VISIBLE} AND (%(table)s::text IS NULL OR c.relname = %(table)s)
ORDER BY c.relname, a.attnum
"""

FOREIGN_KEYS_SQL = """
SELECT con.conname AS constraint, src.relname AS from_table,
       (SELECT array_agg(a.attname ORDER BY k.ord) FROM unnest(con.conkey) WITH ORDINALITY k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum) AS from_columns,
       dst.relname AS to_table,
       (SELECT array_agg(a.attname ORDER BY k.ord) FROM unnest(con.confkey) WITH ORDINALITY k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum) AS to_columns,
       CASE con.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' WHEN 'r' THEN 'RESTRICT'
            WHEN 'd' THEN 'SET DEFAULT' ELSE 'NO ACTION' END AS on_delete
FROM pg_constraint con
JOIN pg_class src ON src.oid = con.conrelid
JOIN pg_class dst ON dst.oid = con.confrelid
JOIN pg_namespace n ON n.oid = src.relnamespace
WHERE con.contype = 'f' AND n.nspname = 'public'
  AND has_table_privilege(current_user, src.oid, 'SELECT')
  AND has_table_privilege(current_user, dst.oid, 'SELECT')
  AND (%(table)s::text IS NULL OR src.relname = %(table)s OR dst.relname = %(table)s)
ORDER BY src.relname, con.conname
"""

CONSTRAINTS_SQL = """
SELECT con.conname AS name,
       CASE con.contype WHEN 'p' THEN 'PRIMARY KEY' WHEN 'u' THEN 'UNIQUE' WHEN 'c' THEN 'CHECK'
            WHEN 'f' THEN 'FOREIGN KEY' WHEN 'x' THEN 'EXCLUDE' END AS type,
       pg_get_constraintdef(con.oid) AS definition
FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = %(table)s
ORDER BY con.contype, con.conname
"""

INDEXES_SQL = """
SELECT indexname AS name, indexdef AS definition
FROM pg_indexes WHERE schemaname = 'public' AND tablename = %(table)s ORDER BY indexname
"""
