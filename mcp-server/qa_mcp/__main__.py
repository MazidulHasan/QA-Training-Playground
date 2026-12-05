"""Run the MCP server.

python -m qa_mcp                    # Streamable HTTP on MCP_HOST:MCP_PORT, path /mcp (default)
python -m qa_mcp --transport stdio  # stdin/stdout, e.g. via `docker compose exec -i mcp-server ...`
"""

import argparse
import json
import logging
import sys

import uvicorn
from mcp.server.transport_security import TransportSecuritySettings
from starlette.types import ASGIApp, Receive, Scope, Send

from qa_mcp.auth import BearerTokenMiddleware
from qa_mcp.config import get_settings
from qa_mcp.server import mcp


def configure_logging() -> None:
    # stdout carries the protocol in stdio mode, so logs always go to stderr.
    logging.basicConfig(
        level=logging.INFO, stream=sys.stderr, format="%(asctime)s %(levelname)s %(name)s %(message)s"
    )


class HealthCheck:
    """Answers GET /healthz without authentication (container health check); passes the rest on."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path") == "/healthz":
            body = json.dumps({"status": "ok"}).encode()
            await send(
                {
                    "type": "http.response.start",
                    "status": 200,
                    "headers": [(b"content-type", b"application/json")],
                }
            )
            await send({"type": "http.response.body", "body": body})
            return
        await self.app(scope, receive, send)


def create_http_app() -> ASGIApp:
    settings = get_settings()
    # DNS-rebinding protection: only these Host headers are accepted.
    hosts = ["127.0.0.1:*", "localhost:*", "[::1]:*", "mcp-server:*", *settings.allowed_hosts]
    security = TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=hosts,
        allowed_origins=["http://127.0.0.1:*", "http://localhost:*", "http://[::1]:*"],
    )
    app = mcp.streamable_http_app(transport_security=security, host=settings.host)
    return HealthCheck(BearerTokenMiddleware(app))


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m qa_mcp", description="QA Playground MCP server")
    parser.add_argument("--transport", choices=["http", "stdio"], default="http")
    args = parser.parse_args()
    configure_logging()
    settings = get_settings()
    logging.getLogger("qa_mcp").info(
        "starting transport=%s environment=%s admin_tools=%s",
        args.transport,
        settings.environment,
        settings.admin_tools_enabled,
    )
    if args.transport == "stdio":
        mcp.run("stdio")
        return
    uvicorn.run(create_http_app(), host=settings.host, port=settings.port, log_level="info", access_log=False)


if __name__ == "__main__":
    main()
