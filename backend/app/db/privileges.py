"""Table-level privileges for the restricted database roles.

The roles themselves are created by ``infra/postgres/init/01-create-roles.sh``.
Grants are applied here, as the owning ``qa_app`` role, after every migration
and every reset, because dropping and recreating tables discards grants.
"""

import logging

from sqlalchemy import Connection, text

from app.core.config import get_settings

logger = logging.getLogger("qa_playground.db")

# Tables no restricted role may read: secrets and migration bookkeeping.
HIDDEN_TABLES = ("user_credentials", "refresh_tokens", "sql_query_history")

# The SQL Practice role may read these, but not change them: changing them would
# let a student grant themselves admin rights or rewrite the audit trail.
PRACTICE_READ_ONLY_TABLES = (
    "roles",
    "permissions",
    "role_permissions",
    "user_roles",
    "audit_logs",
    "application_settings",
    "alembic_version",
)


def _role_exists(conn: Connection, role: str) -> bool:
    return bool(conn.execute(text("SELECT 1 FROM pg_roles WHERE rolname = :r"), {"r": role}).scalar())


def _public_tables(conn: Connection) -> list[str]:
    rows = conn.execute(
        text("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")
    )
    return [row[0] for row in rows]


def apply_privileges(conn: Connection) -> None:
    settings = get_settings()
    quote = conn.dialect.identifier_preparer.quote
    tables = _public_tables(conn)
    readable = [t for t in tables if t not in HIDDEN_TABLES]
    practice_rw = [t for t in readable if t not in PRACTICE_READ_ONLY_TABLES]
    practice_ro = [t for t in readable if t in PRACTICE_READ_ONLY_TABLES]

    def table_list(names: list[str]) -> str:
        return ", ".join(quote(n) for n in names)

    # New databases grant CONNECT and TEMPORARY to PUBLIC. Revoke both, so the restricted
    # roles cannot create temporary tables, then grant CONNECT back explicitly.
    database = quote(conn.execute(text("SELECT current_database()")).scalar_one())
    conn.execute(text(f"REVOKE ALL ON DATABASE {database} FROM PUBLIC"))
    for role_name in (settings.sql_practice_db_user, settings.readonly_db_user):
        if _role_exists(conn, role_name):
            conn.execute(text(f"GRANT CONNECT ON DATABASE {database} TO {quote(role_name)}"))

    practice = settings.sql_practice_db_user
    if _role_exists(conn, practice):
        role = quote(practice)
        conn.execute(text(f"GRANT USAGE ON SCHEMA public TO {role}"))
        conn.execute(text(f"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM {role}"))
        if practice_rw:
            conn.execute(text(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table_list(practice_rw)} TO {role}"))
        if practice_ro:
            conn.execute(text(f"GRANT SELECT ON {table_list(practice_ro)} TO {role}"))
        conn.execute(text(f"GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {role}"))
    else:
        logger.warning("Database role %s does not exist; SQL Practice grants skipped", practice)

    readonly = settings.readonly_db_user
    if _role_exists(conn, readonly):
        role = quote(readonly)
        conn.execute(text(f"GRANT USAGE ON SCHEMA public TO {role}"))
        conn.execute(text(f"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM {role}"))
        if readable:
            conn.execute(text(f"GRANT SELECT ON {table_list(readable)} TO {role}"))
    else:
        logger.warning("Database role %s does not exist; read-only grants skipped", readonly)
