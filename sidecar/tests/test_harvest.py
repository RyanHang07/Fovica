"""Sourcing plumbing: allowlist gate, link extraction, queue, capture bridge.

No network, browser or CLIP: the harvester fetcher, robots policy and capture
sender are injected. One test reads the shipped allowlist, because "every
collector starts disabled" is a policy, not a comment.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from fovica.db.connection import open_db
from fovica.db.migrations import run_migrations
from fovica.ingest.robots import RobotsDecision
from fovica.sourcing import backup, capture, harvest

SCHEMA = Path(__file__).resolve().parents[1] / "fovica" / "db" / "schema.sql"
ALLOWLIST = Path(__file__).resolve().parents[2] / "sourcing" / "allowlist.json"


class AllowRobots:
    def __init__(self, denied: set[str] | None = None):
        self.denied = denied or set()

    def check(self, url: str) -> RobotsDecision:
        host = url.split("//", 1)[-1].split("/", 1)[0]
        if host in self.denied:
            return RobotsDecision(False, "disallowed by robots.txt")
        return RobotsDecision(True, "allowed by robots.txt")


def allow_entry(**overrides) -> dict:
    entry = {
        "enabled": True,
        "terms_checked_at": "2026-12-16",
        "terms_finding": "test: terms read",
        "listing_url": "https://gallery.test/",
        "mode": "links",
        "target_pattern": r"^https?://",
    }
    entry.update(overrides)
    return entry


# -- allowlist gate ---------------------------------------------------------


def test_enabled_collector_without_a_terms_check_is_refused():
    with pytest.raises(harvest.AllowlistError, match="terms_checked_at"):
        harvest.collector_from("gallery", allow_entry(terms_checked_at=None))


def test_enabled_collector_without_a_finding_is_refused():
    with pytest.raises(harvest.AllowlistError, match="terms_finding"):
        harvest.collector_from("gallery", allow_entry(terms_finding=""))


def test_enabled_collector_needs_explicit_link_rules():
    with pytest.raises(harvest.AllowlistError, match="target_pattern"):
        harvest.collector_from("gallery", allow_entry(target_pattern=None))
    with pytest.raises(harvest.AllowlistError, match="card_pattern"):
        harvest.collector_from(
            "gallery", allow_entry(mode="cards", listing_pattern=r"/sites/")
        )
    with pytest.raises(harvest.AllowlistError, match="listing_pattern"):
        harvest.collector_from(
            "gallery", allow_entry(mode="cards", card_pattern=r"<article>")
        )
    with pytest.raises(harvest.AllowlistError, match="detail_pattern"):
        harvest.collector_from("gallery", allow_entry(mode="detail"))
    with pytest.raises(harvest.AllowlistError, match="target_pattern"):
        harvest.collector_from(
            "gallery",
            allow_entry(mode="detail", detail_pattern=r"^/i/", target_pattern=None),
        )


def test_extra_listing_urls_must_be_a_same_host_url_list():
    with pytest.raises(harvest.AllowlistError, match="list of strings"):
        harvest.collector_from(
            "gallery", allow_entry(extra_listing_urls="https://gallery.test/page/2/")
        )
    with pytest.raises(harvest.AllowlistError, match="list of strings"):
        harvest.collector_from(
            "gallery", allow_entry(extra_listing_urls=[2])
        )
    with pytest.raises(harvest.AllowlistError, match="invalid URL"):
        harvest.collector_from(
            "gallery", allow_entry(extra_listing_urls=["/page/2/"])
        )
    with pytest.raises(harvest.AllowlistError, match="must stay on gallery.test"):
        harvest.collector_from(
            "gallery",
            allow_entry(extra_listing_urls=["https://other.test/page/2/"]),
        )
    collector = harvest.collector_from(
        "gallery",
        allow_entry(
            extra_listing_urls=[
                "https://gallery.test/page/2/",
                "  ",
                "https://gallery.test/page/3/",
            ]
        ),
    )
    assert collector.extra_listing_urls == (
        "https://gallery.test/page/2/",
        "https://gallery.test/page/3/",
    )


def test_disabled_entry_may_be_incomplete():
    collector = harvest.collector_from("gallery", {"enabled": False})
    assert collector.enabled is False
    assert collector.terms_checked_at is None


def test_shipped_allowlist_only_enables_reviewed_collectors():
    collectors = harvest.load_allowlist(ALLOWLIST)
    assert collectors
    assert all(item.platform for item in collectors.values())
    assert [name for name, item in collectors.items() if item.enabled] == [
        "awwwards",
        "bestwebsite",
        "hoverstat",
        "httpster",
        "recent",
        "siteinspire",
    ]
    expected_modes = {
        "awwwards": "cards",
        "bestwebsite": "cards",
        "hoverstat": "cards",
        "httpster": "links",
        "recent": "detail",
        "siteinspire": "links",
    }
    for name, item in collectors.items():
        if item.enabled:
            assert item.terms_checked_at == "2026-12-17", name
            assert item.terms_finding, name
            assert item.mode == expected_modes[name], name
            assert item.target_pattern is not None, name
            if item.mode == "cards":
                assert item.card_pattern is not None, name
                assert item.listing_pattern is not None, name
            if item.mode == "detail":
                assert item.detail_pattern is not None, name
    assert collectors["httpster"].extra_listing_urls == (
        "https://httpster.net/page/2/",
        "https://httpster.net/page/3/",
    )
    for name in ("cssda", "fwa", "landbook", "lapa", "minimal"):
        assert collectors[name].enabled is False
    # Decision 7 dropped these sources rather than leaving them as options.
    assert {"mobbin", "refero", "dribbble"}.isdisjoint(collectors)


def test_shipped_allowlist_link_rules_skip_internal_and_sponsored_links():
    collectors = harvest.load_allowlist(ALLOWLIST)
    siteinspire = harvest.extract_candidates(
        collectors["siteinspire"],
        """
        <a href="https://bureau.test/?ref=siteinspire">Bureau</a>
        <a href="https://www.siteinspire.com/websites/123?ref=siteinspire">Entry</a>
        <a href="https://siteinspire.com/about?ref=siteinspire">About</a>
        <a href="https://mobbin.com/?ref=siteinspire">Sponsored</a>
        """,
    )
    assert [row["url"] for row in siteinspire] == ["https://bureau.test/"]

    httpster = harvest.extract_candidates(
        collectors["httpster"],
        """
        <a href="https://studio.test/?ref=httpster.net">Visit</a>
        <a href="https://mobbin.com/?via=httpster">Ad</a>
        <a href="/style/dark/">Style</a>
        """,
    )
    assert [row["url"] for row in httpster] == ["https://studio.test/"]


def test_shipped_allowlist_hoverstat_rules_read_feature_cards_only():
    collectors = harvest.load_allowlist(ALLOWLIST)
    rows = harvest.extract_candidates(
        collectors["hoverstat"],
        """
        <a href="https://hoverstat.es/about/">About</a>
        <ul class="thumbnails">
          <li><figure class="feature">
            <a href="/features/soft-labor/"><div class="website"></div></a>
            <figcaption>
              <h5>21 Jul 2026</h5>
              <a href="https://www.softlabor.biz/" target="_blank" rel="noopener noreferrer" class="link truncate">www.softlabor.biz</a>
              <p>Description.</p>
            </figcaption>
          </figure></li>
          <li><figure class="feature">
            <a href="/features/xk-studio/"><div class="website"></div></a>
            <figcaption>
              <h5>20 Jul 2026</h5>
              <a href="https://xk.studio/" target="_blank" rel="noopener noreferrer" class="link truncate">xk.studio</a>
            </figcaption>
          </figure></li>
        </ul>
        """,
    )
    assert len(rows) == 2
    assert rows[0]["url"] == "https://www.softlabor.biz/"
    assert rows[0]["listing_url"] == "https://hoverstat.es/features/soft-labor/"
    assert rows[0]["listing_title"] == "www.softlabor.biz"
    assert rows[0]["platform"] == "hoverstat"


def test_shipped_allowlist_bestwebsite_rules_read_article_cards():
    collectors = harvest.load_allowlist(ALLOWLIST)
    rows = harvest.extract_candidates(
        collectors["bestwebsite"],
        """
        <a href="https://craftcms.com">Sponsor</a>
        <article class="card">
          <figure><a href="/sites/sotd/2026/12/11/stan-hema"><img src="x.png"></a></figure>
          <section data-slot="site-row-metadata">
            <a href="/sites/sotd/2026/12/11/stan-hema">Details</a>
            <a href="https://stanhema.com/de" target="_blank" rel="noopener noreferrer">Open</a>
          </section>
          <h2>Stan Hema</h2>
          <a href="/sites/creator/stan-hema">Creator</a>
        </article>
        <article class="card">
          <figure><a href="/sites/sotd/2026/12/10/viget"><img src="y.png"></a></figure>
          <a href="https://www.viget.com/" target="_blank">Open</a>
          <h2>Viget</h2>
        </article>
        """,
    )
    assert [row["url"] for row in rows] == [
        "https://stanhema.com/de",
        "https://www.viget.com/",
    ]
    assert rows[0]["listing_url"] == "https://bestwebsite.gallery/sites/sotd/2026/12/11/stan-hema"
    assert rows[0]["listing_title"] == "Stan Hema"
    assert rows[0]["platform"] == "bestwebsite"


def test_shipped_allowlist_awwwards_rules_read_cards_only():
    collectors = harvest.load_allowlist(ALLOWLIST)
    rows = harvest.extract_candidates(
        collectors["awwwards"],
        """
        <a href="https://www.awwwards.com/terms/">Terms</a>
        <div class="card-site js-container-figure">
          <figure class="figure-rollover">
            <a class="figure-rollover__link" href="/sites/quynh-folio">
              <img alt="Quynh Folio" src="x.png">
            </a>
            <a class="figure-rollover__bt" href="https://quynh.moe/?utm_source=awwwards">visit</a>
          </figure>
        </div>
        <div class="card-site js-container-figure">
          <figure>
            <a href="/sites/two"><img alt="Two"></a>
            <a href="https://www.awwwards.com/sites/two">Internal</a>
          </figure>
        </div>
        <a href="https://www.facebook.com/awwwards">Social</a>
        """,
    )
    assert len(rows) == 1
    row = rows[0]
    assert row["url"] == "https://quynh.moe/"
    assert row["listing_url"] == "https://www.awwwards.com/sites/quynh-folio"
    assert row["listing_title"] == "Quynh Folio"
    assert row["platform"] == "awwwards"


# -- extraction -------------------------------------------------------------


def test_links_mode_keeps_outbound_pages_and_drops_chrome():
    collector = harvest.collector_from("gallery", allow_entry())
    html = """
    <a href="/about">About</a>
    <a href="https://gallery.test/other">Another gallery page</a>
    <a href="https://one.test/work?utm_source=feed">One</a>
    <a href="https://one.test/work">One again</a>
    <a href="https://one.test/shot.png">Screenshot</a>
    <a href="https://two.test/">Two</a>
    <a href="mailto:hi@two.test">Mail</a>
    <a href="javascript:void(0)">Script</a>
    """
    rows = harvest.extract_candidates(collector, html)
    assert [row["url"] for row in rows] == [
        "https://one.test/work",
        "https://two.test/",
    ]
    first = rows[0]
    assert first["platform"] == "gallery"
    assert first["listing_url"] == "https://gallery.test/"
    assert first["listing_title"] == "One"
    assert first["discovered_by"] == "harvest"
    assert first["terms_basis"] == harvest.HARVEST_TERMS_BASIS


def test_cards_mode_reads_listing_target_credit_and_award():
    collector = harvest.collector_from(
        "awwwards",
        allow_entry(
            mode="cards",
            card_pattern=r'<article class="card">.*?</article>',
            listing_pattern=r'href="(/sites/[^"]+)"',
            target_pattern=r'data-visit="([^"]+)"',
            title_pattern=r"<h2>([^<]+)</h2>",
            credit_pattern=r'<span class="credit">([^<]+)</span>',
            award_pattern=r'<span class="award">([^<]+)</span>',
        ),
    )
    html = (
        '<article class="card">'
        '<a href="/sites/lusion">Lusion</a>'
        "<h2>Lusion</h2>"
        '<span class="credit">Lusion Studio</span>'
        '<span class="award">Site of the Day</span>'
        '<a data-visit="https://lusion.co/">Visit</a>'
        "</article>"
        '<article class="card"><a href="/sites/two">Two</a></article>'
    )
    rows = harvest.extract_candidates(collector, html)
    assert len(rows) == 1
    row = rows[0]
    assert row["url"] == "https://lusion.co/"
    assert row["listing_url"] == "https://gallery.test/sites/lusion"
    assert row["listing_title"] == "Lusion"
    assert row["credit"] == "Lusion Studio"
    assert row["award"] == "Site of the Day"


# -- queue and state --------------------------------------------------------


def test_queue_append_is_idempotent_and_normalizes_tracking(tmp_path):
    path = tmp_path / "queue.jsonl"
    row = {"url": "https://Example.test/work?utm_source=x", "platform": "awwwards"}
    assert len(harvest.append_queue(path, [row])) == 1
    assert harvest.append_queue(path, [{"url": "https://example.test/work"}]) == []

    rows = harvest.load_queue(path)
    assert len(rows) == 1
    assert rows[0]["url"] == "https://example.test/work"
    assert rows[0]["discovered_by"] == "manual"
    assert rows[0]["priority"] == 3


def test_queue_reports_the_bad_line(tmp_path):
    path = tmp_path / "queue.jsonl"
    path.write_text('{"url": "https://one.test/"}\nnot json\n', encoding="utf-8")
    with pytest.raises(harvest.QueueError, match=":2:"):
        harvest.load_queue(path)


def test_queue_tolerates_a_windows_bom(tmp_path):
    path = tmp_path / "queue.jsonl"
    path.write_bytes(b'\xef\xbb\xbf{"url": "https://one.test/"}\n')
    assert harvest.load_queue(path)[0]["url"] == "https://one.test/"


def test_state_round_trip_is_atomic(tmp_path):
    path = tmp_path / "queue-state.json"
    state: dict = {}
    harvest.set_state(state, "key", "captured", asset_id="ast_1")
    harvest.save_state(path, state)

    assert harvest.load_state(path)["key"]["status"] == "captured"
    assert not path.with_name(path.name + ".tmp").exists()

    with pytest.raises(harvest.QueueError, match="unknown status"):
        harvest.set_state(state, "key", "done")


def test_build_targets_groups_listings_and_skips_finished_rows():
    rows = [
        {
            "url": "https://one.test/",
            "platform": "awwwards",
            "listing_url": "https://gallery.test/sites/one",
            "listing_title": "One",
        },
        {
            "url": "https://one.test/?utm_source=feed",
            "platform": "httpster",
            "listing_url": "https://httpster.test/2026/one",
        },
        {"url": "https://two.test/", "platform": "awwwards"},
        {"url": "https://three.test/", "platform": "awwwards"},
        {"url": "https://four.test/", "platform": "awwwards"},
    ]
    state = {
        harvest.queue_key("https://two.test/"): {"status": "captured"},
        harvest.queue_key("https://three.test/"): {"status": "skipped"},
        harvest.queue_key("https://four.test/"): {"status": "failed"},
    }
    targets = harvest.build_targets(rows, state)
    assert [target["url"] for target in targets] == [
        "https://one.test/",
        "https://four.test/",
    ]
    grouped = targets[0]
    assert {source["platform"] for source in grouped["sources"]} == {
        "awwwards",
        "httpster",
    }
    assert grouped["terms_basis"] == harvest.HARVEST_TERMS_BASIS

    assert len(harvest.build_targets(rows, state, limit=1)) == 1


def test_build_targets_only_labels_gallery_rows_with_the_harvest_basis():
    manual = harvest.build_targets([{"url": "https://manual.test/"}])
    assert "terms_basis" not in manual[0]

    explicit = harvest.build_targets(
        [
            {
                "url": "https://one.test/",
                "platform": "awwwards",
                "terms_basis": "target-site: terms reviewed",
            }
        ]
    )
    assert explicit[0]["terms_basis"] == "target-site: terms reviewed"


# -- harvest run ------------------------------------------------------------


def test_run_harvest_never_fetches_a_disabled_platform(tmp_path):
    fetched: list[str] = []

    def fetcher(url, **_kwargs):
        fetched.append(url)
        return 200, b"", {}

    allowlist = {
        "platforms": {
            "off": {"enabled": False, "listing_url": "https://gallery.test/"}
        }
    }
    summary = harvest.run_harvest(
        allowlist,
        queue_path=tmp_path / "queue.jsonl",
        fetcher=fetcher,
        policy=AllowRobots(),
        sleep=lambda _seconds: None,
    )
    assert fetched == []
    assert summary["platforms"][0]["status"] == "skipped"
    assert summary["platforms"][0]["reason"] == "disabled"


def test_run_harvest_skips_a_robots_disallowed_listing(tmp_path):
    fetched: list[str] = []

    def fetcher(url, **_kwargs):
        fetched.append(url)
        return 200, b"", {}

    allowlist = {"platforms": {"gallery": allow_entry()}}
    summary = harvest.run_harvest(
        allowlist,
        queue_path=tmp_path / "queue.jsonl",
        fetcher=fetcher,
        policy=AllowRobots({"gallery.test"}),
        sleep=lambda _seconds: None,
    )
    assert fetched == []
    assert "robots" in summary["platforms"][0]["reason"]


def test_run_harvest_appends_new_links_only_once(tmp_path):
    html = b'<a href="https://one.test/">One</a><a href="https://two.test/">Two</a>'

    def fetcher(url, **_kwargs):
        return 200, html, {}

    allowlist = {"platforms": {"gallery": allow_entry()}}
    queue = tmp_path / "queue.jsonl"
    kwargs = {
        "queue_path": queue,
        "fetcher": fetcher,
        "policy": AllowRobots(),
        "sleep": lambda _seconds: None,
    }
    first = harvest.run_harvest(allowlist, **kwargs)
    second = harvest.run_harvest(allowlist, **kwargs)

    assert first["appended"] == 2
    assert second["appended"] == 0
    assert len(harvest.load_queue(queue)) == 2


def test_run_harvest_dry_run_writes_nothing(tmp_path):
    queue = tmp_path / "queue.jsonl"

    def fetcher(url, **_kwargs):
        return 200, b'<a href="https://one.test/">One</a>', {}

    summary = harvest.run_harvest(
        {"platforms": {"gallery": allow_entry()}},
        queue_path=queue,
        fetcher=fetcher,
        policy=AllowRobots(),
        dry_run=True,
        sleep=lambda _seconds: None,
    )
    assert not queue.exists()
    assert summary["rows"][0]["url"] == "https://one.test/"
    assert summary["platforms"][0]["status"] == "preview"


def test_run_harvest_reads_extra_listing_pages_with_dedupe_and_cap(tmp_path):
    fetched: list[str] = []
    pages = {
        "https://gallery.test/": (
            b'<a href="https://one.test/?ref=gallery">One</a>'
            b'<a href="https://two.test/">Two</a>'
        ),
        "https://gallery.test/page/2/": (
            b'<a href="https://two.test/">Two again</a>'
            b'<a href="https://three.test/">Three</a>'
            b'<a href="https://four.test/">Four</a>'
        ),
        "https://gallery.test/page/3/": (
            b'<a href="https://five.test/">Five</a>'
        ),
    }

    def fetcher(url, **_kwargs):
        fetched.append(url)
        return 200, pages.get(url, b""), {}

    allowlist = {
        "platforms": {
            "gallery": allow_entry(
                extra_listing_urls=[
                    "https://gallery.test/page/2/",
                    "https://gallery.test/page/3/",
                ],
                max_links=3,
                delay_seconds=0.01,
            )
        }
    }
    queue = tmp_path / "queue.jsonl"
    summary = harvest.run_harvest(
        allowlist,
        queue_path=queue,
        fetcher=fetcher,
        policy=AllowRobots(),
        sleep=lambda _seconds: None,
    )

    assert fetched == [
        "https://gallery.test/",
        "https://gallery.test/page/2/",
    ]
    assert summary["platforms"][0]["found"] == 3
    assert summary["appended"] == 3
    rows = harvest.load_queue(queue)
    assert [row["url"] for row in rows] == [
        "https://one.test/",
        "https://two.test/",
        "https://three.test/",
    ]
    assert rows[0]["listing_url"] == "https://gallery.test/"
    assert rows[2]["listing_url"] == "https://gallery.test/page/2/"


def test_run_harvest_skips_robots_blocked_or_failed_extra_listing_pages(tmp_path):
    class PageRobots(AllowRobots):
        def check(self, url):
            if url.endswith("/page/2/"):
                return RobotsDecision(False, "disallowed by robots.txt")
            return RobotsDecision(True, "allowed by robots.txt")

    fetched: list[str] = []

    def fetcher(url, **_kwargs):
        fetched.append(url)
        if url.endswith("/page/3/"):
            return 503, b"", {}
        if url.endswith("/page/4/"):
            return 200, b'<a href="https://four.test/">Four</a>', {}
        return 200, b'<a href="https://one.test/">One</a>', {}

    allowlist = {
        "platforms": {
            "gallery": allow_entry(
                extra_listing_urls=[
                    "https://gallery.test/page/2/",
                    "https://gallery.test/page/3/",
                    "https://gallery.test/page/4/",
                ]
            )
        }
    }
    queue = tmp_path / "queue.jsonl"
    summary = harvest.run_harvest(
        allowlist,
        queue_path=queue,
        fetcher=fetcher,
        policy=PageRobots(),
        sleep=lambda _seconds: None,
    )

    assert fetched == [
        "https://gallery.test/",
        "https://gallery.test/page/3/",
        "https://gallery.test/page/4/",
    ]
    assert summary["appended"] == 2
    assert [row["url"] for row in harvest.load_queue(queue)] == [
        "https://one.test/",
        "https://four.test/",
    ]


def test_run_harvest_detail_mode_follows_detail_links_and_normalizes_ref(tmp_path):
    from dataclasses import replace

    collectors = harvest.load_allowlist(ALLOWLIST)
    recent = replace(collectors["recent"], max_links=2)
    fetched: list[str] = []
    pages = {
        recent.listing_url: (
            b'<a href="/i/one">One</a>'
            b'<a href="/i/one#top">One again</a>'
            b'<a href="/i/two">Two</a>'
            b'<a href="/i/three">Three</a>'
            b'<a href="https://recent.design/about">About</a>'
        ),
        "https://recent.design/i/one": (
            b'<a href="https://recent.design/">Home</a>'
            b'<a href="https://one.test/?ref=recent.design">one.test</a>'
            b'<a href="https://social.test/share">Share</a>'
        ),
        "https://recent.design/i/two": (
            b'<a href="https://two.test/?ref=recent.design">two.test</a>'
        ),
        "https://recent.design/i/three": b'<a href="https://three.test/">three</a>',
    }

    def fetcher(url, **_kwargs):
        fetched.append(url)
        return 200, pages.get(url, b""), {}

    slept: list[float] = []
    queue = tmp_path / "queue.jsonl"
    summary = harvest.run_harvest(
        {"recent": recent},
        queue_path=queue,
        fetcher=fetcher,
        policy=AllowRobots(),
        sleep=slept.append,
    )

    assert fetched == [
        "https://recent.design/websites",
        "https://recent.design/i/one",
        "https://recent.design/i/two",
    ]
    assert summary["platforms"][0]["found"] == 2
    assert summary["appended"] == 2
    rows = harvest.load_queue(queue)
    assert [row["url"] for row in rows] == [
        "https://one.test/",
        "https://two.test/",
    ]
    assert rows[0]["listing_url"] == "https://recent.design/i/one"
    assert rows[0]["platform"] == "recent"
    # Listing + two detail fetches on the same host: two 5 s gaps.
    assert len(slept) == 2
    assert all(4.0 <= seconds <= 5.0 for seconds in slept)


def test_run_harvest_detail_mode_skips_robots_blocked_and_failed_details(tmp_path):
    class DetailRobots(AllowRobots):
        def check(self, url):
            if "/i/blocked" in url:
                return RobotsDecision(False, "disallowed by robots.txt")
            return RobotsDecision(True, "allowed by robots.txt")

    fetched: list[str] = []

    def fetcher(url, **_kwargs):
        fetched.append(url)
        if url.endswith("/websites"):
            return (
                200,
                b'<a href="/i/ok">Ok</a><a href="/i/blocked">Blocked</a>'
                b'<a href="/i/empty">Empty</a><a href="/i/broken">Broken</a>',
                {},
            )
        if url.endswith("/i/ok"):
            return 200, b'<a href="https://ok.test/">ok</a>', {}
        if url.endswith("/i/empty"):
            return 200, b'<a href="/i/other">internal only</a>', {}
        if url.endswith("/i/broken"):
            return 503, b"", {}
        return 404, b"", {}

    allowlist = {
        "platforms": {
            "gallery": allow_entry(
                listing_url="https://gallery.test/websites",
                mode="detail",
                detail_pattern=r"^/i/[^/?#]+",
                target_pattern=r"^https?://",
            )
        }
    }
    queue = tmp_path / "queue.jsonl"
    summary = harvest.run_harvest(
        allowlist,
        queue_path=queue,
        fetcher=fetcher,
        policy=DetailRobots(),
        sleep=lambda _seconds: None,
    )
    assert fetched == [
        "https://gallery.test/websites",
        "https://gallery.test/i/ok",
        "https://gallery.test/i/empty",
        "https://gallery.test/i/broken",
    ]
    assert summary["appended"] == 1
    assert [row["url"] for row in harvest.load_queue(queue)] == ["https://ok.test/"]


# -- capture bridge ---------------------------------------------------------


def test_post_targets_refuses_an_unauthorized_or_unreachable_sidecar():
    with pytest.raises(capture.CaptureError, match="token"):
        capture.post_targets(
            "http://sidecar", "t", [], sender=lambda *a, **k: (401, b"", {})
        )
    with pytest.raises(capture.CaptureError, match="not reachable"):
        capture.post_targets(
            "http://sidecar", "", [], sender=lambda *a, **k: (0, b"", {})
        )


def test_capture_marks_created_duplicate_and_failed_rows(tmp_path):
    rows = [
        {"url": "https://one.test/"},
        {"url": "https://two.test/"},
        {"url": "https://three.test/"},
    ]
    state: dict = {}
    state_path = tmp_path / "queue-state.json"
    sent: list[dict] = []

    def sender(url, data=None, **_kwargs):
        payload = json.loads(data)
        sent.append(payload)
        assert payload["targets"][0]["sources"]
        result = {
            "assets": [{"id": "ast_1", "requested_url": "https://one.test/"}],
            "duplicates": [{"path": "https://two.test/", "assetIds": ["ast_0"]}],
            "failed": [
                {"path": "https://three.test/", "error": "robots: disallowed"}
            ],
        }
        return 200, json.dumps(result).encode(), {}

    summary = capture.run_capture(
        rows,
        state,
        base_url="http://sidecar",
        token="t",
        state_path=state_path,
        batch=10,
        sender=sender,
    )

    assert len(sent) == 1
    assert summary == {"targets": 3, "captured": 1, "duplicates": 1, "failed": 1}
    marks = harvest.load_state(state_path)
    assert marks[harvest.queue_key("https://one.test/")]["status"] == "captured"
    assert marks[harvest.queue_key("https://two.test/")]["status"] == "captured"
    assert marks[harvest.queue_key("https://two.test/")]["duplicate"] is True
    failed = marks[harvest.queue_key("https://three.test/")]
    assert failed["status"] == "failed"
    assert "robots" in failed["error"]


def test_capture_dry_run_makes_no_request():
    called: list[int] = []
    summary = capture.run_capture(
        [{"url": "https://one.test/", "platform": "awwwards"}],
        {},
        base_url="http://sidecar",
        dry_run=True,
        sender=lambda *a, **k: called.append(1),
    )
    assert called == []
    assert summary["targets"] == 1
    assert summary["preview"][0]["sources"][0]["platform"] == "awwwards"


def test_skip_marks_a_reviewed_row_without_a_request(tmp_path):
    state: dict = {}
    state_path = tmp_path / "queue-state.json"
    skipped = capture.skip_urls(state, ["https://one.test/?utm_source=x"])
    harvest.save_state(state_path, state)
    assert skipped
    marks = harvest.load_state(state_path)
    assert marks[harvest.queue_key("https://one.test/")]["status"] == "skipped"


# -- backup -----------------------------------------------------------------


def test_backup_copies_the_db_and_indexes_the_library(tmp_path):
    db_path = tmp_path / "fovica.db"
    conn = open_db(str(db_path))
    run_migrations(conn, str(SCHEMA))
    conn.execute(
        "INSERT INTO assets (id, asset_index, region, region_name, region_index, "
        "label, kind, facets_json, seed, status, created_at) "
        "VALUES ('ast_1', 1, 'library', 'Library', 0, 'One', 'web', '{}', 1, 'new', "
        "'2026-12-16T00:00:00Z')"
    )
    conn.commit()
    conn.close()

    library = tmp_path / "library"
    (library / "thumbs").mkdir(parents=True)
    (library / "thumbs" / "one.webp").write_bytes(b"x")

    dest = tmp_path / "backup"
    summary = backup.backup(db_path, library, dest)

    assert summary["integrity"] == "ok"
    assert summary["assets"] == 1
    assert (dest / "fovica.db").exists()
    assert (dest / "meta.json").exists()
    index = json.loads((dest / "library-index.json").read_text(encoding="utf-8"))
    assert index["files"] == 1
    assert index["entries"][0]["path"] == "thumbs/one.webp"

    with pytest.raises(FileExistsError):
        backup.backup(db_path, library, dest)
