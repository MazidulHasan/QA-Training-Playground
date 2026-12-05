"""Behaviour Controller API (admin only).

These endpoints are never slowed down or failed by the simulation they control, so the
controller always works, even at a 100% failure rate.
"""

from typing import Annotated

from fastapi import APIRouter, Body, Depends, Path, Query, Response, status

from app.api.deps import DbSession, require_permissions
from app.core.permissions import Perm
from app.models import User
from app.schemas.behaviour import (
    BehaviourEvent,
    BehaviourOverview,
    BrokenConfig,
    ChaosConfig,
    DatabaseResetRequest,
    DatabaseResetResult,
    PersonaConfig,
    ProfileOptions,
    SlowConfig,
)
from app.schemas.common import error_responses
from app.services import behaviour_service

router = APIRouter(prefix="/admin/behaviour", tags=["Admin: Behaviour"])

Reader = Annotated[User, Depends(require_permissions(Perm.SETTINGS_READ))]
Controller = Annotated[User, Depends(require_permissions(Perm.BEHAVIOUR_CONTROL))]
Resetter = Annotated[User, Depends(require_permissions(Perm.BEHAVIOUR_CONTROL, Perm.DATABASE_RESET))]
WRITE = error_responses(401, 403, 422)


@router.get(
    "",
    response_model=BehaviourOverview,
    summary="Current behaviour configuration",
    responses=error_responses(401, 403),
)
def get_behaviour(db: DbSession, _: Reader) -> dict:
    """The active mode, every setting of the slow / unstable / broken simulation, the
    catalogue of available defects and what each persona does."""
    return behaviour_service.overview(db)


@router.post(
    "/profiles/{name}",
    response_model=BehaviourOverview,
    summary="Apply a named profile",
    responses=error_responses(401, 403, 404, 422),
)
def apply_profile(
    db: DbSession,
    admin: Controller,
    name: Annotated[str, Path(description="normal, slow, unstable, broken or clean")],
    options: Annotated[ProfileOptions | None, Body()] = None,
) -> dict:
    """Profiles replace the whole configuration, so the same profile always gives the same environment:

    | Profile | Effect |
    |---|---|
    | `normal` | No simulation. Persona behaviours on. |
    | `slow` | Every API response delayed by `delay_ms` (default 1500). |
    | `unstable` | `failure_rate`% (default 20) of API requests fail with 500, 5% time out after 10 s. |
    | `broken` | Every defect in the catalogue switched on. |
    | `clean` | No simulation **and** persona behaviours off: every account behaves like `standard_user` (except that `locked_out_user` stays locked). Use for repeatable automation. |
    """
    options = options or ProfileOptions()
    behaviour_service.apply_profile(
        db, name, admin, delay_ms=options.delay_ms, failure_rate=options.failure_rate
    )
    return behaviour_service.overview(db)


@router.put(
    "/slow", response_model=BehaviourOverview, summary="Configure latency (slow mode)", responses=WRITE
)
def update_slow(payload: SlowConfig, db: DbSession, admin: Controller) -> dict:
    """`global_delay_ms` applies to every backend response (including Swagger), `api_delay_ms` to
    `/api/*`, `db_delay_ms` once per request before its first database query, and
    `endpoint_delays` adds a delay to every path under a prefix. Delays add up."""
    behaviour_service.update(db, "slow", payload.model_dump(), admin)
    return behaviour_service.overview(db)


@router.put(
    "/chaos",
    response_model=BehaviourOverview,
    summary="Configure failure injection (unstable mode)",
    responses=WRITE,
)
def update_chaos(payload: ChaosConfig, db: DbSession, admin: Controller) -> dict:
    """`timeout_rate`% of API requests wait `timeout_ms` and then fail with **504 GATEWAY_TIMEOUT**.
    `failure_rate`% (or the matching `endpoint_failures` rate) fail with **500 INTERNAL_ERROR**.
    Set `seed` for a repeatable sequence; set `fail_after_processing` to let the request change
    data before the 500 is returned (useful to test retries and idempotency)."""
    behaviour_service.update(db, "chaos", payload.model_dump(), admin)
    return behaviour_service.overview(db)


@router.put(
    "/broken",
    response_model=BehaviourOverview,
    summary="Choose intentional defects (broken mode)",
    responses=WRITE,
)
def update_broken(payload: BrokenConfig, db: DbSession, admin: Controller) -> dict:
    """Keys come from `defects_catalog` in `GET /admin/behaviour`; an unknown key returns
    **422 UNKNOWN_DEFECT**. `api` defects change backend results, `ui` defects change the web app."""
    behaviour_service.update(db, "broken", payload.model_dump(), admin)
    return behaviour_service.overview(db)


@router.put(
    "/personas",
    response_model=BehaviourOverview,
    summary="Turn persona behaviours on or off",
    responses=WRITE,
)
def update_personas(payload: PersonaConfig, db: DbSession, admin: Controller) -> dict:
    behaviour_service.update(db, "personas", payload.model_dump(), admin)
    return behaviour_service.overview(db)


@router.get(
    "/events",
    response_model=list[BehaviourEvent],
    summary="Recent simulated effects",
    responses=error_responses(401, 403),
)
def list_events(_: Reader, limit: Annotated[int, Query(ge=1, le=200)] = 50) -> list:
    """Newest first. Kept in memory by the backend process (last 200), so they reset on restart.
    Each event has the `request_id` of the affected request (also in the server log)."""
    return behaviour_service.recent_events(limit)


@router.delete(
    "/events",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Clear the event list",
    responses=error_responses(401, 403),
)
def clear_events(_: Controller) -> Response:
    behaviour_service.clear_events()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/reset-database",
    response_model=DatabaseResetResult,
    summary="Reset the database to the original seed data",
    responses=error_responses(401, 403, 409, 422),
)
def reset_database(payload: DatabaseResetRequest, db: DbSession, admin: Resetter) -> DatabaseResetResult:
    """Drops all data, re-runs migrations and reloads the deterministic seed data, which also
    restores every setting (the behaviour mode returns to `normal`). Every session is
    revoked, so all users must log in again.

    Requires `database:reset` and an environment that allows destructive operations
    (otherwise **403 DESTRUCTIVE_OPERATIONS_DISABLED**). The body must be `{"confirm": "RESET"}`."""
    username = admin.username
    # Release this request's connection first: its open transaction would block DROP TABLE.
    db.close()
    counts = behaviour_service.reset_database(username, source="api")
    return DatabaseResetResult(message="Database reset to the original seed data.", counts=counts)
