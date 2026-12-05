"""The Streamable HTTP endpoint as real clients use it: tokens, roles and host checks."""

import httpx2
import pytest

from tests.conftest import ADMIN_TOKEN, HTTP_URL, READ_TOKEN, http_client

pytestmark = pytest.mark.anyio

INITIALIZE = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "t", "version": "1"},
    },
}
JSON_HEADERS = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}


@pytest.mark.parametrize("authorization", [None, "Bearer wrong-token", f"Basic {READ_TOKEN}", "Bearer"])
async def test_requests_without_a_valid_token_get_401(authorization):
    headers = dict(JSON_HEADERS)
    if authorization is not None:
        headers["Authorization"] = authorization
    async with httpx2.AsyncClient() as http:
        response = await http.post(HTTP_URL, json=INITIALIZE, headers=headers)
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Bearer")
    assert "MCP_SETUP" in response.json()["message"]


async def test_health_check_needs_no_token():
    async with httpx2.AsyncClient() as http:
        response = await http.get("http://127.0.0.1:8765/healthz")
    assert response.status_code == 200 and response.json() == {"status": "ok"}


async def test_foreign_host_header_is_rejected():
    """DNS-rebinding protection: a valid token from a page on another host is still refused."""
    headers = {**JSON_HEADERS, "Authorization": f"Bearer {READ_TOKEN}", "Host": "evil.example.com"}
    async with httpx2.AsyncClient() as http:
        response = await http.post(HTTP_URL, json=INITIALIZE, headers=headers)
    assert response.status_code in (403, 421)


async def test_reader_token_end_to_end():
    async with http_client(READ_TOKEN) as client:
        tools = {tool.name for tool in (await client.list_tools()).tools}
        assert {"execute_read_query", "reset_test_database"} <= tools
        result = await client.call_tool("execute_read_query", {"sql": "SELECT count(*) AS n FROM products"})
        assert not result.is_error and result.structured_content["rows"][0][0] >= 30
        denied = await client.call_tool("disable_slow_mode", {})
        assert denied.is_error and "administrative token" in denied.content[0].text


async def test_admin_token_end_to_end():
    async with http_client(ADMIN_TOKEN) as client:
        config = await client.call_tool("get_environment_configuration", {})
        assert config.structured_content["mcp"]["caller_role"] == "admin"
        result = await client.call_tool("disable_slow_mode", {})
        assert not result.is_error, result.content[0].text


async def test_tool_annotations_describe_risk():
    async with http_client(READ_TOKEN) as client:
        tools = {tool.name: tool for tool in (await client.list_tools()).tools}
    assert tools["execute_read_query"].annotations.read_only_hint is True
    assert tools["reset_test_database"].annotations.destructive_hint is True
    assert tools["enable_slow_mode"].annotations.read_only_hint is False
