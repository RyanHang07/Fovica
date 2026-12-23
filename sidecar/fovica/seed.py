"""Seed the sidecar DB with the open-licence corpus."""
import json
import os

from .db.repo import AssetRepo
from .taxonomy import (
    CAPTURE_REGION_INDEX,
    REGION_INDEX,
    REGIONS,
    derive_capture,
    facets_for,
    region_counts,
    region_for,
)

KIND_MAP = {
    "image": "image",
    "font_specimen": "font",
    "pdf_page": "pdf",
    "website_screenshot": "web",
}


def read_manifest(corpus_path: str) -> list[dict]:
    manifest_path = os.path.join(corpus_path, "manifest.jsonl")
    if not os.path.exists(manifest_path):
        return []
    entries = []
    with open(manifest_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                entries.append(json.loads(line))
    return entries


def sync_region_defs(conn, entries: list[dict] | None = None) -> None:
    """Region definitions mirror the live assets, not the manifest or insert order.

    Groups with no live rows are dropped instead of lingering as zero-count
    legacy regions, and capture groups derived from measured facts appear with
    the same counts the map and Clusters count from assets.
    """
    rows = [
        (row[0], row[1], int(row[2]))
        for row in conn.execute(
            "SELECT region, region_name, COUNT(*) FROM assets "
            "WHERE superseded_by IS NULL AND retired_at IS NULL "
            "GROUP BY region, region_name"
        ).fetchall()
    ]

    def order(item: tuple[str, str, int]):
        region_id = item[0]
        if region_id in REGION_INDEX:
            return (0, REGION_INDEX[region_id], region_id)
        if region_id in CAPTURE_REGION_INDEX:
            return (1, CAPTURE_REGION_INDEX[region_id], region_id)
        return (2, 0, region_id)

    rows.sort(key=order)
    conn.execute("DELETE FROM region_defs")
    conn.executemany(
        "INSERT INTO region_defs (id, name, count) VALUES (?, ?, ?)",
        rows,
    )


def backfill_capture_facets(conn) -> int:
    """Derive facets/regions for captures stored before deterministic derivation.

    Idempotent: rows that already carry any facet are left alone. The derived
    values and their provenance facts live beside the measured facts, so a
    restart or a re-run cannot duplicate them.
    """
    from .facts import combine_facts

    repo = AssetRepo(conn)
    rows = conn.execute(
        "SELECT id, facets_json, created_at FROM assets "
        "WHERE kind='website_screenshot' AND superseded_by IS NULL AND retired_at IS NULL"
    ).fetchall()
    updated = 0
    for asset_id, facets_json, created_at in rows:
        try:
            facets = json.loads(facets_json or "{}")
        except (TypeError, ValueError):
            facets = {}
        if any(value for value in facets.values() if value):
            continue
        facts = repo.facts_for(asset_id)
        if not facts:
            continue
        derived = derive_capture(facts)
        if not derived["facets"].get("format"):
            continue
        conn.execute(
            "UPDATE assets SET region=?, region_name=?, region_index=?, facets_json=? "
            "WHERE id=?",
            (
                derived["region"],
                derived["region_name"],
                derived["region_index"],
                json.dumps(derived["facets"]),
                asset_id,
            ),
        )
        repo.replace_facts(
            asset_id,
            combine_facts(facts, derived["provenance"]),
            created_at or "2026-01-01T00:00:00Z",
        )
        updated += 1
    if updated:
        conn.commit()
    return updated


def backfill_capture_quality(conn) -> int:
    """Record capture quality and per-kind completeness on existing captures.

    Idempotent: rows already carrying the current records are left alone.
    Suspicious pages are marked suspect rather than retired, so the library
    keeps its rows and the mark travels with the record.
    """
    from .facts import (
        COMPLETENESS_FIELDS,
        combine_facts,
        completeness,
        completeness_summary,
        quality_summary,
    )
    from .ingest.url import CAPTURE_QUALITY_VERSION, classify_capture

    repo = AssetRepo(conn)
    rows = conn.execute(
        "SELECT id, COALESCE(original_label, label), capture_meta, created_at FROM assets "
        "WHERE kind='website_screenshot' AND superseded_by IS NULL AND retired_at IS NULL"
    ).fetchall()
    updated = 0
    for asset_id, label, capture_meta_json, created_at in rows:
        try:
            capture = json.loads(capture_meta_json or "{}")
        except (TypeError, ValueError):
            capture = {}
        if not isinstance(capture, dict):
            capture = {}
        facts = repo.facts_for(asset_id)
        if not facts:
            continue
        fact_map = {fact["name"]: fact["value"] for fact in facts}
        title = fact_map.get("title") or label or ""
        canonical = capture.get("canonical_url") or fact_map.get("canonical")
        pseudo = {
            "title": title,
            "http_status": capture.get("http_status"),
            "canonicalUrl": canonical,
            "dom": {
                "title": title,
                "h1": fact_map.get("h1"),
                "h1_font_family": fact_map.get("h1_font_family"),
                "meta_description": fact_map.get("meta_description"),
                "canonical": canonical,
                "body_text": "",
            },
        }
        stored = capture.get("quality")
        if isinstance(stored, dict) and stored.get("version") == CAPTURE_QUALITY_VERSION:
            # Judged on the full page at capture time, and perhaps approved since.
            quality = stored
        else:
            quality = classify_capture(pseudo)
        present = {
            field: bool(fact_map.get(field))
            for field in COMPLETENESS_FIELDS["website_screenshot"]
        }
        record = completeness("website_screenshot", present)
        extra = [
            {
                "name": "capture_quality",
                "value": quality_summary(quality),
                "source": "playwright",
                "unit": None,
                "confidence": 1.0,
                "version": 1,
                "ordinal": 0,
            },
            {
                "name": "capture_completeness",
                "value": completeness_summary(record),
                "source": "playwright",
                "unit": None,
                "confidence": 1.0,
                "version": 1,
                "ordinal": 0,
            },
        ]
        if quality.get("http_status") is not None:
            extra.append(
                {
                    "name": "http_status",
                    "value": str(quality["http_status"]),
                    "source": "playwright",
                    "unit": None,
                    "confidence": 1.0,
                    "version": 1,
                    "ordinal": 0,
                }
            )
        kept = [
            fact
            for fact in facts
            if fact["name"] not in ("capture_quality", "capture_completeness", "http_status")
        ]
        new_facts = combine_facts(kept, extra)
        meta_changed = (
            capture.get("quality") != quality
            or capture.get("completeness") != record
        )
        if meta_changed:
            capture["quality"] = quality
            capture["completeness"] = record
            conn.execute(
                "UPDATE assets SET capture_meta=? WHERE id=?",
                (json.dumps(capture), asset_id),
            )
        facts_changed = new_facts != facts
        if facts_changed:
            repo.replace_facts(
                asset_id,
                new_facts,
                created_at or "2026-01-01T00:00:00Z",
            )
        if meta_changed or facts_changed:
            updated += 1
    if updated:
        conn.commit()
    return updated


def seed_from_manifest(conn, corpus_path: str, library_path: str) -> int:
    """Seed the DB from corpus/manifest.jsonl. Returns number of assets seeded."""
    entries = read_manifest(corpus_path)
    if not entries:
        return 0

    # Check if already seeded
    count = conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0]
    if count > 0:
        return 0

    repo = AssetRepo(conn)
    seeded = 0
    for i, e in enumerate(entries):
        kind = KIND_MAP.get(e.get("kind", "image"), "image")
        region_id, region_name = region_for(kind, e.get("demo_tags") or [])
        asset_id = e["id"]
        # Resolve file path
        rel_path = e.get("path", "")
        abs_path = os.path.join(corpus_path, "..", rel_path) if not os.path.isabs(rel_path) else rel_path
        abs_path = os.path.normpath(abs_path)

        thumbnail = None
        width = e.get("facts", {}).get("stored_width")
        height = e.get("facts", {}).get("stored_height")
        summary = None
        seed = int(e.get("sha256", "0")[:8], 16) if e.get("sha256") else i
        # The manifest hash is the corpus file's real content hash. Rows seeded
        # before the hash column existed are backfilled by `ensure_documents`;
        # a fresh seed writes the same link here.
        doc_sha = e.get("sha256")

        # Every kind in this corpus is a rendered raster: an artwork, a font
        # specimen, a scanned page or a website capture. All of them get a real
        # preview; only images also get a CLIP embedding.
        embedding = None
        preview = None
        if os.path.exists(abs_path):
            try:
                from .ingest.image import make_preview

                preview = make_preview(abs_path, library_path)
                thumbnail = preview["thumbnail"]
                width = preview["width"]
                height = preview["height"]
                seed = preview["seed"]
                doc_sha = doc_sha or preview["sha256"]
                if kind == "image":
                    from .embeddings import embed_image

                    embedding = embed_image(abs_path)
                    summary = (
                        f"{width}x{height} {preview['mime']}, "
                        f"dominant {preview['dominant_color']}"
                    )
            except Exception:
                thumbnail = None

        if doc_sha:
            repo.insert_document(
                doc_sha,
                kind,
                page_count=1,
                title=e.get("title"),
                source_uri=e.get("source_url") or abs_path,
                created_at=e.get("collected_at", "2026-01-01T00:00:00Z"),
            )

        asset = {
            "id": asset_id,
            "asset_index": i,
            "region": region_id,
            "region_name": region_name,
            "region_index": [rid for rid, _name in REGIONS].index(region_id),
            "label": e.get("title", e.get("id", "")),
            "kind": kind,
            "facets": facets_for(e),
            "summary": summary or f"{e.get('title', '')} — {e.get('creator', '')}",
            "sources": [{"name": e.get("creator", "unknown"), "host": "local", "collection": "corpus", "uri": e.get("source_url"), "license": e.get("license")}],
            "sourceCount": 1,
            "seed": seed,
            "thumbnail": thumbnail,
            "width": width,
            "height": height,
            "status": "new",
            "confidence": None,
            # `embedding` is the int8 CLIP vector computed above (images only).
            # Persisting it is what makes the likeness edges real.
            "embedding": embedding,
            "document_sha": doc_sha,
            "created_at": e.get("collected_at", "2026-01-01T00:00:00Z"),
        }
        try:
            repo.insert(asset, asset["sources"])
            from .facts import seeded_facts

            repo.replace_facts(
                asset_id,
                seeded_facts(e, os.path.dirname(corpus_path), preview),
                asset["created_at"],
            )
            seeded += 1
        except Exception:
            pass

    sync_region_defs(conn, entries)
    conn.commit()
    return seeded


def ensure_documents(conn, entries: list[dict]) -> int:
    """Link rows seeded before the document spine existed.

    The corpus manifest already carries each stored file's SHA-256, so this is
    a cheap update on startup: insert the document row and point the asset at
    it. Rows that already have a link are left alone.
    """
    if not entries:
        return 0
    known = {
        row[0]: row[1]
        for row in conn.execute("SELECT id, document_sha FROM assets").fetchall()
    }
    repo = AssetRepo(conn)
    updated = 0
    for entry in entries:
        asset_id = entry.get("id")
        if asset_id not in known:
            continue
        sha = entry.get("sha256")
        if not sha:
            continue
        kind = KIND_MAP.get(entry.get("kind", "image"), "image")
        repo.insert_document(
            sha,
            kind,
            page_count=1,
            title=entry.get("title"),
            source_uri=entry.get("source_url") or entry.get("path") or "",
            created_at=entry.get("collected_at", "2026-01-01T00:00:00Z"),
        )
        if not known[asset_id]:
            conn.execute(
                "UPDATE assets SET document_sha=? WHERE id=?", (sha, asset_id)
            )
            updated += 1
    conn.commit()
    return updated
