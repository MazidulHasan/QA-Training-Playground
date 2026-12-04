"""Back-office operations: users, products, categories, inventory, dashboard and audit logs."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.errors import AppError, ConflictError, NotFoundError
from app.core.security import hash_password
from app.core.text import slugify
from app.db.pagination import paginate
from app.models import (
    AuditLog,
    Category,
    Inventory,
    Order,
    OrderItem,
    Product,
    RefreshToken,
    ReturnRequest,
    Review,
    Role,
    User,
    UserCredential,
    product_categories,
)
from app.models.enums import OrderStatus, ReturnStatus, ReviewStatus, RoleName
from app.schemas.admin import AdminProductOut, AdminUserCreate, AdminUserUpdate, AuditLogOut, DashboardStats
from app.schemas.catalog import (
    CategoryPatch,
    CategoryWrite,
    InventoryAdjust,
    InventoryOut,
    InventoryUpdate,
    ProductPatch,
    ProductWrite,
)
from app.services import audit_service, catalog_service, order_service
from app.services.settings_service import get_setting

# Orders that count as revenue (money was or will be collected).
REVENUE_STATUSES = (
    OrderStatus.PENDING,
    OrderStatus.CONFIRMED,
    OrderStatus.PROCESSING,
    OrderStatus.SHIPPED,
    OrderStatus.DELIVERED,
)


# --- Users --------------------------------------------------------------------------------
def _user_out(user: User, order_count: int = 0) -> dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "first_name": user.first_name,
        "last_name": user.last_name,
        "full_name": user.full_name,
        "phone": user.phone,
        "persona": user.persona,
        "roles": user.role_names,
        "is_active": user.is_active,
        "is_locked": user.is_locked,
        "locked_reason": user.locked_reason,
        "last_login_at": user.last_login_at,
        "created_at": user.created_at,
        "order_count": order_count,
    }


def _order_counts(db: Session, user_ids: list[int]) -> dict[int, int]:
    if not user_ids:
        return {}
    rows = db.execute(
        select(Order.user_id, func.count()).where(Order.user_id.in_(user_ids)).group_by(Order.user_id)
    )
    return dict(rows.all())


def list_users(
    db: Session, page: int, page_size: int, q: str | None, role: str | None, status: str | None
) -> dict[str, Any]:
    stmt = select(User)
    if q:
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                User.username.ilike(pattern),
                User.email.ilike(pattern),
                User.first_name.ilike(pattern),
                User.last_name.ilike(pattern),
            )
        )
    if role:
        stmt = stmt.where(User.roles.any(Role.name == role))
    if status == "active":
        stmt = stmt.where(User.is_active.is_(True), User.is_locked.is_(False))
    elif status == "locked":
        stmt = stmt.where(User.is_locked.is_(True))
    elif status == "inactive":
        stmt = stmt.where(User.is_active.is_(False))
    result = paginate(db, stmt.order_by(User.id), page, page_size)
    counts = _order_counts(db, [u.id for u in result["items"]])
    result["items"] = [_user_out(u, counts.get(u.id, 0)) for u in result["items"]]
    return result


def get_user(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise NotFoundError("User not found.", code="USER_NOT_FOUND")
    return user


def user_detail(db: Session, user: User) -> dict[str, Any]:
    return _user_out(user, _order_counts(db, [user.id]).get(user.id, 0))


def _roles(db: Session, names: list[str]) -> list[Role]:
    roles = db.scalars(select(Role).where(Role.name.in_(names))).all()
    unknown = sorted(set(names) - {r.name for r in roles})
    if unknown:
        raise AppError(
            "Unknown role(s).",
            code="UNKNOWN_ROLE",
            status_code=422,
            details=[{"field": "roles", "message": f"Unknown role: {name}"} for name in unknown],
        )
    return list(roles)


def _ensure_unique(
    db: Session, username: str | None, email: str | None, exclude_id: int | None = None
) -> None:
    conflicts = []
    if username and db.scalar(select(User.id).where(User.username == username, User.id != (exclude_id or 0))):
        conflicts.append({"field": "username", "message": "This username is already taken."})
    if email and db.scalar(select(User.id).where(User.email == email, User.id != (exclude_id or 0))):
        conflicts.append({"field": "email", "message": "An account with this e-mail already exists."})
    if conflicts:
        raise ConflictError(
            "A user with these details already exists.", code="USER_ALREADY_EXISTS", details=conflicts
        )


def create_user(db: Session, admin: User, data: AdminUserCreate) -> dict[str, Any]:
    email = data.email.lower()
    _ensure_unique(db, data.username, email)
    user = User(
        username=data.username,
        email=email,
        first_name=data.first_name.strip(),
        last_name=data.last_name.strip(),
        phone=data.phone,
        roles=_roles(db, data.roles),
    )
    user.credential = UserCredential(password_hash=hash_password(data.password))
    db.add(user)
    db.flush()
    audit_service.record(
        db,
        "admin.user_created",
        actor=admin,
        entity_type="user",
        entity_id=user.id,
        details={"username": user.username, "roles": data.roles},
    )
    db.commit()
    return user_detail(db, user)


def update_user(db: Session, admin: User, user_id: int, data: AdminUserUpdate) -> dict[str, Any]:
    user = get_user(db, user_id)
    changes = data.model_dump(exclude_unset=True)
    if user.id == admin.id and ({"roles", "is_active", "is_locked"} & changes.keys()):
        raise ConflictError(
            "You cannot change your own roles, activation or lock status.", code="CANNOT_MODIFY_SELF"
        )
    if "email" in changes and changes["email"]:
        changes["email"] = changes["email"].lower()
        _ensure_unique(db, None, changes["email"], exclude_id=user.id)
    if "roles" in changes:
        user.roles = _roles(db, changes.pop("roles"))
    for field in ("first_name", "last_name", "email"):
        if field in changes and changes[field] is None:
            changes.pop(field)
    if changes.get("is_locked") is False:
        changes.setdefault("locked_reason", None)
    if changes.get("is_locked") and not changes.get("locked_reason") and not user.locked_reason:
        changes["locked_reason"] = "Locked by an administrator."
    for field, value in changes.items():
        setattr(user, field, value)
    if user.is_locked or not user.is_active:  # end existing sessions immediately
        db.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=datetime.now(UTC))
        )
    audit_service.record(
        db,
        "admin.user_updated",
        actor=admin,
        entity_type="user",
        entity_id=user.id,
        details={"fields": sorted(data.model_dump(exclude_unset=True))},
    )
    db.commit()
    db.refresh(user)
    return user_detail(db, user)


def delete_user(db: Session, admin: User, user_id: int) -> None:
    user = get_user(db, user_id)
    if user.id == admin.id:
        raise ConflictError("You cannot delete your own account.", code="CANNOT_MODIFY_SELF")
    if db.scalar(select(Order.id).where(Order.user_id == user.id).limit(1)):
        raise ConflictError(
            "Users with orders cannot be deleted. Deactivate the account instead.", code="USER_HAS_ORDERS"
        )
    username = user.username
    db.delete(user)
    audit_service.record(
        db,
        "admin.user_deleted",
        actor=admin,
        entity_type="user",
        entity_id=user_id,
        details={"username": username},
    )
    db.commit()


def list_roles(db: Session) -> list[dict[str, Any]]:
    roles = db.scalars(select(Role).order_by(Role.id)).all()
    return [
        {
            "id": r.id,
            "name": r.name,
            "description": r.description,
            "permissions": [p.code for p in r.permissions],
        }
        for r in roles
    ]


# --- Products -----------------------------------------------------------------------------
def _admin_product(product: Product, avg: Any = None, count: int | None = None) -> AdminProductOut:
    inv = product.inventory
    quantity = inv.quantity_available if inv else 0
    threshold = inv.low_stock_threshold if inv else 0
    return AdminProductOut(
        id=product.id,
        sku=product.sku,
        name=product.name,
        slug=product.slug,
        description=product.description,
        brand=product.brand,
        price=product.price,
        compare_at_price=product.compare_at_price,
        image_url=product.image_url,
        is_active=product.is_active,
        is_featured=product.is_featured,
        category_ids=[c.id for c in product.categories],
        category_names=[c.name for c in product.categories],
        quantity_available=quantity,
        low_stock_threshold=threshold,
        stock_status=catalog_service.stock_status(quantity, threshold),
        rating_average=round(float(avg), 2) if avg is not None else None,
        rating_count=count or 0,
        created_at=product.created_at,
        updated_at=product.updated_at,
    )


def list_products(db: Session, page: int, page_size: int, **filters: Any) -> dict[str, Any]:
    stmt = catalog_service.product_query(db, include_inactive=True, **filters)
    result = paginate(db, stmt, page, page_size, scalars=False)
    result["items"] = [_admin_product(p, avg, count) for p, avg, count in result["items"]]
    return result


def _load_product(db: Session, product_id: int) -> Product:
    product = db.scalar(
        select(Product)
        .where(Product.id == product_id)
        .options(selectinload(Product.categories), selectinload(Product.inventory))
    )
    if product is None:
        raise NotFoundError("Product not found.", code="PRODUCT_NOT_FOUND")
    return product


def get_product(db: Session, product_id: int) -> AdminProductOut:
    product = _load_product(db, product_id)
    summary = catalog_service.get_product(db, product_id, include_inactive=True)
    return _admin_product(product, summary.rating_average, summary.rating_count)


def _categories(db: Session, ids: list[int]) -> list[Category]:
    categories = db.scalars(select(Category).where(Category.id.in_(ids))).all()
    missing = sorted(set(ids) - {c.id for c in categories})
    if missing:
        raise AppError(
            "Unknown category id(s).",
            code="CATEGORY_NOT_FOUND",
            status_code=422,
            details=[{"field": "category_ids", "message": f"Category {i} does not exist"} for i in missing],
        )
    return list(categories)


def _unique_slug(db: Session, base: str, exclude_id: int | None = None) -> str:
    slug, n = base, 2
    while db.scalar(select(Product.id).where(Product.slug == slug, Product.id != (exclude_id or 0))):
        slug, n = f"{base}-{n}", n + 1
    return slug


def create_product(db: Session, admin: User, data: ProductWrite) -> AdminProductOut:
    if db.scalar(select(Product.id).where(Product.sku == data.sku)):
        raise ConflictError(
            "A product with this SKU already exists.",
            code="SKU_ALREADY_EXISTS",
            details=[{"field": "sku", "message": "SKU must be unique"}],
        )
    product = Product(
        sku=data.sku,
        name=data.name.strip(),
        description=data.description.strip(),
        brand=data.brand,
        price=data.price,
        compare_at_price=data.compare_at_price,
        image_url=data.image_url,
        is_active=data.is_active,
        is_featured=data.is_featured,
        categories=_categories(db, data.category_ids),
        slug=_unique_slug(db, f"{slugify(data.name)[:200]}-{data.sku.lower()}"),
    )
    threshold = data.low_stock_threshold
    if threshold is None:
        threshold = int(get_setting(db, "store.low_stock_threshold_default"))
    product.inventory = Inventory(quantity_available=data.quantity_available, low_stock_threshold=threshold)
    db.add(product)
    db.flush()
    audit_service.record(
        db,
        "admin.product_created",
        actor=admin,
        entity_type="product",
        entity_id=product.id,
        details={"sku": product.sku, "price": str(product.price)},
    )
    db.commit()
    return get_product(db, product.id)


def _apply_product_changes(db: Session, product: Product, changes: dict[str, Any]) -> None:
    if "category_ids" in changes:
        product.categories = _categories(db, changes.pop("category_ids"))
    price = changes.get("price", product.price)
    compare = changes.get("compare_at_price", product.compare_at_price)
    if compare is not None and price is not None and compare < price:
        raise AppError(
            "compare_at_price must be greater than or equal to price.",
            code="VALIDATION_ERROR",
            status_code=422,
            details=[{"field": "compare_at_price", "message": "Must be >= price"}],
        )
    for field in ("name", "description", "price"):
        if field in changes and changes[field] is None:
            raise AppError(
                f"{field} cannot be null.",
                code="VALIDATION_ERROR",
                status_code=422,
                details=[{"field": field, "message": "Field cannot be null"}],
            )
    for field, value in changes.items():
        setattr(product, field, value.strip() if isinstance(value, str) and field != "image_url" else value)


def replace_product(db: Session, admin: User, product_id: int, data: ProductWrite) -> AdminProductOut:
    product = _load_product(db, product_id)
    if data.sku != product.sku:
        raise ConflictError(
            "The SKU of an existing product cannot be changed.",
            code="SKU_IMMUTABLE",
            details=[{"field": "sku", "message": f"Expected {product.sku}"}],
        )
    old_price = product.price
    changes = data.model_dump(exclude={"sku", "quantity_available", "low_stock_threshold"})
    _apply_product_changes(db, product, changes)
    if product.inventory and data.low_stock_threshold is not None:
        product.inventory.low_stock_threshold = data.low_stock_threshold
    audit_service.record(
        db,
        "admin.product_updated",
        actor=admin,
        entity_type="product",
        entity_id=product.id,
        details={"method": "PUT", "old_price": str(old_price), "new_price": str(product.price)},
    )
    db.commit()
    return get_product(db, product.id)


def patch_product(db: Session, admin: User, product_id: int, data: ProductPatch) -> AdminProductOut:
    product = _load_product(db, product_id)
    old_price = product.price
    changes = data.model_dump(exclude_unset=True)
    fields = sorted(changes)
    _apply_product_changes(db, product, changes)
    audit_service.record(
        db,
        "admin.product_updated",
        actor=admin,
        entity_type="product",
        entity_id=product.id,
        details={
            "method": "PATCH",
            "fields": fields,
            "old_price": str(old_price),
            "new_price": str(product.price),
        },
    )
    db.commit()
    return get_product(db, product.id)


def delete_product(db: Session, admin: User, product_id: int) -> None:
    product = _load_product(db, product_id)
    if order_service.products_in_orders(db, product.id):
        raise ConflictError(
            "This product appears in orders and cannot be deleted. Deactivate it instead.",
            code="PRODUCT_HAS_ORDERS",
        )
    sku = product.sku
    db.delete(product)
    audit_service.record(
        db,
        "admin.product_deleted",
        actor=admin,
        entity_type="product",
        entity_id=product_id,
        details={"sku": sku},
    )
    db.commit()


# --- Categories ---------------------------------------------------------------------------
def _get_category(db: Session, category_id: int) -> Category:
    category = db.get(Category, category_id)
    if category is None:
        raise NotFoundError("Category not found.", code="CATEGORY_NOT_FOUND")
    return category


def _validate_category(db: Session, data: CategoryWrite, slug: str, exclude_id: int | None = None) -> None:
    conflicts = []
    if db.scalar(
        select(Category.id).where(
            func.lower(Category.name) == data.name.strip().lower(), Category.id != (exclude_id or 0)
        )
    ):
        conflicts.append({"field": "name", "message": "A category with this name already exists."})
    if db.scalar(select(Category.id).where(Category.slug == slug, Category.id != (exclude_id or 0))):
        conflicts.append({"field": "slug", "message": "A category with this slug already exists."})
    if conflicts:
        raise ConflictError("Category already exists.", code="CATEGORY_ALREADY_EXISTS", details=conflicts)
    if data.parent_id is not None:
        parent = _get_category(db, data.parent_id)
        if exclude_id is not None and parent.id == exclude_id:
            raise AppError("A category cannot be its own parent.", code="INVALID_PARENT", status_code=422)
        if parent.parent_id is not None:
            raise AppError(
                "Categories can only be nested one level deep.", code="INVALID_PARENT", status_code=422
            )


def create_category(db: Session, admin: User, data: CategoryWrite) -> Category:
    slug = data.slug or slugify(data.name)
    _validate_category(db, data, slug)
    category = Category(
        name=data.name.strip(),
        slug=slug,
        description=data.description,
        parent_id=data.parent_id,
        display_order=data.display_order,
        is_active=data.is_active,
    )
    db.add(category)
    db.flush()
    audit_service.record(
        db,
        "admin.category_created",
        actor=admin,
        entity_type="category",
        entity_id=category.id,
        details={"slug": slug},
    )
    db.commit()
    return category


def update_category(db: Session, admin: User, category_id: int, data: CategoryWrite) -> Category:
    category = _get_category(db, category_id)
    slug = data.slug or category.slug
    _validate_category(db, data, slug, exclude_id=category.id)
    if data.parent_id is not None and db.scalar(select(Category.id).where(Category.parent_id == category.id)):
        raise AppError(
            "A category with sub-categories cannot become a sub-category.",
            code="INVALID_PARENT",
            status_code=422,
        )
    for field, value in {
        "name": data.name.strip(),
        "slug": slug,
        "description": data.description,
        "parent_id": data.parent_id,
        "display_order": data.display_order,
        "is_active": data.is_active,
    }.items():
        setattr(category, field, value)
    audit_service.record(
        db, "admin.category_updated", actor=admin, entity_type="category", entity_id=category.id
    )
    db.commit()
    return category


def delete_category(db: Session, admin: User, category_id: int) -> None:
    category = _get_category(db, category_id)
    in_use = db.scalar(
        select(func.count())
        .select_from(product_categories)
        .where(product_categories.c.category_id == category.id)
    )
    if in_use:
        raise ConflictError(
            f"{in_use} product(s) use this category. Move them first.", code="CATEGORY_IN_USE"
        )
    if db.scalar(select(Category.id).where(Category.parent_id == category.id).limit(1)):
        raise ConflictError("Delete or move the sub-categories first.", code="CATEGORY_HAS_CHILDREN")
    db.delete(category)
    audit_service.record(
        db,
        "admin.category_deleted",
        actor=admin,
        entity_type="category",
        entity_id=category_id,
        details={"slug": category.slug},
    )
    db.commit()


# --- Inventory ----------------------------------------------------------------------------
def _inventory_out(inv: Inventory) -> InventoryOut:
    return InventoryOut(
        product_id=inv.product_id,
        sku=inv.product.sku,
        product_name=inv.product.name,
        is_active=inv.product.is_active,
        quantity_available=inv.quantity_available,
        low_stock_threshold=inv.low_stock_threshold,
        warehouse_location=inv.warehouse_location,
        stock_status=catalog_service.stock_status(inv.quantity_available, inv.low_stock_threshold),
        version=inv.version,
        updated_at=inv.updated_at,
    )


def get_inventory(db: Session, product_id: int) -> InventoryOut:
    inv = db.scalar(
        select(Inventory).options(joinedload(Inventory.product)).where(Inventory.product_id == product_id)
    )
    if inv is None:
        raise NotFoundError("Product not found.", code="PRODUCT_NOT_FOUND")
    return _inventory_out(inv)


def get_category(db: Session, category_id: int) -> Category:
    return _get_category(db, category_id)


def patch_category(db: Session, admin: User, category_id: int, data: CategoryPatch) -> Category:
    """Partial update: unspecified fields keep their current values."""
    category = _get_category(db, category_id)
    current = {
        "name": category.name,
        "slug": category.slug,
        "description": category.description,
        "parent_id": category.parent_id,
        "display_order": category.display_order,
        "is_active": category.is_active,
    }
    merged = CategoryWrite(**{**current, **data.model_dump(exclude_unset=True)})
    return update_category(db, admin, category_id, merged)


def list_inventory(
    db: Session, page: int, page_size: int, stock_status: str | None, q: str | None
) -> dict[str, Any]:
    stmt = (
        select(Inventory)
        .join(Product, Product.id == Inventory.product_id)
        .options(joinedload(Inventory.product))
    )
    if stock_status == "out_of_stock":
        stmt = stmt.where(Inventory.quantity_available <= 0)
    elif stock_status == "low_stock":
        stmt = stmt.where(
            Inventory.quantity_available > 0, Inventory.quantity_available <= Inventory.low_stock_threshold
        )
    elif stock_status == "in_stock":
        stmt = stmt.where(Inventory.quantity_available > Inventory.low_stock_threshold)
    if q:
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(or_(Product.name.ilike(pattern), Product.sku.ilike(pattern)))
    result = paginate(db, stmt.order_by(Inventory.quantity_available.asc(), Product.id), page, page_size)
    result["items"] = [_inventory_out(i) for i in result["items"]]
    return result


def _lock_inventory_row(db: Session, product_id: int) -> Inventory:
    inv = db.scalar(
        select(Inventory)
        .where(Inventory.product_id == product_id)
        .options(joinedload(Inventory.product))
        .with_for_update(of=Inventory)
        .execution_options(populate_existing=True)
    )
    if inv is None:
        raise NotFoundError("Inventory record not found.", code="PRODUCT_NOT_FOUND")
    return inv


def update_inventory(db: Session, admin: User, product_id: int, data: InventoryUpdate) -> InventoryOut:
    inv = _lock_inventory_row(db, product_id)
    if data.version is not None and data.version != inv.version:
        raise ConflictError(
            "The stock level was changed by someone else. Reload and try again.",
            code="VERSION_CONFLICT",
            details=[{"field": "version", "message": f"Current version is {inv.version}"}],
        )
    before = inv.quantity_available
    for field, value in data.model_dump(exclude_unset=True, exclude={"version"}).items():
        if value is not None or field == "warehouse_location":
            setattr(inv, field, value)
    inv.version += 1
    audit_service.record(
        db,
        "admin.inventory_updated",
        actor=admin,
        entity_type="product",
        entity_id=product_id,
        details={"before": before, "after": inv.quantity_available},
    )
    db.commit()
    return _inventory_out(inv)


def adjust_inventory(db: Session, admin: User, product_id: int, data: InventoryAdjust) -> InventoryOut:
    inv = _lock_inventory_row(db, product_id)
    after = inv.quantity_available + data.delta
    if after < 0:
        raise ConflictError(
            f"Cannot remove {-data.delta} units: only {inv.quantity_available} in stock.",
            code="INSUFFICIENT_STOCK",
        )
    before = inv.quantity_available
    inv.quantity_available = after
    inv.version += 1
    audit_service.record(
        db,
        "admin.inventory_adjusted",
        actor=admin,
        entity_type="product",
        entity_id=product_id,
        details={"before": before, "after": after, "delta": data.delta, "reason": data.reason},
    )
    db.commit()
    return _inventory_out(inv)


# --- Dashboard ----------------------------------------------------------------------------
def dashboard(db: Session) -> DashboardStats:
    now = datetime.now(UTC)
    month_ago = now - timedelta(days=30)
    revenue_filter = Order.status.in_(REVENUE_STATUSES)

    total_revenue, revenue_orders = db.execute(
        select(func.coalesce(func.sum(Order.grand_total), 0), func.count()).where(revenue_filter)
    ).one()
    customers = select(User.id).where(User.roles.any(Role.name == RoleName.CUSTOMER))

    by_status = dict(db.execute(select(Order.status, func.count()).group_by(Order.status)).all())
    month = func.to_char(func.date_trunc("month", Order.placed_at), "YYYY-MM")
    sales = db.execute(
        select(month.label("period"), func.sum(Order.grand_total), func.count())
        .where(revenue_filter, Order.placed_at >= now - timedelta(days=366))
        .group_by("period")
        .order_by("period")
    ).all()
    top = db.execute(
        select(
            OrderItem.product_id,
            OrderItem.sku,
            Product.name,
            func.sum(OrderItem.quantity),
            func.sum(OrderItem.line_total),
        )
        .join(Order, Order.id == OrderItem.order_id)
        .join(Product, Product.id == OrderItem.product_id)
        .where(revenue_filter)
        .group_by(OrderItem.product_id, OrderItem.sku, Product.name)
        .order_by(func.sum(OrderItem.line_total).desc(), OrderItem.product_id)
        .limit(5)
    ).all()
    recent = order_service.admin_list(db, 1, 5)["items"]
    inventory = db.execute(
        select(
            func.count().filter(Inventory.quantity_available <= 0),
            func.count().filter(
                Inventory.quantity_available > 0,
                Inventory.quantity_available <= Inventory.low_stock_threshold,
            ),
        )
        .join(Product, Product.id == Inventory.product_id)
        .where(Product.is_active.is_(True))
    ).one()

    return DashboardStats(
        total_revenue=Decimal(total_revenue),
        orders_total=db.scalar(select(func.count()).select_from(Order)) or 0,
        orders_last_30_days=db.scalar(select(func.count()).where(Order.placed_at >= month_ago)) or 0,
        average_order_value=(Decimal(total_revenue) / revenue_orders).quantize(Decimal("0.01"))
        if revenue_orders
        else Decimal("0"),
        customers_total=db.scalar(select(func.count()).select_from(customers.subquery())) or 0,
        new_customers_last_30_days=db.scalar(
            select(func.count()).select_from(customers.where(User.created_at >= month_ago).subquery())
        )
        or 0,
        products_active=db.scalar(select(func.count()).where(Product.is_active.is_(True))) or 0,
        out_of_stock_products=inventory[0],
        low_stock_products=inventory[1],
        pending_returns=db.scalar(
            select(func.count()).where(
                ReturnRequest.status.in_([ReturnStatus.REQUESTED, ReturnStatus.APPROVED])
            )
        )
        or 0,
        pending_reviews=db.scalar(select(func.count()).where(Review.status == ReviewStatus.PENDING)) or 0,
        orders_by_status={status.value: by_status.get(status.value, 0) for status in OrderStatus},
        sales_by_month=[{"period": p, "revenue": r, "orders": c} for p, r, c in sales],
        top_products=[
            {"product_id": pid, "sku": sku, "name": name, "units_sold": units, "revenue": rev}
            for pid, sku, name, units, rev in top
        ],
        recent_orders=recent,
    )


# --- Audit logs ---------------------------------------------------------------------------
def list_audit_logs(
    db: Session,
    page: int,
    page_size: int,
    action: str | None,
    actor: str | None,
    entity_type: str | None,
    entity_id: str | None,
    request_id: str | None,
) -> dict[str, Any]:
    stmt = select(AuditLog)
    if action:
        stmt = stmt.where(AuditLog.action.ilike(f"{action}%"))
    if actor:
        stmt = stmt.where(AuditLog.actor_username.ilike(f"%{actor}%"))
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    if entity_id:
        stmt = stmt.where(AuditLog.entity_id == entity_id)
    if request_id:
        stmt = stmt.where(AuditLog.request_id == request_id)
    result = paginate(db, stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()), page, page_size)
    result["items"] = [AuditLogOut.model_validate(a) for a in result["items"]]
    return result


def audit_actions(db: Session) -> list[str]:
    return list(db.scalars(select(AuditLog.action).distinct().order_by(AuditLog.action)))
