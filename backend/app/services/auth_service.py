"""Registration, login, token refresh and logout business rules."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, ConflictError, NotAuthenticatedError, PermissionDeniedError
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.models import Notification, RefreshToken, Role, User, UserCredential
from app.models.enums import NotificationType, Persona, RoleName
from app.schemas.auth import DemoAccount, RegisterRequest
from app.services import audit_service, behaviour_service
from app.services.settings_service import get_setting


@dataclass(frozen=True)
class ClientInfo:
    ip_address: str | None = None
    user_agent: str | None = None
    request_id: str | None = None


@dataclass(frozen=True)
class IssuedTokens:
    access_token: str
    refresh_token: str
    expires_in: int
    user: User


class AccountLockedError(PermissionDeniedError):
    code = "ACCOUNT_LOCKED"
    message = "Sorry, this account has been locked out. Please contact support."


class AccountDisabledError(PermissionDeniedError):
    code = "ACCOUNT_DISABLED"
    message = "This account has been deactivated."


INVALID_CREDENTIALS_MESSAGE = "Invalid username or password."


def ensure_user_can_sign_in(user: User) -> None:
    if user.is_locked:
        raise AccountLockedError()
    if not user.is_active:
        raise AccountDisabledError()


def _find_user(db: Session, identifier: str) -> User | None:
    ident = identifier.strip().lower()
    return db.scalar(select(User).where(or_(User.username == ident, User.email == ident)))


def register(db: Session, data: RegisterRequest, client: ClientInfo) -> User:
    if not get_setting(db, "features.registration_enabled"):
        raise AppError(
            "New registrations are currently disabled.", code="REGISTRATION_DISABLED", status_code=403
        )
    email = data.email.lower()
    conflicts = []
    if db.scalar(select(User.id).where(User.username == data.username)):
        conflicts.append({"field": "username", "message": "This username is already taken."})
    if db.scalar(select(User.id).where(User.email == email)):
        conflicts.append({"field": "email", "message": "An account with this e-mail already exists."})
    if conflicts:
        raise ConflictError(
            "An account with these details already exists.", code="USER_ALREADY_EXISTS", details=conflicts
        )

    customer_role = db.scalar(select(Role).where(Role.name == RoleName.CUSTOMER))
    user = User(
        username=data.username,
        email=email,
        first_name=data.first_name,
        last_name=data.last_name,
        phone=data.phone,
        roles=[customer_role] if customer_role else [],
    )
    user.credential = UserCredential(password_hash=hash_password(data.password))
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:  # lost a race with a concurrent registration
        db.rollback()
        raise ConflictError(
            "An account with these details already exists.", code="USER_ALREADY_EXISTS"
        ) from exc

    db.add(
        Notification(
            user_id=user.id,
            type=NotificationType.ACCOUNT,
            title="Welcome to QA Playground Store",
            message=f"Hi {user.first_name}, your account is ready. Happy shopping and happy testing!",
            link="/account",
        )
    )
    audit_service.record(
        db,
        "auth.registered",
        actor=user,
        entity_type="user",
        entity_id=user.id,
        ip_address=client.ip_address,
        request_id=client.request_id,
    )
    db.commit()
    db.refresh(user)
    return user


def authenticate(db: Session, identifier: str, password: str, client: ClientInfo) -> IssuedTokens:
    user = _find_user(db, identifier)
    credential = user.credential if user else None
    if user is None or not verify_password(password, credential.password_hash if credential else None):
        if credential is not None:
            credential.failed_login_attempts += 1
            credential.last_failed_login_at = datetime.now(UTC)
        audit_service.record(
            db,
            "auth.login_failed",
            actor=user,
            actor_username=None if user else identifier[:50],
            entity_type="user",
            entity_id=user.id if user else None,
            details={"reason": "invalid_credentials"},
            ip_address=client.ip_address,
            request_id=client.request_id,
        )
        db.commit()
        raise NotAuthenticatedError(INVALID_CREDENTIALS_MESSAGE, code="INVALID_CREDENTIALS")

    # The password is correct: only now reveal the account state (prevents enumeration).
    try:
        ensure_user_can_sign_in(user)
    except PermissionDeniedError as exc:
        audit_service.record(
            db,
            "auth.login_blocked",
            actor=user,
            entity_type="user",
            entity_id=user.id,
            details={"reason": exc.code},
            ip_address=client.ip_address,
            request_id=client.request_id,
        )
        db.commit()
        raise

    assert credential is not None
    behaviour_service.persona_delay(user, "slow_login")
    credential.failed_login_attempts = 0
    user.last_login_at = datetime.now(UTC)
    tokens = _issue_tokens(db, user, client)
    audit_service.record(
        db,
        "auth.login",
        actor=user,
        entity_type="user",
        entity_id=user.id,
        details={"persona": user.persona},
        ip_address=client.ip_address,
        request_id=client.request_id,
    )
    db.commit()
    return tokens


def refresh(db: Session, refresh_token: str, client: ClientInfo) -> IssuedTokens:
    stored = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(refresh_token)))
    now = datetime.now(UTC)
    if stored is None:
        raise NotAuthenticatedError("The refresh token is invalid.", code="TOKEN_INVALID")
    if stored.revoked_at is not None:
        raise NotAuthenticatedError("The refresh token has been revoked.", code="TOKEN_REVOKED")
    if stored.expires_at <= now:
        raise NotAuthenticatedError("The refresh token has expired.", code="TOKEN_EXPIRED")
    user = stored.user
    ensure_user_can_sign_in(user)

    stored.revoked_at = now  # rotation: every refresh token can be used once
    tokens = _issue_tokens(db, user, client)
    audit_service.record(
        db,
        "auth.token_refreshed",
        actor=user,
        entity_type="user",
        entity_id=user.id,
        ip_address=client.ip_address,
        request_id=client.request_id,
    )
    db.commit()
    return tokens


def logout(db: Session, refresh_token: str, client: ClientInfo) -> None:
    """Revoke the refresh token. Idempotent: unknown or revoked tokens are ignored."""
    stored = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(refresh_token)))
    if stored is None or stored.revoked_at is not None:
        return
    stored.revoked_at = datetime.now(UTC)
    audit_service.record(
        db,
        "auth.logout",
        actor=stored.user,
        entity_type="user",
        entity_id=stored.user_id,
        ip_address=client.ip_address,
        request_id=client.request_id,
    )
    db.commit()


def _issue_tokens(db: Session, user: User, client: ClientInfo) -> IssuedTokens:
    settings = get_settings()
    access_token, expires_in = create_access_token(user.id, user.role_names)
    raw_refresh = generate_refresh_token()
    db.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hash_token(raw_refresh),
            expires_at=datetime.now(UTC) + timedelta(days=settings.refresh_token_expire_days),
            user_agent=(client.user_agent or "")[:255] or None,
            ip_address=client.ip_address,
        )
    )
    return IssuedTokens(
        access_token=access_token, refresh_token=raw_refresh, expires_in=expires_in, user=user
    )


PERSONA_DESCRIPTIONS: list[tuple[str, str, str]] = [
    (Persona.STANDARD, "customer", "Normal, predictable behaviour. Use for baseline tests."),
    (Persona.LOCKED_OUT, "customer", "Login is blocked with an 'account locked' error."),
    (Persona.PROBLEM, "customer", "Deliberately problematic UI and data behaviour."),
    (Persona.PERFORMANCE_GLITCH, "customer", "Experiences slow responses."),
    (Persona.ERROR, "customer", "Encounters controlled errors in selected workflows."),
    (Persona.VISUAL, "customer", "Sees intentional visual inconsistencies."),
    (Persona.ADMIN, "admin", "Full administrative access to the admin dashboard."),
    ("support_user", "support", "Support agent with limited back-office access."),
]


def demo_accounts() -> list[DemoAccount]:
    settings = get_settings()
    demo = settings.demo_user_password.get_secret_value()
    admin = settings.admin_password.get_secret_value()
    return [
        DemoAccount(
            username=username, role=role, description=description, password=admin if role == "admin" else demo
        )
        for username, role, description in PERSONA_DESCRIPTIONS
    ]
