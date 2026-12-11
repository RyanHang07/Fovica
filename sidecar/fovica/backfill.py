"""Re-derive groups and facets for an existing seeded library.

Groups used to be assigned by row order, which put unrelated assets in the same
group. They now come from the corpus tags (see taxonomy). This rewrites an
already-seeded dev database in place — no files are deleted — and forces the
layout to recompute so the map reflects the new groups.

    python -m fovica.backfill --db <db> --corpus <corpus>
"""
from __future__ import annotations

import argparse
import json
import os

from .db.connection import open_db
from .db.migrations import run_migrations
from .db.repo import AssetRepo
from .facts import seeded_facts
from .layout import compute_layout
from .seed import ensure_documents, read_manifest, sync_region_defs
from .taxonomy import REGIONS, facets_for, region_for

REGION_ORDER = {region_id: index for index, (region_id, _name) in enumerate(REGIONS)}
KIND_MAP = {
    "image": "image",
    "font_specimen": "font",
    "pdf_page": "pdf",
    "website_screenshot": "web",
}


def backfill(db_path: str, corpus_path: str, facts: bool = False) -> dict:
    entries = read_manifest(corpus_path)
    if not entries:
        return {"updated": 0, "previews": 0, "regions": 0}

    library_path = _library_for(db_path)
    conn = open_db(db_path)
    try:
        run_migrations(conn, _schema_path())
        known = {row[0] for row in conn.execute("SELECT id FROM assets").fetchall()}
        updated = 0
        previews = 0
        for entry in entries:
            asset_id = entry.get("id")
            if asset_id not in known:
                continue
            kind = KIND_MAP.get(entry.get("kind", "image"), "image")
            region_id, region_name = region_for(kind, entry.get("demo_tags") or [])
            conn.execute(
                "UPDATE assets SET region=?, region_name=?, region_index=?, facets_json=? WHERE id=?",
                (
                    region_id,
                    region_name,
                    REGION_ORDER[region_id],
                    json.dumps(facets_for(entry)),
                    asset_id,
                ),
            )
            updated += 1

            if library_path:
                previews += _ensure_preview(conn, entry, corpus_path, library_path)

        linked = ensure_documents(conn, entries)
        sync_region_defs(conn, entries)
        fact_rows = _backfill_facts(conn, entries, corpus_path) if facts else 0
        conn.commit()
        compute_layout(conn, force=True)
        return {
            "updated": updated,
            "previews": previews,
            "documents": linked,
            "facts": fact_rows,
            "regions": len(REGIONS),
        }
    finally:
        conn.close()


def _backfill_facts(conn, entries: list[dict], corpus_path: str) -> int:
    """Write facts for seeded rows, measuring the real files where possible."""
    repo = AssetRepo(conn)
    known = {row[0] for row in conn.execute("SELECT id FROM assets").fetchall()}
    repo_root = os.path.dirname(os.path.abspath(corpus_path))
    count = 0
    for entry in entries:
        asset_id = entry.get("id")
        if asset_id not in known:
            continue
        created_at = entry.get("collected_at", "2026-01-01T00:00:00Z")
        repo.replace_facts(asset_id, seeded_facts(entry, repo_root), created_at)
        count += 1
    return count


def _library_for(db_path: str) -> str:
    """The dev layout keeps the library beside the database."""
    sibling = os.path.join(os.path.dirname(os.path.abspath(db_path)), "library")
    return sibling if os.path.isdir(sibling) else ""


def _schema_path() -> str:
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "db", "schema.sql")


def _ensure_preview(conn, entry: dict, corpus_path: str, library_path: str) -> int:
    """Give a row back the preview its corpus file already supports."""
    asset_id = entry.get("id")
    current = conn.execute(
        "SELECT thumbnail FROM assets WHERE id=?", (asset_id,)
    ).fetchone()
    if not current or current[0]:
        return 0
    rel_path = entry.get("path", "")
    abs_path = rel_path if os.path.isabs(rel_path) else os.path.normpath(
        os.path.join(corpus_path, "..", rel_path)
    )
    if not os.path.exists(abs_path):
        return 0
    try:
        from .ingest.image import make_preview

        preview = make_preview(abs_path, library_path)
    except Exception:
        return 0
    conn.execute(
        "UPDATE assets SET thumbnail=?, width=?, height=? WHERE id=?",
        (preview["thumbnail"], preview["width"], preview["height"], asset_id),
    )
    return 1


def main() -> None:
    parser = argparse.ArgumentParser(prog="fovica-backfill")
    parser.add_argument("--db", required=True)
    parser.add_argument("--corpus", required=True)
    parser.add_argument(
        "--facts",
        action="store_true",
        help="extract and persist deterministic facts for seeded rows",
    )
    args = parser.parse_args()
    print(json.dumps(backfill(args.db, args.corpus, facts=args.facts)))


if __name__ == "__main__":
    main()
