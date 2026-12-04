"""Permission codes and the default role → permission mapping.

Endpoints check permission codes, never role names, so roles can be changed in
the database without touching code.
"""

from app.models.enums import RoleName


class Perm:
    # Customer self-service
    CART_MANAGE = "cart:manage"
    ORDERS_PLACE = "orders:place"
    REVIEWS_WRITE = "reviews:write"
    RETURNS_CREATE = "returns:create"
    SQL_PRACTICE_USE = "sql_practice:use"
    # Back office
    ADMIN_ACCESS = "admin:access"
    USERS_READ = "users:read"
    USERS_WRITE = "users:write"
    PRODUCTS_WRITE = "products:write"
    CATEGORIES_WRITE = "categories:write"
    INVENTORY_READ = "inventory:read"
    INVENTORY_WRITE = "inventory:write"
    ORDERS_READ_ALL = "orders:read_all"
    ORDERS_WRITE = "orders:write"
    RETURNS_MANAGE = "returns:manage"
    REVIEWS_MODERATE = "reviews:moderate"
    PAYMENTS_READ = "payments:read"
    AUDIT_LOGS_READ = "audit_logs:read"
    SETTINGS_READ = "settings:read"
    SETTINGS_WRITE = "settings:write"
    BEHAVIOUR_CONTROL = "behaviour:control"
    DATABASE_RESET = "database:reset"


PERMISSION_DESCRIPTIONS: dict[str, str] = {
    Perm.CART_MANAGE: "Manage own shopping cart",
    Perm.ORDERS_PLACE: "Place orders and manage own orders",
    Perm.REVIEWS_WRITE: "Write reviews for purchased products",
    Perm.RETURNS_CREATE: "Request returns for own orders",
    Perm.SQL_PRACTICE_USE: "Use the SQL Practice playground",
    Perm.ADMIN_ACCESS: "Access the admin dashboard",
    Perm.USERS_READ: "View users",
    Perm.USERS_WRITE: "Create, edit, lock and delete users",
    Perm.PRODUCTS_WRITE: "Create, edit and delete products",
    Perm.CATEGORIES_WRITE: "Create, edit and delete categories",
    Perm.INVENTORY_READ: "View inventory levels",
    Perm.INVENTORY_WRITE: "Adjust inventory levels",
    Perm.ORDERS_READ_ALL: "View all customers' orders",
    Perm.ORDERS_WRITE: "Update order statuses",
    Perm.RETURNS_MANAGE: "Approve or reject return requests",
    Perm.REVIEWS_MODERATE: "Publish, reject and delete reviews",
    Perm.PAYMENTS_READ: "View payments",
    Perm.AUDIT_LOGS_READ: "View audit logs",
    Perm.SETTINGS_READ: "View application configuration",
    Perm.SETTINGS_WRITE: "Change application configuration and feature flags",
    Perm.BEHAVIOUR_CONTROL: "Control the training Behaviour Controller",
    Perm.DATABASE_RESET: "Reset the training database",
}

CUSTOMER_PERMISSIONS = [
    Perm.CART_MANAGE,
    Perm.ORDERS_PLACE,
    Perm.REVIEWS_WRITE,
    Perm.RETURNS_CREATE,
    Perm.SQL_PRACTICE_USE,
]

SUPPORT_PERMISSIONS = [
    Perm.ADMIN_ACCESS,
    Perm.USERS_READ,
    Perm.INVENTORY_READ,
    Perm.ORDERS_READ_ALL,
    Perm.ORDERS_WRITE,
    Perm.RETURNS_MANAGE,
    Perm.REVIEWS_MODERATE,
    Perm.PAYMENTS_READ,
    Perm.SQL_PRACTICE_USE,
]

ROLE_DEFINITIONS: dict[str, tuple[str, list[str]]] = {
    RoleName.CUSTOMER: ("Storefront customer", CUSTOMER_PERMISSIONS),
    RoleName.SUPPORT: ("Customer support agent with limited back-office access", SUPPORT_PERMISSIONS),
    RoleName.ADMIN: ("Administrator with full access", list(PERMISSION_DESCRIPTIONS)),
}
