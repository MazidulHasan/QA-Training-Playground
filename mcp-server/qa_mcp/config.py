"""MCP server configuration, read from environment variables (see .env.example)."""

import os
from dataclasses import dataclass, field
from functools import lru_cache


def _bool(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    return default if value is None else value.strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int, low: int, high: int) -> int:
    value = int(os.environ.get(name, default))
    if not low <= value <= high:
        raise ValueError(f"{name} must be between {low} and {high}")
    return value


def _list(name: str) -> list[str]:
    return [item.strip() for item in os.environ.get(name, "").split(",") if item.strip()]


@dataclass(frozen=True)
class Settings:
    environment: str
    # Database: always the SELECT-only role.
    db_host: str
    db_port: int
    db_name: str
    db_user: str
    db_password: str = field(repr=False)
    # Backend REST API (application and administrative tools).
    backend_url: str
    backend_admin_username: str
    backend_admin_password: str = field(repr=False)
    # Access control for MCP clients.
    read_token: str = field(repr=False)
    admin_token: str = field(repr=False)
    admin_tools_enabled: bool
    stdio_role: str
    # Limits for execute_read_query.
    max_rows: int
    query_timeout_ms: int
    # HTTP transport.
    host: str
    port: int
    allowed_hosts: list[str]

    @property
    def dsn(self) -> str:
        return (
            f"host={self.db_host} port={self.db_port} dbname={self.db_name} "
            f"user={self.db_user} password={self.db_password} application_name=qa-playground-mcp"
        )


@lru_cache
def get_settings() -> Settings:
    environment = os.environ.get("ENVIRONMENT", "local")
    read_token = os.environ.get("MCP_READ_TOKEN", "")
    admin_token = os.environ.get("MCP_ADMIN_TOKEN", "")
    for name, token in (("MCP_READ_TOKEN", read_token), ("MCP_ADMIN_TOKEN", admin_token)):
        if len(token) < 24:
            raise ValueError(f"{name} must be at least 24 characters (run `make env` to generate one)")
    if read_token == admin_token:
        raise ValueError("MCP_READ_TOKEN and MCP_ADMIN_TOKEN must be different")
    stdio_role = os.environ.get("MCP_STDIO_ROLE", "reader")
    if stdio_role not in {"reader", "admin"}:
        raise ValueError("MCP_STDIO_ROLE must be 'reader' or 'admin'")
    return Settings(
        environment=environment,
        db_host=os.environ.get("POSTGRES_HOST", "postgres"),
        db_port=int(os.environ.get("POSTGRES_PORT", "5432")),
        db_name=os.environ.get("POSTGRES_DB", "qa_playground"),
        db_user=os.environ.get("READONLY_DB_USER", "qa_readonly"),
        db_password=os.environ.get("READONLY_DB_PASSWORD", ""),
        backend_url=os.environ.get("BACKEND_URL", "http://backend:8000").rstrip("/"),
        backend_admin_username=os.environ.get("MCP_BACKEND_ADMIN_USERNAME", "admin_user"),
        backend_admin_password=os.environ.get("ADMIN_PASSWORD", ""),
        read_token=read_token,
        admin_token=admin_token,
        # Administrative tools are never available in production, whatever the flag says.
        admin_tools_enabled=_bool("MCP_ADMIN_TOOLS_ENABLED", True) and environment != "production",
        stdio_role=stdio_role,
        max_rows=_int("MCP_MAX_ROWS", 200, 1, 1000),
        query_timeout_ms=_int("MCP_QUERY_TIMEOUT_MS", 5000, 100, 30000),
        host=os.environ.get("MCP_HOST", "0.0.0.0"),
        port=_int("MCP_PORT", 8765, 1, 65535),
        allowed_hosts=_list("MCP_ALLOWED_HOSTS"),
    )
