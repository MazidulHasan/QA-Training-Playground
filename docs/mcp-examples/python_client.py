"""Minimal Python MCP client for the QA Playground (pip install "mcp==2.3.0").

    QA_MCP_TOKEN=<token from `make mcp-info`> python python_client.py
"""

import asyncio
import os

import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

URL = os.environ.get("QA_MCP_URL", "http://localhost:8765/mcp")


async def main() -> None:
    http = httpx2.AsyncClient(headers={"Authorization": f"Bearer {os.environ['QA_MCP_TOKEN']}"}, timeout=60)
    async with Client(streamable_http_client(URL, http_client=http)) as client:
        tools = await client.list_tools()
        print("Tools:", ", ".join(tool.name for tool in tools.tools))

        state = await client.call_tool("get_application_state", {})
        print("Behaviour mode:", state.structured_content["behaviour"]["mode"])

        result = await client.call_tool(
            "execute_read_query",
            {"sql": "SELECT status, count(*) AS orders FROM orders GROUP BY status ORDER BY status"},
        )
        for status, count in result.structured_content["rows"]:
            print(f"{status:>15}  {count}")


if __name__ == "__main__":
    asyncio.run(main())
