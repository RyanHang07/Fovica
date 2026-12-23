"""Background CLIP warmup and non-blocking request states.

The served sidecar warms CLIP off the request path. `/health` and `/query`
stay fast and report the embedding state; a query only annotates similarity
once the model is ready. No test imports torch or loads model weights.
"""
from __future__ import annotations

import sys
import types
from types import SimpleNamespace

from fastapi.testclient import TestClient

from fovica import embeddings
from fovica.api.app import create_app


def _reset(monkeypatch, state: str = "idle") -> None:
    monkeypatch.setattr(embeddings, "_WARM_STARTED", False)
    monkeypatch.setattr(embeddings, "_WARM_STATE", state)
    monkeypatch.setattr(embeddings, "_WARM_ERROR", None)
    monkeypatch.setattr(embeddings, "_MODEL", None)
    monkeypatch.setattr(embeddings, "_PROCESSOR", None)


def test_start_warmup_sets_loading_synchronously_and_is_idempotent(monkeypatch):
    _reset(monkeypatch)
    monkeypatch.setattr(embeddings, "_warm_worker", lambda: None)

    assert embeddings.embedding_status() == {"state": "idle", "ready": False, "error": None}
    assert embeddings.start_warmup() is True
    assert embeddings.embedding_status() == {
        "state": "loading",
        "ready": False,
        "error": None,
    }
    assert embeddings.is_ready() is False
    assert embeddings.start_warmup() is False
    assert embeddings.embedding_status()["state"] == "loading"


def test_warm_worker_marks_ready_or_failed(monkeypatch):
    _reset(monkeypatch, "loading")
    monkeypatch.setitem(sys.modules, "torch", types.ModuleType("torch"))
    monkeypatch.setattr(embeddings, "_load_model", lambda: (object(), object()))

    embeddings._warm_worker()
    assert embeddings.embedding_status() == {"state": "ready", "ready": True, "error": None}
    assert embeddings.is_ready() is True

    _reset(monkeypatch, "loading")

    def broken():
        raise RuntimeError("weights missing")

    monkeypatch.setattr(embeddings, "_load_model", broken)
    embeddings._warm_worker()
    status = embeddings.embedding_status()
    assert status["state"] == "failed"
    assert status["ready"] is False
    assert "weights missing" in status["error"]
    assert embeddings.is_ready() is False


def _client(tmp_path, monkeypatch):
    db_path = tmp_path / "fovica.db"
    cfg = SimpleNamespace(
        db_path=str(db_path),
        library_path=str(tmp_path / "library"),
        token="dev",
        corpus_path="",
        cors_origins=["*"],
    )
    (tmp_path / "library").mkdir()
    return TestClient(create_app(cfg), base_url="http://127.0.0.1")


def test_health_and_query_report_state_without_loading_the_model(tmp_path, monkeypatch):
    _reset(monkeypatch)
    monkeypatch.delenv("FOVICA_WARM_EMBEDDINGS", raising=False)

    def must_not_embed(_text):
        raise AssertionError("embed_text must not run before warmup is ready")

    monkeypatch.setattr(embeddings, "embed_text", must_not_embed)
    monkeypatch.setattr(embeddings, "start_warmup", must_not_embed)
    headers = {"Authorization": "Bearer dev"}
    with _client(tmp_path, monkeypatch) as client:
        health = client.get("/api/v1/health", headers=headers).json()
        assert health["embedding"] == {"state": "idle", "ready": False, "error": None}

        query = client.post(
            "/api/v1/query", headers=headers, json={"query": "poster"}
        ).json()
        assert query["meta"]["embedding"] == "idle"
        assert "avg_similarity" not in query["meta"]

        off = client.post(
            "/api/v1/query",
            headers=headers,
            json={"query": "poster", "use_embeddings": False},
        ).json()
        assert off["meta"]["embedding"] == "off"

        similar = client.get("/api/v1/similar?q=poster", headers=headers).json()
        assert similar["embedding"] == "idle"
        assert similar["items"] == []


def test_warm_query_annotates_similarity_when_model_is_ready(tmp_path, monkeypatch):
    _reset(monkeypatch, "ready")
    monkeypatch.delenv("FOVICA_WARM_EMBEDDINGS", raising=False)
    monkeypatch.setattr(embeddings, "embed_text", lambda text: b"\x01" * 8)
    monkeypatch.setattr(embeddings, "cosine_similarity", lambda a, b: 0.5)
    headers = {"Authorization": "Bearer dev"}
    with _client(tmp_path, monkeypatch) as client:
        query = client.post(
            "/api/v1/query",
            headers=headers,
            json={"query": "poster", "use_embeddings": True},
        ).json()
        assert query["meta"]["embedding"] == "ready"
        # No embedded assets in an empty library, so no similarity stats.
        assert "avg_similarity" not in query["meta"]
