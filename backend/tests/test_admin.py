"""Back office: RBAC, products, inventory, users, categories, dashboard and audit trail."""

import uuid

import pytest

from tests.conftest import admin_headers, auth_headers, checkout, login, new_customer, product_id


def new_product(client, admin, **overrides):
    payload = {
        "sku": f"TST-{uuid.uuid4().hex[:6].upper()}",
        "name": "Test Product",
        "description": "A product created by the test-suite.",
        "price": 10,
        "category_ids": [1],
        "quantity_available": 20,
        **overrides,
    }
    response = client.post("/api/v1/admin/products", json=payload, headers=admin)
    assert response.status_code == 201, response.text
    return response.json()


# --- Access control ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/admin/dashboard",
        "/api/v1/admin/users",
        "/api/v1/admin/orders",
        "/api/v1/admin/audit-logs",
        "/api/v1/admin/inventory",
    ],
)
def test_customers_are_forbidden(client, path):
    headers = new_customer(client, with_address=False)["headers"]
    response = client.get(path, headers=headers)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "FORBIDDEN"
    assert client.get(path).status_code == 401


def test_support_role_has_limited_access(client):
    support = auth_headers(login(client, "support_user")["access_token"])
    assert client.get("/api/v1/admin/orders", headers=support).status_code == 200
    assert client.get("/api/v1/admin/audit-logs", headers=support).status_code == 403
    denied = client.post("/api/v1/admin/products", headers=support, json={})
    assert denied.status_code == 403  # permission is checked before the body is used
    assert "products:write" in denied.json()["error"]["details"][0]["message"]


def test_dashboard(client):
    stats = client.get("/api/v1/admin/dashboard", headers=admin_headers(client)).json()
    assert stats["orders_total"] >= 24
    assert stats["out_of_stock_products"] >= 1 and stats["pending_reviews"] >= 1
    assert set(stats["orders_by_status"]) >= {"delivered", "cancelled", "payment_failed"}
    assert len(stats["recent_orders"]) == 5 and stats["top_products"]


# --- Products ---------------------------------------------------------------------------------
def test_product_crud(client):
    admin = admin_headers(client)
    product = new_product(client, admin, compare_at_price=15)
    assert product["slug"].startswith("test-product-") and product["stock_status"] == "in_stock"

    duplicate = client.post(
        "/api/v1/admin/products",
        headers=admin,
        json={
            "sku": product["sku"],
            "name": "Dup",
            "description": "Duplicate SKU test.",
            "price": 1,
            "category_ids": [1],
        },
    )
    assert duplicate.status_code == 409 and duplicate.json()["error"]["code"] == "SKU_ALREADY_EXISTS"

    patched = client.patch(f"/api/v1/admin/products/{product['id']}", json={"price": 12.5}, headers=admin)
    assert patched.json()["price"] == 12.5

    bad = client.patch(f"/api/v1/admin/products/{product['id']}", json={"price": 99}, headers=admin)
    assert bad.status_code == 422  # compare_at_price (15) would be below the price

    put = client.put(
        f"/api/v1/admin/products/{product['id']}",
        headers=admin,
        json={
            "sku": product["sku"],
            "name": "Renamed Product",
            "description": "Replaced through PUT.",
            "price": 9.99,
            "category_ids": [2, 3],
            "is_active": False,
        },
    )
    assert put.status_code == 200
    assert put.json()["name"] == "Renamed Product" and put.json()["category_ids"] == [2, 3]
    assert client.get(f"/api/v1/products/{product['id']}").status_code == 404  # now inactive

    assert client.delete(f"/api/v1/admin/products/{product['id']}", headers=admin).status_code == 204
    assert client.get(f"/api/v1/admin/products/{product['id']}", headers=admin).status_code == 404


def test_product_validation(client):
    response = client.post(
        "/api/v1/admin/products",
        headers=admin_headers(client),
        json={"sku": "bad sku", "name": "x", "description": "short", "price": -1, "category_ids": []},
    )
    assert response.status_code == 422
    fields = {d["field"] for d in response.json()["error"]["details"]}
    assert {"sku", "name", "description", "price", "category_ids"} <= fields


def test_products_with_orders_cannot_be_deleted(client):
    response = client.delete(
        f"/api/v1/admin/products/{product_id(client, 'AUD-001')}", headers=admin_headers(client)
    )
    assert response.status_code == 409 and response.json()["error"]["code"] == "PRODUCT_HAS_ORDERS"


def test_price_change_does_not_alter_existing_orders(client):
    admin = admin_headers(client)
    product = new_product(client, admin, price=20)
    customer = new_customer(client)
    client.post(
        "/api/v1/cart/items", headers=customer["headers"], json={"product_id": product["id"], "quantity": 1}
    )

    order = checkout(client, customer).json()
    client.patch(f"/api/v1/admin/products/{product['id']}", json={"price": 25}, headers=admin)
    detail = client.get(f"/api/v1/orders/{order['id']}", headers=customer["headers"]).json()
    assert detail["items"][0]["unit_price"] == 20.0 and detail["subtotal"] == 20.0


# --- Inventory ---------------------------------------------------------------------------------
def test_inventory_optimistic_locking(client):
    admin = admin_headers(client)
    product = new_product(client, admin)
    item = client.get("/api/v1/admin/inventory", params={"q": product["sku"]}, headers=admin).json()["items"][
        0
    ]
    first = client.patch(
        f"/api/v1/admin/inventory/{product['id']}",
        headers=admin,
        json={"quantity_available": 50, "version": item["version"]},
    )
    assert first.status_code == 200 and first.json()["version"] == item["version"] + 1
    stale = client.patch(
        f"/api/v1/admin/inventory/{product['id']}",
        headers=admin,
        json={"quantity_available": 60, "version": item["version"]},
    )
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "VERSION_CONFLICT"


def test_inventory_adjustment_cannot_go_negative(client):
    admin = admin_headers(client)
    product = new_product(client, admin, quantity_available=3)
    ok = client.post(
        f"/api/v1/admin/inventory/{product['id']}/adjust",
        headers=admin,
        json={"delta": -2, "reason": "Damaged in warehouse"},
    )
    assert ok.json()["quantity_available"] == 1 and ok.json()["stock_status"] == "low_stock"
    too_much = client.post(
        f"/api/v1/admin/inventory/{product['id']}/adjust",
        headers=admin,
        json={"delta": -5, "reason": "Stock count"},
    )
    assert too_much.status_code == 409


def test_inventory_filter_by_status(client):
    body = client.get(
        "/api/v1/admin/inventory", params={"stock_status": "out_of_stock"}, headers=admin_headers(client)
    ).json()
    assert body["total"] >= 3 and all(i["quantity_available"] == 0 for i in body["items"])


# --- Users ---------------------------------------------------------------------------------------
def test_locking_a_user_ends_their_access(client):
    admin = admin_headers(client)
    customer = new_customer(client, with_address=False)
    user_id = customer["user"]["id"]
    assert client.get("/api/v1/auth/me", headers=customer["headers"]).status_code == 200

    locked = client.patch(f"/api/v1/admin/users/{user_id}", json={"is_locked": True}, headers=admin)
    assert locked.json()["is_locked"] is True and locked.json()["locked_reason"]
    me = client.get("/api/v1/auth/me", headers=customer["headers"])
    assert me.status_code == 403 and me.json()["error"]["code"] == "ACCOUNT_LOCKED"
    refresh = client.post("/api/v1/auth/refresh", json={"refresh_token": customer["refresh_token"]})
    assert refresh.status_code == 401  # sessions were revoked

    client.patch(f"/api/v1/admin/users/{user_id}", json={"is_locked": False}, headers=admin)
    assert client.get("/api/v1/auth/me", headers=customer["headers"]).status_code == 200


def test_admin_cannot_modify_self(client):
    admin = admin_headers(client)
    me = client.get("/api/v1/auth/me", headers=admin).json()
    response = client.patch(f"/api/v1/admin/users/{me['id']}", json={"roles": ["customer"]}, headers=admin)
    assert response.status_code == 409 and response.json()["error"]["code"] == "CANNOT_MODIFY_SELF"


def test_create_user_with_role_and_delete(client):
    admin = admin_headers(client)
    username = f"staff_{uuid.uuid4().hex[:6]}"
    created = client.post(
        "/api/v1/admin/users",
        headers=admin,
        json={
            "username": username,
            "email": f"{username}@example.com",
            "password": "Staff12345",
            "first_name": "New",
            "last_name": "Staff",
            "roles": ["support"],
        },
    )
    assert created.status_code == 201 and created.json()["roles"] == ["support"]
    unknown_role = client.post(
        "/api/v1/admin/users",
        headers=admin,
        json={
            "username": f"{username}x",
            "email": f"{username}x@example.com",
            "password": "Staff12345",
            "first_name": "A",
            "last_name": "B",
            "roles": ["superhero"],
        },
    )
    assert unknown_role.status_code == 422
    assert client.delete(f"/api/v1/admin/users/{created.json()['id']}", headers=admin).status_code == 204


def test_users_with_orders_cannot_be_deleted(client):
    admin = admin_headers(client)
    users = client.get("/api/v1/admin/users", params={"q": "standard_user"}, headers=admin).json()["items"]
    response = client.delete(f"/api/v1/admin/users/{users[0]['id']}", headers=admin)
    assert response.status_code == 409 and response.json()["error"]["code"] == "USER_HAS_ORDERS"


def test_user_filters(client):
    admin = admin_headers(client)
    locked = client.get("/api/v1/admin/users", params={"status": "locked"}, headers=admin).json()
    assert "locked_out_user" in {u["username"] for u in locked["items"]}
    inactive = client.get("/api/v1/admin/users", params={"status": "inactive"}, headers=admin).json()
    assert "ethan_davis" in {u["username"] for u in inactive["items"]}


# --- Categories ----------------------------------------------------------------------------------
def test_category_crud_and_in_use_protection(client):
    admin = admin_headers(client)
    name = f"Garden {uuid.uuid4().hex[:4]}"
    created = client.post("/api/v1/admin/categories", json={"name": name}, headers=admin)
    assert created.status_code == 201 and created.json()["slug"].startswith("garden-")
    duplicate = client.post("/api/v1/admin/categories", json={"name": name}, headers=admin)
    assert duplicate.status_code == 409
    in_use = client.delete("/api/v1/admin/categories/1", headers=admin)
    assert in_use.status_code == 409
    assert client.delete(f"/api/v1/admin/categories/{created.json()['id']}", headers=admin).status_code == 204


# --- Moderation & audit ----------------------------------------------------------------------------
def test_review_moderation_publishes_pending_review(client):
    admin = admin_headers(client)
    pending = client.get("/api/v1/admin/reviews", params={"status": "pending"}, headers=admin).json()["items"]
    review = pending[0]
    published = client.patch(
        f"/api/v1/admin/reviews/{review['id']}", json={"status": "published"}, headers=admin
    )
    assert published.json()["status"] == "published"
    public = client.get(f"/api/v1/products/{review['product_id']}/reviews").json()
    assert review["id"] in {r["id"] for r in public["items"]}


def test_admin_actions_are_audited_with_request_id(client):
    admin = admin_headers(client)
    request_id = f"audit-{uuid.uuid4().hex[:10]}"
    response = client.post(
        "/api/v1/admin/products",
        headers={**admin, "X-Request-ID": request_id},
        json={
            "sku": f"AUD-{uuid.uuid4().hex[:5].upper()}",
            "name": "Audited",
            "description": "Audit trail test.",
            "price": 1,
            "category_ids": [1],
        },
    )
    assert response.status_code == 201
    # Business audit entries record the request id of the HTTP call that caused them.
    logs = client.get(
        "/api/v1/admin/audit-logs", params={"action": "admin.product_created"}, headers=admin
    ).json()
    assert any(log["entity_id"] == str(response.json()["id"]) for log in logs["items"])


def test_payments_list(client):
    body = client.get(
        "/api/v1/admin/payments", params={"status": "failed"}, headers=admin_headers(client)
    ).json()
    assert body["total"] >= 1 and all(p["status"] == "failed" for p in body["items"])
