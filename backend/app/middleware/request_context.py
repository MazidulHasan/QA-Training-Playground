"""Request id propagation and structured access logging (pure ASGI middleware)."""

import logging
import re
import time
import uuid

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.context import RequestInfo, current_request

logger = logging.getLogger("qa_playground.access")

REQUEST_ID_HEADER = "x-request-id"
_VALID_REQUEST_ID = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


class RequestContextMiddleware:
    """Adds ``X-Request-ID`` and ``X-Response-Time-ms`` headers and logs every request.

    A client-supplied ``X-Request-ID`` is reused when it is well-formed, which
    lets a test correlate its own requests with server logs and audit entries.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        incoming = dict(scope.get("headers", [])).get(REQUEST_ID_HEADER.encode(), b"").decode("latin-1")
        request_id = incoming if _VALID_REQUEST_ID.match(incoming) else uuid.uuid4().hex
        state = scope.setdefault("state", {})
        state["request_id"] = request_id
        client_ip = (scope.get("client") or (None,))[0]
        context_token = current_request.set(RequestInfo(request_id=request_id, client_ip=client_ip))
        started = time.perf_counter()
        status_code = 500

        async def send_wrapper(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
                elapsed_ms = (time.perf_counter() - started) * 1000
                headers = list(message.get("headers", []))
                headers.append((b"x-request-id", request_id.encode()))
                headers.append((b"x-response-time-ms", f"{elapsed_ms:.1f}".encode()))
                message["headers"] = headers
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            current_request.reset(context_token)
            path = scope.get("path", "")
            if not path.startswith("/api/v1/health"):  # keep container health probes out of the log
                logger.info(
                    "request",
                    extra={
                        "request_id": request_id,
                        "method": scope.get("method"),
                        "path": path,
                        "query": scope.get("query_string", b"").decode("latin-1") or None,
                        "status": status_code,
                        "duration_ms": round((time.perf_counter() - started) * 1000, 1),
                        "user_id": state.get("user_id"),
                        "client_ip": client_ip,
                    },
                )
