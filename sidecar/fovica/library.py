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

from .db.connection import begin_write
from .db.repo import AssetRepo
from .facts import combine_facts as _combine, font_facts, image_facts, pdf_page_facts, url_facts
from .ingest.common import sha256_file
from .ingest.throttle import DEFAULT_HOST_DELAY, HostThrottle, host_of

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


PROVENANCE_KEYS = (
    "platform",
    "listing_url",
    "listing_title",
    "credit",
    "award",
    "discovered_by",
    "discovered_at",
)


def _capture_source(
    url: str, host: str | None, discovered_at: str, provenance: dict | None = None
) -> dict:
    """One `asset_sources` row for a URL capture.

    A direct capture is still a source row (`platform: direct`); a gallery find
    names the listing it came from. The URL is the normalized/canonical one, so
    a tracking variant cannot multiply provenance rows.
    """
    source = _url_source(url, host)
    provenance = provenance or {}
    platform = provenance.get("platform") or "direct"
    source["platform"] = platform
    source["listing_url"] = provenance.get("listing_url")
    source["listing_title"] = provenance.get("listing_title")
    source["credit"] = provenance.get("credit")
    source["award"] = provenance.get("award")
    source["discovered_by"] = provenance.get("discovered_by") or "manual"
    source["discovered_at"] = provenance.get("discovered_at") or discovered_at[:10]
    if provenance.get("listing_title"):
        source["name"] = provenance["listing_title"]
    return source


def _target_mapping(value) -> dict:
    if hasattr(value, "model_dump"):
        return value.model_dump()
    if isinstance(value, str):
        return {"url": value}
    return dict(value)


DEFAULT_TERMS_BASIS = (
    "local personal study only; target-site terms not separately reviewed"
)


def _duplicate(path: str, sha: str, kind: str, asset_ids: list[str]) -> dict:
    return {"path": path, "sha256": sha, "kind": kind, "assetIds": asset_ids}


def _merge_source(repo: AssetRepo, asset_ids: list[str], source: dict) -> None:
    for asset_id in asset_ids:
        repo.add_source(asset_id, source)


def _response(asset: dict) -> dict:
    """Strip bytes the wire cannot carry and point the thumbnail at the sidecar."""
    out = {
        key: value
        for key, value in asset.items()
        if key not in ("embedding", "capture_meta")
    }
    if asset.get("capture_meta"):
        out["capture"] = asset["capture_meta"]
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
                restored = repo.restore_document(sha)
                conn.commit()
                if restored:
                    created.extend(_response(repo.get(asset_id)) for asset_id in restored)
                else:
                    duplicates.append(_duplicate(path, sha, kind, existing))
                continue

            meta = extract(path, cfg.library_path)
            sha = meta.get("sha256") or sha
            if kind == "image" and not meta.get("embedding"):
                raise ValueError("CLIP embedding failed; the image was not added")
            now = _now()
            begin_write(conn)
            # Another request may have added the same file in the meantime.
            existing = repo.assets_for_document(sha)
            if existing:
                _merge_source(repo, existing, _file_source(path))
                restored = repo.restore_document(sha)
                conn.commit()
                if restored:
                    created.extend(_response(repo.get(asset_id)) for asset_id in restored)
                else:
                    duplicates.append(_duplicate(path, sha, kind, existing))
                continue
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
                restored = repo.restore_document(sha)
                conn.commit()
                if restored:
                    created.extend(_response(repo.get(asset_id)) for asset_id in restored)
                else:
                    duplicates.append(_duplicate(path, sha, "pdf", existing))
                continue

            pages, meta, doc_id = ingest_pdf(path, cfg.library_path)
            if not pages:
                raise ValueError("PDF has no pages")
            title = (meta or {}).get("title") or os.path.splitext(os.path.basename(path))[0]
            now = _now()
            begin_write(conn)
            existing = repo.assets_for_document(sha)
            if existing:
                _merge_source(repo, existing, _file_source(path))
                restored = repo.restore_document(sha)
                conn.commit()
                if restored:
                    created.extend(_response(repo.get(asset_id)) for asset_id in restored)
                else:
                    duplicates.append(_duplicate(path, sha, "pdf", existing))
                continue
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


def ingest_urls(
    conn,
    cfg,
    targets,
    *,
    capture=None,
    policy=None,
    embed=None,
    delay_per_host: float = DEFAULT_HOST_DELAY,
    sleep=None,
    clock=None,
) -> dict:
    """Capture URL targets with provenance, robots and a required embedding.

    `targets` accepts strings (legacy `{paths}`) or mappings with
    `url`, `sources`, `terms_basis`, `recapture` and `override_reason`.
    `capture`, `policy` and `embed` are injectable so tests never launch a
    browser, touch the network or download CLIP. `sleep`/`clock` make the
    per-host throttle testable.
    """
    from .ingest.common import new_asset_id
    from .ingest.robots import RobotsDisallowed, RobotsPolicy
    from .ingest.url import (
        CAPTURE_TOOL,
        CAPTURE_VERSION,
        SCREENS,
        canonical_url,
        capture_completeness,
        classify_capture,
        ingest_url,
        normalize_url,
        version_hash,
    )

    if policy is None:
        policy = RobotsPolicy()
    if embed is None:
        from .embeddings import embed_image

        embed = embed_image
    if capture is None:
        capture = ingest_url
    throttle = HostThrottle(delay_per_host, sleep=sleep, clock=clock)

    repo = AssetRepo(conn)
    created: list[dict] = []
    duplicates: list[dict] = []
    failed: list[dict] = []

    for raw in targets:
        url = ""
        try:
            target = _target_mapping(raw)
            url = (target.get("url") or target.get("path") or "").strip()
            if not url:
                raise ValueError("missing url")
            normalized = normalize_url(url)
            if not normalized.startswith(("http://", "https://")):
                raise ValueError("invalid scheme")

            now = _now()
            terms_basis = target.get("terms_basis") or DEFAULT_TERMS_BASIS
            override_reason = target.get("override_reason")
            recapture = bool(target.get("recapture"))
            provenance = [_target_mapping(item) for item in (target.get("sources") or [])]

            # 1. Robots before a browser starts. A refusal is recorded, not
            #    silently downgraded; an override is single-capture.
            decision = policy.check(url)
            if not decision.allowed and not override_reason:
                raise RobotsDisallowed(url, decision.reason)
            host_key = host_of(url)

            # 2. Pre-flight dedupe on the URL identity. This is the cheap path:
            #    the same URL, or a tracking variant, imports once.
            provisional = hashlib.sha256(normalized.encode()).hexdigest()
            existing = repo.live_assets_for_document(
                provisional
            ) or repo.assets_for_canonical(normalized)
            if existing and not recapture:
                for item in provenance or [None]:
                    repo.add_source(
                        existing[0],
                        _capture_source(normalized, None, now, item),
                    )
                conn.commit()
                duplicates.append(_duplicate(url, provisional, "web", existing))
                continue

            # 3. Capture. A re-capture gets its own render directory so it
            #    never overwrites the evidence of the row it supersedes. The
            #    host is spaced first; a site's `Crawl-delay` wins.
            throttle.wait(host_key, getattr(decision, "crawl_delay", None))
            capture_key = provisional
            if existing or recapture:
                capture_key = hashlib.sha256(
                    f"{provisional}\n{now}\n{os.urandom(8).hex()}".encode()
                ).hexdigest()
            meta = capture(url, cfg.library_path, capture_key)
            quality = classify_capture(meta)
            capture_record = capture_completeness(meta)

            final_url = meta.get("sourceUrl") or url
            canonical = canonical_url(final_url, meta.get("canonicalUrl"))
            final_host = host_of(final_url)

            # 4. A redirect may cross origins. robots applies to the host that
            #    actually served the page; that origin is spaced too.
            final_decision = decision
            if urlparse(final_url).netloc.lower() != urlparse(url).netloc.lower():
                final_decision = policy.check(final_url)
                throttle.wait(
                    final_host, getattr(final_decision, "crawl_delay", None)
                )
                if not final_decision.allowed and not override_reason:
                    raise RobotsDisallowed(final_url, final_decision.reason)

            # 5. Canonical dedupe: the same page reached by another URL merges
            #    into the known capture instead of becoming a second asset.
            document_sha = hashlib.sha256(canonical.encode()).hexdigest()
            existing = repo.live_assets_for_document(
                document_sha
            ) or repo.assets_for_canonical(canonical)
            if existing and not recapture:
                for item in provenance or [None]:
                    repo.add_source(
                        existing[0],
                        _capture_source(canonical, meta.get("host"), now, item),
                    )
                conn.commit()
                duplicates.append(_duplicate(url, document_sha, "web", existing))
                continue

            # 6. The URL path must embed, or nothing is stored. `embed_image`
            #    returns None on failure; treating that as success is how the
            #    whole map quietly loses its similarity edges.
            viewport = (meta.get("screenshots") or {}).get("viewport")
            if not viewport:
                raise ValueError("capture produced no viewport screenshot")
            viewport_path = (
                viewport
                if os.path.isabs(viewport)
                else os.path.join(cfg.library_path, viewport)
            )
            embedding = embed(viewport_path)
            if not embedding:
                raise ValueError("CLIP embedding failed; capture was not stored")

            asset_id = meta.get("id") or new_asset_id()
            captured_at = meta.get("capturedAt") or now
            version = version_hash(
                canonical,
                captured_at,
                str(meta.get("viewportSha256") or ""),
                asset_id,
            )
            begin_write(conn)
            existing = repo.live_assets_for_document(
                document_sha
            ) or repo.assets_for_canonical(canonical)
            if existing and not recapture:
                for item in provenance or [None]:
                    repo.add_source(
                        existing[0],
                        _capture_source(canonical, meta.get("host"), now, item),
                    )
                conn.commit()
                duplicates.append(_duplicate(url, document_sha, "web", existing))
                continue
            previous_id = existing[0] if existing else None

            robots = (
                final_decision.to_dict()
                if hasattr(final_decision, "to_dict")
                else {
                    "allowed": bool(getattr(final_decision, "allowed", True)),
                    "reason": getattr(final_decision, "reason", ""),
                    "rule": getattr(final_decision, "rule", None),
                    "crawl_delay": getattr(final_decision, "crawl_delay", None),
                }
            )
            robots["checked_at"] = now
            robots["override_reason"] = override_reason
            capture_meta = {
                "tool": CAPTURE_TOOL,
                "version": CAPTURE_VERSION,
                "viewport": {
                    "width": meta.get("width", 1440),
                    "height": meta.get("height", 900),
                },
                "pages_captured": SCREENS,
                "canonical_url": canonical,
                "captured_at": captured_at,
                "http_status": meta.get("http_status"),
                "robots": robots,
                "terms_basis": terms_basis,
                "rights": "third-party-site",
                "quality": quality,
                "completeness": capture_record,
            }

            base_facts = _combine(
                url_facts({**meta, "quality": quality, "completeness": capture_record}),
                image_facts(meta),
            )
            from .taxonomy import derive_capture

            derived = derive_capture(base_facts, capture_meta)
            repo.insert_document(
                document_sha,
                "web",
                page_count=1,
                title=meta.get("title") or meta.get("label"),
                source_uri=canonical,
                created_at=now,
            )
            asset = {
                "id": asset_id,
                "asset_index": repo.next_index(),
                "region": derived["region"],
                "region_name": derived["region_name"],
                "region_index": derived["region_index"],
                "label": meta["label"],
                "kind": "website_screenshot",
                "facets": derived["facets"],
                "summary": meta.get("summary"),
                "seed": meta["seed"],
                "thumbnail": meta.get("thumbnail"),
                "width": meta.get("width", 1440),
                "height": meta.get("height", 900),
                "status": "new",
                "confidence": None,
                "embedding": embedding,
                "document_sha": document_sha,
                "rights": "third-party-site",
                "version_hash": version,
                "supersedes": previous_id,
                "capture_meta": capture_meta,
                "created_at": now,
            }
            sources = [
                _capture_source(canonical, meta.get("host"), now, item)
                for item in provenance
            ] or [_capture_source(canonical, meta.get("host"), now, None)]
            repo.insert(asset, sources)
            if previous_id:
                repo.mark_superseded(previous_id, asset_id)
            repo.replace_facts(
                asset_id,
                _combine(base_facts, derived["provenance"]),
                now,
            )
            from .seed import sync_region_defs

            sync_region_defs(conn)
            conn.commit()
            response = _response(asset)
            # The queue and the capture bridge key on the URL as requested;
            # a redirect means the canonical alone cannot be mapped back.
            response["requested_url"] = url
            created.append(response)
        except Exception as exc:  # one bad URL must not stop the batch
            conn.rollback()
            failed.append({"path": url or str(raw), "error": str(exc)})

    return {"assets": created, "duplicates": duplicates, "failed": failed}
