"""Profile, password and address management for the signed-in customer."""

from datetime import UTC, datetime

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.errors import AppError, NotFoundError
from app.core.security import hash_password, verify_password
from app.models import Address, RefreshToken, User
from app.models.enums import NotificationType
from app.schemas.account import AddressCreate, AddressPatch, PasswordChange, ProfileUpdate
from app.services import audit_service, behaviour_service, notification_service

MAX_ADDRESSES = 10


def update_profile(db: Session, user: User, data: ProfileUpdate) -> User:
    changes = data.model_dump(exclude_unset=True)
    if "first_name" in changes and changes["first_name"] is None:
        changes.pop("first_name")
    if "last_name" in changes and changes["last_name"] is None:
        changes.pop("last_name")
    for field, value in changes.items():
        setattr(user, field, value)
    audit_service.record(
        db,
        "user.profile_updated",
        actor=user,
        entity_type="user",
        entity_id=user.id,
        details={"fields": sorted(changes)},
    )
    db.commit()
    db.refresh(user)
    return user


def change_password(db: Session, user: User, data: PasswordChange) -> None:
    credential = user.credential
    if credential is None or not verify_password(data.current_password, credential.password_hash):
        raise AppError(
            "The current password is incorrect.",
            code="INVALID_CURRENT_PASSWORD",
            status_code=400,
            details=[{"field": "current_password", "message": "The current password is incorrect."}],
        )
    now = datetime.now(UTC)
    credential.password_hash = hash_password(data.new_password)
    credential.password_changed_at = now
    # Sign out every other session: all refresh tokens are revoked.
    db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    notification_service.notify(
        db,
        user.id,
        NotificationType.ACCOUNT,
        "Password changed",
        "Your password was changed. If this was not you, contact support.",
        "/account",
    )
    audit_service.record(db, "user.password_changed", actor=user, entity_type="user", entity_id=user.id)
    db.commit()


# --- Addresses ---------------------------------------------------------------------
def list_addresses(db: Session, user: User) -> list[Address]:
    return list(
        db.scalars(
            select(Address).where(Address.user_id == user.id).order_by(Address.is_default.desc(), Address.id)
        )
    )


def get_address(db: Session, user: User, address_id: int) -> Address:
    address = db.get(Address, address_id)
    # 404 (not 403) for other users' addresses: do not reveal that the id exists.
    if address is None or address.user_id != user.id:
        raise NotFoundError("Address not found.", code="ADDRESS_NOT_FOUND")
    return address


def _clear_default(db: Session, user_id: int) -> None:
    db.execute(
        update(Address)
        .where(Address.user_id == user_id, Address.is_default.is_(True))
        .values(is_default=False)
    )


def create_address(db: Session, user: User, data: AddressCreate) -> Address:
    behaviour_service.persona_error(user, "address_save_fails")
    existing = list_addresses(db, user)
    if len(existing) >= MAX_ADDRESSES:
        raise AppError(
            f"You can save at most {MAX_ADDRESSES} addresses.", code="ADDRESS_LIMIT_REACHED", status_code=409
        )
    make_default = data.is_default or not existing  # the first address is always the default
    if make_default:
        _clear_default(db, user.id)
    address = Address(user_id=user.id, **data.model_dump(exclude={"is_default"}), is_default=make_default)
    db.add(address)
    db.flush()
    audit_service.record(db, "address.created", actor=user, entity_type="address", entity_id=address.id)
    db.commit()
    db.refresh(address)
    return address


def replace_address(db: Session, user: User, address_id: int, data: AddressCreate) -> Address:
    address = get_address(db, user, address_id)
    behaviour_service.persona_error(user, "address_save_fails")
    for field, value in data.model_dump(exclude={"is_default"}).items():
        setattr(address, field, value)
    if data.is_default and not address.is_default:
        _clear_default(db, user.id)
        address.is_default = True
    audit_service.record(db, "address.updated", actor=user, entity_type="address", entity_id=address.id)
    db.commit()
    db.refresh(address)
    return address


def patch_address(db: Session, user: User, address_id: int, data: AddressPatch) -> Address:
    address = get_address(db, user, address_id)
    behaviour_service.persona_error(user, "address_save_fails")
    changes = data.model_dump(exclude_unset=True)
    required = {"label", "full_name", "line1", "city", "postal_code", "country"}
    nulls = [f for f in required if f in changes and changes[f] is None]
    if nulls:
        raise AppError(
            "Required address fields cannot be null.",
            code="VALIDATION_ERROR",
            status_code=422,
            details=[{"field": f, "message": "Field cannot be null"} for f in nulls],
        )
    make_default = changes.pop("is_default", None)
    if "country" in changes:
        changes["country"] = changes["country"].upper()
    for field, value in changes.items():
        setattr(address, field, value)
    if make_default and not address.is_default:
        _clear_default(db, user.id)
        db.flush()
        address.is_default = True
    elif make_default is False and address.is_default:
        raise AppError(
            "Choose another default address instead of unsetting this one.",
            code="DEFAULT_ADDRESS_REQUIRED",
            status_code=409,
        )
    audit_service.record(db, "address.updated", actor=user, entity_type="address", entity_id=address.id)
    db.commit()
    db.refresh(address)
    return address


def set_default(db: Session, user: User, address_id: int) -> Address:
    return patch_address(db, user, address_id, AddressPatch(is_default=True))


def delete_address(db: Session, user: User, address_id: int) -> None:
    address = get_address(db, user, address_id)
    was_default = address.is_default
    db.delete(address)
    db.flush()
    if was_default:  # promote the oldest remaining address
        replacement = db.scalar(
            select(Address).where(Address.user_id == user.id).order_by(Address.id).limit(1)
        )
        if replacement:
            replacement.is_default = True
    audit_service.record(db, "address.deleted", actor=user, entity_type="address", entity_id=address_id)
    db.commit()
