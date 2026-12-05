"""Behaviour Controller: slow, unstable and broken simulation, persona behaviours and profiles.

All configuration lives in ``application_settings`` (``behaviour.*`` keys), so the admin
page, the CLI, MCP and even SQL change it without a restart. The backend reads it through
a snapshot that is cached for at most ``_CACHE_TTL_SECONDS``: one database read per second,
not one per request. A change made in this process invalidates the cache immediately;
a change made by another process (the CLI) is seen within the TTL.

Nothing here is random unless chaos is switched on, and even chaos can be made repeatable
with ``behaviour.chaos.seed``. Every simulated effect is

* logged (logger ``qa_playground.behaviour``, with the request id),
* listed in the ``X-Simulated-Behaviour`` response header, and
* kept in a short in-memory event list (``GET /api/v1/admin/behaviour/events``).
"""

import logging
import random
import threading
import time
from collections import deque
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy.orm import Session

from app.core.context import current_request
from app.core.errors import AppError, PermissionDeniedError
from app.models import User
from app.models.enums import Persona
from app.services import audit_service, settings_service

logger = logging.getLogger("qa_playground.behaviour")

PROFILES = ("normal", "slow", "unstable", "broken", "clean")
ProfileName = Literal["normal", "slow", "unstable", "broken", "clean"]

DEFAULT_SLOW_DELAY_MS = 1500
DEFAULT_FAILURE_RATE = 20


# --- Catalogues ---------------------------------------------------------------------------------
@dataclass(frozen=True)
class Defect:
    key: str
    layer: Literal["api", "ui"]
    title: str
    symptom: str


DEFECTS: dict[str, Defect] = {
    d.key: d
    for d in [
        Defect(
            "cart_tax_miscalculated",
            "api",
            "Cart tax is wrong",
            "The cart charges 18% tax instead of 8%, so the cart total differs from the order total.",
        ),
        Defect(
            "search_case_sensitive",
            "api",
            "Search is case-sensitive",
            "Product search matches the exact letter case only: 'WIRELESS' finds nothing.",
        ),
        Defect(
            "pagination_overlap",
            "api",
            "Pages overlap",
            "From page 2 on, every product page starts with the last product of the previous page.",
        ),
        Defect(
            "price_sort_reversed",
            "api",
            "Price sort is reversed",
            "Sorting by 'price: low to high' returns the most expensive products first, and vice versa.",
        ),
        Defect(
            "cancel_keeps_stock",
            "api",
            "Cancellation does not restore stock",
            "Cancelling an order succeeds, but the inventory of its products is not given back.",
        ),
        Defect(
            "cart_ignores_stock",
            "api",
            "Cart ignores stock",
            "The cart accepts more units than are in stock; the error only appears at checkout.",
        ),
        Defect(
            "ui_cart_badge_stale",
            "ui",
            "Cart badge does not update",
            "The cart count in the header keeps the value from page load after adding products.",
        ),
        Defect(
            "ui_checkout_double_submit",
            "ui",
            "Checkout can be submitted twice",
            "The 'Place order' button stays enabled while submitting and every click sends a new "
            "Idempotency-Key, so a double click creates two orders.",
        ),
        Defect(
            "ui_price_rounding",
            "ui",
            "Prices lose their cents",
            "Product cards show prices rounded down to whole dollars ($19 instead of $19.99).",
        ),
        Defect(
            "ui_login_error_hidden",
            "ui",
            "Login errors are not shown",
            "A failed login shows no error message; the form simply stays on the page.",
        ),
    ]
}


@dataclass(frozen=True)
class PersonaBehaviour:
    persona: str
    layer: Literal["api", "ui", "auth"]
    summary: str


PERSONA_BEHAVIOURS: list[PersonaBehaviour] = [
    PersonaBehaviour(Persona.STANDARD, "api", "Always normal and predictable. Never affected by personas."),
    PersonaBehaviour(
        Persona.LOCKED_OUT, "auth", "Login fails with 403 ACCOUNT_LOCKED (account state, always on)."
    ),
    PersonaBehaviour(
        Persona.PROBLEM, "api", "Product list ignores the `sort` parameter (always 'featured')."
    ),
    PersonaBehaviour(
        Persona.PROBLEM, "api", "Changing a cart quantity returns 200 but the quantity does not change."
    ),
    PersonaBehaviour(Persona.PROBLEM, "ui", "Every product shows the same placeholder image."),
    PersonaBehaviour(
        Persona.PROBLEM, "ui", "Product cards link to the next product id (a different product, or 404)."
    ),
    PersonaBehaviour(
        Persona.PERFORMANCE_GLITCH,
        "api",
        "Login, product list, product details and checkout are delayed by "
        "`performance_glitch_delay_ms` (default 3000 ms).",
    ),
    PersonaBehaviour(
        Persona.ERROR, "api", "Removing a cart line fails with 500 INTERNAL_ERROR (line is kept)."
    ),
    PersonaBehaviour(Persona.ERROR, "api", "Creating or editing an address fails with 500 INTERNAL_ERROR."),
    PersonaBehaviour(
        Persona.ERROR,
        "api",
        "Card checkout fails with 502 PAYMENT_GATEWAY_ERROR; nothing is recorded. PayPal and cash work.",
    ),
    PersonaBehaviour(
        Persona.VISUAL,
        "ui",
        "Visual defects: shifted logo, misaligned 'Add to cart' buttons, red prices, "
        "truncated product names and a misplaced cart badge.",
    ),
]


# --- Snapshot -----------------------------------------------------------------------------------
@dataclass(frozen=True)
class BehaviourState:
    mode: str
    slow: dict[str, Any]
    chaos: dict[str, Any]
    defects: frozenset[str]
    personas: dict[str, Any]

    @property
    def personas_enabled(self) -> bool:
        return bool(self.personas.get("enabled", True))

    @property
    def chaos_active(self) -> bool:
        return bool(
            self.chaos["failure_rate"]
            or self.chaos["timeout_rate"]
            or any(self.chaos["endpoint_failures"].values())
        )

    @property
    def ui_defects(self) -> list[str]:
        return sorted(key for key in self.defects if DEFECTS[key].layer == "ui")


_CACHE_TTL_SECONDS = 1.0
_cache_lock = threading.Lock()
_cached: tuple[float, BehaviourState] | None = None


def load_state(db: Session) -> BehaviourState:
    return BehaviourState(
        mode=settings_service.get_setting(db, "behaviour.mode"),
        slow=settings_service.get_setting(db, "behaviour.slow"),
        chaos=settings_service.validate_value(
            "behaviour.chaos", settings_service.get_setting(db, "behaviour.chaos")
        ),
        defects=frozenset(
            k for k in settings_service.get_setting(db, "behaviour.broken")["defects"] if k in DEFECTS
        ),
        personas=settings_service.get_setting(db, "behaviour.personas"),
    )


def current_state() -> BehaviourState:
    """Cached snapshot of the behaviour settings (refreshed at most once per second)."""
    global _cached
    now = time.monotonic()
    cached = _cached
    if cached is not None and now - cached[0] < _CACHE_TTL_SECONDS:
        return cached[1]
    from app.db.session import get_session_factory  # local import: session imports settings

    with get_session_factory()() as db:
        state = load_state(db)
    with _cache_lock:
        _cached = (now, state)
    return state


def invalidate_cache() -> None:
    """Called after every change made in this process. Also restarts a seeded chaos sequence."""
    global _cached, _rng
    with _cache_lock:
        _cached = None
    with _rng_lock:
        _rng = None


# --- Observability ------------------------------------------------------------------------------
@dataclass
class _RequestTrace:
    method: str | None = None
    path: str | None = None
    labels: list[str] = field(default_factory=list)


request_trace: ContextVar[_RequestTrace | None] = ContextVar("behaviour_request_trace", default=None)
_events: deque[dict[str, Any]] = deque(maxlen=200)
_events_lock = threading.Lock()


def record(kind: str, label: str, **details: Any) -> None:
    """Log one simulated effect and expose it in the response header and the event list."""
    trace = request_trace.get()
    info = current_request.get()
    event = {
        "at": datetime.now(UTC).isoformat(timespec="milliseconds"),
        "kind": kind,
        "label": label,
        "request_id": info.request_id if info else None,
        "method": trace.method if trace else None,
        "path": trace.path if trace else None,
        "details": details,
    }
    if trace is not None:
        trace.labels.append(label)
    with _events_lock:
        _events.append(event)
    logger.warning("behaviour_simulated", extra={k: v for k, v in event.items() if k != "at"})


def recent_events(limit: int = 50) -> list[dict[str, Any]]:
    with _events_lock:
        return list(reversed(_events))[:limit]


def clear_events() -> int:
    with _events_lock:
        count = len(_events)
        _events.clear()
    return count


# --- Slow and unstable helpers (used by the middleware and the DB dependency) -------------------
def _match(path: str, table: dict[str, int]) -> int:
    """Value of the longest configured prefix that matches ``path`` on a segment boundary."""
    best, best_len = 0, -1
    for prefix, value in table.items():
        clean = prefix.rstrip("/") or "/"
        if (path == clean or path.startswith(clean + "/") or clean == "/") and len(clean) > best_len:
            best, best_len = value, len(clean)
    return best


def request_delay_ms(state: BehaviourState, path: str) -> dict[str, int]:
    """Delays (by source) that apply to a request for ``path``."""
    slow = state.slow
    delays = {"global": slow["global_delay_ms"]}
    if path.startswith("/api/"):
        delays["api"] = slow["api_delay_ms"]
        delays["endpoint"] = _match(path, slow["endpoint_delays"])
    return {source: ms for source, ms in delays.items() if ms}


_rng_lock = threading.Lock()
_rng: tuple[Any, random.Random] | None = None


def _random(state: BehaviourState) -> random.Random:
    """A seeded generator when ``chaos.seed`` is set (the sequence restarts after every
    chaos change), otherwise system randomness."""
    global _rng
    seed = state.chaos.get("seed")
    if seed is None:
        return random.SystemRandom()  # type: ignore[return-value]
    key = (seed, repr(sorted(state.chaos.items())))
    with _rng_lock:
        if _rng is None or _rng[0] != key:
            _rng = (key, random.Random(seed))
        return _rng[1]


@dataclass(frozen=True)
class ChaosDecision:
    action: Literal["timeout", "failure"]
    rate: int
    source: str


def chaos_decision(state: BehaviourState, path: str) -> ChaosDecision | None:
    if not path.startswith("/api/") or not state.chaos_active:
        return None
    chaos = state.chaos
    rng = _random(state)
    with _rng_lock:
        timeout_roll, failure_roll = rng.random() * 100, rng.random() * 100
    if chaos["timeout_rate"] and timeout_roll < chaos["timeout_rate"]:
        return ChaosDecision("timeout", chaos["timeout_rate"], "timeout_rate")
    endpoint_rate = _match(path, chaos["endpoint_failures"])
    rate, source = (endpoint_rate, "endpoint") if endpoint_rate else (chaos["failure_rate"], "failure_rate")
    if rate and failure_roll < rate:
        return ChaosDecision("failure", rate, source)
    return None


def db_delay_ms() -> int:
    return int(current_state().slow["db_delay_ms"])


# --- Defects and personas (used by services) ----------------------------------------------------
def defect_active(key: str) -> bool:
    """True when the broken-mode defect ``key`` is on. Records the effect."""
    assert key in DEFECTS, key
    if key in current_state().defects:
        record("defect", f"defect:{key}", defect=key)
        return True
    return False


def persona_active(user: User | None, persona: str, behaviour: str) -> bool:
    """True when ``user`` is ``persona`` and persona behaviours are on (not in clean mode)."""
    if user is None or user.persona != persona or not current_state().personas_enabled:
        return False
    record(
        "persona",
        f"persona:{persona}:{behaviour}",
        persona=persona,
        behaviour=behaviour,
        username=user.username,
    )
    return True


def persona_delay(user: User | None, behaviour: str) -> None:
    """Sleep for the performance-glitch delay when ``user`` is performance_glitch_user."""
    if persona_active(user, Persona.PERFORMANCE_GLITCH, behaviour):
        time.sleep(current_state().personas["performance_glitch_delay_ms"] / 1000)


def persona_error(user: User | None, behaviour: str) -> None:
    """Raise the controlled error_user failure (looks exactly like an unhandled server error)."""
    if persona_active(user, Persona.ERROR, behaviour):
        raise AppError("An unexpected error occurred.", code="INTERNAL_ERROR", status_code=500)


# --- Configuration ------------------------------------------------------------------------------
_ZERO_SLOW = {"global_delay_ms": 0, "api_delay_ms": 0, "db_delay_ms": 0, "endpoint_delays": {}}
_ZERO_CHAOS = {
    "failure_rate": 0,
    "timeout_rate": 0,
    "timeout_ms": 10000,
    "endpoint_failures": {},
    "fail_after_processing": False,
    "seed": None,
}


def derive_mode(slow: dict, chaos: dict, defects: list[str], personas_enabled: bool) -> str:
    """The mode label shown everywhere: one profile name, or ``custom`` when several are combined."""
    active = []
    if (
        slow["global_delay_ms"]
        or slow["api_delay_ms"]
        or slow["db_delay_ms"]
        or any(slow["endpoint_delays"].values())
    ):
        active.append("slow")
    if chaos["failure_rate"] or chaos["timeout_rate"] or any(chaos["endpoint_failures"].values()):
        active.append("unstable")
    if defects:
        active.append("broken")
    if not active:
        return "normal" if personas_enabled else "clean"
    return active[0] if len(active) == 1 else "custom"


def _current_config(db: Session) -> dict[str, Any]:
    return {
        "slow": settings_service.get_setting(db, "behaviour.slow"),
        "chaos": settings_service.validate_value(
            "behaviour.chaos", settings_service.get_setting(db, "behaviour.chaos")
        ),
        "broken": settings_service.get_setting(db, "behaviour.broken"),
        "personas": settings_service.get_setting(db, "behaviour.personas"),
    }


def _save(
    db: Session, changes: dict[str, Any], actor: User | None, source: str, action: str, **extra: Any
) -> None:
    """Validate and store several behaviour keys, update the mode, audit once, commit."""
    before = _current_config(db)
    after = {
        **before,
        **{key: settings_service.validate_value(f"behaviour.{key}", v) for key, v in changes.items()},
    }
    unknown = sorted(set(after["broken"]["defects"]) - set(DEFECTS))
    if unknown:
        raise AppError(
            "Unknown defect key(s).",
            code="UNKNOWN_DEFECT",
            status_code=422,
            details=[{"field": "defects", "message": f"Unknown defect '{key}'"} for key in unknown],
        )
    after["broken"]["defects"] = sorted(set(after["broken"]["defects"]))
    mode = derive_mode(
        after["slow"], after["chaos"], after["broken"]["defects"], after["personas"]["enabled"]
    )
    for key, value in after.items():
        settings_service.store_managed(db, f"behaviour.{key}", value, actor)
    settings_service.store_managed(db, "behaviour.mode", mode, actor)
    changed = {key: {"old": before[key], "new": after[key]} for key in after if before[key] != after[key]}
    audit_service.record(
        db,
        action,
        actor=actor,
        actor_username=None if actor else source,
        entity_type="setting",
        entity_id="behaviour",
        details={"mode": mode, "source": source, "changes": changed, **extra},
    )
    db.commit()
    invalidate_cache()
    logger.info("behaviour_changed", extra={"mode": mode, "source": source, "action": action})


def apply_profile(
    db: Session,
    name: str,
    actor: User | None,
    *,
    source: str = "api",
    delay_ms: int | None = None,
    failure_rate: int | None = None,
) -> None:
    """Replace the whole behaviour configuration with a named, repeatable profile."""
    if name not in PROFILES:
        raise AppError(f"Unknown profile '{name}'.", code="UNKNOWN_PROFILE", status_code=404)
    personas = dict(settings_service.get_setting(db, "behaviour.personas"))
    slow, chaos, defects = dict(_ZERO_SLOW), dict(_ZERO_CHAOS), []
    personas["enabled"] = name != "clean"
    if name == "slow":
        slow["api_delay_ms"] = DEFAULT_SLOW_DELAY_MS if delay_ms is None else delay_ms
    elif name == "unstable":
        chaos.update(
            failure_rate=DEFAULT_FAILURE_RATE if failure_rate is None else failure_rate,
            timeout_rate=5,
            timeout_ms=10000,
        )
    elif name == "broken":
        defects = sorted(DEFECTS)
    _save(
        db,
        {"slow": slow, "chaos": chaos, "broken": {"defects": defects}, "personas": personas},
        actor,
        source,
        "behaviour.profile_applied",
        profile=name,
    )


def update(
    db: Session,
    area: Literal["slow", "chaos", "broken", "personas"],
    value: Any,
    actor: User | None,
    *,
    source: str = "api",
) -> None:
    _save(db, {area: value}, actor, source, f"behaviour.{area}_updated")


def set_slow(db: Session, actor: User | None, *, delay_ms: int | None, source: str) -> None:
    """``make slow-on DELAY=…``: delay every API response (keeps per-endpoint delays)."""
    slow = dict(settings_service.get_setting(db, "behaviour.slow"))
    slow["api_delay_ms"] = DEFAULT_SLOW_DELAY_MS if delay_ms is None else delay_ms
    update(db, "slow", slow, actor, source=source)


def slow_off(db: Session, actor: User | None, *, source: str) -> None:
    update(db, "slow", dict(_ZERO_SLOW), actor, source=source)


def set_endpoint_delay(db: Session, endpoint: str, delay_ms: int, actor: User | None, *, source: str) -> None:
    slow = dict(settings_service.get_setting(db, "behaviour.slow"))
    delays = dict(slow["endpoint_delays"])
    if delay_ms:
        delays[_endpoint(endpoint)] = delay_ms
    else:
        delays.pop(_endpoint(endpoint), None)
    slow["endpoint_delays"] = delays
    update(db, "slow", slow, actor, source=source)


def set_chaos(
    db: Session,
    actor: User | None,
    *,
    failure_rate: int | None,
    timeout_rate: int | None = None,
    seed: int | None = None,
    source: str,
) -> None:
    """``make chaos-on FAILURE_RATE=…``: intermittent 500s (keeps per-endpoint failures)."""
    chaos = dict(
        settings_service.validate_value(
            "behaviour.chaos", settings_service.get_setting(db, "behaviour.chaos")
        )
    )
    chaos["failure_rate"] = DEFAULT_FAILURE_RATE if failure_rate is None else failure_rate
    if timeout_rate is not None:
        chaos["timeout_rate"] = timeout_rate
    if seed is not None:
        chaos["seed"] = seed
    update(db, "chaos", chaos, actor, source=source)


def chaos_off(db: Session, actor: User | None, *, source: str) -> None:
    update(db, "chaos", dict(_ZERO_CHAOS), actor, source=source)


def set_endpoint_failure(db: Session, endpoint: str, rate: int, actor: User | None, *, source: str) -> None:
    chaos = dict(
        settings_service.validate_value(
            "behaviour.chaos", settings_service.get_setting(db, "behaviour.chaos")
        )
    )
    failures = dict(chaos["endpoint_failures"])
    if rate:
        failures[_endpoint(endpoint)] = rate
    else:
        failures.pop(_endpoint(endpoint), None)
    chaos["endpoint_failures"] = failures
    update(db, "chaos", chaos, actor, source=source)


def set_defects(db: Session, defects: list[str] | None, actor: User | None, *, source: str) -> None:
    """``make broken-on [DEFECTS=a,b]``: all defects when none are named."""
    update(db, "broken", {"defects": sorted(DEFECTS) if defects is None else defects}, actor, source=source)


def set_personas(db: Session, enabled: bool, actor: User | None, *, source: str) -> None:
    personas = dict(settings_service.get_setting(db, "behaviour.personas"))
    personas["enabled"] = enabled
    update(db, "personas", personas, actor, source=source)


def _endpoint(value: str) -> str:
    value = value.strip()
    if not value.startswith("/api/"):
        raise AppError(
            "Endpoint must be an API path starting with /api/, for example /api/v1/products.",
            code="INVALID_ENDPOINT",
            status_code=422,
            details=[{"field": "endpoint", "message": "Must start with /api/"}],
        )
    return value.rstrip("/") or value


def overview(db: Session) -> dict[str, Any]:
    from app.core.config import get_settings

    config = _current_config(db)
    return {
        "mode": settings_service.get_setting(db, "behaviour.mode"),
        "profiles": list(PROFILES),
        **config,
        "defects_catalog": [d.__dict__ for d in DEFECTS.values()],
        "persona_behaviours": [p.__dict__ for p in PERSONA_BEHAVIOURS],
        "database_reset_allowed": get_settings().destructive_operations_allowed,
    }


# --- Database reset -----------------------------------------------------------------------------
_reset_lock = threading.Lock()


def reset_database(actor_username: str, *, source: str) -> dict[str, int]:
    """Drop everything, migrate, reseed. Only on a disposable training environment."""
    from app.core.config import get_settings

    if not get_settings().destructive_operations_allowed:
        raise PermissionDeniedError(
            "Destructive operations are disabled on this environment "
            "(ALLOW_DESTRUCTIVE_OPERATIONS=false or ENVIRONMENT=production).",
            code="DESTRUCTIVE_OPERATIONS_DISABLED",
        )
    if not _reset_lock.acquire(blocking=False):
        raise AppError("A database reset is already running.", code="RESET_IN_PROGRESS", status_code=409)
    try:
        from app.cli import reset_database as _reset
        from app.db.session import get_session_factory

        counts = _reset()
        with get_session_factory()() as db:
            audit_service.record(
                db,
                "database.reset",
                actor_username=actor_username,
                entity_type="database",
                details={"source": source, "counts": counts},
            )
            db.commit()
    finally:
        _reset_lock.release()
        invalidate_cache()
    logger.warning("database_reset", extra={"source": source, "actor": actor_username})
    return counts
