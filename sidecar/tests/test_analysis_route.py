"""The detail panel reads real run provenance, never invented values."""
from __future__ import annotations

import pytest

from enrich_fixture import make_env, payload_for
from fovica.enrich import service
from fovica.enrich.dictionary import load_dictionary

HEADERS = {"Authorization": "Bearer dev"}
CLIENT = {
    "prompt_version": "fovica-label-v2",
    "facet_dict_version": load_dictionary().version,
    "model": "test-vision",
    "agent": "fovica-analyst",
}


@pytest.fixture()
def env(tmp_path):
    conn, cfg = make_env(tmp_path, count=3)
    service.seed_queue(conn)
    batch = service.next_batch(conn, "session-a", cfg.library_path)["batch"]
    service.submit_results(conn, "session-a", batch["batch_id"], CLIENT, [payload_for("ast_n5000")])
    conn.close()
    return cfg


def _client(cfg):
    from fastapi.testclient import TestClient

    from fovica.api.app import create_app

    return TestClient(create_app(cfg), base_url="http://127.0.0.1")


def test_analysis_returns_latest_run_and_hypotheses(env):
    with _client(env) as client:
        body = client.get("/api/v1/assets/ast_n5000/analysis", headers=HEADERS).json()
    run = body["run"]
    assert run["model"] == "test-vision"
    assert run["agent"] == "fovica-analyst"
    assert run["promptVersion"] == "fovica-label-v2"
    assert run["createdAt"]
    assert body["hypotheses"], "the payload proposed tags"
    first = body["hypotheses"][0]
    assert set(first) == {"facet", "value", "confidence", "evidence", "status"}
    assert 0 <= first["confidence"] <= 1
    assert first["evidence"]


def test_unanalyzed_asset_has_no_run(env):
    with _client(env) as client:
        body = client.get("/api/v1/assets/ast_n5002/analysis", headers=HEADERS).json()
    assert body == {"run": None, "hypotheses": []}


def test_unknown_asset_is_404(env):
    with _client(env) as client:
        assert client.get("/api/v1/assets/ast_none/analysis", headers=HEADERS).status_code == 404
