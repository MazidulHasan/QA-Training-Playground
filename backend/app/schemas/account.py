"""Customer account schemas: profile, password, addresses and notifications."""

from datetime import datetime

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.auth import _validate_password_strength
from app.schemas.common import ORMModel

PHONE_PATTERN = r"^\+?[0-9 ()\-]{6,30}$"


class ProfileUpdate(BaseModel):
    first_name: str | None = Field(None, min_length=1, max_length=100)
    last_name: str | None = Field(None, min_length=1, max_length=100)
    phone: str | None = Field(None, max_length=30, pattern=PHONE_PATTERN)

    @field_validator("first_name", "last_name")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        if value is None:
            return value
        value = value.strip()
        if not value:
            raise ValueError("Must not be blank")
        return value


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=64)

    @field_validator("new_password")
    @classmethod
    def _strength(cls, value: str) -> str:
        return _validate_password_strength(value)

    @model_validator(mode="after")
    def _different(self) -> "PasswordChange":
        if self.current_password == self.new_password:
            raise ValueError("The new password must be different from the current password")
        return self


class AddressBase(BaseModel):
    label: str = Field(min_length=1, max_length=50, examples=["Home"])
    full_name: str = Field(min_length=2, max_length=150, examples=["Alex Carter"])
    line1: str = Field(min_length=3, max_length=200, examples=["742 Evergreen Terrace"])
    line2: str | None = Field(None, max_length=200)
    city: str = Field(min_length=2, max_length=100, examples=["Springfield"])
    state: str | None = Field(None, max_length=100, examples=["IL"])
    postal_code: str = Field(
        min_length=3, max_length=20, pattern=r"^[A-Za-z0-9 \-]{3,20}$", examples=["62704"]
    )
    country: str = Field(min_length=2, max_length=2, pattern=r"^[A-Za-z]{2}$", examples=["US"])
    phone: str | None = Field(None, max_length=30, pattern=PHONE_PATTERN)
    delivery_instructions: str | None = Field(None, max_length=500)

    @field_validator("country")
    @classmethod
    def _upper(cls, value: str) -> str:
        return value.upper()

    @field_validator("label", "full_name", "line1", "city")
    @classmethod
    def _strip(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Must not be blank")
        return value


class AddressCreate(AddressBase):
    is_default: bool = False


class AddressPatch(BaseModel):
    label: str | None = Field(None, min_length=1, max_length=50)
    full_name: str | None = Field(None, min_length=2, max_length=150)
    line1: str | None = Field(None, min_length=3, max_length=200)
    line2: str | None = Field(None, max_length=200)
    city: str | None = Field(None, min_length=2, max_length=100)
    state: str | None = Field(None, max_length=100)
    postal_code: str | None = Field(None, pattern=r"^[A-Za-z0-9 \-]{3,20}$")
    country: str | None = Field(None, pattern=r"^[A-Za-z]{2}$")
    phone: str | None = Field(None, max_length=30, pattern=PHONE_PATTERN)
    delivery_instructions: str | None = Field(None, max_length=500)
    is_default: bool | None = None


class AddressOut(ORMModel):
    id: int
    label: str
    full_name: str
    line1: str
    line2: str | None
    city: str
    state: str | None
    postal_code: str
    country: str
    phone: str | None
    is_default: bool
    delivery_instructions: str | None
    created_at: datetime
    updated_at: datetime


class NotificationOut(ORMModel):
    id: int
    type: str
    title: str
    message: str
    link: str | None
    is_read: bool
    read_at: datetime | None
    created_at: datetime


class UnreadCount(BaseModel):
    unread: int


class UpdatedCount(BaseModel):
    updated: int
