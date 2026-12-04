"""Profile, password change, addresses and notifications."""

from tests.conftest import ADDRESS, login, new_customer


def test_update_profile(client):
    customer = new_customer(client, with_address=False)
    response = client.patch(
        "/api/v1/users/me",
        json={"first_name": "Renamed", "phone": "+1 555 0199"},
        headers=customer["headers"],
    )
    assert response.status_code == 200
    assert response.json()["first_name"] == "Renamed" and response.json()["phone"] == "+1 555 0199"
    blank = client.patch("/api/v1/users/me", json={"first_name": "   "}, headers=customer["headers"])
    assert blank.status_code == 422


def test_change_password(client):
    customer = new_customer(client, with_address=False)
    wrong = client.put(
        "/api/v1/users/me/password",
        headers=customer["headers"],
        json={"current_password": "not-it-123", "new_password": "N3wPassword"},
    )
    assert wrong.status_code == 400 and wrong.json()["error"]["code"] == "INVALID_CURRENT_PASSWORD"

    ok = client.put(
        "/api/v1/users/me/password",
        headers=customer["headers"],
        json={"current_password": customer["password"], "new_password": "N3wPassword"},
    )
    assert ok.status_code == 204
    # Other sessions are signed out...
    assert (
        client.post("/api/v1/auth/refresh", json={"refresh_token": customer["refresh_token"]}).status_code
        == 401
    )
    # ...and only the new password works.
    username = customer["user"]["username"]
    assert (
        client.post(
            "/api/v1/auth/login", json={"username": username, "password": customer["password"]}
        ).status_code
        == 401
    )
    assert login(client, username, "N3wPassword")["user"]["username"] == username


def test_first_address_becomes_default_and_default_can_move(client):
    customer = new_customer(client, with_address=False)
    first = client.post("/api/v1/addresses", json=ADDRESS, headers=customer["headers"]).json()
    assert first["is_default"] is True
    second = client.post(
        "/api/v1/addresses",
        json={**ADDRESS, "label": "Work", "is_default": True},
        headers=customer["headers"],
    ).json()
    addresses = client.get("/api/v1/addresses", headers=customer["headers"]).json()
    assert [a["id"] for a in addresses if a["is_default"]] == [second["id"]]

    client.delete(f"/api/v1/addresses/{second['id']}", headers=customer["headers"])
    remaining = client.get("/api/v1/addresses", headers=customer["headers"]).json()
    assert remaining[0]["id"] == first["id"] and remaining[0]["is_default"] is True


def test_address_validation_and_patch(client):
    customer = new_customer(client)
    invalid = client.post(
        "/api/v1/addresses",
        headers=customer["headers"],
        json={**ADDRESS, "country": "USA", "postal_code": "!!"},
    )
    assert invalid.status_code == 422
    assert {d["field"] for d in invalid.json()["error"]["details"]} == {"country", "postal_code"}
    patched = client.patch(
        f"/api/v1/addresses/{customer['address_id']}",
        json={"city": "Newtown", "country": "ca"},
        headers=customer["headers"],
    )
    assert patched.json()["city"] == "Newtown" and patched.json()["country"] == "CA"


def test_addresses_are_private(client):
    owner, intruder = new_customer(client), new_customer(client)
    for method in ("get", "delete"):
        response = getattr(client, method)(
            f"/api/v1/addresses/{owner['address_id']}", headers=intruder["headers"]
        )
        assert response.status_code == 404


def test_notifications_read_flow(client):
    customer = new_customer(client, with_address=False)
    headers = customer["headers"]
    assert client.get("/api/v1/notifications/unread-count", headers=headers).json()["unread"] == 1  # welcome
    notification = client.get("/api/v1/notifications", headers=headers).json()["items"][0]
    read = client.post(f"/api/v1/notifications/{notification['id']}/read", headers=headers).json()
    assert read["is_read"] is True and read["read_at"]
    assert client.get("/api/v1/notifications/unread-count", headers=headers).json()["unread"] == 0
    assert client.post("/api/v1/notifications/read-all", headers=headers).json()["updated"] == 0
    assert client.delete(f"/api/v1/notifications/{notification['id']}", headers=headers).status_code == 204
