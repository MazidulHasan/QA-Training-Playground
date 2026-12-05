"""The QA Playground MCP server: tools for AI agents.

Three groups of tools:

* **Database** (read-only, any token): schema discovery and safe SELECT queries, run as the
  ``qa_readonly`` role.
* **Application** (read-only, any token): state, API endpoints, features and configuration,
  read from the backend and the settings table.
* **Administrative** (admin token only): feature flags, slow and chaos modes, profiles and the
  database reset. They call the backend REST API, which enforces permissions and audits them.
"""

import logging
import time
from collections.abc import Callable
from typing import Annotated, Any, Literal

import anyio
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from pydantic import Field

from qa_mcp import database as db
from qa_mcp.auth import caller_role, require_admin
from qa_mcp.backend import BackendError, backend
from qa_mcp.config import get_settings

logger = logging.getLogger("qa_mcp.tools")

INSTRUCTIONS = """\
Tools for the QA Automation Training Playground, a realistic e-commerce application used to
practise UI, API and database testing.

Suggested workflow: get_application_state → get_api_endpoints (what the REST API offers) →
list_tables / get_database_schema (how data is stored) → execute_read_query to verify what a
UI or API action changed. Database access is read-only. Administrative tools (feature flags,
slow and chaos modes, database reset) need the administrative token. Responses affected by
the Behaviour Controller carry an X-Simulated-Behaviour header.
"""

READ = ToolAnnotations(
    read_only_hint=True, destructive_hint=False, idempotent_hint=True, open_world_hint=False
)
ADMIN = ToolAnnotations(
    read_only_hint=False, destructive_hint=False, idempotent_hint=True, open_world_hint=False
)
DESTRUCTIVE = ToolAnnotations(
    read_only_hint=False, destructive_hint=True, idempotent_hint=False, open_world_hint=False
)

mcp = MCPServer(name="qa-playground", title="QA Playground", instructions=INSTRUCTIONS, version="1.0.0")


def _headers(ctx: Context) -> Any:
    try:
        return ctx.headers
    except ValueError:  # no request context (direct calls in tests)
        return None


def _begin(ctx: Context, tool: str, *, admin: bool = False, **arguments: Any) -> str:
    """Authorise the call and log it (tool, role, arguments; never tokens)."""
    headers = _headers(ctx)
    if admin:
        require_admin(headers, tool)
    role = caller_role(headers)
    logger.info("mcp_tool_call tool=%s role=%s arguments=%s", tool, role, arguments)
    return role


async def _db[T](fn: Callable[..., T], *args: Any) -> T:
    """Run blocking database work in a worker thread."""
    return await anyio.to_thread.run_sync(fn, *args)


async def _admin_call(method: str, path: str, body: Any = None) -> Any:
    try:
        return await backend.admin(method, path, body)
    except BackendError as exc:
        raise ToolError(f"The backend refused the request: {exc.status} {exc.code}: {exc.message}") from exc


def _behaviour_summary(overview: dict[str, Any]) -> dict[str, Any]:
    return {k: overview[k] for k in ("mode", "slow", "chaos", "broken", "personas") if k in overview}


def _settings_rows() -> dict[str, Any]:
    rows = db.fetch_all("SELECT key, value FROM application_settings ORDER BY key")
    return {row["key"]: row["value"] for row in rows}


def _visible_tables() -> list[str]:
    return [row["table"] for row in db.fetch_all(db.TABLES_SQL)]


def _check_table(table: str) -> None:
    tables = _visible_tables()
    if table not in tables:
        raise ToolError(
            f"Unknown or hidden table '{table}'. Readable tables: {', '.join(tables)}. "
            "Credentials, refresh tokens and SQL history are deliberately hidden."
        )


# =============================================================================================
# Database tools
# =============================================================================================
@mcp.tool(annotations=READ)
async def list_tables(ctx: Context) -> dict[str, Any]:
    """List every table the agent may read, with its description and exact row count."""
    _begin(ctx, "list_tables")

    def work() -> list[dict[str, Any]]:
        tables = db.fetch_all(db.TABLES_SQL)
        with db.read_only_cursor() as cur:
            for table in tables:
                cur.execute(f'SELECT count(*) AS n FROM "{table["table"]}"')  # names come from pg_class
                table["row_count"] = cur.fetchone()["n"]
                del table["estimated_rows"]
        return tables

    tables = await _db(work)
    return {"tables": tables, "count": len(tables)}


@mcp.tool(annotations=READ)
async def get_database_schema(ctx: Context) -> dict[str, Any]:
    """The whole schema in one call: every readable table with its columns (type, nullability,
    default, primary key) and every foreign-key relationship."""
    _begin(ctx, "get_database_schema")

    def work() -> dict[str, Any]:
        tables = {
            t["table"]: {"description": t["description"], "columns": []} for t in db.fetch_all(db.TABLES_SQL)
        }
        for column in db.fetch_all(db.COLUMNS_SQL, {"table": None}):
            table = tables.get(column.pop("table"))
            if table is not None:
                table["columns"].append(column)
        relationships = db.fetch_all(db.FOREIGN_KEYS_SQL, {"table": None})
        return {"tables": tables, "relationships": relationships}

    return await _db(work)


@mcp.tool(annotations=READ)
async def get_table_structure(
    ctx: Context, table: Annotated[str, Field(description="Table name, e.g. 'orders'")]
) -> dict[str, Any]:
    """Columns, primary key, unique and check constraints, indexes and foreign keys of one table."""
    _begin(ctx, "get_table_structure", table=table)

    def work() -> dict[str, Any]:
        _check_table(table)
        info = next(t for t in db.fetch_all(db.TABLES_SQL) if t["table"] == table)
        columns = db.fetch_all(db.COLUMNS_SQL, {"table": table})
        for column in columns:
            column.pop("table")
        return {
            "table": table,
            "description": info["description"],
            "columns": columns,
            "constraints": db.fetch_all(db.CONSTRAINTS_SQL, {"table": table}),
            "indexes": db.fetch_all(db.INDEXES_SQL, {"table": table}),
            "foreign_keys": db.fetch_all(db.FOREIGN_KEYS_SQL, {"table": table}),
        }

    return await _db(work)


@mcp.tool(annotations=READ)
async def get_table_relationships(
    ctx: Context,
    table: Annotated[str | None, Field(description="Only relationships of this table; omit for all")] = None,
) -> dict[str, Any]:
    """Foreign-key relationships (from_table.from_columns → to_table.to_columns, ON DELETE rule).
    Useful to write correct JOINs."""
    _begin(ctx, "get_table_relationships", table=table)

    def work() -> dict[str, Any]:
        if table is not None:
            _check_table(table)
        relationships = db.fetch_all(db.FOREIGN_KEYS_SQL, {"table": table})
        return {"table": table, "relationships": relationships, "count": len(relationships)}

    return await _db(work)


@mcp.tool(annotations=READ)
async def execute_read_query(
    ctx: Context,
    sql: Annotated[str, Field(description="One SELECT, WITH, VALUES, TABLE, EXPLAIN or SHOW statement")],
    max_rows: Annotated[int, Field(ge=1, le=1000, description="Maximum rows to return")] = 100,
) -> dict[str, Any]:
    """Run one read-only SQL statement against the live training database (PostgreSQL 16) and
    return the columns and rows. Writes are impossible: the query runs as a SELECT-only role in a
    read-only transaction with a timeout. Example: SELECT status, count(*) FROM orders GROUP BY status."""
    _begin(ctx, "execute_read_query", sql=sql[:500], max_rows=max_rows)
    return await _db(db.execute_read_query, sql, min(max_rows, get_settings().max_rows))


@mcp.tool(annotations=READ)
async def get_user_by_email(
    ctx: Context, email: Annotated[str, Field(description="E-mail address (case-insensitive)")]
) -> dict[str, Any]:
    """A user's account: username, persona, roles, status, addresses and an order summary.
    Passwords and tokens are never readable."""
    _begin(ctx, "get_user_by_email", email=email)

    def work() -> dict[str, Any]:
        users = db.fetch_all(
            """
            SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.phone, u.persona,
                   u.is_active, u.is_locked, u.locked_reason, u.last_login_at, u.created_at,
                   COALESCE(array_agg(r.name ORDER BY r.name) FILTER (WHERE r.name IS NOT NULL), '{}')
                       AS roles
            FROM users u
            LEFT JOIN user_roles ur ON ur.user_id = u.id
            LEFT JOIN roles r ON r.id = ur.role_id
            WHERE lower(u.email) = lower(%(email)s)
            GROUP BY u.id
            """,
            {"email": email.strip()},
        )
        if not users:
            raise ToolError(f"No user with e-mail '{email}'.")
        user = users[0]
        user["addresses"] = db.fetch_all(
            "SELECT id, label, full_name, line1, line2, city, state, postal_code, country, is_default "
            "FROM addresses WHERE user_id = %(id)s ORDER BY is_default DESC, id",
            {"id": user["id"]},
        )
        user["orders"] = db.fetch_all(
            "SELECT status, count(*) AS orders, sum(grand_total) AS total FROM orders "
            "WHERE user_id = %(id)s GROUP BY status ORDER BY status",
            {"id": user["id"]},
        )
        return user

    return await _db(work)


@mcp.tool(annotations=READ)
async def get_order_details(
    ctx: Context, order: Annotated[str, Field(description="Order number (e.g. 'ORD-100001') or numeric id")]
) -> dict[str, Any]:
    """One order with its customer, shipping address, line items, payments and return requests."""
    _begin(ctx, "get_order_details", order=order)

    def work() -> dict[str, Any]:
        key = order.strip()
        where = "o.id = %(key)s::bigint" if key.isdigit() else "upper(o.order_number) = upper(%(key)s)"
        rows = db.fetch_all(
            f"""
            SELECT o.id, o.order_number, o.status, o.currency, o.subtotal, o.discount_total,
                   o.shipping_total, o.tax_total, o.grand_total, o.idempotency_key, o.notes,
                   o.placed_at, o.shipped_at, o.delivered_at, o.cancelled_at, o.cancel_reason,
                   u.id AS user_id, u.username, u.email,
                   json_build_object('full_name', o.ship_full_name, 'line1', o.ship_line1,
                       'line2', o.ship_line2, 'city', o.ship_city, 'state', o.ship_state,
                       'postal_code', o.ship_postal_code, 'country', o.ship_country) AS shipping_address
            FROM orders o JOIN users u ON u.id = o.user_id
            WHERE {where}
            """,
            {"key": key},
        )
        if not rows:
            raise ToolError(f"No order '{order}'. Order numbers look like ORD-100001.")
        result = rows[0]
        params = {"id": result["id"]}
        result["items"] = db.fetch_all(
            "SELECT id, product_id, sku, product_name, unit_price, quantity, line_total "
            "FROM order_items WHERE order_id = %(id)s ORDER BY id",
            params,
        )
        result["payments"] = db.fetch_all(
            "SELECT id, method, status, amount, currency, card_brand, card_last4, failure_reason, "
            "provider_reference, processed_at FROM payments WHERE order_id = %(id)s ORDER BY id",
            params,
        )
        result["returns"] = db.fetch_all(
            "SELECT id, return_number, order_item_id, quantity, reason, status, refund_amount, created_at "
            "FROM return_requests WHERE order_id = %(id)s ORDER BY id",
            params,
        )
        return result

    return await _db(work)


@mcp.tool(annotations=READ)
async def get_product_inventory(
    ctx: Context,
    product: Annotated[
        str | None,
        Field(description="SKU (e.g. 'AUD-004'), numeric id or part of the name; omit to list all"),
    ] = None,
    low_stock_only: Annotated[
        bool, Field(description="Only products at or below their low-stock threshold")
    ] = False,
) -> dict[str, Any]:
    """Stock levels: quantity available, low-stock threshold, stock status and price (max 50 products)."""
    _begin(ctx, "get_product_inventory", product=product, low_stock_only=low_stock_only)

    def work() -> dict[str, Any]:
        conditions, params = [], {}
        if product:
            key = product.strip()
            if key.isdigit():
                conditions.append("p.id = %(id)s::bigint")
                params["id"] = key
            else:
                conditions.append("(upper(p.sku) = upper(%(key)s) OR p.name ILIKE %(pattern)s)")
                params.update(key=key, pattern=f"%{key}%")
        if low_stock_only:
            conditions.append("i.quantity_available <= i.low_stock_threshold")
        where = f"WHERE {' AND '.join(conditions)}" if conditions else ""
        rows = db.fetch_all(
            f"""
            SELECT p.id, p.sku, p.name, p.price, p.is_active, i.quantity_available, i.low_stock_threshold,
                   i.warehouse_location, i.version,
                   CASE WHEN i.quantity_available <= 0 THEN 'out_of_stock'
                        WHEN i.quantity_available <= i.low_stock_threshold THEN 'low_stock'
                        ELSE 'in_stock' END AS stock_status
            FROM products p JOIN inventory i ON i.product_id = p.id
            {where}
            ORDER BY p.sku LIMIT 50
            """,
            params,
        )
        if product and not rows:
            raise ToolError(f"No product matches '{product}'.")
        return {"products": rows, "count": len(rows)}

    return await _db(work)


# =============================================================================================
# Application tools
# =============================================================================================
async def _health() -> dict[str, Any]:
    try:
        return await backend.get("/health/ready")
    except Exception as exc:  # the backend may be down: report it instead of failing
        return {"status": "unavailable", "error": str(exc)[:200]}


@mcp.tool(annotations=READ)
async def get_application_state(ctx: Context) -> dict[str, Any]:
    """Health, behaviour mode (normal, slow, unstable, broken, clean or custom) with its full
    configuration, feature flags and record counts. Check this before testing: a slow or broken
    mode explains unexpected results."""
    _begin(ctx, "get_application_state")

    def work() -> dict[str, Any]:
        settings = _settings_rows()
        counts = db.fetch_all(
            """
            SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM products) AS products,
                   (SELECT count(*) FROM orders) AS orders, (SELECT count(*) FROM payments) AS payments,
                   (SELECT count(*) FROM reviews) AS reviews,
                   (SELECT count(*) FROM return_requests) AS returns
            """
        )[0]
        orders_by_status = db.fetch_all(
            "SELECT status, count(*) AS n FROM orders GROUP BY status ORDER BY status"
        )
        return {
            "settings": settings,
            "counts": counts,
            "orders_by_status": {r["status"]: r["n"] for r in orders_by_status},
        }

    data = await _db(work)
    settings = data["settings"]
    public = await backend.get("/config/public")
    return {
        "environment": public["environment"],
        "version": public["version"],
        "health": await _health(),
        "behaviour": {
            "mode": settings.get("behaviour.mode", "normal"),
            "slow": settings.get("behaviour.slow"),
            "chaos": settings.get("behaviour.chaos"),
            "defects": (settings.get("behaviour.broken") or {}).get("defects", []),
            "personas": settings.get("behaviour.personas"),
        },
        "features": {
            k.removeprefix("features."): v for k, v in settings.items() if k.startswith("features.")
        },
        "counts": data["counts"],
        "orders_by_status": data["orders_by_status"],
    }


@mcp.tool(annotations=READ)
async def get_api_endpoints(
    ctx: Context,
    tag: Annotated[
        str | None, Field(description="Only this Swagger group, e.g. 'Cart' or 'Admin: Orders'")
    ] = None,
    search: Annotated[str | None, Field(description="Case-insensitive text in the path or summary")] = None,
) -> dict[str, Any]:
    """REST API operations from the live OpenAPI document: method, path, summary, group and whether
    a bearer token is required. Base URL: /api/v1; full docs at /docs."""
    _begin(ctx, "get_api_endpoints", tag=tag, search=search)
    spec = await backend.openapi()
    endpoints = []
    for path, operations in spec["paths"].items():
        for method, op in operations.items():
            group = (op.get("tags") or ["Other"])[0]
            if tag and group.lower() != tag.lower():
                continue
            text = f"{path} {op.get('summary', '')}".lower()
            if search and search.lower() not in text:
                continue
            endpoints.append(
                {
                    "method": method.upper(),
                    "path": path,
                    "summary": op.get("summary"),
                    "group": group,
                    "operation_id": op.get("operationId"),
                    "auth_required": bool(op.get("security")),
                }
            )
    groups = sorted(
        {(op.get("tags") or ["Other"])[0] for ops in spec["paths"].values() for op in ops.values()}
    )
    return {
        "count": len(endpoints),
        "endpoints": endpoints,
        "groups": groups,
        "docs": "/docs",
        "openapi": "/openapi.json",
    }


@mcp.tool(annotations=READ)
async def get_enabled_features(ctx: Context) -> dict[str, Any]:
    """Feature flags (SQL Practice, registration, reviews), SQL Practice limits and the behaviour mode."""
    _begin(ctx, "get_enabled_features")
    settings = await _db(_settings_rows)
    return {
        "features": {
            k.removeprefix("features."): v for k, v in settings.items() if k.startswith("features.")
        },
        "sql_practice": {
            k.removeprefix("sql_practice."): v for k, v in settings.items() if k.startswith("sql_practice.")
        },
        "behaviour_mode": settings.get("behaviour.mode", "normal"),
        "persona_behaviours_enabled": (settings.get("behaviour.personas") or {}).get("enabled", True),
    }


@mcp.tool(annotations=READ)
async def get_environment_configuration(ctx: Context) -> dict[str, Any]:
    """Non-secret configuration: environment, version, every runtime setting with its description,
    this MCP server's limits and which tools the caller may use. Never returns passwords or tokens."""
    role = _begin(ctx, "get_environment_configuration")
    settings = get_settings()
    rows = await _db(
        db.fetch_all,
        "SELECT key, value, category, description FROM application_settings ORDER BY category, key",
    )
    public = await backend.get("/config/public")
    return {
        "environment": public["environment"],
        "version": public["version"],
        "demo_credentials_shown": public["show_demo_credentials"],
        "settings": rows,
        "mcp": {
            "caller_role": role,
            "database_role": settings.db_user,
            "max_rows": settings.max_rows,
            "query_timeout_ms": settings.query_timeout_ms,
            "admin_tools_enabled": settings.admin_tools_enabled,
            "admin_tools_available_to_caller": settings.admin_tools_enabled and role == "admin",
        },
    }


# =============================================================================================
# Administrative tools (admin token; executed through the backend REST API)
# =============================================================================================
async def _set_sql_playground(enabled: bool) -> dict[str, Any]:
    result = await _admin_call("PUT", "/admin/settings/features.sql_practice_enabled", {"value": enabled})
    return {"sql_playground_enabled": result["value"]}


@mcp.tool(annotations=ADMIN)
async def enable_sql_playground(ctx: Context) -> dict[str, Any]:
    """Show the SQL Practice section (UI and /api/v1/sql-practice)."""
    _begin(ctx, "enable_sql_playground", admin=True)
    return await _set_sql_playground(True)


@mcp.tool(annotations=ADMIN)
async def disable_sql_playground(ctx: Context) -> dict[str, Any]:
    """Hide the SQL Practice section; its API then answers 403 FEATURE_DISABLED."""
    _begin(ctx, "disable_sql_playground", admin=True)
    return await _set_sql_playground(False)


@mcp.tool(annotations=ADMIN)
async def enable_slow_mode(
    ctx: Context,
    delay_ms: Annotated[int, Field(ge=1, le=60000, description="Delay in milliseconds")] = 1500,
    endpoint: Annotated[
        str | None,
        Field(description="Only this API path prefix, e.g. '/api/v1/products'; omit for every API call"),
    ] = None,
) -> dict[str, Any]:
    """Delay API responses: every /api request, or only one endpoint (path prefix). Other latency
    settings are kept."""
    _begin(ctx, "enable_slow_mode", admin=True, delay_ms=delay_ms, endpoint=endpoint)
    slow = (await _admin_call("GET", "/admin/behaviour"))["slow"]
    if endpoint:
        slow["endpoint_delays"] = {**slow["endpoint_delays"], endpoint.rstrip("/"): delay_ms}
    else:
        slow["api_delay_ms"] = delay_ms
    return _behaviour_summary(await _admin_call("PUT", "/admin/behaviour/slow", slow))


@mcp.tool(annotations=ADMIN)
async def disable_slow_mode(ctx: Context) -> dict[str, Any]:
    """Remove every delay (global, API, database and per-endpoint)."""
    _begin(ctx, "disable_slow_mode", admin=True)
    body = {"global_delay_ms": 0, "api_delay_ms": 0, "db_delay_ms": 0, "endpoint_delays": {}}
    return _behaviour_summary(await _admin_call("PUT", "/admin/behaviour/slow", body))


@mcp.tool(annotations=ADMIN)
async def enable_chaos_mode(
    ctx: Context,
    failure_rate: Annotated[int, Field(ge=1, le=100, description="% of API requests answered with 500")] = 20,
    timeout_rate: Annotated[
        int, Field(ge=0, le=100, description="% of API requests that time out (504)")
    ] = 0,
    seed: Annotated[int | None, Field(description="Set to make the failure sequence repeatable")] = None,
    endpoint: Annotated[
        str | None, Field(description="Only this API path prefix; omit for every API call")
    ] = None,
) -> dict[str, Any]:
    """Inject intermittent failures (500) and optional timeouts (504) into API requests. The
    Behaviour Controller endpoints and health checks are never affected."""
    _begin(
        ctx, "enable_chaos_mode", admin=True, failure_rate=failure_rate, timeout_rate=timeout_rate, seed=seed
    )
    chaos = (await _admin_call("GET", "/admin/behaviour"))["chaos"]
    if endpoint:
        chaos["endpoint_failures"] = {**chaos["endpoint_failures"], endpoint.rstrip("/"): failure_rate}
    else:
        chaos["failure_rate"] = failure_rate
    chaos["timeout_rate"] = timeout_rate
    if seed is not None:
        chaos["seed"] = seed
    return _behaviour_summary(await _admin_call("PUT", "/admin/behaviour/chaos", chaos))


@mcp.tool(annotations=ADMIN)
async def disable_chaos_mode(ctx: Context) -> dict[str, Any]:
    """Stop all failure injection (global and per-endpoint)."""
    _begin(ctx, "disable_chaos_mode", admin=True)
    body = {
        "failure_rate": 0,
        "timeout_rate": 0,
        "timeout_ms": 10000,
        "endpoint_failures": {},
        "fail_after_processing": False,
        "seed": None,
    }
    return _behaviour_summary(await _admin_call("PUT", "/admin/behaviour/chaos", body))


@mcp.tool(annotations=ADMIN)
async def apply_behaviour_profile(
    ctx: Context,
    profile: Annotated[
        Literal["normal", "slow", "unstable", "broken", "clean"],
        Field(description="'clean' = no simulation and persona behaviours off (best for repeatable tests)"),
    ],
) -> dict[str, Any]:
    """Replace the whole behaviour configuration with a named profile."""
    _begin(ctx, "apply_behaviour_profile", admin=True, profile=profile)
    return _behaviour_summary(await _admin_call("POST", f"/admin/behaviour/profiles/{profile}", {}))


@mcp.tool(annotations=DESTRUCTIVE)
async def reset_test_database(
    ctx: Context,
    confirm: Annotated[
        str, Field(description='Must be exactly "RESET". Deletes all data changed since the last reset.')
    ],
) -> dict[str, Any]:
    """DESTRUCTIVE: drop all data and reload the original, deterministic seed data (settings return
    to defaults, every session is revoked). Only works on a disposable training environment
    (ALLOW_DESTRUCTIVE_OPERATIONS=true, not production) and only with the administrative token."""
    _begin(ctx, "reset_test_database", admin=True, confirm=confirm)
    if confirm != "RESET":
        raise ToolError('Not confirmed: call again with confirm="RESET" to delete all data and reseed.')
    started = time.perf_counter()
    result = await _admin_call("POST", "/admin/behaviour/reset-database", {"confirm": "RESET"})
    logger.warning("mcp_database_reset")
    return {**result, "duration_ms": round((time.perf_counter() - started) * 1000)}
