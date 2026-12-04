"""SQL Practice: run student SQL safely, describe the schema, keep a query history.

Statements run as the restricted ``qa_sql_practice`` role (see ``app/db/privileges.py``),
never as the application owner. Each run is a single transaction:

* read statements run in a ``READ ONLY`` transaction that is rolled back;
* write statements are committed, unless the caller asks for a dry run
  (``mode="rollback"``), which shows the result and then undoes it.

Schema information is read by the application role but filtered to what the
practice role may see, so hidden tables never appear in the explorer.
"""

import base64
import logging
import math
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from datetime import time as dt_time
from decimal import Decimal
from typing import Any, Literal

import psycopg
from psycopg import errors as pg_errors
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, NotFoundError, PermissionDeniedError
from app.db.pagination import paginate
from app.db.session import get_practice_engine
from app.models import SqlQueryHistory, User
from app.services import audit_service, sql_guard
from app.services.settings_service import get_setting
from app.services.sql_exercises import EXERCISES, EXERCISES_BY_SLUG, Exercise

logger = logging.getLogger("qa_playground.sql_practice")

HISTORY_LIMIT_PER_USER = 200
LOCK_TIMEOUT_MS = 2000
CHECK_MAX_ROWS = 5000
CELL_MAX_CHARS = 10_000

Mode = Literal["commit", "rollback"]


# --- Availability ----------------------------------------------------------------------------
def ensure_available(db: Session) -> None:
    if get_settings().environment == "production":
        raise PermissionDeniedError(
            "SQL Practice is not available when ENVIRONMENT=production.",
            code="SQL_PRACTICE_UNAVAILABLE",
        )
    if not get_setting(db, "features.sql_practice_enabled"):
        raise PermissionDeniedError(
            "SQL Practice is disabled. An administrator can enable it in Settings or with `make sql-on`.",
            code="FEATURE_DISABLED",
        )


def limits(db: Session) -> dict[str, Any]:
    return {
        "enabled": bool(get_setting(db, "features.sql_practice_enabled"))
        and get_settings().environment != "production",
        "read_only": bool(get_setting(db, "sql_practice.read_only")),
        "max_rows": int(get_setting(db, "sql_practice.max_rows")),
        "timeout_ms": int(get_setting(db, "sql_practice.timeout_ms")),
        "max_sql_length": sql_guard.MAX_SQL_LENGTH,
        "database_role": get_settings().sql_practice_db_user,
        "allowed_statements": [
            "SELECT",
            "WITH",
            "INSERT",
            "UPDATE",
            "DELETE",
            "MERGE",
            "EXPLAIN",
            "VALUES",
            "TABLE",
            "SHOW",
        ],
    }


# --- Value conversion ------------------------------------------------------------------------
def to_json_value(value: Any) -> Any:
    """Convert a database value to something JSON can carry without losing meaning."""
    if value is None or isinstance(value, bool | int | str):
        if isinstance(value, str) and len(value) > CELL_MAX_CHARS:
            return value[:CELL_MAX_CHARS] + "…"
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else str(value)
    if isinstance(value, Decimal):
        return str(value)  # keeps NUMERIC precision, e.g. "89.90"
    if isinstance(value, datetime | date | dt_time):
        return value.isoformat()
    if isinstance(value, timedelta):
        return str(value)
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, bytes | bytearray | memoryview):
        raw = bytes(value)
        return "\\x" + raw.hex() if len(raw) <= 1024 else "base64:" + base64.b64encode(raw[:1024]).decode()
    if isinstance(value, dict):
        return {str(k): to_json_value(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [to_json_value(v) for v in value]
    return str(value)


def _comparable(value: Any) -> Any:
    """Normalise values for exercise checks: 4.50 equals 4.5, 3 equals 3.0."""
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int | Decimal):
        return format(Decimal(value).normalize(), "f")
    if isinstance(value, float):
        return format(Decimal(str(round(value, 6))).normalize(), "f")
    return str(to_json_value(value))


# --- Error mapping ---------------------------------------------------------------------------
def _db_error(exc: psycopg.Error, duration_ms: float, timeout_ms: int, offset: int = 0) -> AppError:
    """Map a PostgreSQL error to an API error. ``offset`` shifts the 1-based error position
    from the executed statement back to the text the user submitted."""
    diag = exc.diag
    sqlstate = exc.sqlstate or ""
    detail = {
        "field": "sql",
        "message": diag.message_primary or str(exc).strip(),
        "type": sqlstate or None,
        "sqlstate": sqlstate or None,
        "detail": diag.message_detail,
        "hint": diag.message_hint,
        "position": int(diag.statement_position) + offset - _position_shift(exc)
        if diag.statement_position
        else None,
        "constraint": diag.constraint_name,
        "table": diag.table_name,
        "column": diag.column_name,
        "duration_ms": round(duration_ms, 2),
    }
    detail = {key: value for key, value in detail.items() if value is not None}
    message = diag.message_primary or str(exc).strip()
    if isinstance(exc, pg_errors.QueryCanceled):
        return AppError(
            f"The statement was cancelled after {timeout_ms} ms (statement timeout).",
            code="QUERY_TIMEOUT",
            status_code=400,
            details=[detail],
        )
    if isinstance(exc, pg_errors.LockNotAvailable):
        return AppError(
            "The statement waited too long for a lock held by another session.",
            code="LOCK_TIMEOUT",
            status_code=409,
            details=[detail],
        )
    if isinstance(exc, pg_errors.InsufficientPrivilege):
        return AppError(
            f"{message}. The SQL Practice role cannot do this.",
            code="SQL_PERMISSION_DENIED",
            status_code=403,
            details=[detail],
        )
    if isinstance(exc, pg_errors.ReadOnlySqlTransaction):
        return AppError(message, code="READ_ONLY_TRANSACTION", status_code=400, details=[detail])
    if isinstance(exc, pg_errors.IntegrityError):
        return AppError(message, code="CONSTRAINT_VIOLATION", status_code=409, details=[detail])
    if isinstance(exc, pg_errors.SyntaxError):
        return AppError(message, code="SQL_SYNTAX_ERROR", status_code=400, details=[detail])
    return AppError(message, code="SQL_ERROR", status_code=400, details=[detail])


# --- Execution -------------------------------------------------------------------------------
@contextmanager
def _practice_connection() -> Iterator[psycopg.Connection]:
    try:
        raw = get_practice_engine().raw_connection()
    except PoolTimeoutError as exc:
        raise AppError(
            "SQL Practice is busy. Try again in a moment.",
            code="SQL_PRACTICE_BUSY",
            status_code=503,
            headers={"Retry-After": "2"},
        ) from exc
    try:
        conn = raw.driver_connection
        assert isinstance(conn, psycopg.Connection)
        yield conn
    finally:
        raw.close()  # back to the pool; the pool rolls back anything left open


def _begin(cur: psycopg.Cursor, *, read_only: bool, timeout_ms: int) -> None:
    if read_only:
        cur.execute("SET TRANSACTION READ ONLY")
    # Transaction-local settings; students cannot change them (set_config and SET are blocked).
    cur.execute(
        "SELECT set_config('statement_timeout', %s, true), set_config('lock_timeout', %s, true), "
        "set_config('TimeZone', 'UTC', true)",
        (f"{timeout_ms}ms", f"{LOCK_TIMEOUT_MS}ms"),
    )


def _type_names(cur: psycopg.Cursor, oids: list[int]) -> dict[int, str]:
    if not oids:
        return {}
    cur.execute("SELECT oid::int, format_type(oid, NULL) FROM pg_type WHERE oid = ANY(%s)", (oids,))
    return {oid: name for oid, name in cur.fetchall()}


def _uses_server_cursor(analysis: sql_guard.Analysis) -> bool:
    # DECLARE accepts SELECT and VALUES queries (TABLE and WITH ... SELECT included).
    return not analysis.is_write and analysis.statement_type in {"SELECT", "WITH", "VALUES", "TABLE"}


def _declare_and_fetch(
    conn: psycopg.Connection, query: str, limit: int
) -> tuple[list[tuple[str, int]], list[tuple[Any, ...]]]:
    """Read at most ``limit`` rows through a server-side cursor.

    The DECLARE is issued here (not by psycopg) so the prefix length is known: error
    positions reported by PostgreSQL are shifted back by it.
    """
    name = f"sqlp_{uuid.uuid4().hex[:12]}"
    prefix = f"DECLARE {name} NO SCROLL CURSOR FOR "
    with conn.cursor() as cur:
        try:
            cur.execute(prefix + query)
        except psycopg.Error as exc:
            exc.add_note(f"position_shift={len(prefix)}")
            raise
        cur.execute(f"FETCH FORWARD {int(limit)} FROM {name}")
        columns = [(col.name, col.type_code) for col in cur.description or []]
        rows = cur.fetchall()
        cur.execute(f"CLOSE {name}")
    return columns, rows


def _position_shift(exc: psycopg.Error) -> int:
    for note in getattr(exc, "__notes__", []):
        if note.startswith("position_shift="):
            return int(note.split("=", 1)[1])
    return 0


def _run_statement(
    conn: psycopg.Connection, analysis: sql_guard.Analysis, max_rows: int
) -> tuple[list[tuple[str, int]], list[tuple[Any, ...]], bool, int | None]:
    """Execute the student's statement in the open transaction.

    Returns (columns as (name, type oid), rows, truncated, rows_affected).
    """
    if _uses_server_cursor(analysis):
        columns, rows = _declare_and_fetch(conn, analysis.sql, max_rows + 1)
        return columns, rows[:max_rows], len(rows) > max_rows, None
    with conn.cursor() as cur:
        cur.execute(analysis.sql)
        columns = [(col.name, col.type_code) for col in cur.description or []]
        rows: list[tuple[Any, ...]] = []
        if cur.description:
            rows = cur.fetchmany(max_rows + 1)
        affected = cur.rowcount if analysis.is_write and cur.rowcount >= 0 else None
        return columns, rows[:max_rows], len(rows) > max_rows, affected


def _record_history(
    db: Session,
    user: User,
    sql: str,
    *,
    statement_type: str | None,
    status: str,
    rows_returned: int | None = None,
    rows_affected: int | None = None,
    duration_ms: float | None = None,
    committed: bool = False,
    error_code: str | None = None,
    error_message: str | None = None,
) -> SqlQueryHistory:
    entry = SqlQueryHistory(
        user_id=user.id,
        sql=sql[: sql_guard.MAX_SQL_LENGTH],
        statement_type=statement_type,
        status=status,
        rows_returned=rows_returned,
        rows_affected=rows_affected,
        duration_ms=round(duration_ms, 2) if duration_ms is not None else None,
        committed=committed,
        error_code=error_code,
        error_message=error_message[:2000] if error_message else None,
    )
    db.add(entry)
    db.flush()
    # Keep the newest HISTORY_LIMIT_PER_USER entries per user.
    keep = (
        select(SqlQueryHistory.id)
        .where(SqlQueryHistory.user_id == user.id)
        .order_by(SqlQueryHistory.id.desc())
        .limit(HISTORY_LIMIT_PER_USER)
    )
    db.execute(
        delete(SqlQueryHistory).where(SqlQueryHistory.user_id == user.id, SqlQueryHistory.id.not_in(keep))
    )
    return entry


def execute(
    db: Session, user: User, sql: str, *, mode: Mode = "commit", confirm_full_table_write: bool = False
) -> dict[str, Any]:
    ensure_available(db)
    config = limits(db)
    timeout_ms, max_rows = config["timeout_ms"], config["max_rows"]

    try:
        analysis = sql_guard.analyze(sql)
        if analysis.is_write and config["read_only"]:
            raise AppError(
                "SQL Practice is in read-only mode: "
                "only SELECT, EXPLAIN, VALUES, TABLE and SHOW are allowed.",
                code="READ_ONLY_MODE",
                status_code=403,
            )
        if analysis.is_write and sql_guard.is_full_table_write(analysis) and not confirm_full_table_write:
            raise AppError(
                f"This {analysis.statement_type} has no WHERE clause and changes every row of the table. "
                "Send confirm_full_table_write=true to run it anyway.",
                code="FULL_TABLE_WRITE_NOT_CONFIRMED",
                status_code=422,
            )
    except AppError as exc:
        statement_type = None if exc.code in {"EMPTY_QUERY", "SQL_TOO_LONG"} else _safe_type(sql)
        _record_history(
            db,
            user,
            sql,
            statement_type=statement_type,
            status="rejected",
            error_code=exc.code,
            error_message=exc.message,
        )
        db.commit()
        raise

    commit = analysis.is_write and mode == "commit"
    started = time.perf_counter()
    with _practice_connection() as conn:
        try:
            with conn.cursor() as cur:
                _begin(cur, read_only=not analysis.is_write, timeout_ms=timeout_ms)
            started = time.perf_counter()
            columns, rows, truncated, affected = _run_statement(conn, analysis, max_rows)
            duration_ms = (time.perf_counter() - started) * 1000
            with conn.cursor() as cur:
                type_names = _type_names(cur, sorted({oid for _, oid in columns}))
            if commit:
                conn.commit()
            else:
                conn.rollback()
        except psycopg.Error as exc:
            duration_ms = (time.perf_counter() - started) * 1000
            conn.rollback()
            error = _db_error(exc, duration_ms, timeout_ms, analysis.offset)
            _record_history(
                db,
                user,
                sql,
                statement_type=analysis.statement_type,
                status="error",
                duration_ms=duration_ms,
                error_code=error.code,
                error_message=error.message,
            )
            db.commit()
            raise error from exc

    entry = _record_history(
        db,
        user,
        sql,
        statement_type=analysis.statement_type,
        status="success",
        rows_returned=len(rows) if columns else None,
        rows_affected=affected,
        duration_ms=duration_ms,
        committed=commit,
    )
    if commit:
        audit_service.record(
            db,
            "sql_practice.write",
            actor=user,
            entity_type="sql_query_history",
            entity_id=entry.id,
            details={"statement_type": analysis.statement_type, "rows_affected": affected, "sql": sql[:500]},
        )
    db.commit()

    if analysis.is_write:
        outcome = "committed" if commit else "rolled back (dry run)"
        message = f"{analysis.statement_type}: {affected or 0} row(s) affected, {outcome}."
    else:
        message = (
            f"{len(rows)} row(s) returned"
            + (f" (limited to the first {max_rows})" if truncated else "")
            + "."
        )
    return {
        "status": "success",
        "statement_type": analysis.statement_type,
        "is_write": analysis.is_write,
        "columns": [{"name": name, "type": type_names.get(oid, str(oid))} for name, oid in columns],
        "rows": [[to_json_value(value) for value in row] for row in rows],
        "row_count": len(rows),
        "truncated": truncated,
        "rows_affected": affected,
        "committed": commit,
        "mode": mode,
        "duration_ms": round(duration_ms, 2),
        "message": message,
        "history_id": entry.id,
    }


def _safe_type(sql: str) -> str | None:
    try:
        tokens = sql_guard.tokenize(sql)
    except AppError:
        return None
    word = next((token.value for token in tokens if token.kind == "word"), None)
    return word.upper()[:20] if word else None


# --- History ---------------------------------------------------------------------------------
def list_history(db: Session, user: User, page: int, page_size: int, status: str | None) -> dict[str, Any]:
    stmt = select(SqlQueryHistory).where(SqlQueryHistory.user_id == user.id)
    if status:
        stmt = stmt.where(SqlQueryHistory.status == status)
    return paginate(db, stmt.order_by(SqlQueryHistory.id.desc()), page, page_size)


def delete_history_entry(db: Session, user: User, entry_id: int) -> None:
    entry = db.get(SqlQueryHistory, entry_id)
    if entry is None or entry.user_id != user.id:
        raise NotFoundError("History entry not found.", code="HISTORY_ENTRY_NOT_FOUND")
    db.delete(entry)
    db.commit()


def clear_history(db: Session, user: User) -> int:
    count = db.scalar(
        select(func.count()).select_from(SqlQueryHistory).where(SqlQueryHistory.user_id == user.id)
    )
    db.execute(delete(SqlQueryHistory).where(SqlQueryHistory.user_id == user.id))
    db.commit()
    return int(count or 0)


# --- Schema explorer -------------------------------------------------------------------------
_DELETE_RULES = {"a": "NO ACTION", "r": "RESTRICT", "c": "CASCADE", "n": "SET NULL", "d": "SET DEFAULT"}

_TABLES_SQL = text(
    """
    SELECT c.oid::int AS oid, c.relname AS name, obj_description(c.oid, 'pg_class') AS comment,
           has_table_privilege(:role, c.oid, 'SELECT') AS can_select,
           has_table_privilege(:role, c.oid, 'INSERT') AS can_insert,
           has_table_privilege(:role, c.oid, 'UPDATE') AS can_update,
           has_table_privilege(:role, c.oid, 'DELETE') AS can_delete
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname
    """
)

_COLUMNS_SQL = text(
    """
    SELECT a.attrelid::int AS table_oid, a.attname AS name,
           format_type(a.atttypid, a.atttypmod) AS data_type,
           NOT a.attnotnull AS nullable, pg_get_expr(d.adbin, d.adrelid) AS column_default,
           col_description(a.attrelid, a.attnum) AS comment
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY a.attrelid, a.attnum
    """
)

_CONSTRAINTS_SQL = text(
    """
    SELECT con.conname AS name, con.contype AS kind, con.conrelid::int AS table_oid,
           con.confrelid::int AS ref_table_oid, con.confdeltype AS on_delete,
           pg_get_constraintdef(con.oid) AS definition,
           ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(attnum, ord)
                 JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
                 ORDER BY k.ord)::text[] AS columns,
           ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(attnum, ord)
                 JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum
                 ORDER BY k.ord)::text[] AS ref_columns
    FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
    WHERE n.nspname = 'public' AND con.contype IN ('p', 'f', 'u', 'c')
    ORDER BY con.conname
    """
)

_INDEXES_SQL = text(
    """
    SELECT i.indrelid::int AS table_oid, ic.relname AS name, i.indisunique AS is_unique,
           i.indisprimary AS is_primary, pg_get_indexdef(i.indexrelid) AS definition
    FROM pg_index i
    JOIN pg_class ic ON ic.oid = i.indexrelid
    JOIN pg_namespace n ON n.oid = ic.relnamespace
    WHERE n.nspname = 'public'
    ORDER BY ic.relname
    """
)


def describe_schema(db: Session) -> dict[str, Any]:
    """Tables, columns, keys, indexes and relationships visible to the SQL Practice role."""
    role = get_settings().sql_practice_db_user
    tables = {row.oid: row for row in db.execute(_TABLES_SQL, {"role": role}) if row.can_select}
    names = {oid: row.name for oid, row in tables.items()}
    quote = db.get_bind().dialect.identifier_preparer.quote
    counts: dict[str, int] = {}
    if names:
        union = " UNION ALL ".join(
            f"SELECT '{name}' AS table_name, COUNT(*) AS total FROM {quote(name)}"
            for name in sorted(names.values())
        )
        counts = {row.table_name: int(row.total) for row in db.execute(text(union))}

    result: dict[int, dict[str, Any]] = {}
    for oid, row in tables.items():
        privileges = [
            p
            for p, allowed in (
                ("SELECT", row.can_select),
                ("INSERT", row.can_insert),
                ("UPDATE", row.can_update),
                ("DELETE", row.can_delete),
            )
            if allowed
        ]
        result[oid] = {
            "name": row.name,
            "comment": row.comment,
            "row_count": counts.get(row.name, 0),
            "privileges": privileges,
            "read_only": privileges == ["SELECT"],
            "columns": [],
            "primary_key": [],
            "foreign_keys": [],
            "referenced_by": [],
            "unique_constraints": [],
            "check_constraints": [],
            "indexes": [],
        }

    for col in db.execute(_COLUMNS_SQL):
        if col.table_oid in result:
            result[col.table_oid]["columns"].append(
                {
                    "name": col.name,
                    "data_type": col.data_type,
                    "nullable": col.nullable,
                    "default": col.column_default,
                    "comment": col.comment,
                    "is_primary_key": False,
                    "references": None,
                }
            )

    relationships: list[dict[str, Any]] = []
    for con in db.execute(_CONSTRAINTS_SQL):
        table = result.get(con.table_oid)
        if table is None:
            continue
        if con.kind == "p":
            table["primary_key"] = list(con.columns)
        elif con.kind == "u":
            table["unique_constraints"].append({"name": con.name, "columns": list(con.columns)})
        elif con.kind == "c":
            table["check_constraints"].append({"name": con.name, "definition": con.definition})
        elif con.kind == "f" and con.ref_table_oid in result:
            fk = {
                "name": con.name,
                "table": table["name"],
                "columns": list(con.columns),
                "references_table": names[con.ref_table_oid],
                "references_columns": list(con.ref_columns),
                "on_delete": _DELETE_RULES.get(con.on_delete, con.on_delete),
            }
            table["foreign_keys"].append(fk)
            result[con.ref_table_oid]["referenced_by"].append(
                {"name": con.name, "table": table["name"], "columns": list(con.columns)}
            )
            relationships.append(fk)

    for index in db.execute(_INDEXES_SQL):
        if index.table_oid in result:
            result[index.table_oid]["indexes"].append(
                {
                    "name": index.name,
                    "is_unique": index.is_unique,
                    "is_primary": index.is_primary,
                    "definition": index.definition,
                }
            )

    for table in result.values():
        pk = set(table["primary_key"])
        refs = {
            column: {"table": fk["references_table"], "column": fk["references_columns"][i]}
            for fk in table["foreign_keys"]
            if len(fk["columns"]) == 1
            for i, column in enumerate(fk["columns"])
        }
        for column in table["columns"]:
            column["is_primary_key"] = column["name"] in pk
            column["references"] = refs.get(column["name"])

    ordered = sorted(result.values(), key=lambda t: t["name"])
    return {"tables": ordered, "relationships": relationships}


def describe_table(db: Session, name: str) -> dict[str, Any]:
    for table in describe_schema(db)["tables"]:
        if table["name"] == name:
            return table
    raise NotFoundError(
        f"Table '{name}' does not exist or is not available in SQL Practice.", code="TABLE_NOT_FOUND"
    )


# --- Exercises -------------------------------------------------------------------------------
def exercise_out(exercise: Exercise) -> dict[str, Any]:
    return {
        "slug": exercise.slug,
        "title": exercise.title,
        "topic": exercise.topic,
        "difficulty": exercise.difficulty,
        "description": exercise.description,
        "hint": exercise.hint,
        "solution": exercise.solution,
        "check": exercise.check,
        "ordered": exercise.ordered,
    }


def list_exercises() -> list[dict[str, Any]]:
    return [exercise_out(exercise) for exercise in EXERCISES]


def get_exercise(slug: str) -> Exercise:
    exercise = EXERCISES_BY_SLUG.get(slug)
    if exercise is None:
        raise NotFoundError(f"Exercise '{slug}' does not exist.", code="EXERCISE_NOT_FOUND")
    return exercise


def _fetch_all(
    conn: psycopg.Connection, sql: str, params: dict[str, Any] | None = None, *, server_side: bool = False
) -> list[tuple[Any, ...]]:
    if server_side:
        return _declare_and_fetch(conn, sql, CHECK_MAX_ROWS)[1]
    with conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.fetchmany(CHECK_MAX_ROWS) if cur.description else []


def check_exercise(db: Session, user: User, slug: str, sql: str) -> dict[str, Any]:
    """Run the student's SQL against the exercise. Nothing is ever committed."""
    ensure_available(db)
    exercise = get_exercise(slug)
    analysis = sql_guard.analyze(sql)
    timeout_ms = int(get_setting(db, "sql_practice.timeout_ms"))
    expects_write = exercise.check == "change"
    if analysis.is_write != expects_write:
        kind = "an INSERT, UPDATE or DELETE statement" if expects_write else "a query (SELECT)"
        raise AppError(f"This exercise expects {kind}.", code="WRONG_STATEMENT_TYPE", status_code=422)

    started = time.perf_counter()
    with _practice_connection() as conn:
        try:
            with conn.cursor() as cur:
                _begin(cur, read_only=not expects_write, timeout_ms=timeout_ms)
            if expects_write:
                outcome = _check_change(conn, exercise, analysis)
            else:
                outcome = _check_result(conn, exercise, analysis)
        except psycopg.Error as exc:
            conn.rollback()
            raise _db_error(exc, (time.perf_counter() - started) * 1000, timeout_ms, analysis.offset) from exc
        finally:
            if not conn.closed:
                conn.rollback()

    audit_service.record(
        db,
        "sql_practice.exercise_checked",
        actor=user,
        entity_type="sql_exercise",
        entity_id=exercise.slug,
        details={"passed": outcome["passed"]},
    )
    db.commit()
    return {"slug": exercise.slug, **outcome, "duration_ms": round((time.perf_counter() - started) * 1000, 2)}


def _check_result(
    conn: psycopg.Connection, exercise: Exercise, analysis: sql_guard.Analysis
) -> dict[str, Any]:
    student_rows = _fetch_all(conn, analysis.sql, server_side=_uses_server_cursor(analysis))
    actual = [tuple(_comparable(v) for v in row) for row in student_rows]
    expected = [tuple(_comparable(v) for v in row) for row in _fetch_all(conn, exercise.solution)]
    base = {"expected_rows": len(expected), "actual_rows": len(actual)}
    expected_cols = len(expected[0]) if expected else None
    actual_cols = len(actual[0]) if actual else None
    if expected_cols is not None and actual_cols is not None and expected_cols != actual_cols:
        return {
            **base,
            "passed": False,
            "message": f"Expected {expected_cols} column(s), your query returned {actual_cols}.",
        }
    if len(actual) != len(expected):
        return {
            **base,
            "passed": False,
            "message": f"Expected {len(expected)} row(s), your query returned {len(actual)}.",
        }
    if sorted(actual, key=repr) != sorted(expected, key=repr):
        return {**base, "passed": False, "message": "The number of rows is right, but some values differ."}
    if exercise.ordered and actual != expected:
        return {**base, "passed": False, "message": "The rows are right, but not in the requested order."}
    return {**base, "passed": True, "message": f"Correct! {len(actual)} row(s) match the expected result."}


def _check_change(
    conn: psycopg.Connection, exercise: Exercise, analysis: sql_guard.Analysis
) -> dict[str, Any]:
    assert exercise.verify_sql is not None
    params: dict[str, Any] | None = None
    if exercise.before_sql:
        before = _fetch_all(conn, exercise.before_sql)
        params = {"before": before[0][0] if before else None}
    with conn.cursor() as cur:
        cur.execute(analysis.sql)
        affected = cur.rowcount if cur.rowcount >= 0 else 0
    verdict = _fetch_all(conn, exercise.verify_sql, params)
    passed = bool(verdict and verdict[0][0])
    message = (
        f"Correct! Your statement affected {affected} row(s). The check was rolled back: "
        "click Run to apply it for real."
        if passed
        else f"Not quite: your statement affected {affected} row(s), "
        "but the data is not in the expected state."
    )
    return {
        "passed": passed,
        "message": message,
        "rows_affected": affected,
        "expected_rows": None,
        "actual_rows": None,
    }
