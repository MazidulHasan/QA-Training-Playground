"""Product reviews. Only customers who received a product may review it, once."""

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.core.errors import AppError, ConflictError, NotFoundError, PermissionDeniedError
from app.db.pagination import paginate
from app.models import Order, OrderItem, Product, Review, User
from app.models.enums import NotificationType, OrderStatus, ReviewStatus
from app.schemas.catalog import RatingSummary, ReviewCreate, ReviewEligibility, ReviewOut, ReviewUpdate
from app.services import audit_service, notification_service
from app.services.settings_service import get_setting

# A product counts as "received" once the order was delivered (also if later refunded).
RECEIVED_STATUSES = (OrderStatus.DELIVERED, OrderStatus.REFUNDED)

REVIEW_SORTS = {
    "newest": (Review.created_at.desc(), Review.id.desc()),
    "oldest": (Review.created_at.asc(), Review.id.asc()),
    "highest": (Review.rating.desc(), Review.id.desc()),
    "lowest": (Review.rating.asc(), Review.id.desc()),
}


def to_out(review: Review) -> ReviewOut:
    user = review.user
    return ReviewOut(
        id=review.id,
        product_id=review.product_id,
        rating=review.rating,
        title=review.title,
        body=review.body,
        status=review.status,
        is_verified_purchase=review.is_verified_purchase,
        author={"display_name": f"{user.first_name} {user.last_name[:1]}.".strip()},
        created_at=review.created_at,
        updated_at=review.updated_at,
    )


def _active_product(db: Session, product_id: int) -> Product:
    product = db.get(Product, product_id)
    if product is None or not product.is_active:
        raise NotFoundError("Product not found.", code="PRODUCT_NOT_FOUND")
    return product


def list_for_product(db: Session, product_id: int, page: int, page_size: int, sort: str) -> dict[str, Any]:
    _active_product(db, product_id)
    stmt = (
        select(Review)
        .where(Review.product_id == product_id, Review.status == ReviewStatus.PUBLISHED)
        .options(joinedload(Review.user))
        .order_by(*REVIEW_SORTS[sort])
    )
    result = paginate(db, stmt, page, page_size)
    result["items"] = [to_out(r) for r in result["items"]]
    return result


def rating_summary(db: Session, product_id: int) -> RatingSummary:
    _active_product(db, product_id)
    rows = db.execute(
        select(Review.rating, func.count())
        .where(Review.product_id == product_id, Review.status == ReviewStatus.PUBLISHED)
        .group_by(Review.rating)
    ).all()
    distribution = {star: 0 for star in range(1, 6)}
    distribution.update({rating: count for rating, count in rows})
    count = sum(distribution.values())
    average = round(sum(k * v for k, v in distribution.items()) / count, 2) if count else None
    return RatingSummary(average=average, count=count, distribution=distribution)


def _purchase_order_id(db: Session, user_id: int, product_id: int) -> int | None:
    return db.scalar(
        select(Order.id)
        .join(OrderItem, OrderItem.order_id == Order.id)
        .where(
            Order.user_id == user_id,
            OrderItem.product_id == product_id,
            Order.status.in_(RECEIVED_STATUSES),
        )
        .order_by(Order.placed_at.desc())
        .limit(1)
    )


def eligibility(db: Session, user: User, product_id: int) -> ReviewEligibility:
    _active_product(db, product_id)
    if not get_setting(db, "features.reviews_enabled"):
        return ReviewEligibility(eligible=False, reason="REVIEWS_DISABLED")
    existing = db.scalar(select(Review.id).where(Review.product_id == product_id, Review.user_id == user.id))
    if existing:
        return ReviewEligibility(eligible=False, reason="ALREADY_REVIEWED", existing_review_id=existing)
    if _purchase_order_id(db, user.id, product_id) is None:
        return ReviewEligibility(eligible=False, reason="NOT_PURCHASED")
    return ReviewEligibility(eligible=True)


def create(db: Session, user: User, product_id: int, data: ReviewCreate) -> ReviewOut:
    status = eligibility(db, user, product_id)
    if not status.eligible:
        messages = {
            "REVIEWS_DISABLED": ("Product reviews are currently disabled.", 403),
            "ALREADY_REVIEWED": ("You have already reviewed this product.", 409),
            "NOT_PURCHASED": ("You can only review products you have purchased and received.", 403),
        }
        message, code = messages[status.reason or "NOT_PURCHASED"]
        raise AppError(message, code=status.reason, status_code=code)

    review = Review(
        product_id=product_id,
        user_id=user.id,
        order_id=_purchase_order_id(db, user.id, product_id),
        rating=data.rating,
        title=data.title,
        body=data.body,
        status=ReviewStatus.PUBLISHED,
        is_verified_purchase=True,
    )
    db.add(review)
    try:
        db.flush()
    except IntegrityError as exc:  # two simultaneous submissions
        db.rollback()
        raise ConflictError("You have already reviewed this product.", code="ALREADY_REVIEWED") from exc
    audit_service.record(
        db,
        "review.created",
        actor=user,
        entity_type="review",
        entity_id=review.id,
        details={"product_id": product_id, "rating": data.rating},
    )
    db.commit()
    db.refresh(review)
    return to_out(review)


def _own_review(db: Session, user: User, review_id: int) -> Review:
    review = db.get(Review, review_id)
    if review is None or review.user_id != user.id:
        raise NotFoundError("Review not found.", code="REVIEW_NOT_FOUND")
    return review


def update_own(db: Session, user: User, review_id: int, data: ReviewUpdate) -> ReviewOut:
    review = _own_review(db, user, review_id)
    if review.status == ReviewStatus.REJECTED:
        raise PermissionDeniedError("Rejected reviews cannot be edited.", code="REVIEW_REJECTED")
    for field, value in data.model_dump(exclude_unset=True, exclude_none=True).items():
        setattr(review, field, value.strip() if isinstance(value, str) else value)
    audit_service.record(db, "review.updated", actor=user, entity_type="review", entity_id=review.id)
    db.commit()
    db.refresh(review)
    return to_out(review)


def delete_own(db: Session, user: User, review_id: int) -> None:
    review = _own_review(db, user, review_id)
    db.delete(review)
    audit_service.record(db, "review.deleted", actor=user, entity_type="review", entity_id=review_id)
    db.commit()


# --- Admin moderation -----------------------------------------------------------
def admin_list(
    db: Session, page: int, page_size: int, status: str | None, product_id: int | None, rating: int | None
) -> dict[str, Any]:
    stmt = select(Review).options(joinedload(Review.user), joinedload(Review.product))
    if status:
        stmt = stmt.where(Review.status == status)
    if product_id:
        stmt = stmt.where(Review.product_id == product_id)
    if rating:
        stmt = stmt.where(Review.rating == rating)
    result = paginate(db, stmt.order_by(Review.created_at.desc(), Review.id.desc()), page, page_size)
    result["items"] = [
        {**to_out(r).model_dump(), "product_name": r.product.name, "username": r.user.username}
        for r in result["items"]
    ]
    return result


def moderate(db: Session, admin: User, review_id: int, status: ReviewStatus) -> ReviewOut:
    review = db.get(Review, review_id)
    if review is None:
        raise NotFoundError("Review not found.", code="REVIEW_NOT_FOUND")
    previous = review.status
    review.status = status
    if previous != status:
        notification_service.notify(
            db,
            review.user_id,
            NotificationType.REVIEW,
            f"Your review was {status}",
            f'Your review "{review.title}" is now {status}.',
            link=f"/products/{review.product_id}",
        )
    audit_service.record(
        db,
        "review.moderated",
        actor=admin,
        entity_type="review",
        entity_id=review.id,
        details={"from": previous, "to": status},
    )
    db.commit()
    db.refresh(review)
    return to_out(review)


def admin_delete(db: Session, admin: User, review_id: int) -> None:
    review = db.get(Review, review_id)
    if review is None:
        raise NotFoundError("Review not found.", code="REVIEW_NOT_FOUND")
    db.delete(review)
    audit_service.record(
        db, "review.deleted_by_admin", actor=admin, entity_type="review", entity_id=review_id
    )
    db.commit()


def admin_get(db: Session, review_id: int) -> dict[str, Any]:
    review = db.scalar(
        select(Review)
        .options(joinedload(Review.user), joinedload(Review.product))
        .where(Review.id == review_id)
    )
    if review is None:
        raise NotFoundError("Review not found.", code="REVIEW_NOT_FOUND")
    return {
        **to_out(review).model_dump(),
        "product_name": review.product.name,
        "username": review.user.username,
    }
