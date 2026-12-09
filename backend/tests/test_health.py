"""HTTP checks for the lightweight health endpoint.
Affects: backend/main.py (GET /health).
"""

from fastapi.testclient import TestClient
from main import app

client = TestClient(app)


def test_health_returns_ok() -> None:
    """GET /health returns 200 and a static ok payload.
    The handler must not call Gemini or read any upload; this test only
    checks the status code and JSON body.
    Returns:
        None. Asserts the response from TestClient.
    """
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
