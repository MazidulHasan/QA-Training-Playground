"""Who may call which tool.

Two static bearer tokens, generated into ``.env``:

* ``MCP_READ_TOKEN``  → role ``reader``: database inspection and application tools.
* ``MCP_ADMIN_TOKEN`` → role ``admin``: everything, including the administrative tools.

Over HTTP every request must carry ``Authorization: Bearer <token>``; anything else is
answered ``401`` before it reaches the MCP protocol. Each tool then checks the role
itself (``require_role``), so a reader token can list the admin tools but never run them.
Over stdio there are no headers: the role comes from ``MCP_STDIO_ROLE`` (default ``reader``),
because whoever can start the process already controls the container.
"""

import hmac
import json
import logging
from collections.abc import Mapping
from typing import Literal

from mcp.server.mcpserver.exceptions import ToolError
from starlette.types import ASGIApp, Receive, Scope, Send

from qa_mcp.config import Settings, get_settings

logger = logging.getLogger("qa_mcp.auth")

Role = Literal["reader", "admin"]


class ToolPermissionError(ToolError):
    """Raised inside a tool; the SDK returns it as a tool error (is_error) the agent can read."""


def role_for_token(token: str | None, settings: Settings) -> Role | None:
    if not token:
        return None
    # Constant-time comparison: the response time does not leak how much of a token matched.
    if hmac.compare_digest(token.encode(), settings.admin_token.encode()):
        return "admin"
    if hmac.compare_digest(token.encode(), settings.read_token.encode()):
        return "reader"
    return None


def bearer_token(headers: Mapping[str, str] | None) -> str | None:
    if not headers:
        return None
    value = next((v for k, v in headers.items() if k.lower() == "authorization"), "")
    scheme, _, token = value.partition(" ")
    return token.strip() if scheme.lower() == "bearer" else None


def caller_role(headers: Mapping[str, str] | None) -> Role:
    """The role of the current caller. ``headers`` is None for the stdio transport."""
    settings = get_settings()
    if headers is None:
        return settings.stdio_role  # type: ignore[return-value]
    role = role_for_token(bearer_token(headers), settings)
    if role is None:  # the HTTP middleware already rejects this; defence in depth
        raise ToolPermissionError("Not authenticated.")
    return role


def require_admin(headers: Mapping[str, str] | None, tool: str) -> None:
    settings = get_settings()
    if not settings.admin_tools_enabled:
        raise ToolPermissionError(
            f"'{tool}' is disabled: administrative tools are off on this environment "
            "(MCP_ADMIN_TOOLS_ENABLED=false or ENVIRONMENT=production)."
        )
    if caller_role(headers) != "admin":
        raise ToolPermissionError(
            f"'{tool}' needs the administrative token (MCP_ADMIN_TOKEN). "
            "The read-only token can inspect the database and the application but not change them."
        )


class BearerTokenMiddleware:
    """Rejects every HTTP request without a valid MCP token (``/healthz`` excepted)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("path") == "/healthz":
            await self.app(scope, receive, send)
            return
        headers = {k.decode("latin-1"): v.decode("latin-1") for k, v in scope.get("headers", [])}
        role = role_for_token(bearer_token(headers), get_settings())
        if role is None:
            client = (scope.get("client") or ("?",))[0]
            logger.warning("mcp_auth_rejected", extra={"path": scope.get("path"), "client": client})
            body = json.dumps(
                {
                    "error": "unauthorized",
                    "message": "Send 'Authorization: Bearer <MCP_READ_TOKEN or MCP_ADMIN_TOKEN>'. "
                    "See docs/MCP_SETUP.md.",
                }
            ).encode()
            await send(
                {
                    "type": "http.response.start",
                    "status": 401,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"www-authenticate", b'Bearer realm="qa-playground-mcp"'),
                        (b"content-length", str(len(body)).encode()),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": body})
            return
        await self.app(scope, receive, send)
