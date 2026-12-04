"""Liveness and readiness probes."""

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import text

from app.core.config import APP_VERSION, get_settings
from app.db.maintenance import current_revision, head_revision
from app.db.session import get_engine

router = APIRouter(prefix="/health", tags=["Health"])


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    environment: str


class ReadinessResponse(BaseModel):
    status: str
    database: str
    schema_revision: str | None
    expected_revision: str | None
    migrations_current: bool


@router.get("", response_model=HealthResponse, summary="Liveness probe")
def health() -> HealthResponse:
    """Returns 200 whenever the API process is running. Does not touch the database."""
    return HealthResponse(
        status="ok", service="backend", version=APP_VERSION, environment=get_settings().environment
    )


@router.get(
    "/ready",
    response_model=ReadinessResponse,
    summary="Readiness probe (database and migrations)",
    responses={503: {"model": ReadinessResponse, "description": "Not ready"}},
)
def ready() -> JSONResponse:
    """Returns 200 only when the database is reachable and the schema is fully migrated."""
    database, revision = "unreachable", None
    try:
        engine = get_engine()
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        database = "ok"
        revision = current_revision(engine)
    except Exception:  # noqa: BLE001 - any failure means "not ready"
        pass
    expected = head_revision()
    body = ReadinessResponse(
        status="ok" if database == "ok" and revision == expected else "unavailable",
        database=database,
        schema_revision=revision,
        expected_revision=expected,
        migrations_current=revision == expected,
    )
    return JSONResponse(status_code=200 if body.status == "ok" else 503, content=body.model_dump())
