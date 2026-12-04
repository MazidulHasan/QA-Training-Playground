"""Schemas shared across the API, including the documented error format."""

from decimal import Decimal
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer

# Money is stored as NUMERIC(10,2) and returned as a JSON number (e.g. 89.99).
Money = Annotated[Decimal, PlainSerializer(lambda v: float(v), return_type=float, when_used="json")]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class ErrorDetail(BaseModel):
    field: str | None = Field(None, examples=["password"])
    location: str | None = Field(None, examples=["body"])
    message: str = Field(examples=["String should have at least 8 characters"])
    type: str | None = Field(None, examples=["string_too_short"])


class ErrorInfo(BaseModel):
    code: str = Field(examples=["VALIDATION_ERROR"])
    message: str = Field(examples=["The request contains invalid or missing fields."])
    details: list[ErrorDetail] = Field(default_factory=list)
    request_id: str | None = Field(None, examples=["7d1f3c0a9b8e4b6f"])


class ErrorResponse(BaseModel):
    error: ErrorInfo


class MessageResponse(BaseModel):
    message: str


def error_responses(*codes: int) -> dict[int | str, dict[str, Any]]:
    """OpenAPI ``responses=`` helper documenting the standard error body."""
    descriptions = {
        400: "Bad request",
        401: "Missing, invalid or expired credentials",
        402: "Payment declined",
        403: "Authenticated but not allowed",
        404: "Resource not found",
        409: "Conflict with current state",
        422: "Validation error",
        503: "Service unavailable",
    }
    return {code: {"model": ErrorResponse, "description": descriptions.get(code, "Error")} for code in codes}


class Page[T](BaseModel):
    """A page of results. ``total`` counts all matching rows, not just this page."""

    items: list[T]
    total: int = Field(examples=[39])
    page: int = Field(examples=[1])
    page_size: int = Field(examples=[12])
    pages: int = Field(examples=[4])


class PageParams(BaseModel):
    page: int = Field(1, ge=1, description="1-based page number")
    page_size: int = Field(20, ge=1, le=100, description="Items per page (max 100)")

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size
