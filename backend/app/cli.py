"""Backend management commands.

Usage (inside the backend container or a configured virtualenv)::

    python -m app.cli wait-for-db [--timeout 60]
    python -m app.cli migrate          # alembic upgrade head + role grants
    python -m app.cli seed [--if-empty]
    python -m app.cli reset-db --yes   # drop everything, migrate, seed
    python -m app.cli status
    python -m app.cli feature sql-practice on|off|status
    python -m app.cli settings [--category features]
    python -m app.cli set-setting KEY JSON_VALUE   # e.g. sql_practice.max_rows 200

Behaviour Controller (the same rules as Admin > Behaviour and /api/v1/admin/behaviour):

    python -m app.cli behaviour                     # show mode and configuration
    python -m app.cli profile normal|slow|unstable|broken|clean [--delay MS] [--failure-rate PCT]
    python -m app.cli slow on [--delay MS] | off
    python -m app.cli api-slow /api/v1/products MS  # 0 removes the endpoint delay
    python -m app.cli chaos on [--failure-rate PCT] [--timeout-rate PCT] [--seed N] | off
    python -m app.cli api-fail /api/v1/checkout PCT # 0 removes the endpoint failure
    python -m app.cli broken on [--defects a,b] | off
    python -m app.cli personas on|off

Test automation:

    python -m app.cli export-fixtures   # reseed the *_test database and print seed-data.json
"""

import argparse
import json
import os
import sys

from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.logging import configure_logging
from app.db.maintenance import (
    current_revision,
    drop_all_objects,
    head_revision,
    run_migrations,
    wait_for_database,
)
from app.db.session import get_engine, get_session_factory
from app.models import AuditLog
from app.seed.seeder import is_database_seeded, seed_database
from app.services import behaviour_service, settings_service


def reset_database() -> dict[str, int]:
    """Drop all objects, re-run migrations and load the original seed data."""
    engine = get_engine()
    drop_all_objects(engine)
    run_migrations(engine)
    with get_session_factory()() as db:
        return seed_database(db)


def _cmd_wait_for_db(args: argparse.Namespace) -> int:
    wait_for_database(get_engine(), timeout_seconds=args.timeout)
    print("Database is reachable.")
    return 0


def _cmd_migrate(_: argparse.Namespace) -> int:
    run_migrations(get_engine())
    print(f"Database schema is at revision {current_revision(get_engine())}.")
    return 0


def _cmd_seed(args: argparse.Namespace) -> int:
    with get_session_factory()() as db:
        if is_database_seeded(db):
            if args.if_empty:
                print("Database already seeded; nothing to do.")
                return 0
            print("Database already contains data. Use reset-db instead.", file=sys.stderr)
            return 1
        counts = seed_database(db)
    print(f"Seed data loaded: {json.dumps(counts)}")
    return 0


def _cmd_reset_db(args: argparse.Namespace) -> int:
    settings = get_settings()
    if not settings.destructive_operations_allowed:
        print(
            "Refusing to reset: ALLOW_DESTRUCTIVE_OPERATIONS is false or ENVIRONMENT=production.",
            file=sys.stderr,
        )
        return 2
    if not args.yes:
        print("reset-db deletes ALL data. Re-run with --yes to confirm.", file=sys.stderr)
        return 1
    counts = reset_database()
    print(f"Database reset to the original seed data: {json.dumps(counts)}")
    return 0


def _cmd_status(_: argparse.Namespace) -> int:
    engine = get_engine()
    with get_session_factory()() as db:
        seeded = is_database_seeded(db)
        audit_entries = db.scalar(select(func.count()).select_from(AuditLog)) if seeded else 0
    status = {
        "database": "reachable",
        "revision": current_revision(engine),
        "head": head_revision(),
        "seeded": seeded,
        "audit_log_entries": audit_entries,
    }
    print(json.dumps(status, indent=2))
    return 0


def _cmd_feature(args: argparse.Namespace) -> int:
    key = settings_service.FEATURE_ALIASES[args.name]
    with get_session_factory()() as db:
        if args.state != "status":
            settings_service.set_setting(db, key, args.state == "on", None, source="cli")
        enabled = bool(settings_service.get_setting(db, key))
    print(f"{args.name}: {'enabled' if enabled else 'disabled'} ({key} = {json.dumps(enabled)})")
    return 0


def _cmd_settings(args: argparse.Namespace) -> int:
    with get_session_factory()() as db:
        views = settings_service.list_settings(db, args.category)
    width = max(len(view.key) for view in views) if views else 0
    for view in views:
        marker = "" if view.is_default else "  (changed)"
        print(f"{view.key:<{width}}  {json.dumps(view.value)}{marker}")
    return 0


def _cmd_set_setting(args: argparse.Namespace) -> int:
    try:
        value = json.loads(args.value)
    except json.JSONDecodeError:
        value = args.value  # plain strings do not need JSON quotes
    with get_session_factory()() as db:
        try:
            view = settings_service.set_setting(db, args.key, value, None, source="cli")
        except AppError as exc:
            print(f"{exc.code}: {exc.message}", file=sys.stderr)
            for detail in exc.details:
                print(f"  {detail.get('message')}", file=sys.stderr)
            return 1
    print(f"{view.key} = {json.dumps(view.value)}")
    return 0


def _print_behaviour() -> None:
    with get_session_factory()() as db:
        view = behaviour_service.overview(db)
    slow, chaos = view["slow"], view["chaos"]
    print(f"mode:      {view['mode']}")
    print(
        f"slow:      global={slow['global_delay_ms']}ms api={slow['api_delay_ms']}ms "
        f"db={slow['db_delay_ms']}ms endpoints={json.dumps(slow['endpoint_delays'])}"
    )
    print(
        f"chaos:     failure={chaos['failure_rate']}% timeout={chaos['timeout_rate']}% "
        f"({chaos['timeout_ms']}ms) endpoints={json.dumps(chaos['endpoint_failures'])} "
        f"after_processing={json.dumps(chaos['fail_after_processing'])} seed={json.dumps(chaos['seed'])}"
    )
    print(f"defects:   {', '.join(view['broken']['defects']) or '(none)'}")
    personas = view["personas"]
    print(
        f"personas:  {'on' if personas['enabled'] else 'off'} "
        f"(performance_glitch_delay_ms={personas['performance_glitch_delay_ms']})"
    )


def _behaviour_command(action) -> int:
    """Run one Behaviour Controller change, then print the resulting configuration."""
    with get_session_factory()() as db:
        try:
            action(db)
        except AppError as exc:
            print(f"{exc.code}: {exc.message}", file=sys.stderr)
            for detail in exc.details:
                print(f"  {detail.get('message')}", file=sys.stderr)
            return 1
    _print_behaviour()
    return 0


def _cmd_behaviour(_: argparse.Namespace) -> int:
    _print_behaviour()
    return 0


def _cmd_profile(args: argparse.Namespace) -> int:
    return _behaviour_command(
        lambda db: behaviour_service.apply_profile(
            db, args.name, None, source="cli", delay_ms=args.delay, failure_rate=args.failure_rate
        )
    )


def _cmd_slow(args: argparse.Namespace) -> int:
    if args.state == "on":
        return _behaviour_command(
            lambda db: behaviour_service.set_slow(db, None, delay_ms=args.delay, source="cli")
        )
    return _behaviour_command(lambda db: behaviour_service.slow_off(db, None, source="cli"))


def _cmd_api_slow(args: argparse.Namespace) -> int:
    return _behaviour_command(
        lambda db: behaviour_service.set_endpoint_delay(db, args.endpoint, args.delay, None, source="cli")
    )


def _cmd_chaos(args: argparse.Namespace) -> int:
    if args.state == "on":
        return _behaviour_command(
            lambda db: behaviour_service.set_chaos(
                db,
                None,
                failure_rate=args.failure_rate,
                timeout_rate=args.timeout_rate,
                seed=args.seed,
                source="cli",
            )
        )
    return _behaviour_command(lambda db: behaviour_service.chaos_off(db, None, source="cli"))


def _cmd_api_fail(args: argparse.Namespace) -> int:
    return _behaviour_command(
        lambda db: behaviour_service.set_endpoint_failure(db, args.endpoint, args.rate, None, source="cli")
    )


def _cmd_broken(args: argparse.Namespace) -> int:
    if args.state == "off":
        return _behaviour_command(lambda db: behaviour_service.set_defects(db, [], None, source="cli"))
    defects = [d.strip() for d in args.defects.split(",") if d.strip()] if args.defects else None
    return _behaviour_command(lambda db: behaviour_service.set_defects(db, defects, None, source="cli"))


def _cmd_personas(args: argparse.Namespace) -> int:
    return _behaviour_command(
        lambda db: behaviour_service.set_personas(db, args.state == "on", None, source="cli")
    )


def _cmd_export_fixtures(_: argparse.Namespace) -> int:
    """Reseed the separate *_test database (never the training data) and print the fixtures."""
    import logging

    logging.getLogger().setLevel(logging.WARNING)  # stdout must carry only the JSON
    base = get_settings()
    test_url = base.database_url.set(database=f"{base.postgres_db}_test")
    os.environ["DATABASE_URL"] = test_url.render_as_string(hide_password=False)
    get_settings.cache_clear()
    get_engine.cache_clear()
    get_session_factory.cache_clear()
    if not get_settings().database_url.database.endswith("_test"):
        print("Refusing: fixtures are only exported from a *_test database.", file=sys.stderr)
        return 2
    from app.seed.fixtures import build_fixtures

    reset_database()
    with get_session_factory()() as db:
        print(json.dumps(build_fixtures(db), indent=2, ensure_ascii=False))
    return 0


def main(argv: list[str] | None = None) -> int:
    configure_logging(get_settings().log_level)
    parser = argparse.ArgumentParser(prog="python -m app.cli", description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)

    wait = sub.add_parser("wait-for-db", help="Wait until the database accepts connections")
    wait.add_argument("--timeout", type=int, default=60)
    wait.set_defaults(func=_cmd_wait_for_db)

    sub.add_parser("migrate", help="Apply migrations and role grants").set_defaults(func=_cmd_migrate)

    seed = sub.add_parser("seed", help="Load the deterministic seed data")
    seed.add_argument("--if-empty", action="store_true", help="Do nothing if data already exists")
    seed.set_defaults(func=_cmd_seed)

    reset = sub.add_parser("reset-db", help="Drop all data and reload the original seed data")
    reset.add_argument("--yes", action="store_true", help="Confirm the destructive operation")
    reset.set_defaults(func=_cmd_reset_db)

    sub.add_parser("status", help="Show schema and seed status").set_defaults(func=_cmd_status)

    feature = sub.add_parser("feature", help="Turn a feature flag on or off")
    feature.add_argument("name", choices=sorted(settings_service.FEATURE_ALIASES))
    feature.add_argument("state", choices=["on", "off", "status"])
    feature.set_defaults(func=_cmd_feature)

    settings = sub.add_parser("settings", help="List runtime settings and feature flags")
    categories = sorted({spec.category for spec in settings_service.SETTINGS.values()})
    settings.add_argument("--category", choices=categories)
    settings.set_defaults(func=_cmd_settings)

    set_setting = sub.add_parser("set-setting", help="Change one runtime setting (value as JSON)")
    set_setting.add_argument("key")
    set_setting.add_argument("value")
    set_setting.set_defaults(func=_cmd_set_setting)

    sub.add_parser("behaviour", help="Show the Behaviour Controller configuration").set_defaults(
        func=_cmd_behaviour
    )

    profile = sub.add_parser("profile", help="Apply a behaviour profile")
    profile.add_argument("name", choices=behaviour_service.PROFILES)
    profile.add_argument("--delay", type=int, help="slow profile: API delay in ms (default 1500)")
    profile.add_argument("--failure-rate", type=int, help="unstable profile: failure %% (default 20)")
    profile.set_defaults(func=_cmd_profile)

    slow = sub.add_parser("slow", help="Turn API latency on or off")
    slow.add_argument("state", choices=["on", "off"])
    slow.add_argument("--delay", type=int, help="Delay in ms for every API response (default 1500)")
    slow.set_defaults(func=_cmd_slow)

    api_slow = sub.add_parser("api-slow", help="Delay one endpoint (path prefix); 0 removes it")
    api_slow.add_argument("endpoint")
    api_slow.add_argument("delay", type=int)
    api_slow.set_defaults(func=_cmd_api_slow)

    chaos = sub.add_parser("chaos", help="Turn failure injection on or off")
    chaos.add_argument("state", choices=["on", "off"])
    chaos.add_argument("--failure-rate", type=int, help="%% of API requests that fail with 500 (default 20)")
    chaos.add_argument("--timeout-rate", type=int, help="%% of API requests that time out (504)")
    chaos.add_argument("--seed", type=int, help="Make the failure sequence repeatable")
    chaos.set_defaults(func=_cmd_chaos)

    api_fail = sub.add_parser("api-fail", help="Fail one endpoint (path prefix) at a rate; 0 removes it")
    api_fail.add_argument("endpoint")
    api_fail.add_argument("rate", type=int)
    api_fail.set_defaults(func=_cmd_api_fail)

    broken = sub.add_parser("broken", help="Turn intentional defects on or off")
    broken.add_argument("state", choices=["on", "off"])
    broken.add_argument("--defects", help="Comma-separated defect keys (default: all)")
    broken.set_defaults(func=_cmd_broken)

    personas = sub.add_parser("personas", help="Turn persona behaviours on or off")
    personas.add_argument("state", choices=["on", "off"])
    personas.set_defaults(func=_cmd_personas)

    sub.add_parser(
        "export-fixtures", help="Reseed the *_test database and print seed fixtures as JSON"
    ).set_defaults(func=_cmd_export_fixtures)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
