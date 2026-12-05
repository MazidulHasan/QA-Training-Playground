"""FastAPI application factory."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.routing import APIRoute

from app.api.v1.router import api_router
from app.core.config import API_V1_PREFIX, APP_NAME, APP_VERSION, get_settings
from app.core.errors import register_exception_handlers
from app.core.logging import configure_logging
from app.middleware.behaviour import BehaviourMiddleware
from app.middleware.request_context import RequestContextMiddleware

API_DESCRIPTION = """
REST API of the **QA Automation Training Playground**: a realistic e-commerce
application built for practising UI, API and database test automation.

### Authenticating in Swagger UI
1. Click **Authorize** and log in with a demo account, for example
   `standard_user` (the demo password is shown on the login page and in `.env`).
2. Or call `POST /api/v1/auth/login` and send the returned `access_token` as
   `Authorization: Bearer <token>`.

### Conventions
* All endpoints are versioned under `/api/v1`.
* Every response carries an `X-Request-ID` header; send your own to correlate logs.
* Every error uses the same body: `{"error": {"code", "message", "details", "request_id"}}`.
* Responses affected by the Behaviour Controller (slow, unstable or broken mode, or a persona
  behaviour) carry an `X-Simulated-Behaviour` header that says what was simulated.
"""

OPENAPI_TAGS = [
    {"name": "Health", "description": "Liveness and readiness probes."},
    {"name": "Authentication", "description": "Registration, login, token refresh and logout."},
    {"name": "Configuration", "description": "Public feature flags and application information."},
    {"name": "Profile", "description": "The signed-in user's profile and password."},
    {"name": "Addresses", "description": "Saved shipping addresses."},
    {"name": "Notifications", "description": "In-app notifications created by business events."},
    {"name": "Catalog", "description": "Categories and products: search, filtering, sorting, pagination."},
    {"name": "Reviews", "description": "Product reviews (verified purchases only)."},
    {"name": "Cart", "description": "Shopping cart with backend-calculated totals."},
    {"name": "Checkout", "description": "Order placement with simulated payments and idempotency."},
    {"name": "Orders", "description": "Order history, cancellation and returns."},
    {"name": "Payments", "description": "Your payment attempts, including declined cards."},
    {
        "name": "SQL Practice",
        "description": "Run SQL as a restricted database role, explore the schema, history and "
        "exercises. Controlled by the `features.sql_practice_enabled` flag.",
    },
    {"name": "Admin: Dashboard", "description": "Back-office statistics. Requires `admin:access`."},
    {
        "name": "Admin: Users",
        "description": "User accounts and roles. Requires `users:read` / `users:write`.",
    },
    {
        "name": "Admin: Catalog",
        "description": "Products and categories. Requires `products:write` / `categories:write`.",
    },
    {"name": "Admin: Inventory", "description": "Stock levels with optimistic locking."},
    {"name": "Admin: Orders", "description": "All orders and the order status workflow."},
    {"name": "Admin: Returns", "description": "Return requests: approve, reject, receive, refund."},
    {"name": "Admin: Reviews", "description": "Review moderation."},
    {"name": "Admin: Payments", "description": "All payment attempts."},
    {"name": "Admin: Audit logs", "description": "Audit trail, searchable by `X-Request-ID`."},
    {
        "name": "Admin: Settings",
        "description": "Feature flags and runtime configuration. Requires `settings:read`/`settings:write`.",
    },
    {
        "name": "Admin: Behaviour",
        "description": "Behaviour Controller: profiles (normal, slow, unstable, broken, clean), latency, "
        "failure injection, intentional defects, persona behaviours, simulation events and database "
        "reset. Requires `settings:read` / `behaviour:control` (`database:reset` for the reset).",
    },
]


def operation_id(route: APIRoute) -> str:
    """Stable, readable operationIds (e.g. `list_products`, `admin_list_products`) for client generators."""
    prefix = "admin_" if "/admin/" in route.path_format else ""
    return f"{prefix}{route.name}"


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)

    app = FastAPI(
        title=f"{APP_NAME} API",
        version=APP_VERSION,
        description=API_DESCRIPTION,
        openapi_tags=OPENAPI_TAGS,
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
        generate_unique_id_function=operation_id,
        swagger_ui_parameters={
            "persistAuthorization": True,
            "displayRequestDuration": True,
            "docExpansion": "none",
            "filter": True,
            "tryItOutEnabled": True,
        },
    )
    # Innermost of the three: simulated errors still get CORS and request-id headers.
    app.add_middleware(BehaviourMiddleware)
    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
            expose_headers=["X-Request-ID", "X-Response-Time-ms", "X-Simulated-Behaviour"],
        )
    # Added last so it is the outermost middleware and times the whole request.
    app.add_middleware(RequestContextMiddleware)
    register_exception_handlers(app)
    app.include_router(api_router, prefix=API_V1_PREFIX)
    return app


app = create_app()
