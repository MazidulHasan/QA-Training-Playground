"""Runtime application settings stored in ``application_settings``.

The database is the single source of truth, so a change made through the
admin UI, the CLI, MCP or even SQL takes effect without restarting anything.
Each setting has a validator, so the API can never store a value the
application cannot use.
"""

from dataclasses import dataclass
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError, NotFoundError
from app.models import ApplicationSetting, User
from app.services import audit_service


class _SlowConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    global_delay_ms: int = Field(0, ge=0, le=60000)
    api_delay_ms: int = Field(0, ge=0, le=60000)
    db_delay_ms: int = Field(0, ge=0, le=60000)
    endpoint_delays: dict[str, Annotated[int, Field(ge=0, le=60000)]] = Field(default_factory=dict)


class _ChaosConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    failure_rate: int = Field(0, ge=0, le=100)
    timeout_rate: int = Field(0, ge=0, le=100)
    timeout_ms: int = Field(10000, ge=100, le=120000)
    endpoint_failures: dict[str, Annotated[int, Field(ge=0, le=100)]] = Field(default_factory=dict)
    # True: the request is processed (side effects happen) and only then answered with 500.
    fail_after_processing: bool = False
    # Set to make the sequence of failures repeatable.
    seed: int | None = None


class _BrokenConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    defects: list[str] = Field(default_factory=list)


class _PersonaConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool = True
    performance_glitch_delay_ms: int = Field(3000, ge=0, le=30000)


BehaviourMode = Literal["normal", "slow", "unstable", "broken", "clean", "custom"]


@dataclass(frozen=True)
class SettingSpec:
    default: Any
    category: str
    description: str
    is_public: bool
    validator: TypeAdapter[Any]
    # Settings that are not editable here are owned by a dedicated feature
    # (the behaviour.* keys belong to the Behaviour Controller).
    editable: bool = True


def _spec(default: Any, category: str, description: str, public: bool, type_: Any, editable: bool = True):
    return SettingSpec(default, category, description, public, TypeAdapter(type_), editable)


SETTINGS: dict[str, SettingSpec] = {
    "features.sql_practice_enabled": _spec(
        True, "features", "Enables the SQL Practice section (UI and API).", True, bool
    ),
    "features.registration_enabled": _spec(True, "features", "Allows new customers to register.", True, bool),
    "features.reviews_enabled": _spec(
        True, "features", "Allows customers to submit product reviews.", True, bool
    ),
    "sql_practice.read_only": _spec(
        False,
        "sql_practice",
        "When true, SQL Practice only runs read statements (SELECT, EXPLAIN, SHOW).",
        True,
        bool,
    ),
    "sql_practice.max_rows": _spec(
        500,
        "sql_practice",
        "Maximum number of rows a SQL Practice query returns (1-5000).",
        True,
        Annotated[int, Field(ge=1, le=5000)],
    ),
    "sql_practice.timeout_ms": _spec(
        5000,
        "sql_practice",
        "Statement timeout for SQL Practice queries in milliseconds (100-30000).",
        True,
        Annotated[int, Field(ge=100, le=30000)],
    ),
    "behaviour.mode": _spec(
        "normal",
        "behaviour",
        "Active behaviour mode: normal, slow, unstable, broken, clean or custom (several combined).",
        True,
        BehaviourMode,
        editable=False,
    ),
    "behaviour.slow": _spec(
        {"global_delay_ms": 0, "api_delay_ms": 0, "db_delay_ms": 0, "endpoint_delays": {}},
        "behaviour",
        "Latency simulation: delays in milliseconds, optionally per endpoint.",
        False,
        _SlowConfig,
        editable=False,
    ),
    "behaviour.chaos": _spec(
        {
            "failure_rate": 0,
            "timeout_rate": 0,
            "timeout_ms": 10000,
            "endpoint_failures": {},
            "fail_after_processing": False,
            "seed": None,
        },
        "behaviour",
        "Failure simulation: failure and timeout percentages, optionally per endpoint.",
        False,
        _ChaosConfig,
        editable=False,
    ),
    "behaviour.broken": _spec(
        {"defects": []},
        "behaviour",
        "List of intentionally enabled business or UI defects.",
        False,
        _BrokenConfig,
        editable=False,
    ),
    "behaviour.personas": _spec(
        {"enabled": True, "performance_glitch_delay_ms": 3000},
        "behaviour",
        "Persona behaviours (problem_user, error_user ...). Off in the clean profile.",
        False,
        _PersonaConfig,
        editable=False,
    ),
    "store.low_stock_threshold_default": _spec(
        5,
        "store",
        "Low-stock threshold given to new products when none is specified (0-1000).",
        False,
        Annotated[int, Field(ge=0, le=1000)],
    ),
    "store.return_window_days": _spec(
        30,
        "store",
        "Days after delivery during which customers may request a return (1-365).",
        True,
        Annotated[int, Field(ge=1, le=365)],
    ),
    "store.max_quantity_per_item": _spec(
        10,
        "store",
        "Maximum quantity of one product per cart line (1-99).",
        True,
        Annotated[int, Field(ge=1, le=99)],
    ),
}

# Kept for callers that only need the defaults.
DEFAULT_SETTINGS = {key: spec.default for key, spec in SETTINGS.items()}

# Short names accepted by the CLI (`make sql-on`) for the feature flags.
FEATURE_ALIASES = {
    "sql-practice": "features.sql_practice_enabled",
    "registration": "features.registration_enabled",
    "reviews": "features.reviews_enabled",
}


@dataclass
class SettingView:
    key: str
    value: Any
    default: Any
    category: str
    description: str
    is_public: bool
    editable: bool
    is_default: bool
    updated_at: Any
    updated_by: str | None


def get_setting(db: Session, key: str) -> Any:
    row = db.get(ApplicationSetting, key)
    if row is not None:
        return row.value
    if key in SETTINGS:
        return SETTINGS[key].default
    raise KeyError(key)


def get_public_settings(db: Session) -> dict[str, Any]:
    values = {key: spec.default for key, spec in SETTINGS.items() if spec.is_public}
    rows = db.scalars(select(ApplicationSetting).where(ApplicationSetting.is_public.is_(True)))
    values.update({row.key: row.value for row in rows})
    return values


def default_setting_rows() -> list[ApplicationSetting]:
    return [
        ApplicationSetting(
            key=key,
            value=spec.default,
            category=spec.category,
            description=spec.description,
            is_public=spec.is_public,
        )
        for key, spec in SETTINGS.items()
    ]


def _spec_for(key: str) -> SettingSpec:
    spec = SETTINGS.get(key)
    if spec is None:
        raise NotFoundError(f"Unknown setting '{key}'.", code="SETTING_NOT_FOUND")
    return spec


def _view(db: Session, key: str, spec: SettingSpec, row: ApplicationSetting | None) -> SettingView:
    value = row.value if row is not None else spec.default
    updated_by = db.get(User, row.updated_by_id).username if row is not None and row.updated_by_id else None
    return SettingView(
        key=key,
        value=value,
        default=spec.default,
        category=spec.category,
        description=spec.description,
        is_public=spec.is_public,
        editable=spec.editable,
        is_default=value == spec.default,
        updated_at=row.updated_at if row is not None else None,
        updated_by=updated_by,
    )


def list_settings(db: Session, category: str | None = None) -> list[SettingView]:
    rows = {row.key: row for row in db.scalars(select(ApplicationSetting))}
    return [
        _view(db, key, spec, rows.get(key))
        for key, spec in SETTINGS.items()
        if category is None or spec.category == category
    ]


def get_setting_view(db: Session, key: str) -> SettingView:
    spec = _spec_for(key)
    return _view(db, key, spec, db.get(ApplicationSetting, key))


def validate_value(key: str, value: Any) -> Any:
    spec = _spec_for(key)
    try:
        validated = spec.validator.validate_python(value, strict=True)
    except ValidationError as exc:
        raise AppError(
            f"Invalid value for '{key}'.",
            code="INVALID_SETTING_VALUE",
            status_code=422,
            details=[{"field": "value", "message": err["msg"], "type": err["type"]} for err in exc.errors()],
        ) from exc
    return spec.validator.dump_python(validated, mode="json")


def set_setting(db: Session, key: str, value: Any, actor: User | None, *, source: str = "api") -> SettingView:
    """Validate and store a setting. ``actor`` is None for CLI changes."""
    spec = _spec_for(key)
    if not spec.editable:
        raise AppError(
            f"'{key}' is managed by the Behaviour Controller and cannot be changed here.",
            code="SETTING_NOT_EDITABLE",
            status_code=409,
        )
    new_value = validate_value(key, value)
    row = db.get(ApplicationSetting, key, with_for_update=True)
    old_value = row.value if row is not None else spec.default
    if row is None:
        row = ApplicationSetting(
            key=key, category=spec.category, description=spec.description, is_public=spec.is_public
        )
        db.add(row)
    row.value = new_value
    row.updated_by_id = actor.id if actor else None
    audit_service.record(
        db,
        "settings.updated",
        actor=actor,
        actor_username=None if actor else source,
        entity_type="setting",
        entity_id=key,
        details={"old": old_value, "new": new_value, "source": source},
    )
    db.commit()
    db.refresh(row)
    return _view(db, key, spec, row)


def store_managed(db: Session, key: str, value: Any, actor: User | None) -> None:
    """Validate and stage a Behaviour Controller key. The caller audits and commits."""
    spec = _spec_for(key)
    new_value = validate_value(key, value)
    row = db.get(ApplicationSetting, key, with_for_update=True)
    if row is None:
        row = ApplicationSetting(
            key=key, category=spec.category, description=spec.description, is_public=spec.is_public
        )
        db.add(row)
    row.value = new_value
    row.updated_by_id = actor.id if actor else None


def reset_setting(db: Session, key: str, actor: User | None, *, source: str = "api") -> SettingView:
    return set_setting(db, key, _spec_for(key).default, actor, source=source)
