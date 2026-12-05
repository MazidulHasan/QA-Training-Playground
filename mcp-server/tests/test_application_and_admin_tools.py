"""Application tools, administrative tools and their authorization."""

import json

import pytest

from qa_mcp.backend import backend
from tests.conftest import ADMIN_TOKEN, READ_TOKEN, call, call_error

pytestmark = pytest.mark.anyio

ADMIN_TOOLS = {
    "enable_sql_playground": {},
    "disable_sql_playground": {},
    "enable_slow_mode": {},
    "disable_slow_mode": {},
    "enable_chaos_mode": {},
    "disable_chaos_mode": {},
    "apply_behaviour_profile": {"profile": "normal"},
    "reset_test_database": {"confirm": "RESET"},
}


@pytest.fixture
async def admin(client, role):
    """An admin client; the normal profile and SQL Practice are restored afterwards."""
    role("admin")
    yield client
    await call(client, "apply_behaviour_profile", profile="normal")
    await call(client, "enable_sql_playground")


# --- Application tools ------------------------------------------------------------------------
async def test_application_state(client):
    body = await call(client, "get_application_state")
    assert body["health"]["status"] == "ok"
    assert body["behaviour"]["mode"] in {"normal", "clean", "slow", "unstable", "broken", "custom"}
    assert body["counts"]["products"] >= 30
    assert "sql_practice_enabled" in body["features"]


async def test_api_endpoints(client):
    everything = await call(client, "get_api_endpoints")
    assert everything["count"] >= 100 and "Cart" in everything["groups"]
    cart = await call(client, "get_api_endpoints", tag="cart")
    assert cart["count"] >= 4 and all(e["group"] == "Cart" for e in cart["endpoints"])
    assert all(e["auth_required"] for e in cart["endpoints"])
    checkout = await call(client, "get_api_endpoints", search="checkout")
    assert any(e["method"] == "POST" and e["path"] == "/api/v1/checkout" for e in checkout["endpoints"])
    public = await call(client, "get_api_endpoints", search="/api/v1/products")
    assert any(not e["auth_required"] for e in public["endpoints"])


async def test_enabled_features(client):
    body = await call(client, "get_enabled_features")
    assert set(body["features"]) >= {"sql_practice_enabled", "registration_enabled", "reviews_enabled"}
    assert body["sql_practice"]["max_rows"] >= 1


async def test_environment_configuration_never_leaks_secrets(client):
    body = await call(client, "get_environment_configuration")
    assert body["mcp"]["database_role"] == "qa_readonly"
    assert body["mcp"]["caller_role"] == "reader"
    assert body["mcp"]["admin_tools_available_to_caller"] is False
    dumped = json.dumps(body)
    for secret in (READ_TOKEN, ADMIN_TOKEN):
        assert secret and secret not in dumped
    assert "password" not in {k.lower() for k in body}


# --- Authorization ----------------------------------------------------------------------------
@pytest.mark.parametrize(("tool", "arguments"), ADMIN_TOOLS.items())
async def test_reader_cannot_use_admin_tools(client, tool, arguments):
    message = await call_error(client, tool, **arguments)
    assert "administrative token" in message


async def test_admin_tools_are_off_in_production(client, role):
    role("admin", ENVIRONMENT="production")
    message = await call_error(client, "enable_slow_mode")
    assert "administrative tools are off" in message


# --- Administrative tools ---------------------------------------------------------------------
async def test_sql_playground_toggle(admin):
    assert (await call(admin, "disable_sql_playground")) == {"sql_playground_enabled": False}
    public = await backend.get("/config/public")
    assert public["settings"]["features.sql_practice_enabled"] is False
    assert (await call(admin, "enable_sql_playground")) == {"sql_playground_enabled": True}


async def test_slow_mode(admin):
    body = await call(admin, "enable_slow_mode", delay_ms=250, endpoint="/api/v1/products/")
    assert body["mode"] == "slow" and body["slow"]["endpoint_delays"] == {"/api/v1/products": 250}
    body = await call(admin, "enable_slow_mode", delay_ms=100)
    assert body["slow"]["api_delay_ms"] == 100 and body["slow"]["endpoint_delays"]  # both kept
    body = await call(admin, "disable_slow_mode")
    assert body["mode"] == "normal" and body["slow"]["endpoint_delays"] == {}


async def test_chaos_mode(admin):
    body = await call(admin, "enable_chaos_mode", failure_rate=30, timeout_rate=0, seed=7)
    assert body["mode"] == "unstable" and body["chaos"]["failure_rate"] == 30 and body["chaos"]["seed"] == 7
    body = await call(admin, "disable_chaos_mode")
    assert body["mode"] == "normal" and body["chaos"]["failure_rate"] == 0


async def test_profiles_and_audit(admin):
    assert (await call(admin, "apply_behaviour_profile", profile="clean"))["mode"] == "clean"
    logs = await backend.admin("GET", "/admin/audit-logs?action=behaviour.profile_applied&page_size=1")
    entry = logs["items"][0]
    assert entry["actor_username"] == "admin_user" and entry["request_id"].startswith("mcp-")


async def test_invalid_admin_input_is_reported(admin):
    message = await call_error(admin, "enable_slow_mode", delay_ms=0)
    assert "delay_ms" in message
    message = await call_error(admin, "apply_behaviour_profile", profile="chaotic")
    assert "profile" in message


async def test_reset_requires_exact_confirmation(admin):
    message = await call_error(admin, "reset_test_database", confirm="yes")
    assert 'confirm="RESET"' in message
