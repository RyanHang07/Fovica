"""URL sourcing: robots, canonical dedupe, provenance, supersede, embedding.

No browser, network or CLIP here. Capture, robots and embedding are injected,
so each rule can be asserted on a temp database.
"""
from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from fovica import library
from fovica.db.connection import open_db
from fovica.db.migrations import run_migrations
from fovica.db.repo import AssetRepo
from fovica.ingest.robots import RobotsDecision, RobotsPolicy
from fovica.ingest.url import canonical_url, normalize_url

SCHEMA = Path(__file__).resolve().parents[1] / "fovica" / "db" / "schema.sql"


def make_env(tmp_path: Path):
    db_path = tmp_path / "fovica.db"
    library_path = tmp_path / "library"
    library_path.mkdir()
    conn = open_db(str(db_path))
    run_migrations(conn, str(SCHEMA))
    cfg = SimpleNamespace(db_path=str(db_path), library_path=str(library_path))
    return conn, cfg


class FakeCapture:
    """A capture that returns whatever the test says the page was."""

    def __init__(self, canonical: str | None = None):
        self.calls: list[str] = []
        self.canonical = canonical
        self.counter = 0

    def __call__(self, url: str, library_path: str, sha: str) -> dict:
        self.calls.append(url)
        self.counter += 1
        canonical = self.canonical or url
        viewport = f"rendered/web/{sha}/viewport.png"
        return {
            "id": f"ast_capture{self.counter:04d}",
            "sha256": sha,
            "kind": "website_screenshot",
            "label": f"Page {self.counter}",
            "width": 1440,
            "height": 900,
            "thumbnail": None,
            "sourceUrl": url,
            "canonicalUrl": canonical,
            "capturedAt": f"2026-12-16T00:00:0{self.counter}Z",
            "viewportSha256": f"viewport{self.counter}",
            "host": "example.test",
            "title": f"Page {self.counter}",
            "seed": 1234 + self.counter,
            "summary": "Website capture",
            "dominant_color": "#101010",
            "palette": [],
            "dhash": "0" * 16,
            "mime": "image/png",
            "dom": {
                "title": f"Page {self.counter}",
                "canonical": canonical,
                "meta_description": None,
                "body_background": "rgb(255, 255, 255)",
                "h1": "Heading",
                "h1_font_family": "Georgia",
                "h1_font_size": "64px",
                "h1_font_weight": "700",
                "h1_letter_spacing": "-1px",
            },
            "screenshots": {
                "viewport": viewport,
                "pages": f"rendered/web/{sha}/pages.png",
                "pages_height": 2700,
            },
        }


class FakePolicy:
    def __init__(self, denied: set[str] | None = None):
        self.denied = denied or set()
        self.calls: list[str] = []

    def check(self, url: str) -> RobotsDecision:
        self.calls.append(url)
        host = url.split("//", 1)[-1].split("/", 1)[0]
        if host in self.denied:
            return RobotsDecision(False, "disallowed by robots.txt", rule="Disallow: /")
        return RobotsDecision(True, "allowed by robots.txt", rule="Allow: /")


class FakeEmbed:
    def __init__(self, value: bytes | None = b"\x01" * 16):
        self.value = value
        self.paths: list[str] = []

    def __call__(self, path: str):
        self.paths.append(path)
        return self.value


def run(conn, cfg, targets, capture=None, policy=None, embed=None):
    return library.ingest_urls(
        conn,
        cfg,
        targets,
        capture=capture or FakeCapture(),
        policy=policy or FakePolicy(),
        embed=embed or FakeEmbed(),
        delay_per_host=0,
    )


# -- normalization and canonical URLs ---------------------------------------


def test_normalize_url_drops_tracking_fragment_and_default_port():
    assert (
        normalize_url("HTTPS://Example.COM:443/Path/?utm_source=x&b=2&a=1#top")
        == "https://example.com/Path/?a=1&b=2"
    )
    assert normalize_url("http://example.com") == "http://example.com/"
    assert normalize_url("https://example.com:8443/x") == "https://example.com:8443/x"


def test_canonical_resolves_relative_against_the_final_url():
    assert (
        canonical_url("https://example.test/landing", "/home")
        == "https://example.test/home"
    )
    assert (
        canonical_url("https://example.test/landing", None)
        == "https://example.test/landing"
    )


# -- robots policy ----------------------------------------------------------


def rules_policy(body: str, status: int = 200) -> RobotsPolicy:
    policy = RobotsPolicy(fetcher=lambda _url: (status, body.encode()))
    return policy


def test_robots_200_disallow_wins_and_crawl_delay_is_reported():
    policy = rules_policy(
        "User-agent: *\nDisallow: /private\nCrawl-delay: 5\n"
    )
    allowed = policy.check("https://example.test/public")
    blocked = policy.check("https://example.test/private/page")
    assert allowed.allowed is True
    assert blocked.allowed is False
    assert blocked.rule == "Disallow: /private"
    assert blocked.crawl_delay == 5.0


def test_robots_query_pattern_blocks_query_urls_but_not_the_clean_page():
    # Awwwards shape: `Disallow: /websites/?` must not swallow `/websites/`.
    policy = rules_policy(
        "User-agent: *\n"
        "Disallow: /websites/?\n"
        "Disallow: *favourites?page\n"
        "Disallow: /*/likes$\n"
        "Disallow: /elements/*\n"
    )
    assert policy.check("https://www.awwwards.com/websites/").allowed is True
    blocked = policy.check("https://www.awwwards.com/websites/?page=2")
    assert blocked.allowed is False
    assert blocked.rule == "Disallow: /websites/?"
    assert policy.check("https://www.awwwards.com/foo/favourites?page=3").allowed is False
    assert policy.check("https://www.awwwards.com/sites/one/likes").allowed is False
    assert policy.check("https://www.awwwards.com/sites/one/likes/more").allowed is True
    assert policy.check("https://www.awwwards.com/elements/abc").allowed is False


def test_robots_longest_match_and_allow_ties():
    policy = rules_policy(
        "User-agent: *\n"
        "Disallow: /private\n"
        "Allow: /private/public\n"
        "Disallow: /same\n"
        "Allow: /same\n"
    )
    assert policy.check("https://example.test/private/other").allowed is False
    assert policy.check("https://example.test/private/public/page").allowed is True
    assert policy.check("https://example.test/private/public/page").rule == (
        "Allow: /private/public"
    )
    assert policy.check("https://example.test/same").allowed is True


def test_robots_named_group_overrides_the_wildcard_group():
    body = (
        "User-agent: *\nAllow: /\n\n"
        "User-agent: ClaudeBot\nDisallow: /\n"
    )
    generic = rules_policy(body)
    assert generic.check("https://example.test/websites/").allowed is True
    named = RobotsPolicy(
        fetcher=lambda _url: (200, body.encode()),
        user_agent="ClaudeBot/1.0",
    )
    assert named.check("https://example.test/websites/").allowed is False


@pytest.mark.parametrize(
    "status,expected",
    [(403, False), (401, False), (404, True), (410, True), (500, False), (0, False)],
)
def test_robots_status_policy(status, expected):
    policy = RobotsPolicy(fetcher=lambda _url: (status, b""))
    assert policy.check("https://example.test/").allowed is expected


# -- ingest ----------------------------------------------------------------


def test_capture_records_provenance_robots_terms_and_embedding(tmp_path):
    conn, cfg = make_env(tmp_path)
    embed = FakeEmbed()
    result = library.ingest_urls(
        conn,
        cfg,
        [
            {
                "url": "https://example.test/work?utm_source=news",
                "terms_basis": "target-site: no automated-access clause found",
                "sources": [
                    {
                        "platform": "awwwards",
                        "listing_url": "https://www.awwwards.com/sites/example",
                        "listing_title": "Example",
                        "credit": "Example Studio",
                        "award": "Site of the Day",
                    }
                ],
            }
        ],
        capture=FakeCapture(),
        policy=FakePolicy(),
        embed=embed,
    )
    assert result["failed"] == []
    assert len(result["assets"]) == 1

    repo = AssetRepo(conn)
    asset = repo.get(result["assets"][0]["id"])
    assert asset["rights"] == "third-party-site"
    assert asset["version_hash"]
    assert asset["supersedes"] is None
    assert conn.execute(
        "SELECT embedding FROM assets WHERE id=?", (asset["id"],)
    ).fetchone()[0] is not None

    capture = asset["capture"]
    assert capture["terms_basis"] == "target-site: no automated-access clause found"
    assert capture["robots"]["allowed"] is True
    assert capture["canonical_url"] == "https://example.test/work"
    assert capture["rights"] == "third-party-site"

    response = result["assets"][0]
    assert "capture_meta" not in response
    assert response["capture"]["terms_basis"] == capture["terms_basis"]
    assert response["requested_url"] == "https://example.test/work?utm_source=news"

    source = asset["sources"][0]
    assert source["platform"] == "awwwards"
    assert source["listing_url"] == "https://www.awwwards.com/sites/example"
    assert source["award"] == "Site of the Day"
    assert source["discovered_by"] == "manual"

    document_uri = conn.execute("SELECT source_uri FROM documents").fetchone()[0]
    assert document_uri == "https://example.test/work"
    assert len(embed.paths) == 1
    assert embed.paths[0].startswith(str(Path(cfg.library_path)))
    assert embed.paths[0].endswith("viewport.png")


def test_direct_capture_without_provenance_still_has_a_source_row(tmp_path):
    conn, cfg = make_env(tmp_path)
    result = library.ingest_urls(
        conn, cfg, [{"url": "https://example.test/"}],
        capture=FakeCapture(), policy=FakePolicy(), embed=FakeEmbed(),
        delay_per_host=0,
    )
    assert len(result["assets"]) == 1
    source = AssetRepo(conn).get(result["assets"][0]["id"])["sources"][0]
    assert source["platform"] == "direct"
    assert source["discovered_by"] == "manual"
    assert source["discovered_at"]


class PaletteCapture(FakeCapture):
    """A capture whose measured palette is a cool blue plus a near-neutral."""

    def __call__(self, url: str, library_path: str, sha: str) -> dict:
        meta = super().__call__(url, library_path, sha)
        meta["palette"] = [
            {"hex": "#3060cc", "share": 0.8, "lab": [50.0, -30.0, -30.0]},
            {"hex": "#eeeeee", "share": 0.2, "lab": [90.0, 0.0, 0.0]},
        ]
        return meta


def test_ingest_derives_capture_facets_region_and_provenance(tmp_path):
    conn, cfg = make_env(tmp_path)
    result = library.ingest_urls(
        conn, cfg, [{"url": "https://example.test/"}],
        capture=PaletteCapture(), policy=FakePolicy(), embed=FakeEmbed(),
        delay_per_host=0,
    )
    assert len(result["assets"]) == 1
    repo = AssetRepo(conn)
    asset = repo.get(result["assets"][0]["id"])
    assert asset["region"] == "capture_cool"
    assert asset["region_name"] == "Cool captures"
    assert asset["facets"]["format"] == ["website"]
    assert asset["facets"]["composition"] == ["hero"]
    assert asset["facets"]["hue"] == ["blue", "neutral"]
    assert "monochrome" in asset["facets"]["color_treatment"]
    assert asset["facets"]["type_style"] == ["bold"]
    derived = [
        f for f in repo.facts_for(asset["id"])
        if f["name"] in ("derived_facet", "region_basis")
    ]
    assert {f["value"] for f in derived if f["name"] == "derived_facet"} >= {
        "format=website",
        "hue=blue",
        "type_style=bold",
    }
    assert all(f["source"].startswith("derived:") for f in derived)
    assert any(f["name"] == "region_basis" and f["value"].startswith("capture_cool:")
               for f in derived)
    defs = conn.execute("SELECT id, count FROM region_defs").fetchall()
    assert ("capture_cool", 1) in defs


def test_legacy_paths_still_import_and_get_direct_platform(tmp_path):
    conn, cfg = make_env(tmp_path)
    result = library.ingest_urls(
        conn, cfg, ["https://example.test/"],
        capture=FakeCapture(), policy=FakePolicy(), embed=FakeEmbed(),
        delay_per_host=0,
    )
    assert len(result["assets"]) == 1
    assert result["failed"] == []
    source = AssetRepo(conn).get(result["assets"][0]["id"])["sources"][0]
    assert source["platform"] == "direct"


def test_robots_refusal_is_recorded_and_stores_nothing(tmp_path):
    conn, cfg = make_env(tmp_path)
    result = library.ingest_urls(
        conn, cfg, ["https://blocked.test/page"],
        capture=FakeCapture(), policy=FakePolicy({"blocked.test"}), embed=FakeEmbed(),
        delay_per_host=0,
    )
    assert result["assets"] == []
    assert "robots: disallowed by robots.txt" in result["failed"][0]["error"]
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 0


def test_robots_override_records_the_reason(tmp_path):
    conn, cfg = make_env(tmp_path)
    result = library.ingest_urls(
        conn,
        cfg,
        [
            {
                "url": "https://blocked.test/page",
                "override_reason": "site owner gave written permission",
            }
        ],
        capture=FakeCapture(),
        policy=FakePolicy({"blocked.test"}),
        embed=FakeEmbed(),
        delay_per_host=0,
    )
    assert len(result["assets"]) == 1
    asset = AssetRepo(conn).get(result["assets"][0]["id"])
    assert asset["capture"]["robots"]["allowed"] is False
    assert (
        asset["capture"]["robots"]["override_reason"]
        == "site owner gave written permission"
    )


def test_same_url_and_tracking_variant_import_once(tmp_path):
    conn, cfg = make_env(tmp_path)
    capture = FakeCapture()
    first = run(conn, cfg, ["https://example.test/page"], capture=capture)
    second = run(conn, cfg, ["https://example.test/page"], capture=capture)
    third = run(
        conn, cfg, ["https://example.test/page?utm_source=feed"], capture=capture
    )
    assert len(first["assets"]) == 1
    assert second["assets"] == [] and len(second["duplicates"]) == 1
    assert third["assets"] == [] and len(third["duplicates"]) == 1
    assert len(capture.calls) == 1
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 1
    assert conn.execute("SELECT COUNT(*) FROM asset_sources").fetchone()[0] == 1


def test_redirect_to_a_known_canonical_merges_after_capture(tmp_path):
    conn, cfg = make_env(tmp_path)
    capture = FakeCapture()

    def capture_redirect(url, library_path, sha):
        meta = capture(url, library_path, sha)
        meta["canonicalUrl"] = "https://example.test/home"
        meta["sourceUrl"] = "https://example.test/home"
        return meta

    first = library.ingest_urls(
        conn, cfg, ["https://example.test/landing"],
        capture=capture_redirect, policy=FakePolicy(), embed=FakeEmbed(),
        delay_per_host=0,
    )
    second = library.ingest_urls(
        conn, cfg, ["https://example.test/go"],
        capture=capture_redirect, policy=FakePolicy(), embed=FakeEmbed(),
        delay_per_host=0,
    )
    assert len(first["assets"]) == 1
    assert second["assets"] == []
    assert len(second["duplicates"]) == 1
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 1
    assert conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0] == 1


def test_recapture_supersedes_and_hides_the_old_row(tmp_path):
    conn, cfg = make_env(tmp_path)
    capture = FakeCapture()
    first = run(conn, cfg, ["https://example.test/page"], capture=capture)
    second = library.ingest_urls(
        conn,
        cfg,
        [{"url": "https://example.test/page", "recapture": True}],
        capture=capture,
        policy=FakePolicy(),
        embed=FakeEmbed(),
        delay_per_host=0,
    )
    assert len(second["assets"]) == 1
    old_id = first["assets"][0]["id"]
    new_id = second["assets"][0]["id"]
    assert old_id != new_id

    repo = AssetRepo(conn)
    old = repo.get(old_id)
    new = repo.get(new_id)
    assert old["superseded_by"] == new_id
    assert new["supersedes"] == old_id
    assert old["version_hash"] != new["version_hash"]

    visible = repo.list_all()
    assert [item["id"] for item in visible] == [new_id]
    assert repo.count(visible_only=True) == 1
    assert repo.count() == 2

    # The second capture has its own render directory, so it cannot overwrite
    # the first capture's screenshot.
    assert len(capture.calls) == 2


def test_same_capture_found_on_two_platforms_keeps_both_listings(tmp_path):
    conn, cfg = make_env(tmp_path)
    capture = FakeCapture()
    first = library.ingest_urls(
        conn,
        cfg,
        [
            {
                "url": "https://example.test/work",
                "sources": [
                    {
                        "platform": "awwwards",
                        "listing_url": "https://www.awwwards.com/sites/example",
                    }
                ],
            }
        ],
        capture=capture,
        policy=FakePolicy(),
        embed=FakeEmbed(),
        delay_per_host=0,
    )
    second = library.ingest_urls(
        conn,
        cfg,
        [
            {
                "url": "https://example.test/work",
                "sources": [
                    {
                        "platform": "httpster",
                        "listing_url": "https://httpster.net/2026/example",
                    }
                ],
            }
        ],
        capture=capture,
        policy=FakePolicy(),
        embed=FakeEmbed(),
        delay_per_host=0,
    )
    assert len(first["assets"]) == 1
    assert second["assets"] == [] and len(second["duplicates"]) == 1
    sources = AssetRepo(conn).get(first["assets"][0]["id"])["sources"]
    assert {source["platform"] for source in sources} == {"awwwards", "httpster"}
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 1


def test_redirect_onto_a_disallowed_host_is_refused(tmp_path):
    conn, cfg = make_env(tmp_path)
    capture = FakeCapture()

    def capture_redirect(url, library_path, sha):
        meta = capture(url, library_path, sha)
        meta["sourceUrl"] = "https://blocked.test/page"
        return meta

    result = library.ingest_urls(
        conn,
        cfg,
        ["https://example.test/go"],
        capture=capture_redirect,
        policy=FakePolicy({"blocked.test"}),
        embed=FakeEmbed(),
        delay_per_host=0,
    )
    assert result["assets"] == []
    assert "robots: disallowed" in result["failed"][0]["error"]
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 0


def test_embedding_failure_refuses_the_insert(tmp_path):
    conn, cfg = make_env(tmp_path)
    result = library.ingest_urls(
        conn,
        cfg,
        ["https://example.test/page"],
        capture=FakeCapture(),
        policy=FakePolicy(),
        embed=FakeEmbed(value=None),
        delay_per_host=0,
    )
    assert result["assets"] == []
    assert "embedding failed" in result["failed"][0]["error"]
    assert conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0] == 0
    assert conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0] == 0


def test_capture_meta_is_valid_json_on_the_row(tmp_path):
    conn, cfg = make_env(tmp_path)
    result = run(conn, cfg, ["https://example.test/page"])
    raw = conn.execute(
        "SELECT capture_meta FROM assets WHERE id=?", (result["assets"][0]["id"],)
    ).fetchone()[0]
    meta = json.loads(raw)
    assert meta["tool"] == "fovica.ingest.url"
    assert meta["version"] == "1"
    assert meta["pages_captured"] == 3
    assert meta["terms_basis"] == library.DEFAULT_TERMS_BASIS


# -- per-host throttle ------------------------------------------------------


def test_captures_on_one_host_wait_the_default_gap(tmp_path):
    conn, cfg = make_env(tmp_path)
    slept: list[float] = []
    now = [100.0]

    def sleep(seconds: float) -> None:
        slept.append(seconds)
        now[0] += seconds

    result = library.ingest_urls(
        conn,
        cfg,
        ["https://example.test/a", "https://example.test/b"],
        capture=FakeCapture(),
        policy=FakePolicy(),
        embed=FakeEmbed(),
        delay_per_host=2.0,
        sleep=sleep,
        clock=lambda: now[0],
    )
    assert result["failed"] == []
    assert len(result["assets"]) == 2
    assert slept == [2.0]


def test_crawl_delay_wins_and_another_host_is_not_delayed(tmp_path):
    conn, cfg = make_env(tmp_path)
    slept: list[float] = []
    now = [0.0]

    class SlowPolicy:
        def check(self, url: str) -> RobotsDecision:
            return RobotsDecision(True, "allowed by robots.txt", crawl_delay=7.5)

    def sleep(seconds: float) -> None:
        slept.append(seconds)
        now[0] += seconds

    result = library.ingest_urls(
        conn,
        cfg,
        [
            "https://slow.test/a",
            "https://other.test/a",
            "https://slow.test/b",
        ],
        capture=FakeCapture(),
        policy=SlowPolicy(),
        embed=FakeEmbed(),
        delay_per_host=2.0,
        sleep=sleep,
        clock=lambda: now[0],
    )
    assert result["failed"] == []
    assert slept == [7.5]  # only the second slow.test capture waited


def test_duplicate_urls_do_not_wait_for_a_capture_they_skip(tmp_path):
    conn, cfg = make_env(tmp_path)
    capture = FakeCapture()
    run(conn, cfg, ["https://example.test/a"], capture=capture)

    slept: list[float] = []
    result = library.ingest_urls(
        conn,
        cfg,
        ["https://example.test/a", "https://example.test/a?utm_source=feed"],
        capture=capture,
        policy=FakePolicy(),
        embed=FakeEmbed(),
        delay_per_host=2.0,
        sleep=slept.append,
        clock=lambda: 0.0,
    )
    assert slept == []
    assert result["assets"] == []
    assert len(result["duplicates"]) == 2
    assert len(capture.calls) == 1
