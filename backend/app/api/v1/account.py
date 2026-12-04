"""The signed-in user's profile, password, addresses and notifications."""

from typing import Annotated

from fastapi import APIRouter, Query, Response, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.account import (
    AddressCreate,
    AddressOut,
    AddressPatch,
    NotificationOut,
    PasswordChange,
    ProfileUpdate,
    UnreadCount,
    UpdatedCount,
)
from app.schemas.auth import UserProfile
from app.schemas.common import Page, error_responses
from app.services import account_service, notification_service

users_router = APIRouter(prefix="/users/me", tags=["Profile"])
addresses_router = APIRouter(prefix="/addresses", tags=["Addresses"])
notifications_router = APIRouter(prefix="/notifications", tags=["Notifications"])


@users_router.get("", response_model=UserProfile, summary="Your profile", responses=error_responses(401))
def get_profile(user: CurrentUser) -> UserProfile:
    return UserProfile.model_validate(user)


@users_router.patch(
    "", response_model=UserProfile, summary="Update your name or phone", responses=error_responses(401, 422)
)
def update_profile(payload: ProfileUpdate, db: DbSession, user: CurrentUser) -> UserProfile:
    return UserProfile.model_validate(account_service.update_profile(db, user, payload))


@users_router.put(
    "/password",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Change your password",
    responses=error_responses(400, 401, 422),
)
def change_password(payload: PasswordChange, db: DbSession, user: CurrentUser) -> Response:
    """Revokes all refresh tokens, signing out other sessions. A wrong current password
    returns **400 INVALID_CURRENT_PASSWORD**."""
    account_service.change_password(db, user, payload)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Addresses ---------------------------------------------------------------------------
@addresses_router.get(
    "",
    response_model=list[AddressOut],
    summary="Your saved addresses (default first)",
    responses=error_responses(401),
)
def list_addresses(db: DbSession, user: CurrentUser) -> list:
    return account_service.list_addresses(db, user)


@addresses_router.post(
    "",
    response_model=AddressOut,
    status_code=status.HTTP_201_CREATED,
    summary="Add an address",
    responses=error_responses(401, 409, 422),
)
def create_address(payload: AddressCreate, db: DbSession, user: CurrentUser):
    """The first address automatically becomes the default. At most 10 addresses."""
    return account_service.create_address(db, user, payload)


@addresses_router.get(
    "/{address_id}", response_model=AddressOut, summary="One address", responses=error_responses(401, 404)
)
def get_address(address_id: int, db: DbSession, user: CurrentUser):
    return account_service.get_address(db, user, address_id)


@addresses_router.put(
    "/{address_id}",
    response_model=AddressOut,
    summary="Replace an address",
    responses=error_responses(401, 404, 422),
)
def replace_address(address_id: int, payload: AddressCreate, db: DbSession, user: CurrentUser):
    return account_service.replace_address(db, user, address_id, payload)


@addresses_router.patch(
    "/{address_id}",
    response_model=AddressOut,
    summary="Partially update an address",
    responses=error_responses(401, 404, 409, 422),
)
def patch_address(address_id: int, payload: AddressPatch, db: DbSession, user: CurrentUser):
    return account_service.patch_address(db, user, address_id, payload)


@addresses_router.post(
    "/{address_id}/default",
    response_model=AddressOut,
    summary="Make an address the default",
    responses=error_responses(401, 404),
)
def set_default_address(address_id: int, db: DbSession, user: CurrentUser):
    return account_service.set_default(db, user, address_id)


@addresses_router.delete(
    "/{address_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an address",
    responses=error_responses(401, 404),
)
def delete_address(address_id: int, db: DbSession, user: CurrentUser) -> Response:
    """Past orders keep their own copy of the address. Deleting the default promotes the oldest remaining one."""
    account_service.delete_address(db, user, address_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Notifications ----------------------------------------------------------------------
@notifications_router.get(
    "",
    response_model=Page[NotificationOut],
    summary="Your notifications (newest first)",
    responses=error_responses(401),
)
def list_notifications(
    db: DbSession,
    user: CurrentUser,
    unread_only: bool = False,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> dict:
    return notification_service.list_for_user(db, user, page, page_size, unread_only)


@notifications_router.get(
    "/unread-count",
    response_model=UnreadCount,
    summary="Number of unread notifications",
    responses=error_responses(401),
)
def unread_count(db: DbSession, user: CurrentUser) -> UnreadCount:
    return UnreadCount(unread=notification_service.unread_count(db, user))


@notifications_router.post(
    "/read-all", response_model=UpdatedCount, summary="Mark all as read", responses=error_responses(401)
)
def mark_all_read(db: DbSession, user: CurrentUser) -> UpdatedCount:
    return UpdatedCount(updated=notification_service.mark_all_read(db, user))


@notifications_router.post(
    "/{notification_id}/read",
    response_model=NotificationOut,
    summary="Mark one as read",
    responses=error_responses(401, 404),
)
def mark_read(notification_id: int, db: DbSession, user: CurrentUser):
    return notification_service.mark_read(db, user, notification_id)


@notifications_router.delete(
    "/{notification_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a notification",
    responses=error_responses(401, 404),
)
def delete_notification(notification_id: int, db: DbSession, user: CurrentUser) -> Response:
    notification_service.delete_one(db, user, notification_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
