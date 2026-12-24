"""Import spine: one hash = one document, pages share it, restarts keep it."""
from __future__ import annotations

import shutil
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from fovica import library
from fovica.db.connection import open_db
from fovica.db.migrations import run_migrations
from fovica.db.repo import AssetRepo
from fovica.seed import ensure_documents

SCHEMA = Path(__file__).resolve().parents[1] / "fovica" / "db" / "schema.sql"


def make_env(tmp_path: Path):
    db_path = tmp_path / "fovica.db"
    library_path = tmp_path / "library"
    library_path.mkdir()
    conn = open_db(str(db_path))
    run_migrations(conn, str(SCHEMA))
    cfg = SimpleNamespace(db_path=str(db_path), library_path=str(library_path))
    return conn, cfg


def make_png(path: Path, color=(200, 40, 40)) -> None:
    Image.new("RGB", (32, 32), color).save(path)


def only_document_sha(conn) -> str:
    return conn.execute("SELECT sha256 FROM documents").fetchone()[0]


def test_migration_links_a_legacy_assets_table(tmp_path):
    """A pre-document database must gain the column before the index.

    `schema.sql` runs before the ALTERs, so its index on `document_sha` would
    fail on an old assets table unless the index lives in the migration step.
    This is the shape of the real dev database before N2.
    """
    db_path = tmp_path / "legacy.db"
    conn = open_db(str(db_path))
    conn.executescript(
        """
        CREATE TABLE assets (
          id TEXT PRIMARY KEY,
          asset_index INTEGER NOT NULL,
          region TEXT NOT NULL,
          region_name TEXT NOT NULL,
          region_index INTEGER NOT NULL,
          label TEXT NOT NULL,
          kind TEXT NOT NULL,
          facets_json TEXT NOT NULL,
          summary TEXT,
          seed INTEGER NOT NULL,
          thumbnail TEXT,
          width INTEGER,
          height INTEGER,
          status TEXT NOT NULL,
          confidence REAL,
          embedding BLOB,
          parent_id TEXT,
          page_index INTEGER,
          page_count INTEGER,
          created_at TEXT NOT NULL
        );
        CREATE TABLE asset_sources (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          asset_id TEXT NOT NULL,
          name TEXT NOT NULL,
          host TEXT,
          collection TEXT,
          uri TEXT,
          license TEXT
        );
        """
    )
    conn.commit()

    run_migrations(conn, str(SCHEMA))

    columns = {row[1] for row in conn.execute("PRAGMA table_info(assets)")}
    assert "document_sha" in columns
    indexes = {
        row[1] for row in conn.execute("PRAGMA index_list(assets)").fetchall()
    }
    assert "idx_assets_document" in indexes
    assert conn.execute(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='documents'"
    ).fetchone()[0] == 1
    conn.close()


@pytest.fixture(autouse=True)
def no_clip(monkeypatch):
    # Import mechanics do not need a model download. The embedding path is
    # exercised by the runtime, not by these persistence tests.
    monkeypatch.setattr("fovica.ingest.image.embed_image", lambda _path: b"\x01" * 512)


def test_same_content_dedupes_and_merges_sources(tmp_path, monkeypatch):
    conn, cfg = make_env(tmp_path)
    first = tmp_path / "first.png"
    second = tmp_path / "second.png"
    make_png(first)
    shutil.copy2(first, second)

    created = library.ingest_images(conn, cfg, [str(first)])
    assert len(created["assets"]) == 1
    assert created["duplicates"] == []
    assert created["failed"] == []
    asset_id = created["assets"][0]["id"]
    sha = only_document_sha(conn)

    duplicate = library.ingest_images(conn, cfg, [str(second)])
    assert duplicate["assets"] == []
    assert len(duplicate["duplicates"]) == 1
    assert duplicate["duplicates"][0]["kind"] == "image"
    assert duplicate["duplicates"][0]["assetIds"] == [asset_id]

    # One row, two real paths, one document.
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 1
    assert conn.execute("SELECT COUNT(*) FROM asset_sources").fetchone()[0] == 2
    assert conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0] == 1
    assert AssetRepo(conn).find_by_sha256(sha) == asset_id

    # The same URI again is not a third source.
    again = library.ingest_images(conn, cfg, [str(first)])
    assert again["duplicates"][0]["assetIds"] == [asset_id]
    assert conn.execute("SELECT COUNT(*) FROM asset_sources").fetchone()[0] == 2


def test_import_survives_reopen_and_still_dedupes(tmp_path):
    conn, cfg = make_env(tmp_path)
    path = tmp_path / "keep.png"
    make_png(path)

    created = library.ingest_images(conn, cfg, [str(path)])
    asset_id = created["assets"][0]["id"]
    sha = only_document_sha(conn)
    conn.close()

    reopened = open_db(cfg.db_path)
    try:
        row = reopened.execute(
            "SELECT id, document_sha FROM assets"
        ).fetchone()
        assert row == (asset_id, sha)

        duplicate = library.ingest_images(reopened, cfg, [str(path)])
        assert duplicate["assets"] == []
        assert duplicate["duplicates"][0]["assetIds"] == [asset_id]
        assert reopened.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 1
    finally:
        reopened.close()


def test_pdf_pages_share_one_document(tmp_path, monkeypatch):
    pytest.importorskip("pypdfium2")
    # Pillow can write a tiny multi-page PDF without a PDF library.
    first = Image.new("RGB", (64, 64), (255, 255, 255))
    second = Image.new("RGB", (64, 64), (20, 20, 20))
    pdf = tmp_path / "two-pages.pdf"
    first.save(pdf, "PDF", save_all=True, append_images=[second], resolution=72)

    conn, cfg = make_env(tmp_path)
    result = library.ingest_pdfs(conn, cfg, [str(pdf)])
    assert len(result["assets"]) == 2
    pages = result["assets"]
    assert [page["page_index"] for page in pages] == [0, 1]
    assert {page["page_count"] for page in pages} == {2}
    assert len({page["parent_id"] for page in pages}) == 1
    sha = only_document_sha(conn)
    assert {page["document_sha"] for page in pages} == {sha}
    assert conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0] == 1
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 2

    # The same file again adds no pages; it is one duplicate carrying both.
    duplicate = library.ingest_pdfs(conn, cfg, [str(pdf)])
    assert duplicate["assets"] == []
    assert duplicate["duplicates"][0]["kind"] == "pdf"
    assert sorted(duplicate["duplicates"][0]["assetIds"]) == sorted(
        page["id"] for page in pages
    )
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 2
    # Each page keeps one source when the same URI repeats.
    assert conn.execute("SELECT COUNT(*) FROM asset_sources").fetchone()[0] == 2

    # A different path with identical bytes collapses to the same document and
    # adds a second source to every page.
    copy = tmp_path / "same-bytes.pdf"
    shutil.copy2(pdf, copy)
    duplicate = library.ingest_pdfs(conn, cfg, [str(copy)])
    assert duplicate["assets"] == []
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 2
    assert conn.execute("SELECT COUNT(*) FROM asset_sources").fetchone()[0] == 4


def test_ensure_documents_backfills_seeded_rows(tmp_path):
    conn, _cfg = make_env(tmp_path)
    conn.execute(
        """INSERT INTO assets
           (id, asset_index, region, region_name, region_index, label, kind,
            facets_json, summary, seed, status, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            "ast_seed",
            0,
            "library",
            "Library",
            0,
            "Seeded work",
            "image",
            "{}",
            None,
            1,
            "new",
            "2026-01-01T00:00:00Z",
        ),
    )
    entry = {
        "id": "ast_seed",
        "kind": "image",
        "sha256": "a" * 64,
        "title": "Seeded work",
        "source_url": "https://example.test/work",
        "collected_at": "2026-01-01T00:00:00Z",
    }

    assert ensure_documents(conn, [entry]) == 1
    assert AssetRepo(conn).find_by_sha256("a" * 64) == "ast_seed"
    assert conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0] == 1
    assert ensure_documents(conn, [entry]) == 0
