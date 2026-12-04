"""Back-office (admin dashboard) schemas."""

from datetime import datetime
from typing import Any

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.models.enums import OrderStatus, ReturnStatus, ReviewStatus
from app.schemas.auth import USERNAME_PATTERN, _validate_password_strength
from app.schemas.catalog import ReviewOut
from app.schemas.common import Money, ORMModel
from app.schemas.order import OrderDetail, OrderSummary, PaymentOut, ReturnOut


class AdminUserOut(BaseModel):
    id: int
    username: str
    email: str
    first_name: str
    last_name: str
    full_name: str
    phone: str | None
    persona: str | None
    roles: list[str]
    is_active: bool
    is_locked: bool
    locked_reason: str | None
    last_login_at: datetime | None
    created_at: datetime
    order_count: int = 0


class AdminUserCreate(BaseModel):
    username: str = Field(pattern=USERNAME_PATTERN)
    email: EmailStr
    password: str = Field(min_length=8, max_length=64)
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    phone: str | None = Field(None, max_length=30)
    roles: list[str] = Field(default_factory=lambda: ["customer"], min_length=1)

    @field_validator("username", mode="before")
    @classmethod
    def _lower(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("password")
    @classmethod
    def _strength(cls, value: str) -> str:
        return _validate_password_strength(value)


class AdminUserUpdate(BaseModel):
    email: EmailStr | None = None
    first_name: str | None = Field(None, min_length=1, max_length=100)
    last_name: str | None = Field(None, min_length=1, max_length=100)
    phone: str | None = Field(None, max_length=30)
    roles: list[str] | None = Field(None, min_length=1)
    is_active: bool | None = None
    is_locked: bool | None = None
    locked_reason: str | None = Field(None, max_length=255)


class RoleOut(ORMModel):
    id: int
    name: str
    description: str
    permissions: list[str]


class AdminProductOut(BaseModel):
    """Product as seen in the back office (includes inactive products and stock details)."""

    id: int
    sku: str
    name: str
    slug: str
    description: str
    brand: str | None
    price: Money
    compare_at_price: Money | None
    image_url: str | None
    is_active: bool
    is_featured: bool
    category_ids: list[int]
    category_names: list[str]
    quantity_available: int
    low_stock_threshold: int
    stock_status: str
    rating_average: float | None
    rating_count: int
    created_at: datetime
    updated_at: datetime


class OrderStatusUpdate(BaseModel):
    status: OrderStatus
    note: str | None = Field(None, max_length=255)


class ReturnStatusUpdate(BaseModel):
    status: ReturnStatus
    note: str | None = Field(None, max_length=1000)


class ReviewModeration(BaseModel):
    status: ReviewStatus


class CustomerRef(BaseModel):
    id: int
    username: str
    full_name: str
    email: str


class AdminOrderSummary(OrderSummary):
    customer: CustomerRef


class AdminOrderDetail(OrderDetail):
    customer: CustomerRef
    allowed_transitions: list[str]
    returns: list[ReturnOut]


class AdminReviewOut(ReviewOut):
    product_name: str
    username: str


class AdminPaymentOut(PaymentOut):
    order_id: int
    order_number: str
    username: str


class AuditLogOut(ORMModel):
    id: int
    actor_user_id: int | None
    actor_username: str | None
    action: str
    entity_type: str | None
    entity_id: str | None
    details: dict[str, Any]
    ip_address: str | None
    request_id: str | None
    created_at: datetime


class SalesPoint(BaseModel):
    period: str = Field(examples=["2026-11"])
    revenue: Money
    orders: int


class TopProduct(BaseModel):
    product_id: int
    sku: str
    name: str
    units_sold: int
    revenue: Money


class DashboardStats(BaseModel):
    total_revenue: Money = Field(description="Sum of non-cancelled, paid orders")
    orders_total: int
    orders_last_30_days: int
    average_order_value: Money
    customers_total: int
    new_customers_last_30_days: int
    products_active: int
    low_stock_products: int
    out_of_stock_products: int
    pending_returns: int
    pending_reviews: int
    orders_by_status: dict[str, int]
    sales_by_month: list[SalesPoint]
    top_products: list[TopProduct]
    recent_orders: list[AdminOrderSummary]


class SettingOut(ORMModel):
    key: str = Field(examples=["features.sql_practice_enabled"])
    value: Any = Field(examples=[True])
    default: Any = Field(examples=[True])
    category: str = Field(examples=["features"])
    description: str
    is_public: bool = Field(description="Served without authentication by GET /api/v1/config/public")
    editable: bool = Field(description="False for behaviour.* keys, which the Behaviour Controller owns")
    is_default: bool
    updated_at: datetime | None
    updated_by: str | None = Field(description="Username, or null for defaults and CLI changes")


class SettingUpdate(BaseModel):
    value: Any = Field(
        description=(
            "New value. Its type must match the setting: booleans for features.*, integers for limits."
        ),
        examples=[False],
    )
