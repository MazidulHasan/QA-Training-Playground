"""Authentication, session and persona login behaviour."""

import uuid
from datetime import UTC, datetime, timedelta

import jwt
from sqlalchemy import select

from app.core.config import get_settings
from app.models import AuditLog
from tests.conftest import ADMIN_PASSWORD, DEMO_PASSWORD, auth_headers, login


def _unique(prefix: str = "user") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}"


# --- Login -------------------------------------------------------------------
def test_standard_user_can_log_in(client):
    body = login(client, "standard_user")
    assert body["token_type"] == "bearer"
    assert body["expires_in"] == get_settings().access_token_expire_minutes * 60
    assert body["user"]["username"] == "standard_user"
    assert body["user"]["persona"] == "standard_user"
    assert body["user"]["roles"] == ["customer"]
    assert "orders:place" in body["user"]["permissions"]
    assert "admin:access" not in body["user"]["permissions"]


def test_login_accepts_email_and_is_case_insensitive(client):
    assert login(client, "Standard_User@Playground.Example.COM")["user"]["username"] == "standard_user"


def test_wrong_password_and_unknown_user_return_the_same_error(client):
    wrong = client.post("/api/v1/auth/login", json={"username": "standard_user", "password": "wrong-pass1"})
    unknown = client.post("/api/v1/auth/login", json={"username": "nobody_here", "password": "wrong-pass1"})
    for response in (wrong, unknown):
        assert response.status_code == 401
        assert response.json()["error"]["code"] == "INVALID_CREDENTIALS"
    assert wrong.json()["error"]["message"] == unknown.json()["error"]["message"]


def test_locked_out_user_is_blocked_only_with_correct_password(client):
    blocked = client.post(
        "/api/v1/auth/login", json={"username": "locked_out_user", "password": DEMO_PASSWORD}
    )
    assert blocked.status_code == 403
    assert blocked.json()["error"]["code"] == "ACCOUNT_LOCKED"

    wrong = client.post("/api/v1/auth/login", json={"username": "locked_out_user", "password": "nope12345"})
    assert wrong.status_code == 401


def test_deactivated_user_cannot_log_in(client):
    response = client.post("/api/v1/auth/login", json={"username": "ethan_davis", "password": DEMO_PASSWORD})
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "ACCOUNT_DISABLED"


def test_missing_fields_return_validation_details(client):
    response = client.post("/api/v1/auth/login", json={})
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "VALIDATION_ERROR"
    assert {d["field"] for d in error["details"]} == {"username", "password"}
    assert error["request_id"]


def test_oauth2_form_endpoint_for_swagger(client):
    response = client.post("/api/v1/auth/token", data={"username": "admin_user", "password": ADMIN_PASSWORD})
    assert response.status_code == 200
    assert response.json()["access_token"]


def test_successful_and_failed_logins_are_audited(client, db):
    request_id = f"test-{uuid.uuid4().hex[:12]}"
    client.post(
        "/api/v1/auth/login",
        json={"username": "visual_user", "password": "bad-pass1"},
        headers={"X-Request-ID": request_id},
    )
    entry = db.scalar(select(AuditLog).where(AuditLog.request_id == request_id))
    assert entry is not None
    assert entry.action == "auth.login_failed"
    assert entry.actor_username == "visual_user"


# --- Current user & tokens -----------------------------------------------------
def test_me_requires_authentication(client):
    response = client.get("/api/v1/auth/me")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "NOT_AUTHENTICATED"
    assert response.headers["www-authenticate"] == "Bearer"


def test_me_rejects_malformed_token(client):
    response = client.get("/api/v1/auth/me", headers=auth_headers("not-a-jwt"))
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "TOKEN_INVALID"


def test_me_rejects_expired_token(client):
    settings = get_settings()
    expired = jwt.encode(
        {"sub": "1", "type": "access", "exp": datetime.now(UTC) - timedelta(minutes=1)},
        settings.jwt_secret_key.get_secret_value(),
        algorithm=settings.jwt_algorithm,
    )
    response = client.get("/api/v1/auth/me", headers=auth_headers(expired))
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "TOKEN_EXPIRED"


def test_me_returns_admin_permissions(client):
    token = login(client, "admin_user", ADMIN_PASSWORD)["access_token"]
    me = client.get("/api/v1/auth/me", headers=auth_headers(token)).json()
    assert me["roles"] == ["admin"]
    assert {"admin:access", "database:reset", "settings:write"} <= set(me["permissions"])


def test_refresh_tokens_rotate_and_cannot_be_reused(client):
    first = login(client, "standard_user")
    second = client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert second.status_code == 200
    assert second.json()["refresh_token"] != first["refresh_token"]

    reused = client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert reused.status_code == 401
    assert reused.json()["error"]["code"] == "TOKEN_REVOKED"


def test_logout_revokes_refresh_token_and_is_idempotent(client):
    tokens = login(client, "standard_user")
    for _ in range(2):
        assert (
            client.post("/api/v1/auth/logout", json={"refresh_token": tokens["refresh_token"]}).status_code
            == 204
        )
    response = client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert response.json()["error"]["code"] == "TOKEN_REVOKED"


# --- Registration ----------------------------------------------------------------
def test_register_then_login(client):
    username = _unique()
    payload = {
        "username": username.upper(),  # normalised to lower case
        "email": f"{username}@Example.com",
        "password": "Str0ngPassw0rd",
        "first_name": " Jamie ",
        "last_name": "Doe",
    }
    response = client.post("/api/v1/auth/register", json=payload)
    assert response.status_code == 201, response.text
    user = response.json()
    assert user["username"] == username
    assert user["email"] == f"{username}@example.com"
    assert user["first_name"] == "Jamie"
    assert user["roles"] == ["customer"]
    assert login(client, username, "Str0ngPassw0rd")["user"]["id"] == user["id"]


def test_register_duplicate_returns_conflict_with_field_details(client):
    response = client.post(
        "/api/v1/auth/register",
        json={
            "username": "standard_user",
            "email": "standard_user@playground.example.com",
            "password": "Str0ngPassw0rd",
            "first_name": "A",
            "last_name": "B",
        },
    )
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "USER_ALREADY_EXISTS"
    assert {d["field"] for d in error["details"]} == {"username", "email"}


def test_register_validates_input(client):
    response = client.post(
        "/api/v1/auth/register",
        json={
            "username": "x",
            "email": "not-an-email",
            "password": "short",
            "first_name": "",
            "last_name": "B",
        },
    )
    assert response.status_code == 422
    fields = {d["field"] for d in response.json()["error"]["details"]}
    assert {"username", "email", "password", "first_name"} <= fields


def test_register_rejects_password_without_digit(client):
    response = client.post(
        "/api/v1/auth/register",
        json={
            "username": _unique(),
            "email": f"{_unique()}@example.com",
            "password": "OnlyLetters",
            "first_name": "A",
            "last_name": "B",
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["details"][0]["field"] == "password"


# --- Demo accounts -----------------------------------------------------------------
def test_demo_accounts_list_all_personas(client):
    body = client.get("/api/v1/auth/demo-accounts").json()
    assert body["enabled"] is True
    accounts = {a["username"]: a for a in body["accounts"]}
    assert {
        "standard_user",
        "locked_out_user",
        "problem_user",
        "performance_glitch_user",
        "error_user",
        "visual_user",
        "admin_user",
    } <= set(accounts)
    assert accounts["admin_user"]["password"] == ADMIN_PASSWORD
    assert accounts["standard_user"]["password"] == DEMO_PASSWORD
