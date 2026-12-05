"""Calls to the backend REST API.

Administrative tools never write to the database directly: they call the same Behaviour
Controller and feature-flag endpoints as the admin UI, signed in as a back-office account
(``MCP_BACKEND_ADMIN_USERNAME``, default ``admin_user``). The backend therefore applies its
own permission checks, validation and audit logging. Every request carries an
``X-Request-ID`` starting with ``mcp-``, so MCP actions are easy to find in the audit log.
"""

import asyncio
import uuid
from typing import Any

import httpx2

from qa_mcp.config import get_settings

USER_AGENT = "qa-playground-mcp/1.0"


class BackendError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(f"{status} {code}: {message}")
        self.status = status
        self.code = code
        self.message = message


class BackendClient:
    def __init__(self) -> None:
        self._token: str | None = None
        self._lock = asyncio.Lock()

    def _client(self) -> httpx2.AsyncClient:
        return httpx2.AsyncClient(
            base_url=f"{get_settings().backend_url}/api/v1",
            timeout=httpx2.Timeout(120.0, connect=5.0),
            headers={"User-Agent": USER_AGENT},
        )

    @staticmethod
    def _headers(token: str | None = None) -> dict[str, str]:
        headers = {"X-Request-ID": f"mcp-{uuid.uuid4().hex[:24]}"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        return headers

    @staticmethod
    def _raise_for(response: httpx2.Response) -> None:
        if response.is_success:
            return
        try:
            error = response.json()["error"]
            raise BackendError(response.status_code, error["code"], error["message"])
        except (ValueError, KeyError, TypeError):
            raise BackendError(response.status_code, "HTTP_ERROR", response.text[:200]) from None

    async def get(self, path: str) -> Any:
        async with self._client() as client:
            response = await client.get(path, headers=self._headers())
        self._raise_for(response)
        return response.json()

    async def openapi(self) -> dict[str, Any]:
        async with httpx2.AsyncClient(base_url=get_settings().backend_url, timeout=30.0) as client:
            response = await client.get("/openapi.json", headers=self._headers())
        self._raise_for(response)
        return response.json()

    async def _login(self) -> str:
        settings = get_settings()
        async with self._client() as client:
            response = await client.post(
                "/auth/login",
                json={
                    "username": settings.backend_admin_username,
                    "password": settings.backend_admin_password,
                },
                headers=self._headers(),
            )
        self._raise_for(response)
        return response.json()["access_token"]

    async def admin(self, method: str, path: str, body: Any = None) -> Any:
        """Call an admin endpoint; signs in on first use and again when the token has expired."""
        for attempt in (1, 2):
            async with self._lock:
                if self._token is None:
                    self._token = await self._login()
                token = self._token
            async with self._client() as client:
                response = await client.request(method, path, json=body, headers=self._headers(token))
            if response.status_code == 401 and attempt == 1:
                self._token = None  # expired, or sessions were revoked by a database reset
                continue
            self._raise_for(response)
            return None if response.status_code == 204 else response.json()
        raise AssertionError("unreachable")


backend = BackendClient()
