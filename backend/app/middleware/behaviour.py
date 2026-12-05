"""Applies the Behaviour Controller's slow and unstable modes to HTTP requests (pure ASGI).

Order of effects for one request:

1. **Delay**: ``global_delay_ms`` (every backend response) + ``api_delay_ms`` and the
   matching ``endpoint_delays`` entry (``/api/...`` only).
2. **Chaos** (``/api/...`` only): a simulated timeout (wait ``timeout_ms``, then
   ``504 GATEWAY_TIMEOUT``) or an intermittent ``500 INTERNAL_ERROR``. By default the
   request is rejected *before* it reaches the application, so nothing changes. With
   ``fail_after_processing`` the application handles it (an order really is created) and
   only the response is replaced by the 500: the classic "did my request go through?" case.

Every simulated effect, including persona and defect effects raised deeper in the code, is
listed in the ``X-Simulated-Behaviour`` response header. Health checks and the Behaviour
Controller's own endpoints are never affected, so the controller can always switch chaos off.
"""

import asyncio
import json

from starlette.concurrency import run_in_threadpool
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import API_V1_PREFIX
from app.services import behaviour_service
from app.services.behaviour_service import _RequestTrace, request_trace

EXEMPT_PREFIXES = (f"{API_V1_PREFIX}/health", f"{API_V1_PREFIX}/admin/behaviour")
HEADER = b"x-simulated-behaviour"


def is_exempt(path: str) -> bool:
    return any(path == prefix or path.startswith(prefix + "/") for prefix in EXEMPT_PREFIXES)


class BehaviourMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path: str = scope.get("path", "")
        trace = _RequestTrace(method=scope.get("method"), path=path)
        token = request_trace.set(trace)

        async def send_with_header(message: Message) -> None:
            if message["type"] == "http.response.start" and trace.labels:
                headers = list(message.get("headers", []))
                headers.append((HEADER, "; ".join(trace.labels).encode("latin-1", "replace")))
                message["headers"] = headers
            await send(message)

        try:
            if is_exempt(path):
                await self.app(scope, receive, send)
                return
            state = await run_in_threadpool(behaviour_service.current_state)

            delays = behaviour_service.request_delay_ms(state, path)
            if delays:
                total = sum(delays.values())
                behaviour_service.record("slow", f"slow:{total}ms", delay_ms=total, sources=delays)
                await asyncio.sleep(total / 1000)

            decision = behaviour_service.chaos_decision(state, path)
            if decision is None:
                await self.app(scope, receive, send_with_header)
            elif decision.action == "timeout":
                timeout_ms = state.chaos["timeout_ms"]
                behaviour_service.record(
                    "chaos", f"chaos:timeout:{timeout_ms}ms", rate=decision.rate, timeout_ms=timeout_ms
                )
                await asyncio.sleep(timeout_ms / 1000)
                await _send_error(
                    send_with_header, 504, "GATEWAY_TIMEOUT", "The server did not respond in time.", scope
                )
            elif state.chaos["fail_after_processing"]:
                behaviour_service.record(
                    "chaos", "chaos:500-after-processing", rate=decision.rate, source=decision.source
                )
                await self.app(scope, receive, _swallow)
                await _send_error(
                    send_with_header, 500, "INTERNAL_ERROR", "An unexpected error occurred.", scope
                )
            else:
                behaviour_service.record("chaos", "chaos:500", rate=decision.rate, source=decision.source)
                await _send_error(
                    send_with_header, 500, "INTERNAL_ERROR", "An unexpected error occurred.", scope
                )
        finally:
            request_trace.reset(token)


async def _swallow(message: Message) -> None:
    """Discards the real response when ``fail_after_processing`` replaces it."""


async def _send_error(send: Send, status: int, code: str, message: str, scope: Scope) -> None:
    request_id = scope.get("state", {}).get("request_id")
    body = json.dumps(
        {"error": {"code": code, "message": message, "details": [], "request_id": request_id}}
    ).encode()
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
        }
    )
    await send({"type": "http.response.body", "body": body})
