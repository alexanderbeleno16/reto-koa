import os

import httpx


def test_public_gateway_health() -> None:
    base_url = os.environ.get("GATEWAY_BASE_URL")

    assert base_url, "GATEWAY_BASE_URL is required for the explicit gateway smoke test"

    response = httpx.get(f"{base_url.rstrip('/')}/api/v1/health", timeout=10.0)

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert response.headers.get("server", "").lower().startswith("nginx")
