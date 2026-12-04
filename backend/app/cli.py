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
"""

import argparse
import json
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
from app.services import settings_service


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

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
