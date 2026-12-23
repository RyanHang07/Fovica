"""The thumbnail route must stay safe to cache across CORS and no-cors loads."""
from __future__ import annotations

import mimetypes

import pytest
from PIL import Image

from enrich_fixture import make_env

ORIGIN = "http://tauri.localhost"


@pytest.fixture()
def client(tmp_path):
    from fastapi.testclient import TestClient

    from fovica.api.app import create_app

    conn, cfg = make_env(tmp_path, count=2)
    # One asset gets a webp thumbnail, the format real ingest writes.
    webp_rel = "thumbs/ast_n5001_512.webp"
    Image.new("RGB", (64, 48), (200, 120, 40)).save(cfg.library_path + "/" + webp_rel, "WEBP")
    conn.execute("UPDATE assets SET thumbnail=? WHERE id='ast_n5001'", (webp_rel,))
    conn.commit()
    conn.close()
    with TestClient(create_app(cfg), base_url="http://127.0.0.1") as test_client:
        yield test_client


def _vary(response) -> set[str]:
    return {part.strip().lower() for part in response.headers.get("vary", "").split(",") if part.strip()}


@pytest.mark.parametrize("headers", [{}, {"Origin": ORIGIN}], ids=["no-cors", "cors"])
def test_thumbnail_varies_on_origin(client, headers):
    response = client.get("/api/v1/thumbnails/ast_n5000", headers=headers)
    assert response.status_code == 200
    # Without Vary: Origin a no-cors copy is reused for the map's CORS fetch.
    assert "origin" in _vary(response)
    assert "max-age" in response.headers.get("cache-control", "")
    if headers:
        assert response.headers.get("access-control-allow-origin") == ORIGIN


def test_webp_thumbnail_has_image_type(client):
    response = client.get("/api/v1/thumbnails/ast_n5001")
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/webp"
    assert mimetypes.guess_type("x.webp")[0] == "image/webp"


def test_missing_thumbnail_is_404(client):
    assert client.get("/api/v1/thumbnails/ast_none").status_code == 404
