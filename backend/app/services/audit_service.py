"""Audit trail helper. Callers commit the session; the entry is part of their transaction."""

from typing import Any

from sqlalchemy.orm import Session

from app.core.context import current_request
from app.models import AuditLog, User


def record(
    db: Session,
    action: str,
    *,
    actor: User | None = None,
    actor_username: str | None = None,
    entity_type: str | None = None,
    entity_id: str | int | None = None,
    details: dict[str, Any] | None = None,
    ip_address: str | None = None,
    request_id: str | None = None,
) -> None:
    # Default to the current HTTP request, so every entry can be found by X-Request-ID.
    context = current_request.get()
    if context is not None:
        request_id = request_id or context.request_id
        ip_address = ip_address or context.client_ip
    db.add(
        AuditLog(
            actor_user_id=actor.id if actor else None,
            actor_username=actor.username if actor else actor_username,
            action=action,
            entity_type=entity_type,
            entity_id=str(entity_id) if entity_id is not None else None,
            details=details or {},
            ip_address=ip_address,
            request_id=request_id,
        )
    )
