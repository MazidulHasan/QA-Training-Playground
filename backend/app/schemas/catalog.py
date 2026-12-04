"""Catalogue schemas: categories, products, inventory and reviews."""

from datetime import datetime
from decimal import Decimal
from enum import StrEnum

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.common import Money, ORMModel


class CategoryRef(ORMModel):
    id: int
    name: str
    slug: str
    parent_id: int | None = Field(None, description="Set for sub-categories")


class CategoryNode(BaseModel):
    id: int
    name: str
    slug: str
    description: str | None
    parent_id: int | None
    display_order: int
    is_active: bool
    product_count: int = Field(description="Active products in this category and its sub-categories")
    children: list["CategoryNode"] = Field(default_factory=list)


class ProductSort(StrEnum):
    FEATURED = "featured"
    NEWEST = "newest"
    PRICE_ASC = "price_asc"
    PRICE_DESC = "price_desc"
    NAME_ASC = "name_asc"
    NAME_DESC = "name_desc"
    RATING_DESC = "rating_desc"


class StockStatus(StrEnum):
    IN_STOCK = "in_stock"
    LOW_STOCK = "low_stock"
    OUT_OF_STOCK = "out_of_stock"


class ProductSummary(BaseModel):
    id: int
    sku: str
    name: str
    slug: str
    brand: str | None
    price: Money
    compare_at_price: Money | None
    discount_percent: int | None = Field(description="Rounded saving vs. compare_at_price")
    image_url: str | None
    is_active: bool
    is_featured: bool
    rating_average: float | None
    rating_count: int
    stock_status: StockStatus
    quantity_available: int
    categories: list[CategoryRef]


class ProductDetail(ProductSummary):
    description: str
    max_order_quantity: int = Field(description="Most units one cart line may hold right now")
    created_at: datetime
    updated_at: datetime


class ProductFacets(BaseModel):
    brands: list[str]
    min_price: Money
    max_price: Money


class ReviewAuthor(BaseModel):
    display_name: str = Field(description="First name and last-name initial", examples=["Alex C."])


class ReviewOut(ORMModel):
    id: int
    product_id: int
    rating: int
    title: str
    body: str
    status: str
    is_verified_purchase: bool
    author: ReviewAuthor
    created_at: datetime
    updated_at: datetime


class RatingSummary(BaseModel):
    average: float | None
    count: int
    distribution: dict[int, int] = Field(description="Number of published reviews per star rating 1-5")


class ReviewEligibility(BaseModel):
    eligible: bool
    reason: str | None = Field(
        None, description="NOT_PURCHASED, ALREADY_REVIEWED or REVIEWS_DISABLED when not eligible"
    )
    existing_review_id: int | None = None


class ReviewCreate(BaseModel):
    rating: int = Field(ge=1, le=5, examples=[5])
    title: str = Field(min_length=3, max_length=150, examples=["Great headphones"])
    body: str = Field(
        min_length=10, max_length=2000, examples=["Comfortable and the battery lasts all week."]
    )

    @field_validator("title", "body")
    @classmethod
    def _strip(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Must not be blank")
        return value


class ReviewUpdate(BaseModel):
    rating: int | None = Field(None, ge=1, le=5)
    title: str | None = Field(None, min_length=3, max_length=150)
    body: str | None = Field(None, min_length=10, max_length=2000)


# --- Admin --------------------------------------------------------------------
class ProductWrite(BaseModel):
    """Full product representation for create (POST) and replace (PUT)."""

    sku: str = Field(pattern=r"^[A-Z0-9][A-Z0-9-]{2,31}$", examples=["AUD-100"])
    name: str = Field(min_length=2, max_length=200, examples=["Studio Wireless Earbuds"])
    description: str = Field(min_length=10, max_length=5000)
    brand: str | None = Field(None, max_length=100)
    price: Decimal = Field(ge=0, le=99999.99, max_digits=7, decimal_places=2, examples=[49.99])
    compare_at_price: Decimal | None = Field(None, ge=0, le=99999.99, max_digits=7, decimal_places=2)
    image_url: str | None = Field(None, max_length=500)
    is_active: bool = True
    is_featured: bool = False
    category_ids: list[int] = Field(min_length=1, examples=[[1, 2]])
    quantity_available: int = Field(0, ge=0, le=100000, description="Initial stock (create only)")
    low_stock_threshold: int | None = Field(
        None,
        ge=0,
        le=1000,
        description=(
            "Omit to use `store.low_stock_threshold_default` on create, or keep the current value on replace"
        ),
    )

    @model_validator(mode="after")
    def _compare_price(self) -> "ProductWrite":
        if self.compare_at_price is not None and self.compare_at_price < self.price:
            raise ValueError("compare_at_price must be greater than or equal to price")
        return self


class ProductPatch(BaseModel):
    name: str | None = Field(None, min_length=2, max_length=200)
    description: str | None = Field(None, min_length=10, max_length=5000)
    brand: str | None = Field(None, max_length=100)
    price: Decimal | None = Field(None, ge=0, le=99999.99, max_digits=7, decimal_places=2)
    compare_at_price: Decimal | None = Field(None, ge=0, le=99999.99, max_digits=7, decimal_places=2)
    image_url: str | None = Field(None, max_length=500)
    is_active: bool | None = None
    is_featured: bool | None = None
    category_ids: list[int] | None = Field(None, min_length=1)


class CategoryWrite(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    slug: str | None = Field(None, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$", max_length=120)
    description: str | None = Field(None, max_length=2000)
    parent_id: int | None = None
    display_order: int = Field(0, ge=0, le=1000)
    is_active: bool = True


class CategoryPatch(BaseModel):
    """Partial category update: send only the fields to change."""

    name: str | None = Field(None, min_length=2, max_length=100)
    slug: str | None = Field(None, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$", max_length=120)
    description: str | None = Field(None, max_length=2000)
    parent_id: int | None = None
    display_order: int | None = Field(None, ge=0, le=1000)
    is_active: bool | None = None


class InventoryOut(BaseModel):
    product_id: int
    sku: str
    product_name: str
    is_active: bool
    quantity_available: int
    low_stock_threshold: int
    warehouse_location: str | None
    stock_status: StockStatus
    version: int
    updated_at: datetime


class InventoryUpdate(BaseModel):
    quantity_available: int | None = Field(None, ge=0, le=100000)
    low_stock_threshold: int | None = Field(None, ge=0, le=1000)
    warehouse_location: str | None = Field(None, max_length=50)
    version: int | None = Field(
        None,
        description="Optimistic lock: when given, the update fails with 409 if the row changed meanwhile",
    )


class InventoryAdjust(BaseModel):
    delta: int = Field(ge=-100000, le=100000, description="Units to add (positive) or remove (negative)")
    reason: str = Field(min_length=3, max_length=200, examples=["Stock count correction"])

    @field_validator("delta")
    @classmethod
    def _non_zero(cls, value: int) -> int:
        if value == 0:
            raise ValueError("delta must not be zero")
        return value
