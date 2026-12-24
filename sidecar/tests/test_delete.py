"""Deleting hides a reference everywhere, and bringing it back loses nothing."""
from __future__ import annotations

from enrich_fixture import make_env
from fovica import library
from fovica.db.connection import open_db
from fovica.db.repo import AssetRepo
from fovica.enrich import service
from test_analysis_route import HEADERS, _client
from test_library import make_env as make_library
from test_library import make_png


def test_delete_hides_and_undo_restores(tmp_path):
    conn, cfg = make_env(tmp_path, count=3)
    conn.execute("UPDATE assets SET note='keep', checked_at='2026-01-02' WHERE id='ast_n5001'")
    conn.commit()
    conn.close()
    with _client(cfg) as client:

        def ids(path="/api/v1/assets", key="id"):
            body = client.get(path, headers=HEADERS).json()
            return {item[key] for item in body.get("items") or body.get("rows")}

        def send(deleted):
            answer = client.post(
                "/api/v1/assets/delete",
                json={"ids": ["ast_n5001", "ast_none"], "deleted": deleted},
                headers=HEADERS,
            )
            assert answer.status_code == 200
            return answer.json()["ids"]

        assert "ast_n5001" in ids()
        assert send(True) == ["ast_n5001"]
        assert send(True) == []
        assert ids() == {"ast_n5000", "ast_n5002"}
        assert ids("/api/v1/layout", "assetId") == {"ast_n5000", "ast_n5002"}

        assert send(False) == ["ast_n5001"]
        assert "ast_n5001" in ids()
        assert "ast_n5001" in ids("/api/v1/layout", "assetId")
        back = client.get("/api/v1/assets/ast_n5001", headers=HEADERS).json()
        assert back["note"] == "keep"
        assert back["checked_at"] == "2026-01-02"

        empty = client.post("/api/v1/assets/delete", json={"ids": []}, headers=HEADERS)
        assert empty.status_code == 422
        assert client.post("/api/v1/assets/delete", json={"ids": ["x"]}).status_code == 401


def test_a_deleted_reference_is_not_handed_to_the_agent(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    service.seed_queue(conn)
    AssetRepo(conn).retire("ast_n5000", "2026-01-02")
    conn.commit()
    jobs = service.next_batch(conn, "session-a", cfg.library_path)["batch"]["jobs"]
    assert [job["asset_id"] for job in jobs] == ["ast_n5001"]


def test_adding_a_deleted_file_again_brings_it_back(tmp_path, monkeypatch):
    # Import mechanics do not need the CLIP model, which CI does not have.
    monkeypatch.setattr("fovica.ingest.image.embed_image", lambda _path: b"\x01" * 512)
    conn, cfg = make_library(tmp_path)
    picture = tmp_path / "one.png"
    make_png(picture)
    first = library.ingest_images(conn, cfg, [str(picture)])["assets"][0]["id"]
    AssetRepo(conn).retire(first, "2026-01-02")
    conn.commit()

    again = library.ingest_images(conn, cfg, [str(picture)])
    assert [asset["id"] for asset in again["assets"]] == [first]
    assert again["duplicates"] == again["failed"] == []
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 1

    third = library.ingest_images(conn, cfg, [str(picture)])
    assert third["assets"] == [] and len(third["duplicates"]) == 1
    conn.close()
    assert AssetRepo(open_db(cfg.db_path)).get(first)["retired_at"] is None


def test_search_can_leave_out_what_is_not_approved(tmp_path):
    conn, cfg = make_env(tmp_path, count=4)
    conn.execute("UPDATE assets SET checked_at='2026-01-02' WHERE id='ast_n5002'")
    conn.commit()
    conn.close()
    with _client(cfg) as client:

        def found(approved_only):
            body = {"query": "poster", "use_embeddings": False, "approved_only": approved_only}
            return client.post("/api/v1/query", json=body, headers=HEADERS).json()["memberIds"]

        def similar(query):
            return client.get(f"/api/v1/similar{query}", headers=HEADERS).json()["total"]

        assert found(True) == ["ast_n5002"]
        assert len(client.get("/api/v1/assets", headers=HEADERS).json()["items"]) == 4
        assert similar("?approved_only=true") == 1
        assert similar("") == 4
