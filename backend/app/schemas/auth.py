"""Authentication request and response schemas."""

import re
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.core.security import BCRYPT_MAX_BYTES
from app.schemas.common import ORMModel

USERNAME_PATTERN = r"^[a-z0-9_.]{3,50}$"


def _validate_password_strength(value: str) -> str:
    if len(value.encode("utf-8")) > BCRYPT_MAX_BYTES:
        raise ValueError(f"Password must be at most {BCRYPT_MAX_BYTES} bytes")
    if not re.search(r"[A-Za-z]", value) or not re.search(r"\d", value):
        raise ValueError("Password must contain at least one letter and one digit")
    return value


class LoginRequest(BaseModel):
    username: str = Field(
        min_length=1, max_length=255, description="Username or e-mail address", examples=["standard_user"]
    )
    password: str = Field(min_length=1, max_length=128, examples=["Playground@123"])


class RegisterRequest(BaseModel):
    username: str = Field(
        pattern=USERNAME_PATTERN,
        description="3-50 characters: lowercase letters, digits, '_' or '.'",
        examples=["new_customer"],
    )
    email: EmailStr = Field(examples=["new.customer@example.com"])
    password: str = Field(min_length=8, max_length=64, examples=["Str0ngPassw0rd"])
    first_name: str = Field(min_length=1, max_length=100, examples=["Jamie"])
    last_name: str = Field(min_length=1, max_length=100, examples=["Doe"])
    phone: str | None = Field(None, max_length=30, pattern=r"^\+?[0-9 ()\-]{6,30}$", examples=["+1-555-0199"])

    @field_validator("username", mode="before")
    @classmethod
    def _normalise_username(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("first_name", "last_name")
    @classmethod
    def _strip_names(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Must not be blank")
        return value

    @field_validator("password")
    @classmethod
    def _password_strength(cls, value: str) -> str:
        return _validate_password_strength(value)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=10, max_length=200)


class UserProfile(ORMModel):
    id: int
    username: str
    email: str
    first_name: str
    last_name: str
    full_name: str
    phone: str | None
    persona: str | None
    roles: list[str] = Field(validation_alias="role_names")
    permissions: list[str] = Field(validation_alias="permission_codes")
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int = Field(description="Access-token lifetime in seconds", examples=[1800])
    user: UserProfile


class OAuth2TokenResponse(BaseModel):
    """Response of the OAuth2 password-flow endpoint used by Swagger's Authorize button."""

    access_token: str
    token_type: str = "bearer"
    expires_in: int


class DemoAccount(BaseModel):
    username: str
    password: str
    role: str
    description: str


class DemoAccountsResponse(BaseModel):
    enabled: bool
    accounts: list[DemoAccount]
