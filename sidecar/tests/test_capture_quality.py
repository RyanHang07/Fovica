"""Capture quality and per-kind completeness.

No browser, network or CLIP: capture, robots and embedding are injected.
"""
from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from fovica import library
from fovica.db.connection import open_db
from fovica.db.migrations import run_migrations
from fovica.db.repo import AssetRepo
from fovica.facts import completeness, completeness_summary
from fovica.ingest.robots import RobotsDecision
from fovica.ingest.url import capture_completeness, classify_capture
from fovica.seed import backfill_capture_quality

SCHEMA = Path(__file__).resolve().parents[1] / "fovica" / "db" / "schema.sql"


def make_env(tmp_path: Path):
    db_path = tmp_path / "fovica.db"
    library_path = tmp_path / "library"
    library_path.mkdir()
    conn = open_db(str(db_path))
    run_migrations(conn, str(SCHEMA))
    cfg = SimpleNamespace(db_path=str(db_path), library_path=str(library_path))
    return conn, cfg


class Policy:
    def check(self, url: str) -> RobotsDecision:
        return RobotsDecision(True, "allowed by robots.txt", rule="Allow: /")


class Embed:
    def __call__(self, path: str):
        return b"\x01" * 16


class Capture:
    def __init__(self, *, title="Page", h1="Heading", body="", status=200, meta=None):
        self.title = title
        self.h1 = h1
        self.body = body
        self.status = status
        self.meta = meta
        self.counter = 0

    def __call__(self, url: str, library_path: str, sha: str) -> dict:
        self.counter += 1
        viewport = f"rendered/web/{sha}/viewport.png"
        return {
            "id": f"ast_quality{self.counter:04d}",
            "sha256": sha,
            "kind": "website_screenshot",
            "label": self.title or "Page",
            "width": 1440,
            "height": 900,
            "thumbnail": None,
            "sourceUrl": url,
            "canonicalUrl": url,
            "capturedAt": "2026-12-16T00:00:00Z",
            "http_status": self.status,
            "viewportSha256": "viewport",
            "host": "example.test",
            "title": self.title,
            "seed": 1234,
            "summary": "Website capture",
            "dominant_color": "#101010",
            "palette": [],
            "dhash": "0" * 16,
            "mime": "image/png",
            "dom": {
                "title": self.title,
                "canonical": url,
                "meta_description": self.meta,
                "body_background": "rgb(255, 255, 255)",
                "body_text": self.body,
                "h1": self.h1,
                "h1_font_family": "Georgia" if self.h1 else None,
                "h1_font_size": "64px" if self.h1 else None,
                "h1_font_weight": "700" if self.h1 else None,
                "h1_letter_spacing": "-1px" if self.h1 else None,
            },
            "screenshots": {
                "viewport": viewport,
                "pages": f"rendered/web/{sha}/pages.png",
                "pages_height": 2700,
            },
        }


def run(conn, cfg, capture):
    return library.ingest_urls(
        conn,
        cfg,
        [{"url": "https://example.test/"}],
        capture=capture,
        policy=Policy(),
        embed=Embed(),
        delay_per_host=0,
    )


def test_classify_capture_marks_error_and_checkpoint_pages():
    checkpoint = classify_capture(
        {
            "title": "Vercel Security Checkpoint",
            "http_status": 200,
            "dom": {"title": "Vercel Security Checkpoint", "body_text": ""},
        }
    )
    assert checkpoint["state"] == "suspect"
    assert checkpoint["reason"] == "checkpoint"

    framer = classify_capture(
        {
            "title": "Site Not Found | Framer",
            "http_status": 200,
            "dom": {"title": "Site Not Found | Framer", "h1": "Site not found"},
        }
    )
    assert framer["state"] == "suspect"
    assert framer["reason"] == "not_found"

    error = classify_capture(
        {
            "title": "Error, Page not found! Ups!",
            "http_status": 200,
            "dom": {"title": "Error, Page not found! Ups!"},
        }
    )
    assert error["state"] == "suspect"
    assert error["reason"] == "not_found"

    http_error = classify_capture(
        {
            "title": "Example",
            "http_status": 503,
            "dom": {"title": "Example", "body_text": ""},
        }
    )
    assert http_error["state"] == "suspect"
    assert http_error["reason"] == "http_error"
    assert http_error["detail"] == "HTTP 503"


def test_classify_capture_does_not_flag_legitimate_pages_or_missing_optional_metadata():
    wiz = classify_capture(
        {
            "title": "Wiz: AI Cybersecurity for All Your Cloud and AI Applications",
            "http_status": 200,
            "dom": {
                "title": "Wiz: AI Cybersecurity for All Your Cloud and AI Applications",
                "h1": "Protect Everything You Build and Run",
                "body_text": "Wiz connects code, cloud, and runtime into one platform.",
                "meta_description": "Prevent risk and detect threats.",
            },
        }
    )
    assert wiz["state"] == "ok"
    assert wiz["reason"] is None

    # A minimal site with no h1 or meta description is complete enough to use;
    # the gaps belong in completeness, not in quality.
    minimal = classify_capture(
        {
            "title": "Studio",
            "http_status": 200,
            "dom": {"title": "Studio", "h1": None, "body_text": "We make things."},
        }
    )
    assert minimal["state"] == "ok"

    # A real article that mentions 404 in a long body is not an error page.
    article = classify_capture(
        {
            "title": "Designing good error pages",
            "http_status": 200,
            "dom": {
                "title": "Designing good error pages",
                "h1": "Designing good error pages",
                "body_text": "A 404 page not found screen should help the reader. " * 120,
            },
        }
    )
    assert article["state"] == "ok"


def test_capture_completeness_reports_missing_fields_per_kind():
    complete = capture_completeness(
        {
            "title": "Quynh",
            "canonicalUrl": "https://quynh.moe/",
            "width": 1440,
            "height": 900,
            "screenshots": {"viewport": "v.png", "pages": "p.png"},
            "dom": {
                "title": "Quynh",
                "canonical": "https://quynh.moe/",
                "meta_description": "Portfolio",
                "h1": "Quynh",
                "h1_font_family": "Georgia",
            },
        }
    )
    assert complete["kind"] == "website_screenshot"
    assert complete["present"] == 7
    assert complete["missing"] == []

    partial = capture_completeness(
        {
            "title": "Studio",
            "canonicalUrl": "https://studio.test/",
            "width": 1440,
            "height": 900,
            "screenshots": {"viewport": "v.png"},
            "dom": {"title": "Studio", "h1": None, "meta_description": None},
        }
    )
    assert partial["present"] == 4
    assert partial["missing"] == ["meta_description", "h1", "h1_font_family"]
    assert completeness_summary(partial) == (
        "4/7 fields (missing: meta_description, h1, h1_font_family)"
    )

    other = completeness("web", {"title", "source_url"})
    assert other["kind"] == "web"
    assert other["present"] == 2
    assert other["missing"] == ["license"]


def test_ingest_records_quality_and_completeness_facts(tmp_path):
    conn, cfg = make_env(tmp_path)
    result = run(conn, cfg, Capture(title="Vercel Security Checkpoint", h1=None))
    assert len(result["assets"]) == 1
    asset_id = result["assets"][0]["id"]

    repo = AssetRepo(conn)
    asset = repo.get(asset_id)
    assert asset["retired_at"] is None
    capture = asset["capture"]
    assert capture["quality"]["state"] == "suspect"
    assert capture["quality"]["reason"] == "checkpoint"
    assert capture["completeness"]["kind"] == "website_screenshot"
    assert "h1" in capture["completeness"]["missing"]

    facts = {fact["name"]: fact["value"] for fact in repo.facts_for(asset_id)}
    assert facts["capture_quality"].startswith("suspect: checkpoint")
    assert facts["capture_completeness"].startswith("4/7 fields")
    assert facts["http_status"] == "200"


def test_backfill_marks_old_rows_without_retiring_and_is_idempotent(tmp_path):
    conn, cfg = make_env(tmp_path)
    result = run(conn, cfg, Capture(title="Site Not Found | Framer", h1="Site not found"))
    asset_id = result["assets"][0]["id"]
    repo = AssetRepo(conn)

    # Simulate a row captured before quality/completeness existed.
    facts = [
        fact
        for fact in repo.facts_for(asset_id)
        if fact["name"] not in ("capture_quality", "capture_completeness")
    ]
    repo.replace_facts(asset_id, facts, "2026-12-16T00:00:00Z")
    capture = repo.get(asset_id)["capture"]
    capture.pop("quality", None)
    capture.pop("completeness", None)
    conn.execute(
        "UPDATE assets SET capture_meta=? WHERE id=?",
        (json.dumps(capture), asset_id),
    )
    conn.commit()

    assert backfill_capture_quality(conn) == 1
    assert backfill_capture_quality(conn) == 0
    assert conn.execute("SELECT COUNT(*) FROM assets WHERE retired_at IS NOT NULL").fetchone()[0] == 0

    asset = repo.get(asset_id)
    assert asset["capture"]["quality"]["reason"] == "not_found"
    assert asset["capture"]["completeness"]["kind"] == "website_screenshot"
    fact_map = {fact["name"]: fact["value"] for fact in repo.facts_for(asset_id)}
    assert fact_map["capture_quality"].startswith("suspect: not_found")
    assert "capture_completeness" in fact_map
