"""Shared temp-DB fixture for the enrichment tests.

Never touches the real library: every test builds its own SQLite file, preview
images and queue.
"""
from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from PIL import Image, ImageDraw

from fovica.db.connection import open_db
from fovica.db.migrations import run_migrations
from fovica.db.repo import AssetRepo
from fovica.enrich import service
from fovica.enrich.dictionary import load_dictionary
from fovica.taxonomy import FACET_NAMES, REGIONS

SCHEMA = Path(__file__).resolve().parents[1] / "fovica" / "db" / "schema.sql"
CREATED_AT = "2026-01-01T00:00:00+00:00"


def make_env(tmp_path: Path, count: int = 20, kinds: list[str] | None = None):
    db_path = tmp_path / "fovica.db"
    library_path = tmp_path / "library"
    library_path.mkdir(parents=True, exist_ok=True)
    conn = open_db(str(db_path))
    run_migrations(conn, str(SCHEMA))
    repo = AssetRepo(conn)

    kinds = kinds or ["image"] * count
    for index in range(count):
        asset_id = f"ast_n5{index:03d}"
        kind = kinds[index % len(kinds)]
        region_id, region_name = REGIONS[index % len(REGIONS)]
        thumb_rel = Path("thumbs") / f"{asset_id}.png"
        thumb_abs = library_path / thumb_rel
        thumb_abs.parent.mkdir(parents=True, exist_ok=True)
        _draw(thumb_abs, index)
        facets = {name: [] for name in FACET_NAMES}
        # Half the corpus has a curated format, so promotion must keep it.
        if index % 2 == 0:
            facets["format"] = ["poster"]
        repo.insert(
            {
                "id": asset_id,
                "asset_index": index,
                "region": region_id,
                "region_name": region_name,
                "region_index": REGIONS.index((region_id, region_name)),
                "label": f"Reference {index:02d}",
                "kind": kind,
                "facets": facets,
                "summary": f"Curated reference {index:02d}",
                "seed": index,
                "thumbnail": str(thumb_rel).replace("\\", "/"),
                "width": 900,
                "height": 600,
                "status": "new",
                "confidence": None,
                "document_sha": None,
                "created_at": CREATED_AT,
            },
            [
                {
                    "name": f"source-{index % 4}",
                    "host": "local",
                    "collection": "n5-test",
                    "uri": None,
                    "license": "CC0",
                }
            ],
        )
    conn.commit()
    cfg = SimpleNamespace(
        db_path=str(db_path),
        library_path=str(library_path),
        token="dev",
        corpus_path="",
    )
    return conn, cfg


def _draw(path: Path, index: int) -> None:
    image = Image.new("RGB", (900, 600), (245, 243, 236))
    draw = ImageDraw.Draw(image)
    draw.rectangle([80, 90, 820, 510], outline=(20, 20, 20), width=6)
    draw.rectangle([110, 120, 790, 360], fill=(30 + index * 3 % 180, 40, 60 + index * 5 % 160))
    draw.text((140, 405), f"REF {index:02d}", fill=(20, 20, 20))
    image.save(path)


def payload_for(asset_id: str, *, overrides: dict | None = None) -> dict:
    """A structurally and vocabulary-valid payload for one asset."""
    dictionary = load_dictionary()
    facets = {}
    for facet in FACET_NAMES:
        value = sorted(dictionary.values(facet))[0]
        facets[facet] = [
            {
                "value": value,
                "confidence": 0.82,
                "evidence": "Visible feature in the reference.",
            }
        ]
    # Keep the curated poster where the fixture already has it.
    facets["format"] = [
        {
            "value": "poster",
            "confidence": 0.9,
            "evidence": "Single sheet with a headline.",
        }
    ]
    payload = {
        "schema_version": "2.0",
        "facet_dict_version": dictionary.version,
        "asset_id": asset_id,
        "abstain": False,
        "abstain_reasons": [],
        "summary": f"Poster reference {asset_id} with a boxed headline.",
        "facets": facets,
        "uncertain": [],
        "notes": "",
    }
    if overrides:
        payload.update(overrides)
    return payload


def queue(conn, cfg) -> int:
    return service.seed_queue(conn)


def json_dump(value) -> str:
    return json.dumps(value, indent=2, sort_keys=True)
