"""Cart, checkout, order, payment and return schemas."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, field_validator

from app.models.enums import OrderStatus, PaymentStatus, ReturnReason, ReturnStatus
from app.schemas.account import AddressBase
from app.schemas.common import Money, ORMModel


# --- Cart ------------------------------------------------------------------------
class CartItemAdd(BaseModel):
    product_id: int = Field(gt=0, examples=[1])
    quantity: int = Field(1, ge=1, le=1000, examples=[1])


class CartItemUpdate(BaseModel):
    quantity: int = Field(ge=1, le=1000, examples=[2])


class CartProduct(BaseModel):
    id: int
    sku: str
    name: str
    slug: str
    image_url: str | None
    price: Money
    is_active: bool
    quantity_available: int


class CartLine(BaseModel):
    id: int
    product: CartProduct
    quantity: int
    unit_price: Money = Field(description="Current product price (calculated by the backend)")
    line_total: Money
    is_available: bool = Field(description="False when the product is inactive or has too little stock")
    issue: str | None = Field(None, description="PRODUCT_UNAVAILABLE or INSUFFICIENT_STOCK")


class Totals(BaseModel):
    subtotal: Money
    discount_total: Money
    shipping_total: Money
    tax_total: Money
    grand_total: Money


class CartOut(BaseModel):
    id: int | None = Field(description="Null until the first item is added")
    items: list[CartLine]
    item_count: int = Field(description="Total units in the cart")
    totals: Totals
    can_checkout: bool
    currency: str = "USD"


# --- Checkout ----------------------------------------------------------------------
class CardDetails(BaseModel):
    number: str = Field(pattern=r"^[0-9 ]{12,23}$", examples=["4242 4242 4242 4242"])
    holder_name: str = Field(min_length=2, max_length=100, examples=["Alex Carter"])
    expiry_month: int = Field(ge=1, le=12, examples=[12])
    expiry_year: int = Field(ge=2000, le=2100, examples=[2030])
    cvc: str = Field(pattern=r"^[0-9]{3,4}$", examples=["123"])


class CardPayment(BaseModel):
    method: Literal["card"]
    card: CardDetails


class PayPalPayment(BaseModel):
    method: Literal["paypal"]
    paypal_email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", examples=["alex@example.com"])


class CashOnDeliveryPayment(BaseModel):
    method: Literal["cash_on_delivery"]


PaymentInput = Annotated[CardPayment | PayPalPayment | CashOnDeliveryPayment, Field(discriminator="method")]


class CheckoutRequest(BaseModel):
    shipping_address_id: int | None = Field(None, description="A saved address. Or send shipping_address.")
    shipping_address: AddressBase | None = Field(None, description="One-off address (not saved)")
    payment: PaymentInput
    notes: str | None = Field(None, max_length=500)

    @field_validator("notes")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        return value.strip() or None if value else None


# --- Orders ----------------------------------------------------------------------------
class ShippingAddress(BaseModel):
    full_name: str
    line1: str
    line2: str | None
    city: str
    state: str | None
    postal_code: str
    country: str
    phone: str | None


class OrderItemOut(ORMModel):
    id: int
    product_id: int
    sku: str
    product_name: str = Field(description="Name at purchase time")
    unit_price: Money = Field(description="Price at purchase time")
    quantity: int
    line_total: Money
    returned_quantity: int = 0
    returnable_quantity: int = 0


class PaymentOut(ORMModel):
    id: int
    amount: Money
    currency: str
    method: str
    status: PaymentStatus
    provider_reference: str | None
    card_brand: str | None
    card_last4: str | None
    failure_reason: str | None
    processed_at: datetime | None
    created_at: datetime


class PaymentWithOrder(PaymentOut):
    order_id: int
    order_number: str


class OrderSummary(BaseModel):
    id: int
    order_number: str
    status: OrderStatus
    placed_at: datetime
    item_count: int
    grand_total: Money
    currency: str


class OrderDetail(OrderSummary):
    subtotal: Money
    discount_total: Money
    shipping_total: Money
    tax_total: Money
    shipping_address: ShippingAddress
    notes: str | None
    items: list[OrderItemOut]
    payments: list[PaymentOut]
    shipped_at: datetime | None
    delivered_at: datetime | None
    cancelled_at: datetime | None
    cancel_reason: str | None
    can_cancel: bool
    can_return: bool
    return_deadline: datetime | None


class CancelRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=255, examples=["Ordered by mistake"])


# --- Returns -----------------------------------------------------------------------------
class ReturnCreate(BaseModel):
    order_item_id: int = Field(gt=0)
    quantity: int = Field(ge=1, le=1000)
    reason: ReturnReason
    comment: str | None = Field(None, max_length=1000)


class ReturnOut(ORMModel):
    id: int
    return_number: str
    order_id: int
    order_number: str
    order_item_id: int
    product_name: str
    sku: str
    quantity: int
    reason: ReturnReason
    comment: str | None
    status: ReturnStatus
    resolution_note: str | None
    refund_amount: Money | None
    created_at: datetime
    resolved_at: datetime | None
