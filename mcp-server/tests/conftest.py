"""Tests run inside the mcp-server container against the live stack (database and backend).

They only read data, except the administrative-tool tests, which change behaviour settings and
always restore the normal profile afterwards. The database reset is only checked for its
refusals; a real reset would wipe the training data.
"""

import os
from collections.abc import AsyncIterator, Iterator
from typing import Any

import httpx2
import pytest
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

from qa_mcp.config import get_settings
from qa_mcp.server import mcp

HTTP_URL = "http://127.0.0.1:8765/mcp"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def role(monkeypatch) -> Iterator[Any]:
    """In-process calls carry no HTTP headers, so the caller's role is MCP_STDIO_ROLE."""

    def set_role(value: str, **env: str) -> None:
        monkeypatch.setenv("MCP_STDIO_ROLE", value)
        for key, val in env.items():
            monkeypatch.setenv(key, val)
        get_settings.cache_clear()

    set_role("reader")
    yield set_role
    get_settings.cache_clear()


@pytest.fixture
async def client(role) -> AsyncIterator[Client]:
    async with Client(mcp) as connected:
        yield connected


def http_client(token: str) -> Client:
    transport = streamable_http_client(
        HTTP_URL, http_client=httpx2.AsyncClient(headers={"Authorization": f"Bearer {token}"}, timeout=60)
    )
    return Client(transport)


async def call(client: Client, tool: str, **arguments: Any) -> dict[str, Any]:
    result = await client.call_tool(tool, arguments)
    assert not result.is_error, result.content[0].text
    return result.structured_content


async def call_error(client: Client, tool: str, **arguments: Any) -> str:
    result = await client.call_tool(tool, arguments)
    assert result.is_error, result.structured_content
    return result.content[0].text


READ_TOKEN = os.environ.get("MCP_READ_TOKEN", "")
ADMIN_TOKEN = os.environ.get("MCP_ADMIN_TOKEN", "")
