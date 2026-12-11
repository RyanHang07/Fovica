"""Import service: hash-check before extraction, dedupe, persist.

Every file and URL enters the library through this module. The SHA-256 check
runs before any expensive work (CLIP embedding, PDF rendering) and before the
first write, so importing the same content twice adds a source row to the
existing asset instead of creating a second copy.

One document row represents one imported file or URL. An image or font is one
asset pointing at its document; a PDF is N page assets that all point at the
same document row.
"""
from __future__ import annotations

import hashlib
import os
from datetime import datetime, timezone
from urllib.parse import urlparse

from .db.repo import AssetRepo
from .facts import combine_facts as _combine, font_facts, image_facts, pdf_page_facts, url_facts
from .ingest.common import sha256_file

FACET_KEYS = [
    "format",
    "composition",
    "type_class",
    "type_style",
    "hue",
    "color_treatment",
    "image_kind",
    "technique",
    "style",
]


def _now() -> str:
    # Match the naive-UTC-with-Z strings the corpus and older rows use.
    return datetime.now(timezone.utc).replace(tzinfo=None).isoformat() + "Z"


def _empty_facets() -> dict[str, list[str]]:
    return {key: [] for key in FACET_KEYS}


def _file_source(path: str) -> dict:
    return {
        "name": os.path.basename(path),
        "host": "local",
        "collection": "import",
        "uri": path,
        "license": None,
    }


def _url_source(url: str, host: str | None = None) -> dict:
    host = host or urlparse(url).hostname or "web"
    return {
        "name": host,
        "host": host,
        "collection": "import",
        "uri": url,
        "license": None,
    }


def _duplicate(path: str, sha: str, kind: str, asset_ids: list[str]) -> dict:
    return {"path": path, "sha256": sha, "kind": kind, "assetIds": asset_ids}


def _merge_source(repo: AssetRepo, asset_ids: list[str], source: dict) -> None:
    for asset_id in asset_ids:
        repo.add_source(asset_id, source)


def _response(asset: dict) -> dict:
    """Strip bytes the wire cannot carry and point the thumbnail at the sidecar."""
    out = {key: value for key, value in asset.items() if key != "embedding"}
    out["thumbnail"] = (
        f"/api/v1/thumbnails/{out['id']}" if out.get("thumbnail") else None
    )
    return out


def ingest_images(conn, cfg, paths: list[str]) -> dict:
    from .ingest.image import ingest_image

    return _ingest_file(conn, cfg, paths, kind="image", extract=ingest_image)


def ingest_fonts(conn, cfg, paths: list[str]) -> dict:
    from .ingest.font import ingest_font

    return _ingest_file(conn, cfg, paths, kind="font", extract=ingest_font)


def _ingest_file(conn, cfg, paths: list[str], kind: str, extract) -> dict:
    repo = AssetRepo(conn)
    created: list[dict] = []
    duplicates: list[dict] = []
    failed: list[dict] = []

    for path in paths:
        try:
            sha = sha256_file(path)
            existing = repo.assets_for_document(sha)
            if existing:
                _merge_source(repo, existing, _file_source(path))
                conn.commit()
                duplicates.append(_duplicate(path, sha, kind, existing))
                continue

            meta = extract(path, cfg.library_path)
            sha = meta.get("sha256") or sha
            now = _now()
            repo.insert_document(
                sha,
                kind,
                page_count=1,
                title=meta.get("label"),
                source_uri=path,
                created_at=now,
            )
            asset = {
                "id": meta["id"],
                "asset_index": repo.next_index(),
                "region": "library",
                "region_name": "Library",
                "region_index": 0,
                "label": meta["label"],
                "kind": kind,
                "facets": _empty_facets(),
                "summary": meta.get("summary"),
                "seed": meta["seed"],
                "thumbnail": meta.get("thumbnail"),
                "width": meta.get("width"),
                "height": meta.get("height"),
                "status": "new",
                "confidence": None,
                "embedding": meta.get("embedding"),
                "document_sha": sha,
                "created_at": now,
            }
            repo.insert(asset, [_file_source(path)])
            facts = font_facts(meta) if kind == "font" else image_facts(meta)
            repo.replace_facts(asset["id"], facts, now)
            conn.commit()
            created.append(_response(asset))
        except Exception as exc:  # one bad file must not stop the batch
            conn.rollback()
            failed.append({"path": path, "error": str(exc)})

    return {"assets": created, "duplicates": duplicates, "failed": failed}


def ingest_pdfs(conn, cfg, paths: list[str]) -> dict:
    from .ingest.pdf import ingest_pdf

    repo = AssetRepo(conn)
    created: list[dict] = []
    duplicates: list[dict] = []
    failed: list[dict] = []

    for path in paths:
        try:
            sha = sha256_file(path)
            existing = repo.assets_for_document(sha)
            if existing:
                _merge_source(repo, existing, _file_source(path))
                conn.commit()
                duplicates.append(_duplicate(path, sha, "pdf", existing))
                continue

            pages, meta, doc_id = ingest_pdf(path, cfg.library_path)
            if not pages:
                raise ValueError("PDF has no pages")
            title = (meta or {}).get("title") or os.path.splitext(os.path.basename(path))[0]
            now = _now()
            repo.insert_document(
                sha,
                "pdf",
                page_count=len(pages),
                title=title,
                source_uri=path,
                created_at=now,
            )
            start = repo.next_index()
            payloads: list[dict] = []
            for offset, page in enumerate(pages):
                asset = {
                    "id": page["id"],
                    "asset_index": start + offset,
                    "region": "library",
                    "region_name": "Library",
                    "region_index": 0,
                    "label": page["label"],
                    "kind": "pdf_page",
                    "facets": _empty_facets(),
                    "summary": page.get("summary"),
                    "seed": page["seed"],
                    "thumbnail": page.get("thumbnail"),
                    "width": page.get("width"),
                    "height": page.get("height"),
                    "status": "new",
                    "confidence": None,
                    "embedding": None,
                    "document_sha": sha,
                    "parent_id": doc_id,
                    "page_index": page.get("pageIndex"),
                    "page_count": page.get("pageCount"),
                    "created_at": now,
                }
                repo.insert(asset, [_file_source(path)])
                repo.replace_facts(
                    asset["id"],
                    _combine(
                        pdf_page_facts(page, meta),
                        image_facts({**page, "mime": "image/jpeg"}),
                    ),
                    now,
                )
                if page.get("text"):
                    conn.execute(
                        "INSERT OR REPLACE INTO asset_text "
                        "(asset_id, text, extractor, created_at) VALUES (?,?,?,?)",
                        (page["id"], page["text"], "pypdfium2", now),
                    )
                payloads.append(asset)
            conn.commit()
            created.extend(_response(asset) for asset in payloads)
        except Exception as exc:
            conn.rollback()
            failed.append({"path": path, "error": str(exc)})

    return {"assets": created, "duplicates": duplicates, "failed": failed}


def ingest_urls(conn, cfg, paths: list[str]) -> dict:
    from .ingest.url import ingest_url

    repo = AssetRepo(conn)
    created: list[dict] = []
    duplicates: list[dict] = []
    failed: list[dict] = []

    for url in paths:
        try:
            sha = hashlib.sha256(url.encode()).hexdigest()
            existing = repo.assets_for_document(sha)
            if existing:
                _merge_source(repo, existing, _url_source(url))
                conn.commit()
                duplicates.append(_duplicate(url, sha, "web", existing))
                continue

            meta = ingest_url(url, cfg.library_path, sha)
            sha = meta.get("sha256") or sha
            now = _now()
            repo.insert_document(
                sha,
                "web",
                page_count=1,
                title=meta.get("title") or meta.get("label"),
                source_uri=meta.get("sourceUrl") or url,
                created_at=now,
            )
            asset = {
                "id": meta["id"],
                "asset_index": repo.next_index(),
                "region": "library",
                "region_name": "Library",
                "region_index": 0,
                "label": meta["label"],
                "kind": "website_screenshot",
                "facets": _empty_facets(),
                "summary": meta.get("summary"),
                "seed": meta["seed"],
                "thumbnail": meta.get("thumbnail"),
                "width": meta.get("width", 1440),
                "height": meta.get("height", 900),
                "status": "new",
                "confidence": None,
                "embedding": None,
                "document_sha": sha,
                "created_at": now,
            }
            repo.insert(asset, [_url_source(url, meta.get("host"))])
            repo.replace_facts(
                asset["id"], _combine(url_facts(meta), image_facts(meta)), now
            )
            conn.commit()
            created.append(_response(asset))
        except Exception as exc:
            conn.rollback()
            failed.append({"path": url, "error": str(exc)})

    return {"assets": created, "duplicates": duplicates, "failed": failed}
