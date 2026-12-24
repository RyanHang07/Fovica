"""Allowlist-gated gallery harvest.

The harvester reads one listing page per platform and appends candidate
*links* to `sourcing/queue.jsonl`. It never captures a target, never stores a
gallery image, and never follows a link. Capture is a separate, reviewed step
(`fovica.sourcing.capture`).

`sourcing/allowlist.json` is the gate: a collector runs only when its entry has
`enabled: true`, a recorded `terms_checked_at` and explicit link rules. That
keeps "enable a platform" a terms review rather than a code change, and it is
why every collector starts disabled.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from dataclasses import dataclass, replace
from datetime import date, datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Callable, Iterable
from urllib.parse import urljoin, urlparse

from ..http import USER_AGENT, fetch
from ..ingest.robots import RobotsPolicy
from ..ingest.throttle import DEFAULT_HOST_DELAY, HostThrottle, host_of
from ..ingest.url import normalize_url

# A harvest proposes public sites; it cannot read each target site's terms.
# The basis says exactly that instead of borrowing the gallery's terms.
HARVEST_TERMS_BASIS = (
    "gallery-listed public site; target-site terms not separately reviewed; "
    "local personal study only"
)

MODES = ("cards", "links", "detail")
STATUSES = ("pending", "captured", "failed", "skipped")

# File extensions that are never a page worth capturing.
ASSET_EXTENSIONS = {
    ".avif", ".css", ".gif", ".ico", ".jpeg", ".jpg", ".js", ".json", ".map",
    ".mp3", ".mp4", ".pdf", ".png", ".svg", ".webm", ".webp", ".woff",
    ".woff2", ".xml", ".zip",
}

DEFAULT_PLATFORM_DELAY = 5.0
DEFAULT_MAX_LINKS = 50


class AllowlistError(ValueError):
    """The allowlist is malformed, or a collector is enabled without a basis."""


class QueueError(ValueError):
    """The queue or its state file cannot be read."""


@dataclass(frozen=True)
class Collector:
    """One platform's harvesting rules, as recorded in the allowlist."""

    platform: str
    enabled: bool
    terms_checked_at: str | None
    terms_finding: str
    listing_url: str
    extra_listing_urls: tuple[str, ...]
    mode: str
    target_pattern: re.Pattern[str] | None = None
    listing_pattern: re.Pattern[str] | None = None
    detail_pattern: re.Pattern[str] | None = None
    card_pattern: re.Pattern[str] | None = None
    title_pattern: re.Pattern[str] | None = None
    credit_pattern: re.Pattern[str] | None = None
    award_pattern: re.Pattern[str] | None = None
    delay_seconds: float = DEFAULT_PLATFORM_DELAY
    max_links: int = DEFAULT_MAX_LINKS
    priority: int = 3
    target_terms_basis: str | None = None
    tags_hint: tuple[str, ...] = ()


# -- allowlist --------------------------------------------------------------


def _text(value, field: str, *, required: bool = False) -> str:
    if value is None:
        if required:
            raise AllowlistError(f"{field} is required")
        return ""
    if not isinstance(value, str):
        raise AllowlistError(f"{field} must be a string")
    value = value.strip()
    if required and not value:
        raise AllowlistError(f"{field} is required")
    return value


def _pattern(value, field: str) -> re.Pattern[str] | None:
    text = _text(value, field)
    if not text:
        return None
    try:
        return re.compile(text)
    except re.error as error:
        raise AllowlistError(f"{field} is not a valid regex: {error}") from error


def _number(value, field: str, default: float, *, minimum: float = 0.0) -> float:
    if value is None:
        return default
    try:
        number = float(value)
    except (TypeError, ValueError) as error:
        raise AllowlistError(f"{field} must be a number") from error
    if number < minimum:
        raise AllowlistError(f"{field} must be at least {minimum}")
    return number


def collector_from(platform: str, raw) -> Collector:
    """Validate one allowlist entry. Disabled entries may be incomplete."""
    if not isinstance(raw, dict):
        raise AllowlistError(f"{platform}: entry must be an object")

    enabled = raw.get("enabled", False)
    if not isinstance(enabled, bool):
        raise AllowlistError(f"{platform}: enabled must be true or false")

    checked = raw.get("terms_checked_at")
    if checked is not None:
        checked = _text(checked, f"{platform}.terms_checked_at")
        try:
            datetime.strptime(checked, "%Y-%m-%d")
        except ValueError as error:
            raise AllowlistError(
                f"{platform}.terms_checked_at must be YYYY-MM-DD"
            ) from error

    finding = _text(raw.get("terms_finding"), f"{platform}.terms_finding")
    mode = _text(raw.get("mode"), f"{platform}.mode")
    listing_url = _text(raw.get("listing_url"), f"{platform}.listing_url")

    if enabled:
        # The gate. A collector without a recorded finding is a terms risk,
        # not an unfinished feature.
        if not checked:
            raise AllowlistError(
                f"{platform}: enabled without terms_checked_at; record the "
                "terms review before harvesting"
            )
        if not finding:
            raise AllowlistError(f"{platform}: enabled without terms_finding")
        if not listing_url:
            raise AllowlistError(f"{platform}: enabled without listing_url")
        if mode not in MODES:
            raise AllowlistError(
                f"{platform}: mode must be one of {', '.join(MODES)}"
            )

    if mode and mode not in MODES:
        raise AllowlistError(f"{platform}: mode must be one of {', '.join(MODES)}")

    card_pattern = _pattern(raw.get("card_pattern"), f"{platform}.card_pattern")
    listing_pattern = _pattern(
        raw.get("listing_pattern"), f"{platform}.listing_pattern"
    )
    detail_pattern = _pattern(raw.get("detail_pattern"), f"{platform}.detail_pattern")
    target_pattern = _pattern(raw.get("target_pattern"), f"{platform}.target_pattern")

    if enabled and mode == "cards" and card_pattern is None:
        raise AllowlistError(f"{platform}: cards mode needs card_pattern")
    if enabled and mode == "cards" and listing_pattern is None:
        raise AllowlistError(
            f"{platform}: cards mode needs listing_pattern so every target has "
            "a listing URL"
        )
    if enabled and mode == "links" and target_pattern is None:
        raise AllowlistError(f"{platform}: links mode needs target_pattern")
    if enabled and mode == "detail" and detail_pattern is None:
        raise AllowlistError(
            f"{platform}: detail mode needs detail_pattern so listing links "
            "can be followed to their target"
        )
    if enabled and mode == "detail" and target_pattern is None:
        raise AllowlistError(
            f"{platform}: detail mode needs target_pattern to read the "
            "external link on a detail page"
        )

    extra_raw = raw.get("extra_listing_urls") or []
    if not isinstance(extra_raw, list) or not all(
        isinstance(item, str) for item in extra_raw
    ):
        raise AllowlistError(
            f"{platform}.extra_listing_urls must be a list of strings"
        )
    extra_listing_urls = tuple(item.strip() for item in extra_raw if item.strip())
    listing_host = host_of(listing_url) if listing_url else ""
    for page_url in extra_listing_urls:
        parsed_page = urlparse(page_url)
        if parsed_page.scheme not in ("http", "https") or not parsed_page.hostname:
            raise AllowlistError(
                f"{platform}.extra_listing_urls has an invalid URL: {page_url}"
            )
        if listing_host and parsed_page.hostname.lower() != listing_host:
            raise AllowlistError(
                f"{platform}.extra_listing_urls must stay on {listing_host}"
            )

    tags = raw.get("tags_hint") or []
    if not isinstance(tags, list) or not all(isinstance(tag, str) for tag in tags):
        raise AllowlistError(f"{platform}.tags_hint must be a list of strings")

    return Collector(
        platform=platform,
        enabled=enabled,
        terms_checked_at=checked,
        terms_finding=finding,
        listing_url=listing_url,
        extra_listing_urls=extra_listing_urls,
        mode=mode,
        target_pattern=target_pattern,
        listing_pattern=listing_pattern,
        detail_pattern=detail_pattern,
        card_pattern=card_pattern,
        title_pattern=_pattern(raw.get("title_pattern"), f"{platform}.title_pattern"),
        credit_pattern=_pattern(
            raw.get("credit_pattern"), f"{platform}.credit_pattern"
        ),
        award_pattern=_pattern(raw.get("award_pattern"), f"{platform}.award_pattern"),
        delay_seconds=_number(
            raw.get("delay_seconds"), f"{platform}.delay_seconds", DEFAULT_PLATFORM_DELAY
        ),
        max_links=int(
            _number(
                raw.get("max_links"),
                f"{platform}.max_links",
                DEFAULT_MAX_LINKS,
                minimum=1,
            )
        ),
        priority=int(
            _number(raw.get("priority"), f"{platform}.priority", 3, minimum=1)
        ),
        target_terms_basis=_text(
            raw.get("target_terms_basis"), f"{platform}.target_terms_basis"
        )
        or None,
        tags_hint=tuple(tags),
    )


def collectors_from(allowlist) -> dict[str, Collector]:
    """Validate a parsed allowlist and return its collectors keyed by platform."""
    if not isinstance(allowlist, dict):
        raise AllowlistError("allowlist must be an object")
    platforms = allowlist.get("platforms")
    if not isinstance(platforms, dict):
        raise AllowlistError("allowlist needs a platforms object")
    return {
        name: collector_from(name, raw) for name, raw in sorted(platforms.items())
    }


def load_allowlist(path: str | os.PathLike) -> dict[str, Collector]:
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except FileNotFoundError as error:
        raise AllowlistError(f"no allowlist at {path}") from error
    except json.JSONDecodeError as error:
        raise AllowlistError(f"allowlist is not valid JSON: {error}") from error
    return collectors_from(raw)


# -- link extraction --------------------------------------------------------


class _AnchorParser(HTMLParser):
    """Every anchor's href and visible text, in document order."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.anchors: list[dict[str, str]] = []
        self._href: str | None = None
        self._text: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag != "a":
            return
        href = dict(attrs).get("href")
        if not href:
            return
        self._href = href
        self._text = []

    def handle_data(self, data):
        if self._href is not None:
            self._text.append(data)

    def handle_endtag(self, tag):
        if tag == "a" and self._href is not None:
            self.anchors.append(
                {"href": self._href, "text": _clean("".join(self._text)) or ""}
            )
            self._href = None


def _clean(value: str | None) -> str | None:
    text = " ".join((value or "").split())
    return text or None


def _anchors(html: str) -> list[dict[str, str]]:
    parser = _AnchorParser()
    try:
        parser.feed(html)
        parser.close()
    except Exception:
        return parser.anchors
    return parser.anchors


def _group(pattern: re.Pattern[str] | None, text: str) -> str | None:
    if pattern is None or not text:
        return None
    match = pattern.search(text)
    if not match:
        return None
    value = match.group(1) if match.groups() else match.group(0)
    return _clean(value)


def _is_candidate(collector: Collector, url: str) -> bool:
    """A target is an outbound page on another host, not gallery chrome."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return False
    if not parsed.hostname:
        return False
    if parsed.hostname.lower() == host_of(collector.listing_url):
        return False
    return os.path.splitext(parsed.path)[1].lower() not in ASSET_EXTENSIONS


def _row(
    collector: Collector,
    *,
    url: str,
    listing_url: str,
    title: str | None = None,
    credit: str | None = None,
    award: str | None = None,
) -> dict:
    row = {
        "url": normalize_url(url),
        "platform": collector.platform,
        "listing_url": normalize_url(listing_url),
        "tags_hint": list(collector.tags_hint),
        "priority": collector.priority,
        "discovered_by": "harvest",
        "discovered_at": _today(),
        "terms_basis": collector.target_terms_basis or HARVEST_TERMS_BASIS,
    }
    for key, value in (
        ("listing_title", title),
        ("credit", credit),
        ("award", award),
    ):
        if value:
            row[key] = value
    return row


def extract_candidates(collector: Collector, html: str) -> list[dict]:
    """Queue rows for one listing page. Links only; no capture, no image."""
    rows: list[dict] = []
    seen: set[str] = set()

    def add(row: dict) -> None:
        key = queue_key(row["url"])
        if key in seen:
            return
        seen.add(key)
        rows.append(row)

    if collector.mode == "cards" and collector.card_pattern is not None:
        for match in collector.card_pattern.finditer(html or ""):
            block = match.group(0)
            target_href = _group(collector.target_pattern, block)
            if not target_href:
                # No explicit target rule: take the card's first outbound link.
                target_href = next(
                    (
                        anchor["href"]
                        for anchor in _anchors(block)
                        if _is_candidate(
                            collector,
                            urljoin(collector.listing_url, anchor["href"]),
                        )
                    ),
                    None,
                )
            if not target_href:
                continue
            target_url = urljoin(collector.listing_url, target_href)
            if not _is_candidate(collector, target_url):
                continue
            listing_href = _group(collector.listing_pattern, block)
            listing_url = (
                urljoin(collector.listing_url, listing_href)
                if listing_href
                else collector.listing_url
            )
            add(
                _row(
                    collector,
                    url=target_url,
                    listing_url=listing_url,
                    title=_group(collector.title_pattern, block),
                    credit=_group(collector.credit_pattern, block),
                    award=_group(collector.award_pattern, block),
                )
            )
    elif collector.mode == "detail":
        # Detail links live on the listing; their targets need another fetch
        # (see `_harvest_detail_rows`). Nothing is queued from the listing itself.
        return []
    else:
        for anchor in _anchors(html or ""):
            href = anchor["href"]
            if collector.target_pattern and not collector.target_pattern.search(href):
                continue
            target_url = urljoin(collector.listing_url, href)
            if not _is_candidate(collector, target_url):
                continue
            add(
                _row(
                    collector,
                    url=target_url,
                    listing_url=collector.listing_url,
                    title=anchor["text"] or None,
                )
            )

    return rows[: collector.max_links]


def detail_links(collector: Collector, html: str) -> list[str]:
    """Detail-page URLs on one listing, in document order, same host only."""
    assert collector.detail_pattern is not None
    listing_host = host_of(collector.listing_url)
    urls: list[str] = []
    seen: set[str] = set()
    for anchor in _anchors(html or ""):
        href = anchor["href"]
        resolved = urljoin(collector.listing_url, href)
        if not collector.detail_pattern.search(
            href
        ) and not collector.detail_pattern.search(urlparse(resolved).path):
            continue
        if host_of(resolved) != listing_host:
            continue
        key = queue_key(resolved)
        if key in seen:
            continue
        seen.add(key)
        urls.append(resolved)
        if len(urls) >= collector.max_links:
            break
    return urls


def extract_detail_target(
    collector: Collector, detail_url: str, html: str
) -> dict | None:
    """The first external target link on one detail page, as a queue row."""
    for anchor in _anchors(html or ""):
        href = anchor["href"]
        if collector.target_pattern and not collector.target_pattern.search(href):
            continue
        target_url = urljoin(detail_url, href)
        if not _is_candidate(collector, target_url):
            continue
        return _row(
            collector,
            url=target_url,
            listing_url=detail_url,
            title=anchor["text"] or None,
        )
    return None


def _harvest_detail_rows(
    collector: Collector,
    listing_html: str,
    *,
    policy,
    fetcher: Callable[..., tuple[int, bytes, dict]],
    throttle: HostThrottle,
    log: Callable[[str], None],
) -> list[dict]:
    rows: list[dict] = []
    seen: set[str] = set()
    for detail_url in detail_links(collector, listing_html):
        decision = policy.check(detail_url)
        if not decision.allowed:
            log(
                f"{collector.platform}: skipped detail {detail_url}, "
                f"robots: {decision.reason}"
            )
            continue
        delay = max(
            collector.delay_seconds, getattr(decision, "crawl_delay", None) or 0
        )
        throttle.wait(host_of(detail_url), delay)
        status, body, _headers = fetcher(
            detail_url, headers={"User-Agent": USER_AGENT}
        )
        if status != 200:
            log(
                f"{collector.platform}: skipped detail {detail_url}, "
                f"returned {status or 'no response'}"
            )
            continue
        row = extract_detail_target(
            collector, detail_url, body.decode("utf-8", errors="replace")
        )
        if row is None:
            continue
        key = queue_key(row["url"])
        if key in seen:
            continue
        seen.add(key)
        rows.append(row)
        if len(rows) >= collector.max_links:
            break
    return rows


# -- queue ------------------------------------------------------------------


def _today() -> str:
    return date.today().isoformat()


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(tzinfo=None).isoformat() + "Z"


def queue_key(url: str) -> str:
    """The queue's identity: the same normalisation the importer dedupes on."""
    return hashlib.sha256(normalize_url(url or "").encode("utf-8")).hexdigest()


def normalize_row(row) -> dict:
    if not isinstance(row, dict):
        raise QueueError("queue rows must be objects")
    url = _text(row.get("url"), "url", required=True)
    out = dict(row)
    out["url"] = normalize_url(url)
    out.setdefault("platform", "manual")
    out.setdefault("discovered_by", "manual")
    out.setdefault("priority", 3)
    out.setdefault("tags_hint", [])
    return out


def load_queue(path: str | os.PathLike) -> list[dict]:
    path = Path(path)
    if not path.exists():
        return []
    rows: list[dict] = []
    with path.open("r", encoding="utf-8-sig") as handle:
        for number, line in enumerate(handle, start=1):
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(normalize_row(json.loads(line)))
            except (json.JSONDecodeError, QueueError) as error:
                raise QueueError(f"{path}:{number}: {error}") from error
    return rows


def append_queue(path: str | os.PathLike, rows: Iterable[dict]) -> list[dict]:
    """Append rows whose URL is new. Returns just the appended rows."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    known = {queue_key(row["url"]) for row in load_queue(path)}
    appended: list[dict] = []
    with path.open("a", encoding="utf-8", newline="\n") as handle:
        for raw in rows:
            row = normalize_row(raw)
            key = queue_key(row["url"])
            if key in known:
                continue
            known.add(key)
            handle.write(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n")
            appended.append(row)
    return appended


def load_state(path: str | os.PathLike) -> dict[str, dict]:
    path = Path(path)
    if not path.exists():
        return {}
    try:
        state = json.loads(path.read_text(encoding="utf-8-sig") or "{}")
    except json.JSONDecodeError as error:
        raise QueueError(f"{path} is not valid JSON: {error}") from error
    if not isinstance(state, dict):
        raise QueueError(f"{path} must contain an object")
    return state


def save_state(path: str | os.PathLike, state: dict) -> None:
    """Write the state atomically so a crash cannot truncate it."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(
        json.dumps(state, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    os.replace(tmp, path)


def set_state(state: dict, key: str, status: str, **extra) -> None:
    if status not in STATUSES:
        raise QueueError(f"unknown status {status!r}")
    entry = {"status": status, "updated_at": _now_iso()}
    entry.update({name: value for name, value in extra.items() if value is not None})
    state[key] = entry


def build_targets(
    rows: Iterable[dict],
    state: dict | None = None,
    *,
    limit: int | None = None,
) -> list[dict]:
    """Group queue rows into ingest targets: one target, many listing sources.

    Rows already marked `captured` or `skipped` are left out; `failed` rows are
    retried, because a capture failure is usually transient.
    """
    state = state or {}
    groups: dict[str, dict] = {}
    for raw in rows:
        row = normalize_row(raw)
        key = queue_key(row["url"])
        if state.get(key, {}).get("status") in ("captured", "skipped"):
            continue
        target = groups.get(key)
        if target is None:
            target = {"url": row["url"], "sources": []}
            groups[key] = target
        if row.get("terms_basis"):
            target.setdefault("terms_basis", row["terms_basis"])
        if row.get("platform") not in (None, "", "manual"):
            # A gallery listed this URL, so the harvest basis applies even if
            # the row was typed by hand.
            target["_gallery"] = True
        source = {
            field: row.get(field)
            for field in (
                "platform",
                "listing_url",
                "listing_title",
                "credit",
                "award",
                "discovered_by",
                "discovered_at",
            )
        }
        source = {name: value for name, value in source.items() if value}
        source.setdefault("platform", "manual")
        source.setdefault("discovered_by", "manual")
        target["sources"].append(source)

    targets = []
    for target in groups.values():
        gallery = target.pop("_gallery", False)
        if "terms_basis" not in target and gallery:
            target["terms_basis"] = HARVEST_TERMS_BASIS
        targets.append(target)
    return targets[:limit] if limit is not None else targets


# -- harvest run ------------------------------------------------------------


def _rows_from_listing(
    collector: Collector,
    listing_html: str,
    *,
    policy,
    fetcher: Callable[..., tuple[int, bytes, dict]],
    throttle: HostThrottle,
    log: Callable[[str], None],
) -> list[dict]:
    if collector.mode == "detail":
        return _harvest_detail_rows(
            collector,
            listing_html,
            policy=policy,
            fetcher=fetcher,
            throttle=throttle,
            log=log,
        )
    return extract_candidates(collector, listing_html)


def run_harvest(
    allowlist,
    *,
    queue_path: str | os.PathLike,
    policy=None,
    fetcher: Callable[..., tuple[int, bytes, dict]] | None = None,
    only: Iterable[str] | None = None,
    dry_run: bool = False,
    sleep=None,
    log: Callable[[str], None] = print,
) -> dict:
    """Read enabled listing pages and append new links to the queue."""
    if isinstance(allowlist, (str, os.PathLike)):
        collectors = load_allowlist(allowlist)
    elif isinstance(allowlist, dict) and all(
        isinstance(value, Collector) for value in allowlist.values()
    ):
        collectors = dict(allowlist)
    elif isinstance(allowlist, dict):
        collectors = collectors_from(allowlist)
    else:
        collectors = dict(allowlist)
    wanted = set(only or [])
    unknown = wanted - set(collectors)
    if unknown:
        raise AllowlistError(f"unknown platform(s): {', '.join(sorted(unknown))}")

    policy = policy or RobotsPolicy()
    fetcher = fetcher or fetch
    throttle = HostThrottle(DEFAULT_HOST_DELAY, sleep=sleep)

    summary: dict = {"platforms": [], "appended": 0, "rows": []}
    for name, collector in collectors.items():
        if wanted and name not in wanted:
            continue
        record = {"platform": name, "status": "skipped", "reason": "", "found": 0}
        if not collector.enabled:
            record["reason"] = (
                "disabled"
                if not collector.terms_checked_at
                else "disabled by allowlist"
            )
            summary["platforms"].append(record)
            continue

        decision = policy.check(collector.listing_url)
        if not decision.allowed:
            record["reason"] = f"robots: {decision.reason}"
            summary["platforms"].append(record)
            log(f"{name}: skipped, {record['reason']}")
            continue

        delay = max(collector.delay_seconds, getattr(decision, "crawl_delay", None) or 0)
        throttle.wait(host_of(collector.listing_url), delay)
        status, body, _headers = fetcher(
            collector.listing_url, headers={"User-Agent": USER_AGENT}
        )
        if status != 200:
            record["reason"] = f"listing returned {status or 'no response'}"
            summary["platforms"].append(record)
            log(f"{name}: {record['reason']}")
            continue

        listing_html = body.decode("utf-8", errors="replace")
        rows = _rows_from_listing(
            collector,
            listing_html,
            policy=policy,
            fetcher=fetcher,
            throttle=throttle,
            log=log,
        )
        seen = {queue_key(row["url"]) for row in rows}

        for page_url in collector.extra_listing_urls:
            if len(rows) >= collector.max_links:
                break
            page_decision = policy.check(page_url)
            if not page_decision.allowed:
                log(
                    f"{name}: skipped listing page {page_url}, "
                    f"robots: {page_decision.reason}"
                )
                continue
            page_delay = max(
                collector.delay_seconds,
                getattr(page_decision, "crawl_delay", None) or 0,
            )
            throttle.wait(host_of(page_url), page_delay)
            page_status, page_body, _page_headers = fetcher(
                page_url, headers={"User-Agent": USER_AGENT}
            )
            if page_status != 200:
                log(
                    f"{name}: skipped listing page {page_url}, "
                    f"returned {page_status or 'no response'}"
                )
                continue
            page_collector = replace(collector, listing_url=page_url)
            page_rows = _rows_from_listing(
                page_collector,
                page_body.decode("utf-8", errors="replace"),
                policy=policy,
                fetcher=fetcher,
                throttle=throttle,
                log=log,
            )
            for row in page_rows:
                if len(rows) >= collector.max_links:
                    break
                key = queue_key(row["url"])
                if key in seen:
                    continue
                seen.add(key)
                rows.append(row)

        rows = rows[: collector.max_links]
        record["found"] = len(rows)
        if dry_run:
            record["status"] = "preview"
            summary["rows"].extend(rows)
        else:
            appended = append_queue(queue_path, rows)
            record["status"] = "appended"
            record["appended"] = len(appended)
            summary["appended"] += len(appended)
            summary["rows"].extend(appended)
        summary["platforms"].append(record)

    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="sourcing/harvest.py",
        description="Append gallery listing links to the sourcing queue.",
    )
    parser.add_argument(
        "--allowlist", default=os.path.join("sourcing", "allowlist.json")
    )
    parser.add_argument("--queue", default=os.path.join("sourcing", "queue.jsonl"))
    parser.add_argument(
        "--only",
        action="append",
        default=[],
        help="limit the run to one platform (repeatable)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="print the rows the run would append, without writing",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="validate the allowlist and print each platform's gate, no network",
    )
    args = parser.parse_args(argv)

    try:
        collectors = load_allowlist(args.allowlist)
        if args.check:
            print(
                json.dumps(
                    [
                        {
                            "platform": item.platform,
                            "enabled": item.enabled,
                            "terms_checked_at": item.terms_checked_at,
                            "mode": item.mode,
                            "finding": item.terms_finding,
                        }
                        for item in collectors.values()
                    ],
                    indent=2,
                )
            )
            return 0
        summary = run_harvest(
            collectors,
            queue_path=args.queue,
            only=args.only,
            dry_run=args.dry_run,
        )
    except (AllowlistError, QueueError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":  # pragma: no cover - exercised through the wrapper
    raise SystemExit(main())
