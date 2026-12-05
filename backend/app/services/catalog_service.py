"""Product and category queries and the representations returned by the API."""

from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.core.errors import AppError, NotFoundError
from app.db.pagination import paginate
from app.models import Category, Inventory, Product, Review, product_categories
from app.models.enums import ReviewStatus
from app.schemas.catalog import (
    CategoryNode,
    CategoryRef,
    ProductDetail,
    ProductFacets,
    ProductSort,
    ProductSummary,
    StockStatus,
)
from app.services import behaviour_service
from app.services.settings_service import get_setting


def rating_subquery():
    return (
        select(
            Review.product_id.label("product_id"),
            func.avg(Review.rating).label("avg"),
            func.count(Review.id).label("count"),
        )
        .where(Review.status == ReviewStatus.PUBLISHED)
        .group_by(Review.product_id)
        .subquery()
    )


def stock_status(quantity: int, threshold: int) -> StockStatus:
    if quantity <= 0:
        return StockStatus.OUT_OF_STOCK
    if quantity <= threshold:
        return StockStatus.LOW_STOCK
    return StockStatus.IN_STOCK


def _discount(price: Decimal, compare_at: Decimal | None) -> int | None:
    if not compare_at or compare_at <= price or compare_at == 0:
        return None
    return int(((compare_at - price) / compare_at * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def to_summary(product: Product, avg: Any, count: int | None) -> dict[str, Any]:
    inv = product.inventory
    quantity = inv.quantity_available if inv else 0
    threshold = inv.low_stock_threshold if inv else 0
    return {
        "id": product.id,
        "sku": product.sku,
        "name": product.name,
        "slug": product.slug,
        "brand": product.brand,
        "price": product.price,
        "compare_at_price": product.compare_at_price,
        "discount_percent": _discount(product.price, product.compare_at_price),
        "image_url": product.image_url,
        "is_active": product.is_active,
        "is_featured": product.is_featured,
        "rating_average": round(float(avg), 2) if avg is not None else None,
        "rating_count": count or 0,
        "stock_status": stock_status(quantity, threshold),
        "quantity_available": quantity,
        "categories": [CategoryRef.model_validate(c) for c in product.categories],
    }


def _category_ids_with_children(db: Session, slug: str) -> list[int]:
    category = db.scalar(select(Category).where(Category.slug == slug))
    if category is None:
        raise NotFoundError(f"Category '{slug}' does not exist.", code="CATEGORY_NOT_FOUND")
    children = db.scalars(select(Category.id).where(Category.parent_id == category.id)).all()
    return [category.id, *children]


def product_query(
    db: Session,
    *,
    q: str | None = None,
    category: str | None = None,
    brands: list[str] | None = None,
    min_price: Decimal | None = None,
    max_price: Decimal | None = None,
    in_stock: bool | None = None,
    min_rating: int | None = None,
    featured: bool | None = None,
    include_inactive: bool = False,
    sort: ProductSort = ProductSort.FEATURED,
    storefront: bool = False,
) -> Select:
    if min_price is not None and max_price is not None and min_price > max_price:
        raise AppError(
            "min_price must not be greater than max_price.",
            code="INVALID_PRICE_RANGE",
            status_code=422,
            details=[{"field": "min_price", "message": "Must be less than or equal to max_price"}],
        )
    ratings = rating_subquery()
    stmt = (
        select(Product, ratings.c.avg, ratings.c.count)
        .join(Inventory, Inventory.product_id == Product.id)
        .outerjoin(ratings, ratings.c.product_id == Product.id)
        .options(selectinload(Product.categories), selectinload(Product.inventory))
    )
    if not include_inactive:
        stmt = stmt.where(Product.is_active.is_(True))
    if q:
        pattern = f"%{q.strip()}%"
        columns = (Product.name, Product.brand, Product.sku, Product.description)
        if storefront and behaviour_service.defect_active("search_case_sensitive"):
            stmt = stmt.where(or_(*(column.like(pattern) for column in columns)))
        else:
            stmt = stmt.where(or_(*(column.ilike(pattern) for column in columns)))
    if category:
        ids = _category_ids_with_children(db, category)
        stmt = stmt.where(
            Product.id.in_(
                select(product_categories.c.product_id).where(product_categories.c.category_id.in_(ids))
            )
        )
    if brands:
        stmt = stmt.where(func.lower(Product.brand).in_([b.lower() for b in brands]))
    if min_price is not None:
        stmt = stmt.where(Product.price >= min_price)
    if max_price is not None:
        stmt = stmt.where(Product.price <= max_price)
    if in_stock:
        stmt = stmt.where(Inventory.quantity_available > 0)
    if min_rating:
        stmt = stmt.where(ratings.c.avg >= min_rating)
    if featured is not None:
        stmt = stmt.where(Product.is_featured.is_(featured))

    if (
        storefront
        and sort in (ProductSort.PRICE_ASC, ProductSort.PRICE_DESC)
        and behaviour_service.defect_active("price_sort_reversed")
    ):
        sort = ProductSort.PRICE_DESC if sort == ProductSort.PRICE_ASC else ProductSort.PRICE_ASC
    # Every ordering ends with Product.id so pagination is deterministic.
    order = {
        ProductSort.FEATURED: [Product.is_featured.desc(), Product.id.asc()],
        ProductSort.NEWEST: [Product.created_at.desc(), Product.id.desc()],
        ProductSort.PRICE_ASC: [Product.price.asc(), Product.id.asc()],
        ProductSort.PRICE_DESC: [Product.price.desc(), Product.id.asc()],
        ProductSort.NAME_ASC: [func.lower(Product.name).asc(), Product.id.asc()],
        ProductSort.NAME_DESC: [func.lower(Product.name).desc(), Product.id.asc()],
        ProductSort.RATING_DESC: [
            func.coalesce(ratings.c.avg, 0).desc(),
            func.coalesce(ratings.c.count, 0).desc(),
            Product.id.asc(),
        ],
    }[sort]
    return stmt.order_by(*order)


def list_products(db: Session, page: int, page_size: int, **filters: Any) -> dict[str, Any]:
    shift = -1 if page > 1 and behaviour_service.defect_active("pagination_overlap") else 0
    stmt = product_query(db, storefront=True, **filters)
    result = paginate(db, stmt, page, page_size, scalars=False, offset_shift=shift)
    result["items"] = [ProductSummary(**to_summary(p, avg, count)) for p, avg, count in result["items"]]
    return result


def get_product(db: Session, product_id: int, *, include_inactive: bool = False) -> ProductDetail:
    ratings = rating_subquery()
    row = db.execute(
        select(Product, ratings.c.avg, ratings.c.count)
        .outerjoin(ratings, ratings.c.product_id == Product.id)
        .where(Product.id == product_id)
        .options(selectinload(Product.categories), selectinload(Product.inventory))
    ).first()
    if row is None or (not row[0].is_active and not include_inactive):
        raise NotFoundError("Product not found.", code="PRODUCT_NOT_FOUND")
    product, avg, count = row
    summary = to_summary(product, avg, count)
    max_per_item = int(get_setting(db, "store.max_quantity_per_item"))
    return ProductDetail(
        **summary,
        description=product.description,
        max_order_quantity=max(0, min(summary["quantity_available"], max_per_item)),
        created_at=product.created_at,
        updated_at=product.updated_at,
    )


def facets(db: Session) -> ProductFacets:
    brands = db.scalars(
        select(Product.brand)
        .where(Product.is_active.is_(True), Product.brand.is_not(None))
        .distinct()
        .order_by(Product.brand)
    ).all()
    low, high = db.execute(
        select(func.min(Product.price), func.max(Product.price)).where(Product.is_active.is_(True))
    ).one()
    return ProductFacets(brands=list(brands), min_price=low or Decimal("0"), max_price=high or Decimal("0"))


def category_tree(db: Session, *, include_inactive: bool = False) -> list[CategoryNode]:
    stmt = select(Category).order_by(Category.display_order, Category.id)
    if not include_inactive:
        stmt = stmt.where(Category.is_active.is_(True))
    categories = db.scalars(stmt).all()
    # Distinct active products per category, including those of direct children.
    links = db.execute(
        select(product_categories.c.category_id, product_categories.c.product_id)
        .join(Product, Product.id == product_categories.c.product_id)
        .where(Product.is_active.is_(True))
    ).all()
    products_by_category: dict[int, set[int]] = {}
    for category_id, product_id in links:
        products_by_category.setdefault(category_id, set()).add(product_id)

    nodes = {
        c.id: CategoryNode(
            id=c.id,
            name=c.name,
            slug=c.slug,
            description=c.description,
            parent_id=c.parent_id,
            display_order=c.display_order,
            is_active=c.is_active,
            product_count=0,
        )
        for c in categories
    }
    roots: list[CategoryNode] = []
    for node in nodes.values():
        parent = nodes.get(node.parent_id) if node.parent_id else None
        (parent.children if parent else roots).append(node)
    for node in nodes.values():
        ids = set(products_by_category.get(node.id, set()))
        for child in node.children:
            ids |= products_by_category.get(child.id, set())
        node.product_count = len(ids)
    return roots


def get_category_by_slug(db: Session, slug: str) -> CategoryNode:
    for root in category_tree(db):
        for node in [root, *root.children]:
            if node.slug == slug:
                return node
    raise NotFoundError(f"Category '{slug}' does not exist.", code="CATEGORY_NOT_FOUND")
