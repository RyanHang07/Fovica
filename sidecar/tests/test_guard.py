"""The loopback API's login, local-only mode and shared labelling."""
from __future__ import annotations

import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from enrich_fixture import make_env
from fovica.api.app import create_app
from fovica.api.guard import host_name
from fovica.config import default_cors_origins
from fovica.db.connection import ThreadLocalDB
from fovica.enrich import service

AUTH = {"Authorization": "Bearer dev"}


@pytest.fixture()
def client(tmp_path):
    conn, cfg = make_env(tmp_path, count=12)
    conn.close()
    with TestClient(create_app(cfg), base_url="http://127.0.0.1") as test_client:
        yield test_client


@pytest.mark.parametrize(
    "host",
    [
        "x/api/v1/thumbnails/?",
        "x/api/v1/thumbnails/#",
        "127.0.0.1/api/v1/thumbnails/?",
        "evil.example",
        "127.0.0.1.evil.example:80",
        "localhost@evil.example",
        "",
    ],
)
def test_a_crafted_host_never_gets_in(client, host):
    for headers in ({"Host": host}, {"Host": host, **AUTH}):
        assert client.get("/api/v1/assets", headers=headers).status_code == 421
        reply = client.post("/api/v1/review/verdict", headers=headers, json={"items": []})
        assert reply.status_code == 421


def test_token_is_required_except_to_read_thumbnails(client):
    assert client.get("/api/v1/assets").status_code == 401
    assert client.get("/api/v1/assets", headers={"Authorization": "Bearer no"}).status_code == 401
    assert client.get("/openapi.json").status_code == 401
    assert client.get("/api/v1/assets", headers=AUTH).status_code == 200
    assert client.get("/api/v1/thumbnails/ast_n5000").status_code == 200
    assert client.post("/api/v1/thumbnails/ast_n5000").status_code == 401


def test_host_name_accepts_ports_only():
    assert host_name("127.0.0.1:8765") == "127.0.0.1"
    assert host_name("LOCALHOST") == "localhost"
    assert host_name("[::1]:80") == "[::1]"
    assert host_name("[::1]x") == ""
    assert host_name("localhost:80/x") == ""


def test_the_sidecar_refuses_to_start_without_a_token(tmp_path):
    _, cfg = make_env(tmp_path, count=1)
    cfg.token = ""
    with pytest.raises(ValueError):
        create_app(cfg)
    result = subprocess.run(
        [sys.executable, "-m", "fovica", "--db", str(tmp_path / "x.db"), "--library", str(tmp_path)],
        cwd=Path(__file__).resolve().parents[1],
        env={k: v for k, v in __import__("os").environ.items() if k != "FOVICA_TOKEN"},
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 2 and "token is required" in result.stderr


def test_dev_servers_are_allowed_only_in_dev(client):
    assert "http://tauri.localhost" in default_cors_origins()
    assert "http://localhost:5173" not in default_cors_origins()
    assert "http://localhost:5173" in default_cors_origins(dev=True)

    def preflight(origin):
        return client.options(
            "/api/v1/assets",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "authorization",
            },
        )

    assert preflight("http://tauri.localhost").headers["access-control-allow-origin"] == "http://tauri.localhost"
    assert "access-control-allow-origin" not in preflight("http://localhost:5173").headers


def test_local_only_is_on_by_default_and_enforced(client):
    ask = lambda: client.post("/api/v1/enrich/next", headers=AUTH, json={"session_id": "s"})
    assert client.get("/api/v1/settings", headers=AUTH).json() == {"local_only": True}
    refused = ask()
    assert refused.status_code == 403 and "images" not in refused.json()

    client.put("/api/v1/settings", headers=AUTH, json={"local_only": False})
    assert ask().json()["images"]

    # Turning it back on also stops a batch that is already open.
    client.put("/api/v1/settings", headers=AUTH, json={"local_only": True})
    assert ask().status_code == 403
    assert client.put("/api/v1/settings", headers=AUTH, json={"local_only": 0}).status_code == 422


def test_sessions_asking_together_get_different_assets(tmp_path):
    conn, cfg = make_env(tmp_path, count=30)
    service.seed_queue(conn)
    conn.close()
    db = ThreadLocalDB(cfg.db_path)
    with ThreadPoolExecutor(8) as pool:
        batches = list(
            pool.map(lambda i: service.next_batch(db, f"s{i}", cfg.library_path), range(8))
        )
    leased = [job["asset_id"] for batch in batches for job in batch["jobs"]]
    assert len(leased) == 30
    assert len(set(leased)) == 30
