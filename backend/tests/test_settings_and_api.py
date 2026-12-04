"""Settings and feature flags, the endpoints added for full API coverage, and the OpenAPI document."""

import pytest

from app import cli
from app.db.session import get_session_factory
from app.services.settings_service import get_setting
from tests.conftest import admin_headers, auth_headers, checkout, login, new_customer, product_id

SETTINGS = "/api/v1/admin/settings"


@pytest.fixture
def admin(client) -> dict[str, str]:
    return admin_headers(client)


def put_setting(client, admin, key, value):
    return client.put(f"{SETTINGS}/{key}", json={"value": value}, headers=admin)


# --- Settings API -----------------------------------------------------------------------------
def test_settings_require_permission(client):
    support = auth_headers(login(client, "support_user")["access_token"])
    assert client.get(SETTINGS, headers=support).status_code == 403
    assert client.get(SETTINGS).status_code == 401


def test_list_and_get_settings(client, admin):
    body = client.get(SETTINGS, headers=admin).json()
    keys = {item["key"] for item in body}
    assert {"features.sql_practice_enabled", "sql_practice.max_rows", "behaviour.mode"} <= keys
    features = client.get(SETTINGS, params={"category": "features"}, headers=admin).json()
    assert {item["category"] for item in features} == {"features"}
    one = client.get(f"{SETTINGS}/sql_practice.max_rows", headers=admin).json()
    assert one["value"] == 500
    assert one["default"] == 500
    assert one["is_default"] is True
    assert one["editable"] is True


def test_update_is_validated_audited_and_public(client, admin):
    headers = {**admin, "X-Request-ID": "settings-update-test"}
    response = client.put(f"{SETTINGS}/features.reviews_enabled", json={"value": False}, headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["value"] is False
    assert body["is_default"] is False
    assert body["updated_by"] == "admin_user"
    assert client.get("/api/v1/config/public").json()["settings"]["features.reviews_enabled"] is False

    logs = client.get(
        "/api/v1/admin/audit-logs", params={"request_id": "settings-update-test"}, headers=admin
    ).json()["items"]
    assert logs[0]["action"] == "settings.updated"
    assert logs[0]["details"] == {"old": True, "new": False, "source": "api"}

    reset = client.delete(f"{SETTINGS}/features.reviews_enabled", headers=admin).json()
    assert reset["value"] is True
    assert reset["is_default"] is True


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("features.sql_practice_enabled", "false"),  # a string is not a boolean
        ("features.sql_practice_enabled", 0),
        ("sql_practice.max_rows", 0),
        ("sql_practice.max_rows", 10_000),
        ("sql_practice.timeout_ms", "5000"),
        ("store.return_window_days", None),
    ],
)
def test_invalid_values_are_rejected(client, admin, key, value):
    response = put_setting(client, admin, key, value)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_SETTING_VALUE"


def test_behaviour_settings_are_not_editable_here(client, admin):
    response = put_setting(client, admin, "behaviour.mode", "slow")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "SETTING_NOT_EDITABLE"


def test_unknown_setting(client, admin):
    response = put_setting(client, admin, "features.nope", True)
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "SETTING_NOT_FOUND"


def test_registration_flag_is_enforced(client, admin):
    assert put_setting(client, admin, "features.registration_enabled", False).status_code == 200
    try:
        response = client.post(
            "/api/v1/auth/register",
            json={
                "username": "blocked_signup",
                "email": "blocked_signup@example.com",
                "password": "Str0ngPassw0rd",
                "first_name": "B",
                "last_name": "S",
            },
        )
        assert response.status_code == 403
        assert response.json()["error"]["code"] == "REGISTRATION_DISABLED"
    finally:
        client.delete(f"{SETTINGS}/features.registration_enabled", headers=admin)


def test_max_quantity_setting_is_enforced(client, admin):
    customer = new_customer(client, with_address=False)
    assert put_setting(client, admin, "store.max_quantity_per_item", 2).status_code == 200
    try:
        response = client.post(
            "/api/v1/cart/items",
            json={"product_id": product_id(client, "AUD-002"), "quantity": 3},
            headers=customer["headers"],
        )
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "QUANTITY_LIMIT_EXCEEDED"
    finally:
        client.delete(f"{SETTINGS}/store.max_quantity_per_item", headers=admin)


def test_default_low_stock_threshold_is_used_for_new_products(client, admin):
    assert put_setting(client, admin, "store.low_stock_threshold_default", 7).status_code == 200
    try:
        response = client.post(
            "/api/v1/admin/products",
            json={
                "sku": "THR-001",
                "name": "Threshold test",
                "description": "Created to test the default low-stock threshold.",
                "price": 5,
                "category_ids": [1],
            },
            headers=admin,
        )
        assert response.status_code == 201, response.text
        assert response.json()["low_stock_threshold"] == 7
    finally:
        client.delete(f"{SETTINGS}/store.low_stock_threshold_default", headers=admin)


def test_cli_feature_command(capsys):
    assert cli.main(["feature", "sql-practice", "off"]) == 0
    with get_session_factory()() as db:
        assert get_setting(db, "features.sql_practice_enabled") is False
    assert cli.main(["feature", "sql-practice", "on"]) == 0
    with get_session_factory()() as db:
        assert get_setting(db, "features.sql_practice_enabled") is True
    assert "sql-practice: enabled" in capsys.readouterr().out
    assert cli.main(["set-setting", "sql_practice.max_rows", "0"]) == 1
    assert cli.main(["set-setting", "sql_practice.max_rows", "500"]) == 0


# --- Endpoints added for full coverage ----------------------------------------------------------
def test_category_get_and_patch(client, admin):
    category = client.get("/api/v1/admin/categories/2", headers=admin)
    assert category.status_code == 200
    original_order = category.json()["display_order"]
    patched = client.patch("/api/v1/admin/categories/2", json={"display_order": 42}, headers=admin)
    assert patched.status_code == 200, patched.text
    assert patched.json()["display_order"] == 42
    assert patched.json()["name"] == category.json()["name"]
    client.patch("/api/v1/admin/categories/2", json={"display_order": original_order}, headers=admin)
    assert client.get("/api/v1/admin/categories/9999", headers=admin).status_code == 404


def test_inventory_get(client, admin):
    pid = product_id(client, "HOM-003")
    body = client.get(f"/api/v1/admin/inventory/{pid}", headers=admin).json()
    assert body["sku"] == "HOM-003"
    assert body["version"] >= 1
    missing = client.get("/api/v1/admin/inventory/999999", headers=admin)
    assert missing.status_code == 404


@pytest.mark.parametrize("resource", ["returns", "reviews", "payments"])
def test_admin_get_one(client, admin, resource):
    first = client.get(f"/api/v1/admin/{resource}", headers=admin).json()["items"][0]
    one = client.get(f"/api/v1/admin/{resource}/{first['id']}", headers=admin)
    assert one.status_code == 200
    assert one.json() == first
    assert client.get(f"/api/v1/admin/{resource}/999999", headers=admin).status_code == 404


def test_customer_payments(client):
    customer = new_customer(client)
    client.post(
        "/api/v1/cart/items",
        json={"product_id": product_id(client, "AUD-002"), "quantity": 1},
        headers=customer["headers"],
    )
    order = checkout(client, customer).json()
    payments = client.get("/api/v1/payments", headers=customer["headers"]).json()
    assert payments["total"] == 1
    assert payments["items"][0]["order_number"] == order["order_number"]
    assert payments["items"][0]["status"] == "captured"
    for_order = client.get(f"/api/v1/orders/{order['id']}/payments", headers=customer["headers"]).json()
    assert [p["id"] for p in for_order] == [payments["items"][0]["id"]]
    stranger = new_customer(client, with_address=False)
    assert (
        client.get(f"/api/v1/orders/{order['id']}/payments", headers=stranger["headers"]).status_code == 404
    )


# --- OpenAPI ------------------------------------------------------------------------------------
def test_openapi_is_complete(client):
    spec = client.get("/openapi.json").json()
    declared_tags = {tag["name"] for tag in spec["tags"]}
    operations = [(path, method, op) for path, ops in spec["paths"].items() for method, op in ops.items()]
    assert len(operations) >= 100
    ids = [op["operationId"] for _, _, op in operations]
    assert len(ids) == len(set(ids))
    for path, method, op in operations:
        assert op.get("summary"), f"{method} {path} has no summary"
        assert op["tags"][0] in declared_tags, f"{method} {path} uses an undeclared tag"
        if op.get("security"):
            assert "401" in op["responses"], f"{method} {path} does not document 401"
    methods = {method for _, method, _ in operations}
    assert methods >= {"get", "post", "put", "patch", "delete"}
