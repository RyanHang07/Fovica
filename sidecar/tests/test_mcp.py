"""The stdio shim against a real sidecar on a temp DB."""
from __future__ import annotations

import json
import socket
import threading
import time
from pathlib import Path

import uvicorn

from enrich_fixture import make_env
from fake_agent import run_session
from fovica.api.app import create_app
from fovica.db.connection import open_db
from fovica.settings import set_local_only


def start_server(cfg, local_only=False):
    conn = open_db(cfg.db_path)
    set_local_only(conn, local_only)
    conn.close()
    app = create_app(cfg)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    server = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    )
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.time() + 15
    while not server.started and time.time() < deadline:
        if not thread.is_alive():
            raise RuntimeError("sidecar thread died before ready")
        time.sleep(0.02)
    if not server.started:
        raise RuntimeError("sidecar did not start")
    return server, port, thread


def stop_server(server, thread):
    server.should_exit = True
    thread.join(timeout=10)


def write_runtime(tmp_path: Path, port: int) -> Path:
    path = tmp_path / "runtime.json"
    path.write_text(
        json.dumps({"host": "127.0.0.1", "port": port, "token": "dev", "pid": 0}),
        encoding="utf-8",
    )
    return path


def test_stdio_shim_labels_twenty_assets(tmp_path):
    conn, cfg = make_env(tmp_path, count=20)
    server, port, thread = start_server(cfg)
    try:
        runtime = write_runtime(tmp_path, port)
        summary = run_session(runtime)
    finally:
        stop_server(server, thread)

    assert summary["batches"] == 4
    assert summary["assets"] == 20
    assert summary["images"] == 20
    assert summary["accepted"] == 20
    assert summary["rejected"] == 0

    check = open_db(str(tmp_path / "fovica.db"))
    try:
        assert check.execute("SELECT COUNT(*) FROM job WHERE status='done'").fetchone()[0] == 20
        assert check.execute("SELECT COUNT(*) FROM assets WHERE status='enriched'").fetchone()[0] == 20
        assert check.execute("SELECT COUNT(*) FROM run").fetchone()[0] == 20
        assert check.execute("SELECT COUNT(*) FROM hypothesis").fetchone()[0] >= 160
        promoted = check.execute(
            "SELECT COUNT(*) FROM hypothesis WHERE promoted=1"
        ).fetchone()[0]
        # Half the fixture keeps its curated poster, so the agent's editorial
        # format is accepted but has no slot to merge into.
        assert promoted >= 150
        facets = json.loads(
            check.execute("SELECT facets_json FROM assets WHERE id='ast_n5001'").fetchone()[0]
        )
        assert facets["type_class"] == ["serif_didone"]
        assert facets["hue"] == ["neutral"]
    finally:
        check.close()
    conn.close()


def test_unreachable_sidecar_returns_fovica_unavailable(tmp_path):
    summary = run_session(tmp_path / "missing-runtime.json", expect_unavailable=True)
    assert summary["unavailable"] is True


def test_local_only_tells_the_agent_to_stop(tmp_path, monkeypatch):
    from fovica.mcp import server as shim

    conn, cfg = make_env(tmp_path, count=1)
    conn.close()
    server, port, thread = start_server(cfg, local_only=True)
    try:
        monkeypatch.setenv("FOVICA_RUNTIME", str(write_runtime(tmp_path, port)))
        result = shim.call_tool("fovica_next_batch", {})
    finally:
        stop_server(server, thread)
    assert result["isError"] is True
    assert result["content"][0]["text"].startswith("FOVICA_LOCAL_ONLY")
    assert len(result["content"]) == 1


def test_partial_acceptance_over_stdio(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    server, port, thread = start_server(cfg)
    try:
        runtime = write_runtime(tmp_path, port)
        summary = run_session(runtime, invalid_assets={"ast_n5000"})
    finally:
        stop_server(server, thread)

    assert summary["accepted"] == 1
    assert summary["rejected"] == 1
    assert summary["exhausted"] == 1

    check = open_db(str(tmp_path / "fovica.db"))
    try:
        statuses = dict(
            check.execute("SELECT asset_id, status FROM job ORDER BY asset_id").fetchall()
        )
        assert statuses["ast_n5000"] == "failed_permanent"
        assert statuses["ast_n5001"] == "done"
    finally:
        check.close()
    conn.close()


def test_abstain_over_stdio(tmp_path):
    conn, cfg = make_env(tmp_path, count=1)
    server, port, thread = start_server(cfg)
    try:
        runtime = write_runtime(tmp_path, port)
        summary = run_session(runtime, abstain_assets={"ast_n5000"})
    finally:
        stop_server(server, thread)

    assert summary["abstained"] == 1
    check = open_db(str(tmp_path / "fovica.db"))
    try:
        row = check.execute(
            "SELECT status FROM job WHERE asset_id='ast_n5000'"
        ).fetchone()
        assert row[0] == "enriched_abstain"
        assert (
            check.execute(
                "SELECT COUNT(*) FROM hypothesis WHERE asset_id='ast_n5000'"
            ).fetchone()[0]
            == 0
        )
    finally:
        check.close()
    conn.close()
