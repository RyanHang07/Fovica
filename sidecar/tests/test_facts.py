"""Deterministic facts: measured, persisted, and never inferred."""
from __future__ import annotations

import json
import re
from pathlib import Path
from types import SimpleNamespace

import pytest
from fontTools.ttLib import TTFont
from PIL import Image

from fovica import library
from fovica.db.connection import open_db
from fovica.db.migrations import run_migrations
from fovica.db.repo import AssetRepo
from fovica.facts import font_facts, manifest_facts
from fovica.ingest.font import read_font
from fovica.ingest.image import raster_facts
from fovica.ingest.url import ingest_url

ROOT = Path(__file__).resolve().parents[2]
SCHEMA = ROOT / "sidecar" / "fovica" / "db" / "schema.sql"
MANIFEST = ROOT / "corpus" / "manifest.jsonl"
# corpus/files is ignored by git, so a fresh clone (CI included) lacks the
# font files. Tests that open them run only where the local corpus exists.
needs_corpus_files = pytest.mark.skipif(
    not (ROOT / "corpus" / "files").exists(),
    reason="corpus/files is not in git; these tests need the local font corpus",
)


def manifest_rows() -> list[dict]:
    with MANIFEST.open(encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def make_env(tmp_path: Path):
    db_path = tmp_path / "fovica.db"
    library_path = tmp_path / "library"
    library_path.mkdir()
    conn = open_db(str(db_path))
    run_migrations(conn, str(SCHEMA))
    cfg = SimpleNamespace(db_path=str(db_path), library_path=str(library_path))
    return conn, cfg


@pytest.fixture(autouse=True)
def no_clip(monkeypatch):
    # Fact tests do not need the CLIP model; the embedding path is separate.
    monkeypatch.setattr("fovica.ingest.image.embed_image", lambda _path: b"\x01" * 512)


@needs_corpus_files
def test_all_font_specimens_match_manifest():
    """Every specimen's family, weight and width comes from the font file.

    This is the N3 acceptance check: no family is inferred from a filename or
    a facet, and the measured values agree with the curated manifest.
    """
    rows = [row for row in manifest_rows() if row["kind"] == "font_specimen"]
    assert len(rows) == 40
    for row in rows:
        source = row["facts"]["source_ttf"]
        path = Path(source) if Path(source).is_absolute() else ROOT / source
        meta = read_font(str(path))
        assert meta["family"], f"{row['id']} has no measured family"
        assert meta["family"] == row["facts"]["family"], row["id"]
        assert meta["weight_class"] == row["facts"]["weight_class"], row["id"]
        assert meta["width_class"] == row["facts"]["width_class"], row["id"]

        facts = {fact["name"]: fact["value"] for fact in font_facts(meta)}
        assert facts["family"] == row["facts"]["family"]


@needs_corpus_files
def test_font_without_a_name_table_has_no_family_fact(tmp_path):
    """The runtime guard: no name means no family fact, even with a filename."""
    source = ROOT / "corpus" / "files" / "fonts" / "ttf" / "abrilfatface.ttf"
    stripped = tmp_path / "no-name.ttf"

    font = TTFont(str(source))
    font["name"].names = []
    font.save(str(stripped))

    meta = read_font(str(stripped))
    assert meta["family"] is None
    assert meta["label"] == "no-name"
    assert all(fact["name"] != "family" for fact in font_facts(meta))


def test_palette_and_dhash_are_deterministic(tmp_path):
    path = tmp_path / "quadrants.png"
    image = Image.new("RGB", (64, 64), (240, 240, 240))
    for x in range(32, 64):
        for y in range(32, 64):
            image.putpixel((x, y), (30, 40, 90))
    for x in range(0, 32):
        for y in range(32, 64):
            image.putpixel((x, y), (200, 30, 30))
    image.save(path)

    first = raster_facts(str(path))
    second = raster_facts(str(path))

    assert first["palette"] == second["palette"]
    assert first["dhash"] == second["dhash"]
    assert (first["width"], first["height"]) == (64, 64)
    assert re.fullmatch(r"[0-9a-f]{16}", first["dhash"])
    assert 1 <= len(first["palette"]) <= 5
    assert all(re.fullmatch(r"#[0-9a-f]{6}", colour["hex"]) for colour in first["palette"])
    assert abs(sum(colour["share"] for colour in first["palette"]) - 1.0) < 1e-6


def test_manifest_keeps_subjective_labels_out_of_facts():
    entry = {
        "title": "A work",
        "creator": "A maker",
        "license": "CC0",
        "facts": {
            "style": "romantic",
            "classification": "print",
            "curated_type_class": "serif_didone",
            "stored_width": 1200,
            "stored_height": 800,
        },
    }
    names = {fact["name"] for fact in manifest_facts(entry)}
    assert {"style", "classification", "curated_type_class"}.isdisjoint(names)
    assert {"stored_width", "stored_height", "title"} <= names


def test_private_urls_are_refused_before_a_browser_starts(tmp_path):
    for url in ("http://127.0.0.1:9/", "http://localhost:9/", "http://[::1]:9/"):
        with pytest.raises(ValueError, match="private"):
            ingest_url(url, str(tmp_path))


def test_facts_persist_across_reopen(tmp_path):
    conn, cfg = make_env(tmp_path)
    path = tmp_path / "red.png"
    Image.new("RGB", (32, 32), (200, 40, 40)).save(path)

    created = library.ingest_images(conn, cfg, [str(path)])
    asset_id = created["assets"][0]["id"]

    repo = AssetRepo(conn)
    facts = repo.facts_for(asset_id)
    names = {fact["name"] for fact in facts}
    assert {"width", "height", "dhash", "palette_size", "dominant_color"} <= names
    assert [fact["value"] for fact in facts if fact["name"] == "width"] == ["32"]
    before = len(facts)
    conn.close()

    reopened = open_db(cfg.db_path)
    try:
        after = AssetRepo(reopened).facts_for(asset_id)
        assert after == facts

        # A duplicate import must not multiply fact rows.
        duplicate = library.ingest_images(reopened, cfg, [str(path)])
        assert duplicate["assets"] == []
        assert AssetRepo(reopened).facts_for(asset_id) == after
        assert len(after) == before
    finally:
        reopened.close()


def test_api_exposes_persisted_facts(tmp_path):
    from fastapi.testclient import TestClient

    from fovica.api.app import create_app

    conn, cfg = make_env(tmp_path)
    repo = AssetRepo(conn)
    asset_id = "ast_api_test"
    repo.insert(
        {
            "id": asset_id,
            "asset_index": 0,
            "region": "library",
            "region_name": "Library",
            "region_index": 0,
            "label": "Abril Fatface",
            "kind": "font",
            "facets": {},
            "summary": "",
            "seed": 1,
            "status": "new",
            "created_at": "2026-01-01T00:00:00Z",
        },
        [],
    )
    repo.replace_facts(
        asset_id,
        [
            {"name": "family", "value": "Abril Fatface", "source": "fontTools"},
            {"name": "width_class", "value": "5", "source": "fontTools"},
        ],
        "2026-01-01T00:00:00Z",
    )
    conn.commit()
    conn.close()

    cfg.token = "dev"
    cfg.corpus_path = ""
    with TestClient(create_app(cfg), base_url="http://127.0.0.1") as client:
        headers = {"Authorization": "Bearer dev"}
        listing = client.get("/api/v1/assets", headers=headers)
        assert listing.status_code == 200
        item = listing.json()["items"][0]
        assert {fact["name"] for fact in item["facts"]} == {"family", "width_class"}

        detail = client.get(f"/api/v1/assets/{asset_id}", headers=headers)
        assert detail.status_code == 200
        assert detail.json()["facts"][0]["source"] == "fontTools"
