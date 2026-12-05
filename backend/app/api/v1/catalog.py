"""Public catalogue: categories, products and product reviews."""

from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status

from app.api.deps import CurrentUser, DbSession, OptionalUser, require_permissions
from app.core.permissions import Perm
from app.models import User
from app.models.enums import Persona
from app.schemas.catalog import (
    CategoryNode,
    ProductDetail,
    ProductFacets,
    ProductSort,
    ProductSummary,
    RatingSummary,
    ReviewCreate,
    ReviewEligibility,
    ReviewOut,
    ReviewUpdate,
)
from app.schemas.common import Page, error_responses
from app.services import behaviour_service, catalog_service, review_service

router = APIRouter(tags=["Catalog"])
reviews_router = APIRouter(tags=["Reviews"])

ReviewWriter = Annotated[User, Depends(require_permissions(Perm.REVIEWS_WRITE))]
PageQ = Annotated[int, Query(ge=1, description="1-based page number")]


@router.get("/categories", response_model=list[CategoryNode], summary="Category tree with product counts")
def list_categories(db: DbSession) -> list[CategoryNode]:
    return catalog_service.category_tree(db)


@router.get(
    "/categories/{slug}",
    response_model=CategoryNode,
    summary="One category by slug",
    responses=error_responses(404),
)
def get_category(slug: str, db: DbSession) -> CategoryNode:
    return catalog_service.get_category_by_slug(db, slug)


@router.get(
    "/products",
    response_model=Page[ProductSummary],
    summary="Search, filter, sort and paginate products",
    responses=error_responses(404, 422),
)
def list_products(
    db: DbSession,
    user: OptionalUser,
    q: Annotated[
        str | None, Query(max_length=100, description="Matches name, brand, SKU or description")
    ] = None,
    category: Annotated[str | None, Query(description="Category slug; includes sub-categories")] = None,
    brand: Annotated[list[str] | None, Query(description="Repeat to filter by several brands")] = None,
    min_price: Annotated[Decimal | None, Query(ge=0)] = None,
    max_price: Annotated[Decimal | None, Query(ge=0)] = None,
    in_stock: Annotated[bool | None, Query(description="Only products with stock > 0")] = None,
    min_rating: Annotated[int | None, Query(ge=1, le=5)] = None,
    featured: bool | None = None,
    sort: ProductSort = ProductSort.FEATURED,
    page: PageQ = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 12,
) -> dict:
    """Only active products are listed. Results are ordered deterministically
    (ties are broken by product id), so the same query always returns the same page.

    `min_price` greater than `max_price` returns **422 INVALID_PRICE_RANGE**; an unknown
    `category` returns **404 CATEGORY_NOT_FOUND**.
    """
    behaviour_service.persona_delay(user, "slow_product_list")
    if sort != ProductSort.FEATURED and behaviour_service.persona_active(
        user, Persona.PROBLEM, "sort_ignored"
    ):
        sort = ProductSort.FEATURED
    return catalog_service.list_products(
        db,
        page,
        page_size,
        q=q,
        category=category,
        brands=brand,
        min_price=min_price,
        max_price=max_price,
        in_stock=in_stock,
        min_rating=min_rating,
        featured=featured,
        sort=sort,
    )


@router.get("/products/facets", response_model=ProductFacets, summary="Brands and price range for filters")
def product_facets(db: DbSession) -> ProductFacets:
    return catalog_service.facets(db)


@router.get(
    "/products/{product_id}",
    response_model=ProductDetail,
    summary="Product details",
    responses=error_responses(404),
)
def get_product(product_id: int, db: DbSession, user: OptionalUser) -> ProductDetail:
    """Inactive products return **404 PRODUCT_NOT_FOUND**."""
    behaviour_service.persona_delay(user, "slow_product_detail")
    return catalog_service.get_product(db, product_id)


@reviews_router.get(
    "/products/{product_id}/reviews",
    response_model=Page[ReviewOut],
    summary="Published reviews of a product",
    responses=error_responses(404),
)
def list_reviews(
    product_id: int,
    db: DbSession,
    sort: Literal["newest", "oldest", "highest", "lowest"] = "newest",
    page: PageQ = 1,
    page_size: Annotated[int, Query(ge=1, le=50)] = 10,
) -> dict:
    return review_service.list_for_product(db, product_id, page, page_size, sort)


@reviews_router.get(
    "/products/{product_id}/rating",
    response_model=RatingSummary,
    summary="Average rating and star distribution",
    responses=error_responses(404),
)
def rating(product_id: int, db: DbSession) -> RatingSummary:
    return review_service.rating_summary(db, product_id)


@reviews_router.get(
    "/products/{product_id}/reviews/eligibility",
    response_model=ReviewEligibility,
    summary="Can the current user review this product?",
    responses=error_responses(401, 404),
)
def review_eligibility(product_id: int, db: DbSession, user: CurrentUser) -> ReviewEligibility:
    return review_service.eligibility(db, user, product_id)


@reviews_router.post(
    "/products/{product_id}/reviews",
    response_model=ReviewOut,
    status_code=status.HTTP_201_CREATED,
    summary="Review a purchased product",
    responses=error_responses(401, 403, 404, 409, 422),
)
def create_review(product_id: int, payload: ReviewCreate, db: DbSession, user: ReviewWriter) -> ReviewOut:
    """Allowed only after the product was **delivered** to you, and only once per product.

    * **403 NOT_PURCHASED**: you have not received this product.
    * **409 ALREADY_REVIEWED**: you already reviewed it (edit it instead).
    * **403 REVIEWS_DISABLED**: the `features.reviews_enabled` flag is off.
    """
    return review_service.create(db, user, product_id, payload)


@reviews_router.patch(
    "/reviews/{review_id}",
    response_model=ReviewOut,
    summary="Edit your review",
    responses=error_responses(401, 403, 404, 422),
)
def update_review(review_id: int, payload: ReviewUpdate, db: DbSession, user: ReviewWriter) -> ReviewOut:
    return review_service.update_own(db, user, review_id, payload)


@reviews_router.delete(
    "/reviews/{review_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete your review",
    responses=error_responses(401, 404),
)
def delete_review(review_id: int, db: DbSession, user: ReviewWriter) -> Response:
    review_service.delete_own(db, user, review_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
