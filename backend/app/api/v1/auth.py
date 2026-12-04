"""Authentication endpoints."""

from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from fastapi.security import OAuth2PasswordRequestForm

from app.api.deps import Client, CurrentUser, DbSession
from app.core.config import get_settings
from app.schemas.auth import (
    DemoAccountsResponse,
    LoginRequest,
    OAuth2TokenResponse,
    RefreshRequest,
    RegisterRequest,
    TokenResponse,
    UserProfile,
)
from app.schemas.common import error_responses
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _token_response(tokens: auth_service.IssuedTokens) -> TokenResponse:
    return TokenResponse(
        access_token=tokens.access_token,
        refresh_token=tokens.refresh_token,
        expires_in=tokens.expires_in,
        user=UserProfile.model_validate(tokens.user),
    )


@router.post(
    "/register",
    response_model=UserProfile,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new customer account",
    responses=error_responses(403, 409, 422),
)
def register(payload: RegisterRequest, db: DbSession, client: Client) -> UserProfile:
    """Creates a customer account. Usernames and e-mails are unique (case-insensitive).

    Returns **409 USER_ALREADY_EXISTS** with per-field details when either is taken.
    """
    user = auth_service.register(db, payload, client)
    return UserProfile.model_validate(user)


@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Log in with username (or e-mail) and password",
    responses=error_responses(401, 403, 422),
)
def login(payload: LoginRequest, db: DbSession, client: Client) -> TokenResponse:
    """Returns a short-lived **access token** and a single-use **refresh token**.

    * **401 INVALID_CREDENTIALS**: unknown user or wrong password.
    * **403 ACCOUNT_LOCKED**: correct password, but the account is locked (`locked_out_user`).
    * **403 ACCOUNT_DISABLED**: correct password, but the account is deactivated.
    """
    tokens = auth_service.authenticate(db, payload.username, payload.password, client)
    return _token_response(tokens)


@router.post(
    "/token",
    response_model=OAuth2TokenResponse,
    summary="OAuth2 password flow (used by Swagger's Authorize button)",
    responses=error_responses(401, 403),
)
def oauth2_token(
    form: Annotated[OAuth2PasswordRequestForm, Depends()], db: DbSession, client: Client
) -> OAuth2TokenResponse:
    """Form-encoded equivalent of `/auth/login`. Click **Authorize** in Swagger UI to use it."""
    tokens = auth_service.authenticate(db, form.username, form.password, client)
    return OAuth2TokenResponse(access_token=tokens.access_token, expires_in=tokens.expires_in)


@router.post(
    "/refresh",
    response_model=TokenResponse,
    summary="Exchange a refresh token for new tokens",
    responses=error_responses(401, 403, 422),
)
def refresh(payload: RefreshRequest, db: DbSession, client: Client) -> TokenResponse:
    """Refresh tokens rotate: each one can be used **once**. Re-using one returns 401 TOKEN_REVOKED."""
    tokens = auth_service.refresh(db, payload.refresh_token, client)
    return _token_response(tokens)


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revoke a refresh token",
    responses=error_responses(422),
)
def logout(payload: RefreshRequest, db: DbSession, client: Client) -> Response:
    """Idempotent: revoking an unknown or already revoked token also returns 204.

    The access token stays valid until it expires (stateless JWT), which is a
    useful session-handling scenario to discuss with students.
    """
    auth_service.logout(db, payload.refresh_token, client)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/me",
    response_model=UserProfile,
    summary="Current user's profile, roles and permissions",
    responses=error_responses(401, 403),
)
def me(user: CurrentUser) -> UserProfile:
    return UserProfile.model_validate(user)


@router.get(
    "/demo-accounts",
    response_model=DemoAccountsResponse,
    summary="Demo persona accounts shown on the login page",
)
def demo_accounts() -> DemoAccountsResponse:
    """Disabled (empty list) when `SHOW_DEMO_CREDENTIALS=false`, e.g. on a public deployment."""
    if not get_settings().show_demo_credentials:
        return DemoAccountsResponse(enabled=False, accounts=[])
    return DemoAccountsResponse(enabled=True, accounts=auth_service.demo_accounts())
