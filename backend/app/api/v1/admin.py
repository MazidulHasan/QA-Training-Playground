"""Back-office API. Every endpoint checks a specific permission in the backend."""

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query, Response, status

from app.api.deps import DbSession, require_permissions
from app.core.permissions import Perm
from app.models import User
from app.models.enums import OrderStatus, PaymentMethod, PaymentStatus, ReturnStatus, ReviewStatus
from app.schemas.admin import (
    AdminOrderDetail,
    AdminOrderSummary,
    AdminPaymentOut,
    AdminProductOut,
    AdminReviewOut,
    AdminUserCreate,
    AdminUserOut,
    AdminUserUpdate,
    AuditLogOut,
    DashboardStats,
    OrderStatusUpdate,
    ReturnStatusUpdate,
    ReviewModeration,
    RoleOut,
    SettingOut,
    SettingUpdate,
)
from app.schemas.catalog import (
    CategoryNode,
    CategoryPatch,
    CategoryWrite,
    InventoryAdjust,
    InventoryOut,
    InventoryUpdate,
    ProductPatch,
    ProductSort,
    ProductWrite,
    ReviewOut,
)
from app.schemas.common import Page, error_responses
from app.schemas.order import ReturnOut
from app.services import admin_service, catalog_service, order_service, review_service, settings_service

router = APIRouter(prefix="/admin", tags=["Admin"])


def allow(*codes: str):
    return Annotated[User, Depends(require_permissions(*codes))]


PageQ = Annotated[int, Query(ge=1)]
SizeQ = Annotated[int, Query(ge=1, le=100)]
AUTH = error_responses(401, 403)


def _no_content() -> Response:
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Dashboard ---------------------------------------------------------------------------
@router.get("/dashboard", response_model=DashboardStats, summary="Dashboard statistics", responses=AUTH)
def dashboard(db: DbSession, _: allow(Perm.ADMIN_ACCESS)) -> DashboardStats:
    return admin_service.dashboard(db)


# --- Users --------------------------------------------------------------------------------
@router.get("/users", response_model=Page[AdminUserOut], summary="List users", responses=AUTH)
def list_users(
    db: DbSession,
    _: allow(Perm.USERS_READ),
    q: Annotated[str | None, Query(max_length=100)] = None,
    role: str | None = None,
    status_filter: Annotated[Literal["active", "locked", "inactive"] | None, Query(alias="status")] = None,
    page: PageQ = 1,
    page_size: SizeQ = 20,
) -> dict:
    return admin_service.list_users(db, page, page_size, q, role, status_filter)


@router.get("/roles", response_model=list[RoleOut], summary="Roles and their permissions", responses=AUTH)
def list_roles(db: DbSession, _: allow(Perm.USERS_READ)) -> list:
    return admin_service.list_roles(db)


@router.get(
    "/users/{user_id}",
    response_model=AdminUserOut,
    summary="One user",
    responses=error_responses(401, 403, 404),
)
def get_user(user_id: int, db: DbSession, _: allow(Perm.USERS_READ)) -> dict:
    return admin_service.user_detail(db, admin_service.get_user(db, user_id))


@router.post(
    "/users",
    response_model=AdminUserOut,
    status_code=status.HTTP_201_CREATED,
    summary="Create a user",
    responses=error_responses(401, 403, 409, 422),
)
def create_user(payload: AdminUserCreate, db: DbSession, admin: allow(Perm.USERS_WRITE)) -> dict:
    return admin_service.create_user(db, admin, payload)


@router.patch(
    "/users/{user_id}",
    response_model=AdminUserOut,
    summary="Update, lock, unlock or deactivate a user",
    responses=error_responses(401, 403, 404, 409, 422),
)
def update_user(
    user_id: int, payload: AdminUserUpdate, db: DbSession, admin: allow(Perm.USERS_WRITE)
) -> dict:
    """Locking or deactivating a user revokes their refresh tokens, and their current
    access token stops working on the next request. You cannot change your own roles,
    lock or activation (**409 CANNOT_MODIFY_SELF**)."""
    return admin_service.update_user(db, admin, user_id, payload)


@router.delete(
    "/users/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a user",
    responses=error_responses(401, 403, 404, 409),
)
def delete_user(user_id: int, db: DbSession, admin: allow(Perm.USERS_WRITE)) -> Response:
    """Users with orders cannot be deleted (**409 USER_HAS_ORDERS**): deactivate them instead."""
    admin_service.delete_user(db, admin, user_id)
    return _no_content()


# --- Products ------------------------------------------------------------------------------
@router.get(
    "/products",
    response_model=Page[AdminProductOut],
    summary="List all products (incl. inactive)",
    responses=AUTH,
)
def list_products(
    db: DbSession,
    _: allow(Perm.ADMIN_ACCESS),
    q: Annotated[str | None, Query(max_length=100)] = None,
    category: str | None = None,
    min_price: Annotated[Decimal | None, Query(ge=0)] = None,
    max_price: Annotated[Decimal | None, Query(ge=0)] = None,
    sort: ProductSort = ProductSort.NEWEST,
    page: PageQ = 1,
    page_size: SizeQ = 20,
) -> dict:
    return admin_service.list_products(
        db, page, page_size, q=q, category=category, min_price=min_price, max_price=max_price, sort=sort
    )


@router.get(
    "/products/{product_id}",
    response_model=AdminProductOut,
    summary="One product",
    responses=error_responses(401, 403, 404),
)
def get_product(product_id: int, db: DbSession, _: allow(Perm.ADMIN_ACCESS)) -> AdminProductOut:
    return admin_service.get_product(db, product_id)


@router.post(
    "/products",
    response_model=AdminProductOut,
    status_code=status.HTTP_201_CREATED,
    summary="Create a product",
    responses=error_responses(401, 403, 409, 422),
)
def create_product(
    payload: ProductWrite, db: DbSession, admin: allow(Perm.PRODUCTS_WRITE)
) -> AdminProductOut:
    return admin_service.create_product(db, admin, payload)


@router.put(
    "/products/{product_id}",
    response_model=AdminProductOut,
    summary="Replace a product",
    responses=error_responses(401, 403, 404, 409, 422),
)
def replace_product(
    product_id: int, payload: ProductWrite, db: DbSession, admin: allow(Perm.PRODUCTS_WRITE)
) -> AdminProductOut:
    """Full update. The SKU is immutable; stock is managed through the inventory endpoints
    (`quantity_available` is ignored here). Existing orders keep their original prices."""
    return admin_service.replace_product(db, admin, product_id, payload)


@router.patch(
    "/products/{product_id}",
    response_model=AdminProductOut,
    summary="Partially update a product",
    responses=error_responses(401, 403, 404, 422),
)
def patch_product(
    product_id: int, payload: ProductPatch, db: DbSession, admin: allow(Perm.PRODUCTS_WRITE)
) -> AdminProductOut:
    return admin_service.patch_product(db, admin, product_id, payload)


@router.delete(
    "/products/{product_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a product",
    responses=error_responses(401, 403, 404, 409),
)
def delete_product(product_id: int, db: DbSession, admin: allow(Perm.PRODUCTS_WRITE)) -> Response:
    """Products that appear in orders cannot be deleted (**409 PRODUCT_HAS_ORDERS**): set `is_active=false`."""
    admin_service.delete_product(db, admin, product_id)
    return _no_content()


# --- Categories ------------------------------------------------------------------------------
@router.get(
    "/categories",
    response_model=list[CategoryNode],
    summary="All categories (incl. inactive)",
    responses=AUTH,
)
def list_categories(db: DbSession, _: allow(Perm.ADMIN_ACCESS)) -> list[CategoryNode]:
    return catalog_service.category_tree(db, include_inactive=True)


def _category_node(db: DbSession, category_id: int) -> CategoryNode:
    for root in catalog_service.category_tree(db, include_inactive=True):
        for node in [root, *root.children]:
            if node.id == category_id:
                return node
    raise AssertionError("category vanished")


@router.get(
    "/categories/{category_id}",
    response_model=CategoryNode,
    summary="One category (with its sub-categories)",
    responses=error_responses(401, 403, 404),
)
def get_category(category_id: int, db: DbSession, _: allow(Perm.ADMIN_ACCESS)) -> CategoryNode:
    return _category_node(db, admin_service.get_category(db, category_id).id)


@router.post(
    "/categories",
    response_model=CategoryNode,
    status_code=status.HTTP_201_CREATED,
    summary="Create a category",
    responses=error_responses(401, 403, 404, 409, 422),
)
def create_category(
    payload: CategoryWrite, db: DbSession, admin: allow(Perm.CATEGORIES_WRITE)
) -> CategoryNode:
    """The slug is generated from the name when omitted. Categories nest one level deep."""
    return _category_node(db, admin_service.create_category(db, admin, payload).id)


@router.put(
    "/categories/{category_id}",
    response_model=CategoryNode,
    summary="Replace a category",
    responses=error_responses(401, 403, 404, 409, 422),
)
def update_category(
    category_id: int, payload: CategoryWrite, db: DbSession, admin: allow(Perm.CATEGORIES_WRITE)
) -> CategoryNode:
    return _category_node(db, admin_service.update_category(db, admin, category_id, payload).id)


@router.patch(
    "/categories/{category_id}",
    response_model=CategoryNode,
    summary="Partially update a category",
    responses=error_responses(401, 403, 404, 409, 422),
)
def patch_category(
    category_id: int, payload: CategoryPatch, db: DbSession, admin: allow(Perm.CATEGORIES_WRITE)
) -> CategoryNode:
    """Only the fields you send change. Send `"parent_id": null` to make a sub-category top-level."""
    return _category_node(db, admin_service.patch_category(db, admin, category_id, payload).id)


@router.delete(
    "/categories/{category_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a category",
    responses=error_responses(401, 403, 404, 409),
)
def delete_category(category_id: int, db: DbSession, admin: allow(Perm.CATEGORIES_WRITE)) -> Response:
    """**409 CATEGORY_IN_USE** if products use it; **409 CATEGORY_HAS_CHILDREN** if it has sub-categories."""
    admin_service.delete_category(db, admin, category_id)
    return _no_content()


# --- Inventory -------------------------------------------------------------------------------
@router.get(
    "/inventory", response_model=Page[InventoryOut], summary="Stock levels (lowest first)", responses=AUTH
)
def list_inventory(
    db: DbSession,
    _: allow(Perm.INVENTORY_READ),
    stock_status: Literal["in_stock", "low_stock", "out_of_stock"] | None = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    page: PageQ = 1,
    page_size: SizeQ = 20,
) -> dict:
    return admin_service.list_inventory(db, page, page_size, stock_status, q)


@router.get(
    "/inventory/{product_id}",
    response_model=InventoryOut,
    summary="Stock of one product",
    responses=error_responses(401, 403, 404),
)
def get_inventory(product_id: int, db: DbSession, _: allow(Perm.INVENTORY_READ)) -> InventoryOut:
    """Read `version` here before a PATCH to use optimistic locking."""
    return admin_service.get_inventory(db, product_id)


@router.patch(
    "/inventory/{product_id}",
    response_model=InventoryOut,
    summary="Set stock level or threshold",
    responses=error_responses(401, 403, 404, 409, 422),
)
def update_inventory(
    product_id: int, payload: InventoryUpdate, db: DbSession, admin: allow(Perm.INVENTORY_WRITE)
) -> InventoryOut:
    """Send the `version` you read to use **optimistic locking**: if someone changed the row
    meanwhile, the update fails with **409 VERSION_CONFLICT**. Every change increments `version`."""
    return admin_service.update_inventory(db, admin, product_id, payload)


@router.post(
    "/inventory/{product_id}/adjust",
    response_model=InventoryOut,
    summary="Add or remove stock",
    responses=error_responses(401, 403, 404, 409, 422),
)
def adjust_inventory(
    product_id: int, payload: InventoryAdjust, db: DbSession, admin: allow(Perm.INVENTORY_WRITE)
) -> InventoryOut:
    """Relative change, applied atomically under a row lock. Stock can never go below zero."""
    return admin_service.adjust_inventory(db, admin, product_id, payload)


# --- Orders ----------------------------------------------------------------------------------
@router.get("/orders", response_model=Page[AdminOrderSummary], summary="All orders", responses=AUTH)
def list_orders(
    db: DbSession,
    _: allow(Perm.ORDERS_READ_ALL),
    status_filter: Annotated[OrderStatus | None, Query(alias="status")] = None,
    q: Annotated[str | None, Query(max_length=100, description="Order number, username or e-mail")] = None,
    user_id: int | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    page: PageQ = 1,
    page_size: SizeQ = 20,
) -> dict:
    return order_service.admin_list(
        db, page, page_size, status=status_filter, q=q, user_id=user_id, date_from=date_from, date_to=date_to
    )


@router.get(
    "/orders/{order_id}",
    response_model=AdminOrderDetail,
    summary="Order details with customer",
    responses=error_responses(401, 403, 404),
)
def get_order(order_id: int, db: DbSession, _: allow(Perm.ORDERS_READ_ALL)) -> dict:
    return order_service.admin_detail(db, order_service.admin_get(db, order_id))


@router.patch(
    "/orders/{order_id}/status",
    response_model=AdminOrderDetail,
    summary="Change an order's status",
    responses=error_responses(401, 403, 404, 409, 422),
)
def update_order_status(
    order_id: int, payload: OrderStatusUpdate, db: DbSession, admin: allow(Perm.ORDERS_WRITE)
) -> dict:
    """Allowed transitions: pending→confirmed|cancelled, confirmed→processing|cancelled,
    processing→shipped|cancelled, shipped→delivered, payment_failed→cancelled.
    Anything else returns **409 INVALID_STATUS_TRANSITION**. Cancelling restores stock."""
    return order_service.admin_update_status(db, admin, order_id, payload.status, payload.note)


# --- Returns ----------------------------------------------------------------------------------
@router.get("/returns", response_model=Page[ReturnOut], summary="All return requests", responses=AUTH)
def list_returns(
    db: DbSession,
    _: allow(Perm.RETURNS_MANAGE),
    status_filter: Annotated[ReturnStatus | None, Query(alias="status")] = None,
    page: PageQ = 1,
    page_size: SizeQ = 20,
) -> dict:
    return order_service.admin_list_returns(db, page, page_size, status_filter)


@router.get(
    "/returns/{return_id}",
    response_model=ReturnOut,
    summary="One return request",
    responses=error_responses(401, 403, 404),
)
def get_return(return_id: int, db: DbSession, _: allow(Perm.RETURNS_MANAGE)) -> ReturnOut:
    return order_service.admin_get_return(db, return_id)


@router.patch(
    "/returns/{return_id}",
    response_model=ReturnOut,
    summary="Approve, reject, receive or refund",
    responses=error_responses(401, 403, 404, 409, 422),
)
def update_return(
    return_id: int, payload: ReturnStatusUpdate, db: DbSession, admin: allow(Perm.RETURNS_MANAGE)
) -> ReturnOut:
    """requested→approved|rejected, approved→received|rejected, received→refunded.
    *Received* puts the units back in stock; *refunded* sets the refund amount (incl. tax) and
    marks the order `refunded` once every line has been fully refunded."""
    return order_service.admin_update_return(db, admin, return_id, payload.status, payload.note)


# --- Reviews ----------------------------------------------------------------------------------
@router.get("/reviews", response_model=Page[AdminReviewOut], summary="All reviews", responses=AUTH)
def list_reviews(
    db: DbSession,
    _: allow(Perm.REVIEWS_MODERATE),
    status_filter: Annotated[ReviewStatus | None, Query(alias="status")] = None,
    product_id: int | None = None,
    rating: Annotated[int | None, Query(ge=1, le=5)] = None,
    page: PageQ = 1,
    page_size: SizeQ = 20,
) -> dict:
    return review_service.admin_list(db, page, page_size, status_filter, product_id, rating)


@router.get(
    "/reviews/{review_id}",
    response_model=AdminReviewOut,
    summary="One review (any status)",
    responses=error_responses(401, 403, 404),
)
def get_review(review_id: int, db: DbSession, _: allow(Perm.REVIEWS_MODERATE)) -> dict:
    return review_service.admin_get(db, review_id)


@router.patch(
    "/reviews/{review_id}",
    response_model=ReviewOut,
    summary="Publish, hold or reject a review",
    responses=error_responses(401, 403, 404, 422),
)
def moderate_review(
    review_id: int, payload: ReviewModeration, db: DbSession, admin: allow(Perm.REVIEWS_MODERATE)
) -> ReviewOut:
    return review_service.moderate(db, admin, review_id, payload.status)


@router.delete(
    "/reviews/{review_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a review",
    responses=error_responses(401, 403, 404),
)
def delete_review(review_id: int, db: DbSession, admin: allow(Perm.REVIEWS_MODERATE)) -> Response:
    review_service.admin_delete(db, admin, review_id)
    return _no_content()


# --- Payments ---------------------------------------------------------------------------------
@router.get("/payments", response_model=Page[AdminPaymentOut], summary="All payments", responses=AUTH)
def list_payments(
    db: DbSession,
    _: allow(Perm.PAYMENTS_READ),
    status_filter: Annotated[PaymentStatus | None, Query(alias="status")] = None,
    method: PaymentMethod | None = None,
    page: PageQ = 1,
    page_size: SizeQ = 20,
) -> dict:
    return order_service.admin_list_payments(db, page, page_size, status_filter, method)


@router.get(
    "/payments/{payment_id}",
    response_model=AdminPaymentOut,
    summary="One payment",
    responses=error_responses(401, 403, 404),
)
def get_payment(payment_id: int, db: DbSession, _: allow(Perm.PAYMENTS_READ)) -> dict:
    return order_service.admin_get_payment(db, payment_id)


# --- Audit logs -------------------------------------------------------------------------------
@router.get(
    "/audit-logs", response_model=Page[AuditLogOut], summary="Audit trail (newest first)", responses=AUTH
)
def list_audit_logs(
    db: DbSession,
    _: allow(Perm.AUDIT_LOGS_READ),
    action: Annotated[str | None, Query(description="Prefix match, e.g. 'auth.' or 'order.placed'")] = None,
    actor: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    request_id: Annotated[str | None, Query(description="Value of an X-Request-ID response header")] = None,
    page: PageQ = 1,
    page_size: SizeQ = 50,
) -> dict:
    return admin_service.list_audit_logs(
        db, page, page_size, action, actor, entity_type, entity_id, request_id
    )


@router.get("/audit-logs/actions", response_model=list[str], summary="Distinct audit actions", responses=AUTH)
def audit_actions(db: DbSession, _: allow(Perm.AUDIT_LOGS_READ)) -> list[str]:
    return admin_service.audit_actions(db)


# --- Settings and feature flags ------------------------------------------------------------
SettingKey = Annotated[str, Path(description="Setting key, e.g. `features.sql_practice_enabled`")]


@router.get("/settings", response_model=list[SettingOut], summary="All application settings", responses=AUTH)
def list_settings(
    db: DbSession,
    _: allow(Perm.SETTINGS_READ),
    category: Annotated[str | None, Query(description="features, sql_practice, store or behaviour")] = None,
) -> list:
    """Feature flags and runtime configuration. Changes apply immediately, without a restart."""
    return settings_service.list_settings(db, category)


@router.get(
    "/settings/{key}",
    response_model=SettingOut,
    summary="One setting",
    responses=error_responses(401, 403, 404),
)
def get_setting(key: SettingKey, db: DbSession, _: allow(Perm.SETTINGS_READ)):
    return settings_service.get_setting_view(db, key)


@router.put(
    "/settings/{key}",
    response_model=SettingOut,
    summary="Change a setting or feature flag",
    responses=error_responses(401, 403, 404, 409, 422),
)
def update_setting(key: SettingKey, payload: SettingUpdate, db: DbSession, admin: allow(Perm.SETTINGS_WRITE)):
    """The value is validated against the setting's type and range (**422 INVALID_SETTING_VALUE**).
    `behaviour.*` keys belong to the Behaviour Controller (**409 SETTING_NOT_EDITABLE**).
    Every change is written to the audit log (`settings.updated`).

    Example: `PUT /api/v1/admin/settings/features.sql_practice_enabled` with `{"value": false}`
    hides SQL Practice in the UI and makes its API return **403 FEATURE_DISABLED**."""
    return settings_service.set_setting(db, key, payload.value, admin)


@router.delete(
    "/settings/{key}",
    response_model=SettingOut,
    summary="Reset a setting to its default",
    responses=error_responses(401, 403, 404, 409),
)
def reset_setting(key: SettingKey, db: DbSession, admin: allow(Perm.SETTINGS_WRITE)):
    return settings_service.reset_setting(db, key, admin)


# --- OpenAPI grouping ---------------------------------------------------------------------------
# One Swagger section per back-office area instead of a single long "Admin" list.
ADMIN_AREAS = {
    "dashboard": "Admin: Dashboard",
    "users": "Admin: Users",
    "roles": "Admin: Users",
    "products": "Admin: Catalog",
    "categories": "Admin: Catalog",
    "inventory": "Admin: Inventory",
    "orders": "Admin: Orders",
    "returns": "Admin: Returns",
    "reviews": "Admin: Reviews",
    "payments": "Admin: Payments",
    "audit-logs": "Admin: Audit logs",
    "settings": "Admin: Settings",
}
for _route in router.routes:
    _area = getattr(_route, "path", "").split("/")[2]
    _route.tags = [ADMIN_AREAS[_area]]  # type: ignore[attr-defined]
