"""Import every model so that ``Base.metadata`` is complete (Alembic relies on this)."""

from app.db.base import Base
from app.models.catalog import Category, Inventory, Product, Review, product_categories
from app.models.identity import (
    Address,
    Permission,
    RefreshToken,
    Role,
    User,
    UserCredential,
    role_permissions,
    user_roles,
)
from app.models.order import Cart, CartItem, Order, OrderItem, Payment, ReturnRequest
from app.models.system import ApplicationSetting, AuditLog, Notification, SqlQueryHistory

__all__ = [
    "Address",
    "ApplicationSetting",
    "AuditLog",
    "Base",
    "Cart",
    "CartItem",
    "Category",
    "Inventory",
    "Notification",
    "Order",
    "OrderItem",
    "Payment",
    "Permission",
    "Product",
    "RefreshToken",
    "ReturnRequest",
    "SqlQueryHistory",
    "Review",
    "Role",
    "User",
    "UserCredential",
    "product_categories",
    "role_permissions",
    "user_roles",
]
