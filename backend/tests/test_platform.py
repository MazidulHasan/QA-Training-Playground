"""Health checks, error format, request ids and public configuration."""


def test_liveness(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_readiness_reports_current_migrations(client):
    body = client.get("/api/v1/health/ready").json()
    assert body["status"] == "ok"
    assert body["database"] == "ok"
    assert body["migrations_current"] is True


def test_request_id_is_generated_and_echoed(client):
    generated = client.get("/api/v1/health")
    assert len(generated.headers["x-request-id"]) == 32
    assert float(generated.headers["x-response-time-ms"]) >= 0

    echoed = client.get("/api/v1/health", headers={"X-Request-ID": "my-test-123"})
    assert echoed.headers["x-request-id"] == "my-test-123"

    unsafe = client.get("/api/v1/health", headers={"X-Request-ID": "bad id with spaces"})
    assert unsafe.headers["x-request-id"] != "bad id with spaces"


def test_unknown_endpoint_uses_standard_error_format(client):
    response = client.get("/api/v1/does-not-exist", headers={"X-Request-ID": "trace-404"})
    assert response.status_code == 404
    assert response.json() == {
        "error": {
            "code": "NOT_FOUND",
            "message": "The requested endpoint does not exist.",
            "details": [],
            "request_id": "trace-404",
        }
    }


def test_wrong_method_returns_405(client):
    response = client.delete("/api/v1/auth/me")
    assert response.status_code == 405
    assert response.json()["error"]["code"] == "METHOD_NOT_ALLOWED"


def test_public_config_exposes_feature_flags(client):
    body = client.get("/api/v1/config/public").json()
    assert body["environment"] == "test"
    assert body["settings"]["features.sql_practice_enabled"] is True
    assert body["settings"]["behaviour.mode"] == "normal"
    # Non-public settings (simulation internals) are not exposed.
    assert "behaviour.chaos" not in body["settings"]


def test_openapi_document_is_served(client):
    spec = client.get("/openapi.json").json()
    assert "/api/v1/auth/login" in spec["paths"]
    assert "ErrorResponse" in spec["components"]["schemas"]
