"""Imports, backups, exits and limits under bad timing and bad input."""
from __future__ import annotations

import json
import os
import sqlite3
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from enrich_fixture import SCHEMA, make_env
from fovica import backup, embeddings, layout, library
from fovica.api.app import create_app
from fovica.db.connection import ThreadLocalDB
from fovica.mcp.server import process_alive

AUTH = {"Authorization": "Bearer dev"}
VECTOR = b"\x01" * 512


@pytest.fixture()
def client(tmp_path):
    conn, cfg = make_env(tmp_path, count=3)
    conn.close()
    with TestClient(create_app(cfg), base_url="http://127.0.0.1", headers=AUTH) as test_client:
        test_client.cfg = cfg
        yield test_client


def png(path: Path, colour) -> str:
    Image.new("RGB", (40, 30), colour).save(path)
    return str(path)


# --- imports ---------------------------------------------------------------

def test_the_same_image_at_once_is_one_asset(tmp_path, monkeypatch):
    gate = threading.Barrier(8, timeout=10)

    def embed(_path):
        try:
            gate.wait()  # every import is past the first duplicate check
        except threading.BrokenBarrierError:
            pass
        return VECTOR

    monkeypatch.setattr("fovica.ingest.image.embed_image", embed)
    conn, cfg = make_env(tmp_path, count=1)
    conn.close()
    path = png(tmp_path / "a.png", "red")
    db = ThreadLocalDB(cfg.db_path)
    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(lambda _: library.ingest_images(db, cfg, [path]), range(8)))
    assert [r["failed"] for r in results] == [[]] * 8
    assert sum(len(r["assets"]) for r in results) == 1
    assert sum(len(r["duplicates"]) for r in results) == 7


def test_an_image_without_an_embedding_is_reported_not_stored(tmp_path, monkeypatch):
    answers = iter([None, VECTOR, None, None])
    monkeypatch.setattr("fovica.ingest.image.embed_image", lambda _path: next(answers))
    conn, cfg = make_env(tmp_path, count=0)
    retried = library.ingest_images(conn, cfg, [png(tmp_path / "a.png", "red")])
    assert len(retried["assets"]) == 1
    failed = library.ingest_images(conn, cfg, [png(tmp_path / "b.png", "blue")])
    assert failed["assets"] == [] and "embedding" in failed["failed"][0]["error"]
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 1
    conn.close()


def test_clip_is_loaded_once_and_never_half_ready(tmp_path, monkeypatch):
    calls = []

    def session(path, options, providers):
        calls.append(os.path.basename(path))
        time.sleep(0.05)
        return os.path.basename(path)

    onnxruntime = pytest.importorskip("onnxruntime")
    tokenizers = pytest.importorskip("tokenizers")
    monkeypatch.setattr(onnxruntime, "InferenceSession", session)
    monkeypatch.setattr(
        tokenizers,
        "Tokenizer",
        SimpleNamespace(
            from_file=lambda path: SimpleNamespace(
                no_padding=lambda: None, enable_truncation=lambda limit: None
            )
        ),
    )
    monkeypatch.setenv("FOVICA_MODEL_DIR", str(tmp_path))
    monkeypatch.setattr(embeddings, "_LOADED", None)
    with pytest.raises(RuntimeError, match="not installed"):
        embeddings._load_model()
    (tmp_path / "model.json").write_text('{"revision": "other"}')
    with pytest.raises(RuntimeError, match="revision other"):
        embeddings._load_model()
    (tmp_path / "model.json").write_text(json.dumps({"revision": embeddings.MODEL_REVISION}))
    with ThreadPoolExecutor(8) as pool:
        loaded = list(pool.map(lambda _: embeddings._load_model(), range(8)))
    assert calls == ["vision.onnx", "text.onnx"]
    assert {parts[:2] for parts in loaded} == {("vision.onnx", "text.onnx")}


def test_a_burst_of_imports_shares_layout_runs(tmp_path, monkeypatch):
    conn, cfg = make_env(tmp_path, count=1)
    conn.close()
    runs, first = [], threading.Event()

    def compute(_conn, force=False):
        runs.append(1)
        first.set()
        time.sleep(0.2)

    monkeypatch.setattr(layout, "compute_layout", compute)
    monkeypatch.setattr(layout, "_SETTLE_SECONDS", 0.05)
    for _ in range(10):
        layout.schedule_recompute(cfg.db_path)
    assert first.wait(5)
    for _ in range(10):  # these arrive mid-run and must not be lost
        layout.schedule_recompute(cfg.db_path)
    deadline = time.time() + 5
    while layout._SCHEDULED and time.time() < deadline:
        time.sleep(0.02)
    assert len(runs) == 2 and not layout._SCHEDULED


# --- backups ---------------------------------------------------------------

def test_export_holds_the_whole_library(client, tmp_path):
    target = tmp_path / "out"
    target.mkdir()
    body = {"directory": str(target), "settings": {"darkMode": True}}
    done = client.post("/api/v1/backup", json=body).json()
    folder = Path(done["folder"])
    assert done["assets"] == 3 and folder.parent == target
    copied = sqlite3.connect(folder / "fovica.db")
    assert copied.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 3
    copied.close()
    originals = sorted(p.name for p in Path(client.cfg.library_path).rglob("*.png"))
    assert sorted(p.name for p in (folder / "library").rglob("*.png")) == originals
    assert json.loads((folder / "settings.json").read_text()) == {"darkMode": True}


def test_export_refuses_a_bad_folder(client, tmp_path):
    for bad in (str(tmp_path / "missing"), "relative", client.cfg.library_path):
        assert client.post("/api/v1/backup", json={"directory": bad}).status_code == 400
    assert not list(Path(client.cfg.library_path).glob("Fovica backup*"))


def test_an_upgrade_is_copied_first_and_five_are_kept(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    assert backup.before_upgrade(cfg.db_path, str(SCHEMA)) is None  # already current
    conn.execute("PRAGMA user_version = 0")
    conn.commit()
    conn.close()
    folder = tmp_path / "backups"
    folder.mkdir()
    (folder / "my-own-copy.db").write_text("keep")
    made = [backup.before_upgrade(cfg.db_path, str(SCHEMA)) for _ in range(7)]
    left = sorted(folder.glob("fovica-before-upgrade-*.db"))
    assert left == sorted(made)[-5:]
    assert (folder / "my-own-copy.db").exists()
    copy = sqlite3.connect(left[-1])
    assert copy.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 2
    copy.close()


def test_a_new_library_makes_no_copy(tmp_path):
    assert backup.before_upgrade(str(tmp_path / "none.db"), str(SCHEMA)) is None
    assert not (tmp_path / "backups").exists()


# --- answers ---------------------------------------------------------------

def test_suspect_captures_stay_out_of_answers_until_approved(client):
    conn = sqlite3.connect(client.cfg.db_path)
    meta = {"quality": {"state": "suspect", "reason": "checkpoint"}}
    conn.execute("UPDATE assets SET capture_meta=? WHERE id='ast_n5000'", (json.dumps(meta),))
    conn.commit()
    conn.close()

    def members():
        reply = client.post("/api/v1/query", json={"query": "poster", "use_embeddings": False})
        return set(reply.json()["memberIds"])

    assert "ast_n5000" not in members() and "ast_n5002" in members()
    assert client.get("/api/v1/assets").json()["total"] == 3
    assert client.post("/api/v1/assets/ast_n5000/approve-capture").json()["approved"] is True
    assert "ast_n5000" in members()
    assert client.post("/api/v1/assets/ast_n5001/approve-capture").status_code == 404


@pytest.mark.parametrize(
    "path",
    ["/assets?limit=-1", "/assets?limit=99999999", "/assets?offset=-5",
     "/assets?offset=1" + "0" * 30, "/edges?neighbours=-3", "/edges?minimum=nan",
     "/similar?limit=-1", "/similar?q=" + "x" * 600],
)
def test_bad_values_get_a_clear_error(client, path):
    assert client.get("/api/v1" + path).status_code == 422


def test_an_endless_query_is_refused(client):
    assert client.post("/api/v1/query", json={"query": "x" * 501}).status_code == 422


# --- exits -----------------------------------------------------------------

def test_the_sidecar_stops_when_the_app_goes_away(tmp_path):
    conn, cfg = make_env(tmp_path, count=1)
    conn.close()
    env = {**os.environ, "FOVICA_TOKEN": "t", "FOVICA_PARENT_PIPE": "1", "FOVICA_WARM_EMBEDDINGS": "0"}
    for name in ("FOVICA_DB", "FOVICA_LIBRARY"):
        env.pop(name, None)
    child = subprocess.Popen(
        [sys.executable, "-m", "fovica", "--db", cfg.db_path, "--library", cfg.library_path],
        cwd=Path(__file__).resolve().parents[1], env=env,
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
    )
    try:
        for line in child.stdout:
            if '"status": "ready"' in line:
                break
        assert child.poll() is None and process_alive(child.pid)
        child.stdin.close()
        assert child.wait(timeout=10) == 0
        assert process_alive(child.pid) is False
    finally:
        child.kill()
        child.stdout.close()
