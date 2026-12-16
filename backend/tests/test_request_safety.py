from fastapi.testclient import TestClient

from app.catalog_cache import catalog_response, invalidate_catalog
from app.main import app
from app.request_limits import JSON_LIMIT


def test_oversized_request_is_rejected_before_validation():
    with TestClient(app, base_url="https://testserver") as client:
        response = client.post(
            "/api/v1/auth/email-code", content=b" " * (JSON_LIMIT + 1),
            headers={"Content-Type": "application/json"},
        )
        assert response.status_code == 413
        assert response.headers["cache-control"] == "no-store"


def test_public_api_documentation_is_disabled():
    with TestClient(app, base_url="https://testserver") as client:
        for path in ("/docs", "/redoc", "/openapi.json"):
            assert client.get(path).status_code == 404


def test_public_catalog_entries_are_keyed_and_invalidated():
    assert catalog_response("shop:test-a", lambda: {"version": 1}).body == b'{"version":1}'
    assert catalog_response("shop:test-a", lambda: {"version": 2}).body == b'{"version":1}'
    assert catalog_response("shop:test-b", lambda: {"version": 3}).body == b'{"version":3}'
    invalidate_catalog()
    assert catalog_response("shop:test-a", lambda: {"version": 2}).body == b'{"version":2}'
