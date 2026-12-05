"""Behaviour Controller: profiles, slow and unstable modes, defects, persona behaviours, CLI, reset."""

import time
import uuid

import pytest

from app import cli
from app.db.session import get_session_factory
from app.services import behaviour_service
from tests.conftest import (
    ADDRESS,
    VISA_OK,
    admin_headers,
    auth_headers,
    checkout,
    login,
    new_customer,
    product_id,
    stock_of,
)

BEHAVIOUR = "/api/v1/admin/behaviour"
HEADER = "X-Simulated-Behaviour"


@pytest.fixture(autouse=True)
def _normal_behaviour():
    """Every test starts and ends in the normal profile with a short performance-glitch delay."""

    def reset() -> None:
        with get_session_factory()() as db:
            behaviour_service.apply_profile(db, "normal", None, source="test")
            behaviour_service.update(
                db, "personas", {"enabled": True, "performance_glitch_delay_ms": 300}, None, source="test"
            )
        behaviour_service.clear_events()

    reset()
    yield
    reset()


@pytest.fixture
def admin(client) -> dict[str, str]:
    return admin_headers(client)


def persona(client, username: str) -> dict[str, str]:
    return auth_headers(login(client, username)["access_token"])


def put(client, admin, area: str, body: dict):
    response = client.put(f"{BEHAVIOUR}/{area}", json=body, headers=admin)
    assert response.status_code == 200, response.text
    return response.json()


def public_config(client) -> dict:
    """The public config, retried on 5xx: in the unstable profile it fails like any other API call."""
    for _ in range(50):
        response = client.get("/api/v1/config/public")
        if response.status_code < 500:
            return response.json()
    raise AssertionError("public config kept failing")


def add(client, headers, sku, quantity=1):
    return client.post(
        "/api/v1/cart/items",
        headers=headers,
        json={"product_id": product_id(client, sku), "quantity": quantity},
    )


# --- API, permissions, profiles -----------------------------------------------------------------
def test_overview_requires_permissions(client, admin):
    support = persona(client, "support_user")
    assert client.get(BEHAVIOUR).status_code == 401
    assert client.get(BEHAVIOUR, headers=persona(client, "standard_user")).status_code == 403
    assert client.get(BEHAVIOUR, headers=support).status_code == 403
    assert client.post(f"{BEHAVIOUR}/profiles/slow", headers=support).status_code == 403
    body = client.get(BEHAVIOUR, headers=admin).json()
    assert body["mode"] == "normal"
    assert body["profiles"] == ["normal", "slow", "unstable", "broken", "clean"]
    assert {d["key"] for d in body["defects_catalog"]} == set(behaviour_service.DEFECTS)
    assert body["database_reset_allowed"] is True


@pytest.mark.parametrize(
    ("profile", "mode"),
    [
        ("normal", "normal"),
        ("slow", "slow"),
        ("unstable", "unstable"),
        ("broken", "broken"),
        ("clean", "clean"),
    ],
)
def test_profiles_set_the_mode_and_are_public(client, admin, profile, mode):
    body = client.post(f"{BEHAVIOUR}/profiles/{profile}", headers=admin).json()
    assert body["mode"] == mode
    public = public_config(client)
    assert public["settings"]["behaviour.mode"] == mode
    assert public["behaviour"]["mode"] == mode
    assert public["behaviour"]["personas_enabled"] is (profile != "clean")
    if profile == "broken":
        assert public["behaviour"]["ui_defects"] == sorted(
            k for k, d in behaviour_service.DEFECTS.items() if d.layer == "ui"
        )
    else:
        assert public["behaviour"]["ui_defects"] == []
    # Internal configuration never leaks through the public endpoint.
    assert "behaviour.chaos" not in public["settings"]


def test_profile_options_and_unknown_profile(client, admin):
    body = client.post(f"{BEHAVIOUR}/profiles/slow", json={"delay_ms": 250}, headers=admin).json()
    assert body["slow"]["api_delay_ms"] == 250
    body = client.post(f"{BEHAVIOUR}/profiles/unstable", json={"failure_rate": 35}, headers=admin).json()
    assert body["chaos"]["failure_rate"] == 35 and body["slow"]["api_delay_ms"] == 0  # profiles replace
    response = client.post(f"{BEHAVIOUR}/profiles/chaotic", headers=admin)
    assert response.status_code == 404 and response.json()["error"]["code"] == "UNKNOWN_PROFILE"


def test_combined_modes_are_custom_and_changes_are_audited(client, admin):
    put(client, admin, "slow", {"api_delay_ms": 10})
    body = put(client, admin, "broken", {"defects": ["ui_price_rounding"]})
    assert body["mode"] == "custom"
    logs = client.get(
        "/api/v1/admin/audit-logs", params={"action": "behaviour.broken_updated"}, headers=admin
    )
    assert logs.json()["items"][0]["details"]["mode"] == "custom"


@pytest.mark.parametrize(
    ("area", "body", "code"),
    [
        ("slow", {"api_delay_ms": -1}, "VALIDATION_ERROR"),
        ("slow", {"api_delay_ms": 60001}, "VALIDATION_ERROR"),
        ("chaos", {"failure_rate": 101}, "VALIDATION_ERROR"),
        ("chaos", {"unknown": 1}, "VALIDATION_ERROR"),
        ("broken", {"defects": ["no_such_defect"]}, "UNKNOWN_DEFECT"),
    ],
)
def test_invalid_configuration_is_rejected(client, admin, area, body, code):
    response = client.put(f"{BEHAVIOUR}/{area}", json=body, headers=admin)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == code


def test_behaviour_keys_stay_read_only_in_the_settings_api(client, admin):
    response = client.put("/api/v1/admin/settings/behaviour.slow", json={"value": {}}, headers=admin)
    assert response.status_code == 409 and response.json()["error"]["code"] == "SETTING_NOT_EDITABLE"


# --- Slow mode ----------------------------------------------------------------------------------
def test_api_delay_is_applied_and_reported(client, admin):
    put(client, admin, "slow", {"api_delay_ms": 300})
    started = time.perf_counter()
    response = client.get("/api/v1/categories")
    assert time.perf_counter() - started >= 0.3
    assert response.status_code == 200
    assert response.headers[HEADER] == "slow:300ms"
    events = client.get(f"{BEHAVIOUR}/events", headers=admin).json()
    assert events[0]["kind"] == "slow" and events[0]["path"] == "/api/v1/categories"
    assert events[0]["request_id"] == response.headers["X-Request-ID"]


def test_endpoint_delay_matches_path_prefix_only(client, admin):
    put(client, admin, "slow", {"endpoint_delays": {"/api/v1/products": 200}})
    assert client.get("/api/v1/products/facets").headers[HEADER] == "slow:200ms"
    assert HEADER not in client.get("/api/v1/categories").headers
    # A prefix only matches whole path segments: /api/v1/products-x is not under /api/v1/products.
    assert behaviour_service._match("/api/v1/products-x", {"/api/v1/products": 1}) == 0


def test_database_delay(client, admin):
    put(client, admin, "slow", {"db_delay_ms": 200})
    response = client.get("/api/v1/categories")
    assert response.headers[HEADER] == "slow:db:200ms"


def test_health_and_controller_are_never_slowed(client, admin):
    put(client, admin, "slow", {"global_delay_ms": 2000})
    started = time.perf_counter()
    assert client.get("/api/v1/health").status_code == 200
    assert client.get(BEHAVIOUR, headers=admin).status_code == 200
    assert time.perf_counter() - started < 1.5


# --- Unstable mode ------------------------------------------------------------------------------
def test_full_failure_rate_rejects_api_requests_but_not_the_controller(client, admin):
    put(client, admin, "chaos", {"failure_rate": 100})
    response = client.get("/api/v1/categories")
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "INTERNAL_ERROR"
    assert response.json()["error"]["request_id"] == response.headers["X-Request-ID"]
    assert response.headers[HEADER] == "chaos:500"
    # The controller still works, so chaos can always be switched off again.
    assert client.post(f"{BEHAVIOUR}/profiles/normal", headers=admin).status_code == 200
    assert client.get("/api/v1/categories").status_code == 200


def test_endpoint_failure_only_hits_that_endpoint(client, admin):
    put(client, admin, "chaos", {"endpoint_failures": {"/api/v1/categories": 100}})
    assert client.get("/api/v1/categories").status_code == 500
    assert client.get("/api/v1/products").status_code == 200


def test_seeded_chaos_is_repeatable(client, admin):
    def run() -> list[int]:
        put(client, admin, "chaos", {"failure_rate": 50, "seed": 7})
        return [client.get("/api/v1/categories").status_code for _ in range(12)]

    first, second = run(), run()
    assert first == second
    assert {200, 500} == set(first)


def test_timeout_simulation(client, admin):
    put(client, admin, "chaos", {"timeout_rate": 100, "timeout_ms": 300})
    started = time.perf_counter()
    response = client.get("/api/v1/categories")
    assert time.perf_counter() - started >= 0.3
    assert response.status_code == 504 and response.json()["error"]["code"] == "GATEWAY_TIMEOUT"


def test_fail_after_processing_still_changes_data(client, admin):
    customer = new_customer(client)
    add(client, customer["headers"], "BOO-002")
    put(
        client,
        admin,
        "chaos",
        {"endpoint_failures": {"/api/v1/checkout": 100}, "fail_after_processing": True},
    )
    key = f"retry-{uuid.uuid4().hex}"
    first = checkout(client, customer, key=key)
    assert first.status_code == 500 and first.headers[HEADER] == "chaos:500-after-processing"
    put(client, admin, "chaos", {})
    # The order was created although the client saw a 500: retrying with the same key is safe.
    retry = checkout(client, customer, key=key)
    assert retry.status_code == 200 and retry.headers["Idempotent-Replayed"] == "true"


# --- Broken mode --------------------------------------------------------------------------------
def test_defect_cart_tax_miscalculated(client, admin):
    customer = new_customer(client)
    normal = add(client, customer["headers"], "SPO-004", 3).json()["totals"]
    assert normal["tax_total"] == 4.56
    put(client, admin, "broken", {"defects": ["cart_tax_miscalculated"]})
    response = client.get("/api/v1/cart", headers=customer["headers"])
    assert response.json()["totals"]["tax_total"] == 10.25  # 18% of 56.97
    assert response.headers[HEADER] == "defect:cart_tax_miscalculated"
    order = checkout(client, customer).json()
    assert order["tax_total"] == 4.56  # the order is right, so cart and order disagree


def test_defect_search_case_sensitive(client, admin):
    assert client.get("/api/v1/products", params={"q": "WIRELESS"}).json()["total"] > 0
    put(client, admin, "broken", {"defects": ["search_case_sensitive"]})
    assert client.get("/api/v1/products", params={"q": "WIRELESS"}).json()["total"] == 0
    assert client.get("/api/v1/products", params={"q": "Wireless"}).json()["total"] > 0


def test_defect_pagination_overlap(client, admin):
    page1 = client.get("/api/v1/products", params={"page": 1, "page_size": 5}).json()["items"]
    put(client, admin, "broken", {"defects": ["pagination_overlap"]})
    page2 = client.get("/api/v1/products", params={"page": 2, "page_size": 5}).json()["items"]
    assert page2[0]["id"] == page1[-1]["id"]


def test_defect_price_sort_reversed(client, admin):
    put(client, admin, "broken", {"defects": ["price_sort_reversed"]})
    prices = [
        p["price"] for p in client.get("/api/v1/products", params={"sort": "price_asc"}).json()["items"]
    ]
    assert prices == sorted(prices, reverse=True)


def test_defect_cancel_keeps_stock(client, admin):
    customer = new_customer(client)
    add(client, customer["headers"], "BOO-002")
    before = stock_of(client, "BOO-002")
    order = checkout(client, customer).json()
    put(client, admin, "broken", {"defects": ["cancel_keeps_stock"]})
    cancelled = client.post(
        f"/api/v1/orders/{order['id']}/cancel",
        json={"reason": "Changed my mind"},
        headers=customer["headers"],
    )
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
    assert stock_of(client, "BOO-002") == before - 1  # not restored


def test_defect_cart_ignores_stock(client, admin):
    customer = new_customer(client)
    put(client, admin, "broken", {"defects": ["cart_ignores_stock"]})
    response = add(client, customer["headers"], "AUD-004", 5)  # only 4 in stock
    assert response.status_code == 201
    assert checkout(client, customer).json()["error"]["code"] == "INSUFFICIENT_STOCK"


def test_ui_defects_do_not_change_the_api(client, admin):
    put(client, admin, "broken", {"defects": ["ui_price_rounding", "ui_cart_badge_stale"]})
    response = client.get("/api/v1/products")
    assert HEADER not in response.headers
    assert client.get("/api/v1/config/public").json()["behaviour"]["ui_defects"] == [
        "ui_cart_badge_stale",
        "ui_price_rounding",
    ]


# --- Personas -----------------------------------------------------------------------------------
def test_standard_user_is_never_affected(client):
    headers = persona(client, "standard_user")
    response = client.get("/api/v1/products", params={"sort": "price_asc"}, headers=headers)
    assert HEADER not in response.headers
    prices = [p["price"] for p in response.json()["items"]]
    assert prices == sorted(prices)


def test_problem_user_sort_is_ignored(client):
    headers = persona(client, "problem_user")
    response = client.get("/api/v1/products", params={"sort": "price_asc"}, headers=headers)
    assert response.headers[HEADER] == "persona:problem_user:sort_ignored"
    featured = client.get("/api/v1/products").json()["items"]
    assert [p["id"] for p in response.json()["items"]] == [p["id"] for p in featured]


def test_problem_user_quantity_update_is_ignored(client):
    headers = persona(client, "problem_user")
    client.delete("/api/v1/cart", headers=headers)
    line = add(client, headers, "BOO-002").json()["items"][0]
    response = client.patch(f"/api/v1/cart/items/{line['id']}", json={"quantity": 3}, headers=headers)
    assert response.status_code == 200
    assert response.json()["items"][0]["quantity"] == 1
    client.delete("/api/v1/cart", headers=headers)


def test_performance_glitch_user_is_slow(client):
    started = time.perf_counter()
    headers = persona(client, "performance_glitch_user")
    assert time.perf_counter() - started >= 0.3  # login
    started = time.perf_counter()
    response = client.get("/api/v1/products", headers=headers)
    assert time.perf_counter() - started >= 0.3
    assert response.headers[HEADER] == "persona:performance_glitch_user:slow_product_list"


def test_error_user_controlled_errors(client):
    headers = persona(client, "error_user")
    client.delete("/api/v1/cart", headers=headers)
    line = add(client, headers, "BOO-002").json()["items"][0]
    removed = client.delete(f"/api/v1/cart/items/{line['id']}", headers=headers)
    assert removed.status_code == 500 and removed.json()["error"]["code"] == "INTERNAL_ERROR"
    assert removed.headers[HEADER] == "persona:error_user:cart_remove_fails"
    assert len(client.get("/api/v1/cart", headers=headers).json()["items"]) == 1  # line kept

    assert client.post("/api/v1/addresses", json=ADDRESS, headers=headers).status_code == 500

    card = client.post(
        "/api/v1/checkout",
        headers=headers,
        json={"shipping_address": ADDRESS, "payment": {"method": "card", "card": VISA_OK}},
    )
    assert card.status_code == 502 and card.json()["error"]["code"] == "PAYMENT_GATEWAY_ERROR"
    paypal = client.post(
        "/api/v1/checkout",
        headers=headers,
        json={"shipping_address": ADDRESS, "payment": {"method": "paypal", "paypal_email": "e@example.com"}},
    )
    assert paypal.status_code == 201


def test_clean_profile_turns_persona_behaviours_off(client, admin):
    client.post(f"{BEHAVIOUR}/profiles/clean", headers=admin)
    headers = persona(client, "problem_user")
    response = client.get("/api/v1/products", params={"sort": "price_asc"}, headers=headers)
    assert HEADER not in response.headers
    prices = [p["price"] for p in response.json()["items"]]
    assert prices == sorted(prices)
    # locked_out_user is an account state, not a behaviour: still locked.
    locked = client.post("/api/v1/auth/login", json={"username": "locked_out_user", "password": "x" * 10})
    assert locked.status_code in (401, 403)


# --- CLI ----------------------------------------------------------------------------------------
def test_cli_behaviour_commands(capsys):
    assert cli.main(["slow", "on", "--delay", "2000"]) == 0
    assert "mode:      slow" in capsys.readouterr().out
    assert cli.main(["api-slow", "/api/v1/products", "3000"]) == 0
    assert cli.main(["chaos", "on", "--failure-rate", "20"]) == 0
    out = capsys.readouterr().out
    assert "mode:      custom" in out and "failure=20%" in out
    assert cli.main(["api-fail", "/api/v1/checkout", "50"]) == 0
    assert cli.main(["broken", "on", "--defects", "ui_price_rounding"]) == 0
    assert cli.main(["broken", "on", "--defects", "nope"]) == 1
    assert "UNKNOWN_DEFECT" in capsys.readouterr().err
    assert cli.main(["api-slow", "products", "100"]) == 1  # must be an /api/ path
    assert (
        cli.main(["slow", "off"]) == 0
        and cli.main(["chaos", "off"]) == 0
        and cli.main(["broken", "off"]) == 0
    )
    assert "mode:      normal" in capsys.readouterr().out
    assert cli.main(["profile", "clean"]) == 0
    assert "personas:  off" in capsys.readouterr().out
    assert cli.main(["personas", "on"]) == 0
    assert "mode:      normal" in capsys.readouterr().out


# --- Database reset -----------------------------------------------------------------------------
def test_reset_database_requires_confirmation_and_permission(client, admin):
    support = persona(client, "support_user")
    assert (
        client.post(f"{BEHAVIOUR}/reset-database", json={"confirm": "RESET"}, headers=support).status_code
        == 403
    )
    response = client.post(f"{BEHAVIOUR}/reset-database", json={"confirm": "yes"}, headers=admin)
    assert response.status_code == 422


def test_reset_database_refused_when_destructive_operations_are_off(client, admin, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "allow_destructive_operations", False)
    response = client.post(f"{BEHAVIOUR}/reset-database", json={"confirm": "RESET"}, headers=admin)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "DESTRUCTIVE_OPERATIONS_DISABLED"


def test_reset_database_restores_seed_data(client, admin):
    customer = new_customer(client)
    client.post(f"{BEHAVIOUR}/profiles/broken", headers=admin)
    response = client.post(f"{BEHAVIOUR}/reset-database", json={"confirm": "RESET"}, headers=admin)
    assert response.status_code == 200, response.text
    assert response.json()["counts"]["products"] >= 30
    # The new customer is gone, the behaviour mode is back to normal and the reset is audited.
    assert client.get("/api/v1/auth/me", headers=customer["headers"]).status_code == 401
    assert client.get("/api/v1/config/public").json()["behaviour"]["mode"] == "normal"
    logs = client.get(
        "/api/v1/admin/audit-logs", params={"action": "database.reset"}, headers=admin_headers(client)
    )
    assert logs.json()["items"][0]["actor_username"] == "admin_user"
