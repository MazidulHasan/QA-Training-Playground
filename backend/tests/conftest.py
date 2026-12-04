"""Test configuration.

Tests run against a real PostgreSQL database named ``<POSTGRES_DB>_test``
(created by the postgres init script), or ``TEST_DATABASE_URL`` if set.
The schema is rebuilt and re-seeded once per test session.
"""

import os

# Configure the environment BEFORE the application is imported.
os.environ["ENVIRONMENT"] = "test"
os.environ["ALLOW_DESTRUCTIVE_OPERATIONS"] = "true"
os.environ["BCRYPT_ROUNDS"] = "4"

from app.core.config import Settings, get_settings  # noqa: E402

_base = Settings()  # type: ignore[call-arg]
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL") or _base.database_url.set(
    database=f"{_base.postgres_db}_test"
).render_as_string(hide_password=False)
get_settings.cache_clear()

from collections.abc import Iterator  # noqa: E402

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.cli import reset_database  # noqa: E402
from app.db.session import get_session_factory  # noqa: E402
from app.main import create_app  # noqa: E402

DEMO_PASSWORD = os.environ.get("DEMO_USER_PASSWORD", "")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")


@pytest.fixture(scope="session", autouse=True)
def _fresh_database() -> None:
    assert get_settings().database_url.database.endswith("_test"), "refusing to reset a non-test database"
    reset_database()


@pytest.fixture(scope="session")
def client() -> Iterator[TestClient]:
    with TestClient(create_app()) as test_client:
        yield test_client


@pytest.fixture
def db() -> Iterator[Session]:
    with get_session_factory()() as session:
        yield session


def login(client: TestClient, username: str, password: str | None = None) -> dict:
    response = client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password if password is not None else DEMO_PASSWORD},
    )
    assert response.status_code == 200, response.text
    return response.json()


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


# --- Phase 2 helpers -----------------------------------------------------------------
VISA_OK = {
    "number": "4242 4242 4242 4242",
    "holder_name": "Test Buyer",
    "expiry_month": 12,
    "expiry_year": 2035,
    "cvc": "123",
}
ADDRESS = {
    "label": "Home",
    "full_name": "Test Buyer",
    "line1": "1 Test Street",
    "city": "Testville",
    "state": "CA",
    "postal_code": "90001",
    "country": "US",
}


def new_customer(client: TestClient, with_address: bool = True) -> dict:
    """Registers a fresh customer and returns {"headers", "user", "address_id"}."""
    import uuid

    username = f"cust_{uuid.uuid4().hex[:10]}"
    password = "Str0ngPassw0rd"
    response = client.post(
        "/api/v1/auth/register",
        json={
            "username": username,
            "email": f"{username}@example.com",
            "password": password,
            "first_name": "Test",
            "last_name": "Buyer",
        },
    )
    assert response.status_code == 201, response.text
    tokens = login(client, username, password)
    headers = auth_headers(tokens["access_token"])
    address_id = None
    if with_address:
        address = client.post("/api/v1/addresses", json=ADDRESS, headers=headers)
        assert address.status_code == 201, address.text
        address_id = address.json()["id"]
    return {
        "headers": headers,
        "user": tokens["user"],
        "address_id": address_id,
        "password": password,
        "refresh_token": tokens["refresh_token"],
    }


def admin_headers(client: TestClient) -> dict[str, str]:
    return auth_headers(login(client, "admin_user", ADMIN_PASSWORD)["access_token"])


def product_id(client: TestClient, sku: str) -> int:
    body = client.get("/api/v1/admin/products", params={"q": sku}, headers=admin_headers(client)).json()
    return next(p["id"] for p in body["items"] if p["sku"] == sku)


def stock_of(client: TestClient, sku: str) -> int:
    body = client.get("/api/v1/admin/inventory", params={"q": sku}, headers=admin_headers(client)).json()
    return next(i["quantity_available"] for i in body["items"] if i["sku"] == sku)


def checkout(client: TestClient, customer: dict, payment: dict | None = None, key: str | None = None):
    headers = dict(customer["headers"])
    if key:
        headers["Idempotency-Key"] = key
    return client.post(
        "/api/v1/checkout",
        headers=headers,
        json={
            "shipping_address_id": customer["address_id"],
            "payment": payment or {"method": "card", "card": VISA_OK},
        },
    )
