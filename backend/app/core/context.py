"""Per-request context available to code that has no access to the ``Request``.

Set by ``RequestContextMiddleware``. Sync endpoints run in a worker thread, and the
context is copied into that thread, so services can read it too.
"""

from contextvars import ContextVar
from dataclasses import dataclass


@dataclass(frozen=True)
class RequestInfo:
    request_id: str
    client_ip: str | None


current_request: ContextVar[RequestInfo | None] = ContextVar("current_request", default=None)
