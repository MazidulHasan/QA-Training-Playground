"""Migration, reset and readiness helpers shared by the CLI, the API and tests."""

import logging
import time
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import Engine, text
from sqlalchemy.exc import OperationalError

from app.db.privileges import apply_privileges

logger = logging.getLogger("qa_playground.db")

BACKEND_DIR = Path(__file__).resolve().parents[2]


def _alembic_config() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.attributes["configure_logging"] = False
    return cfg


def wait_for_database(engine: Engine, timeout_seconds: int = 60) -> None:
    deadline = time.monotonic() + timeout_seconds
    while True:
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return
        except OperationalError:
            if time.monotonic() >= deadline:
                raise
            logger.info("Waiting for the database...")
            time.sleep(1)


def run_migrations(engine: Engine) -> None:
    """Upgrade the schema to the latest revision and re-apply role grants."""
    cfg = _alembic_config()
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "head")
        apply_privileges(conn)


def current_revision(engine: Engine) -> str | None:
    with engine.connect() as conn:
        return MigrationContext.configure(conn).get_current_revision()


def head_revision() -> str | None:
    return ScriptDirectory.from_config(_alembic_config()).get_current_head()


def drop_all_objects(engine: Engine) -> None:
    """Drop and recreate the public schema (owned by the application role)."""
    with engine.begin() as conn:
        owner = conn.execute(text("SELECT current_user")).scalar_one()
        conn.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
        conn.execute(
            text(f"CREATE SCHEMA public AUTHORIZATION {conn.dialect.identifier_preparer.quote(owner)}")
        )
