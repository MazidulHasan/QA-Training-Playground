"""In-app notifications. They are created by business events (orders, returns, reviews...)."""

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError
from app.db.pagination import paginate
from app.models import Notification, User


def notify(db: Session, user_id: int, kind: str, title: str, message: str, link: str | None = None) -> None:
    """Queue a notification in the caller's transaction."""
    db.add(Notification(user_id=user_id, type=kind, title=title[:150], message=message, link=link))


def list_for_user(db: Session, user: User, page: int, page_size: int, unread_only: bool) -> dict[str, Any]:
    stmt = select(Notification).where(Notification.user_id == user.id)
    if unread_only:
        stmt = stmt.where(Notification.is_read.is_(False))
    return paginate(
        db, stmt.order_by(Notification.created_at.desc(), Notification.id.desc()), page, page_size
    )


def unread_count(db: Session, user: User) -> int:
    return (
        db.scalar(
            select(func.count()).where(Notification.user_id == user.id, Notification.is_read.is_(False))
        )
        or 0
    )


def _own(db: Session, user: User, notification_id: int) -> Notification:
    notification = db.get(Notification, notification_id)
    if notification is None or notification.user_id != user.id:
        raise NotFoundError("Notification not found.", code="NOTIFICATION_NOT_FOUND")
    return notification


def mark_read(db: Session, user: User, notification_id: int) -> Notification:
    notification = _own(db, user, notification_id)
    if not notification.is_read:
        notification.is_read = True
        notification.read_at = datetime.now(UTC)
        db.commit()
        db.refresh(notification)
    return notification


def mark_all_read(db: Session, user: User) -> int:
    result = db.execute(
        update(Notification)
        .where(Notification.user_id == user.id, Notification.is_read.is_(False))
        .values(is_read=True, read_at=datetime.now(UTC))
    )
    db.commit()
    return result.rowcount or 0


def delete_one(db: Session, user: User, notification_id: int) -> None:
    _own(db, user, notification_id)
    db.execute(delete(Notification).where(Notification.id == notification_id))
    db.commit()
