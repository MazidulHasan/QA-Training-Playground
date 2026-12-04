"""SQL Practice API: run SQL as a restricted role, explore the schema, history and exercises."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status

from app.api.deps import DbSession, require_permissions
from app.core.permissions import Perm
from app.models import User
from app.schemas.common import Page, error_responses
from app.schemas.sql_practice import (
    ClearHistoryResult,
    ExecuteRequest,
    ExecuteResult,
    ExerciseCheckRequest,
    ExerciseCheckResult,
    ExerciseOut,
    ForeignKeyInfo,
    HistoryEntry,
    SchemaInfo,
    SqlPracticeStatus,
    TableInfo,
)
from app.services import sql_practice_service as service

router = APIRouter(prefix="/sql-practice", tags=["SQL Practice"], responses=error_responses(401, 403))

Practitioner = Annotated[User, Depends(require_permissions(Perm.SQL_PRACTICE_USE))]


def available(db: DbSession, user: Practitioner) -> User:
    """Dependency: the user may use SQL Practice and the feature is enabled."""
    service.ensure_available(db)
    return user


Student = Annotated[User, Depends(available)]
AVAILABLE_ERRORS = error_responses(401, 403)


@router.get("/status", response_model=SqlPracticeStatus, summary="Is SQL Practice enabled, and its limits")
def get_status(db: DbSession, _: Practitioner) -> dict:
    """Works even when the feature is disabled, so clients can explain why."""
    return service.limits(db)


@router.post(
    "/execute",
    response_model=ExecuteResult,
    summary="Run one SQL statement",
    responses={
        **error_responses(400, 401, 403, 409, 422, 503),
        200: {"description": "Statement ran. For reads, `rows` holds the result."},
    },
)
def execute(payload: ExecuteRequest, db: DbSession, user: Student) -> dict:
    """Runs **one** statement as the restricted `qa_sql_practice` database role.

    **Allowed:** `SELECT`, `WITH`, `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `EXPLAIN`, `VALUES`, `TABLE`, `SHOW`.
    Reads run in a read-only transaction. Writes are committed, or rolled back with `"mode": "rollback"`.

    **Rejected before execution (422):**
    `EMPTY_QUERY`, `MULTIPLE_STATEMENTS`, `STATEMENT_NOT_ALLOWED` (DDL, `TRUNCATE`, `GRANT`, `SET`,
    `BEGIN`, `COPY` ...), `FUNCTION_NOT_ALLOWED` (e.g. `set_config`, `pg_terminate_backend`),
    `FULL_TABLE_WRITE_NOT_CONFIRMED` (`UPDATE`/`DELETE` without `WHERE`), `SQL_SYNTAX_ERROR`.

    **Database errors:** `400 SQL_SYNTAX_ERROR`, `400 SQL_ERROR`, `400 QUERY_TIMEOUT`,
    `403 SQL_PERMISSION_DENIED` (e.g. writing to `roles`), `409 CONSTRAINT_VIOLATION`,
    `409 LOCK_TIMEOUT`. The error `details[0]` carries `sqlstate`, `position`, `hint`, `constraint`.

    **Other:** `403 FEATURE_DISABLED`, `403 READ_ONLY_MODE`, `503 SQL_PRACTICE_BUSY`.

    Every run, including rejected ones, is saved in your query history.
    """
    return service.execute(
        db, user, payload.sql, mode=payload.mode, confirm_full_table_write=payload.confirm_full_table_write
    )


@router.get("/schema", response_model=SchemaInfo, summary="Tables, columns, keys and relationships")
def get_schema(db: DbSession, _: Student) -> dict:
    """Only tables the SQL Practice role can read are listed. `privileges` shows what it may do
    with each table; `read_only` tables (roles, permissions, settings, audit logs) can only be queried."""
    return service.describe_schema(db)


@router.get(
    "/schema/tables/{table_name}",
    response_model=TableInfo,
    summary="Structure of one table",
    responses=error_responses(401, 403, 404),
)
def get_table(table_name: str, db: DbSession, _: Student) -> dict:
    return service.describe_table(db, table_name)


@router.get(
    "/schema/relationships", response_model=list[ForeignKeyInfo], summary="All foreign-key relationships"
)
def get_relationships(db: DbSession, _: Student) -> list:
    return service.describe_schema(db)["relationships"]


@router.get("/history", response_model=Page[HistoryEntry], summary="Your query history (newest first)")
def get_history(
    db: DbSession,
    user: Student,
    status_filter: Annotated[Literal["success", "error", "rejected"] | None, Query(alias="status")] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> dict:
    """The newest 200 statements per user are kept."""
    return service.list_history(db, user, page, page_size, status_filter)


@router.delete("/history", response_model=ClearHistoryResult, summary="Clear your query history")
def clear_history(db: DbSession, user: Student) -> dict:
    return {"deleted": service.clear_history(db, user)}


@router.delete(
    "/history/{entry_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete one history entry",
    responses=error_responses(401, 403, 404),
)
def delete_history_entry(entry_id: int, db: DbSession, user: Student) -> Response:
    service.delete_history_entry(db, user, entry_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/exercises", response_model=list[ExerciseOut], summary="Practice exercises")
def list_exercises(_: Student) -> list:
    return service.list_exercises()


@router.get(
    "/exercises/{slug}",
    response_model=ExerciseOut,
    summary="One exercise",
    responses=error_responses(401, 403, 404),
)
def get_exercise(slug: str, _: Student) -> dict:
    return service.exercise_out(service.get_exercise(slug))


@router.post(
    "/exercises/{slug}/check",
    response_model=ExerciseCheckResult,
    summary="Check your answer to an exercise",
    responses=error_responses(400, 401, 403, 404, 409, 422, 503),
)
def check_exercise(slug: str, payload: ExerciseCheckRequest, db: DbSession, user: Student) -> dict:
    """Runs your SQL against the current data **in a transaction that is always rolled back**, so
    checking never changes anything. Query exercises compare your rows with the reference
    solution (column names are ignored; order matters only when `ordered` is true). Change
    exercises verify the data after your INSERT, UPDATE or DELETE."""
    return service.check_exercise(db, user, slug, payload.sql)
