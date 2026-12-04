"""Reusable FastAPI dependencies: database session, current user, permissions."""

from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.core.config import API_V1_PREFIX
from app.core.errors import NotAuthenticatedError, PermissionDeniedError
from app.core.security import TokenError, decode_access_token
from app.db.session import get_db
from app.models import User
from app.services.auth_service import ClientInfo, ensure_user_can_sign_in

# tokenUrl powers the "Authorize" button in Swagger UI.
oauth2_scheme = OAuth2PasswordBearer(tokenUrl=f"{API_V1_PREFIX}/auth/token", auto_error=False)

DbSession = Annotated[Session, Depends(get_db)]


def get_client_info(request: Request) -> ClientInfo:
    return ClientInfo(
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
        request_id=getattr(request.state, "request_id", None),
    )


Client = Annotated[ClientInfo, Depends(get_client_info)]


def get_current_user(
    request: Request, db: DbSession, token: Annotated[str | None, Depends(oauth2_scheme)]
) -> User:
    if not token:
        raise NotAuthenticatedError()
    try:
        claims = decode_access_token(token)
    except TokenError as exc:
        raise NotAuthenticatedError(exc.message, code=exc.code) from exc
    user = db.get(User, int(claims["sub"]))
    if user is None:
        raise NotAuthenticatedError("The user for this token no longer exists.", code="TOKEN_INVALID")
    # A user locked or deactivated after signing in loses access immediately.
    ensure_user_can_sign_in(user)
    request.state.user_id = user.id
    request.state.username = user.username
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_permissions(*codes: str) -> Callable[[User], User]:
    """Dependency factory: the current user must hold every listed permission."""

    def checker(user: CurrentUser) -> User:
        missing = [code for code in codes if code not in user.permission_codes]
        if missing:
            raise PermissionDeniedError(
                details=[{"field": None, "message": f"Missing permission: {code}"} for code in missing]
            )
        return user

    return checker
