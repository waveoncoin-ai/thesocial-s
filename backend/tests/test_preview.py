from fastapi.testclient import TestClient
from app import preview_ops as ops
from app.main import app


def test_headers():
    assert ops.allows_br("gzip, br;q=0.5")
    assert not ops.allows_br("br;q=0, gzip")
    with TestClient(app) as client:
        response = client.get("/health?name=sensitive")
        assert len(response.headers["x-request-id"]) == 32
        assert ops.samples["/health"]
        assert all("sensitive" not in route for route in ops.samples)


def test_shared_catalog(monkeypatch):
    class Cache(dict):
        def set(self, key, value, **options):
            self[key] = value.encode() if isinstance(value, str) else value
    cache = Cache()
    monkeypatch.setattr(ops, "cache", cache)
    monkeypatch.setattr(ops, "breaker", ops.Circuit())
    assert ops.shared_payload("directory", lambda: b"first") == b"first"
    assert ops.shared_payload("directory", lambda: b"second") == b"first"
    ops.invalidate_shared()
    assert ops.shared_payload("directory", lambda: b"second") == b"second"

    def outage(key):
        raise OSError()
    monkeypatch.setattr(cache, "get", outage)
    for _ in range(5):
        assert ops.shared_payload("directory", lambda: b"fresh") == b"fresh"
    assert ops.breaker.failures == 3
    monkeypatch.setattr(ops, "monotonic", lambda: ops.breaker.until + 1)
    assert ops.attempt(lambda: "ok") == "ok"
    assert ops.breaker.failures == 0
