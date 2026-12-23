"""URL ingest pipeline: Playwright capture at 1440x900.

A URL is captured, not merely fetched: the import stores a viewport screenshot
and the first three screens of the page, plus the title, meta description and
the heading's computed type styles. Private and loopback hosts are refused
before a browser starts, and `browser.py` keeps the page itself on public
addresses, so a public URL cannot pivot onto the local machine.
"""
from __future__ import annotations

import hashlib
import io
import os
import re
import time
from datetime import datetime, timezone
from urllib.parse import parse_qsl, urlencode, urljoin, urlparse, urlunparse

import numpy as np
from PIL import Image

from ..facts import completeness
from ..net import check_public
from .browser import public_page
from .common import ensure_dir, new_asset_id

VIEWPORT = {"width": 1440, "height": 900}
SCREENS = 3
CAPTURE_TOOL = "fovica.ingest.url"
CAPTURE_VERSION = "1"
CAPTURE_QUALITY_VERSION = "1"

# Many sites open on a loader, an intro or a fade. Measured on 28 of them, the
# page itself appeared 3 to 20 seconds after the network went quiet.
SETTLE_MIN = 4.0  # a loader can hold still this long
SETTLE_MOVING = 10.0  # a page that never holds still is taken after this
SETTLE_MAX = 25.0  # a page this empty for this long is meant to be
SETTLE_STEP = 1.5
EMPTY_DETAIL = 0.03  # share of edges in the picture; loaders are below it
STILL_CHANGE = 1.5  # mean change of 0 to 255 between two looks

# Closed pattern sets for page-level capture quality. They inspect the title,
# h1 and (for short challenge pages) body text; they never infer from styling
# or from missing optional metadata such as meta_description or h1.
_CHECKPOINT_PATTERNS = (
    re.compile(r"\bsecurity checkpoint\b", re.I),
    re.compile(r"\bjust a moment\b", re.I),
    re.compile(r"\bchecking (?:your|the) browser\b", re.I),
    re.compile(r"\bverify(?:ing)? (?:that )?you(?:'re| are) (?:a )?human\b", re.I),
    re.compile(r"\battention required\b", re.I),
    re.compile(r"\baccess denied\b", re.I),
    re.compile(r"\brequest blocked\b", re.I),
    re.compile(r"\bddos-guard\b", re.I),
    re.compile(r"\bcf-chl\b", re.I),
    re.compile(r"\bcaptcha\b", re.I),
)
_NOT_FOUND_PATTERNS = (
    re.compile(r"\bsite not found\b", re.I),
    re.compile(r"\bpage not found\b", re.I),
    re.compile(r"\bcould not be found\b", re.I),
    re.compile(r"\b404\s*(?:error|not found)\b", re.I),
    re.compile(r"\berror[,:! ]+404\b", re.I),
    re.compile(r"^\s*404\s*$", re.I),
    re.compile(r"\b404\b.*\b(?:not found|error|page)\b", re.I),
)
_ERROR_PATTERNS = (
    re.compile(r"\binternal server error\b", re.I),
    re.compile(r"\bservice unavailable\b", re.I),
    re.compile(r"\bbad gateway\b", re.I),
    re.compile(r"\bgateway timeout\b", re.I),
    re.compile(r"\bforbidden\b", re.I),
)
_PARKED_PATTERNS = (
    re.compile(r"\bdomain (?:is )?parked\b", re.I),
    re.compile(r"\bbuy this domain\b", re.I),
    re.compile(r"\bdomain (?:is )?for sale\b", re.I),
    re.compile(r"\baccount suspended\b", re.I),
)

# Query keys that identify a campaign, not a page. Dropped from the identity
# key so `?utm_source=…` cannot create a second asset for the same site.
_TRACKING_KEYS = {
    "dclid",
    "fbclid",
    "gclid",
    "igshid",
    "mc_cid",
    "mc_eid",
    "msclkid",
    "ref",
    "ref_src",
    "ref_url",
    "vero_id",
    "yclid",
    "_hsenc",
    "_hsmi",
}
_TRACKING_PREFIXES = ("utm_",)


def _is_tracking(key: str) -> bool:
    lowered = key.lower()
    return lowered in _TRACKING_KEYS or lowered.startswith(_TRACKING_PREFIXES)


def normalize_url(url: str) -> str:
    """The identity key of a URL: no fragment, no tracking, stable casing.

    A redirect has to be resolved by loading the page, but everything that can
    be normalised without a request is normalised here. The path keeps its
    trailing slash because `/about` and `/about/` can be different documents.
    """
    raw = (url or "").strip()
    parsed = urlparse(raw)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        return raw

    host = (parsed.hostname or "").lower()
    if ":" in host:  # IPv6 literal
        host = f"[{host}]"
    port = parsed.port
    default_port = 80 if scheme == "http" else 443
    netloc = host if not port or port == default_port else f"{host}:{port}"

    query = urlencode(
        sorted(
            (key, value)
            for key, value in parse_qsl(parsed.query, keep_blank_values=True)
            if not _is_tracking(key)
        )
    )
    return urlunparse((scheme, netloc, parsed.path or "/", "", query, ""))


def _same_site(a: str, b: str) -> bool:
    """Equal hosts, ignoring `www.`, or one a subdomain of the other."""
    a, b = (host.lower().removeprefix("www.") for host in (a, b))
    return a == b or a.endswith("." + b) or b.endswith("." + a)


def canonical_url(final_url: str, declared: str | None) -> str:
    """The normalised canonical URL for a capture.

    The page chooses this value, and it becomes a link and an identity, so only
    a web address on the page's own site is believed.

    `<link rel="canonical">` is only known after load. Resolve it against the
    final URL so a relative canonical still works, then strip the same noise as
    any other identity key.
    """
    try:
        resolved = urlparse(urljoin(final_url, declared or final_url))
        if resolved.scheme in ("http", "https") and _same_site(
            resolved.hostname or "", urlparse(final_url).hostname or ""
        ):
            return normalize_url(resolved.geturl())
    except ValueError:
        pass
    return normalize_url(final_url)


def version_hash(
    canonical: str, captured_at: str, viewport_sha256: str, asset_id: str
) -> str:
    """Version identity: the page, the capture, and the moment it was taken.

    A re-capture of an unchanged page still gets a new version, because the
    capture itself is the new evidence. The URL alone is the dedupe key, never
    the version key.
    """
    basis = "\n".join((canonical, captured_at, viewport_sha256, asset_id))
    return hashlib.sha256(basis.encode("utf-8")).hexdigest()


def _write_thumbnail(data: bytes, library: str, sha: str) -> str | None:
    try:
        image = Image.open(io.BytesIO(data)).convert("RGB")
        thumb_dir = os.path.join(library, "thumbs", sha[:2])
        ensure_dir(thumb_dir)
        rel = os.path.join("thumbs", sha[:2], f"{sha}_512.webp")
        copy = image.copy()
        copy.thumbnail((512, 512))
        copy.save(os.path.join(library, rel), "WEBP", quality=82)
        return rel
    except Exception:
        return None


_DOM_SCRIPT = r"""
() => {
  const meta = (names) => {
    for (const name of names) {
      const el = document.querySelector(`meta[name="${name}"]`)
        || document.querySelector(`meta[property="${name}"]`);
      if (el && el.getAttribute('content')) return el.getAttribute('content');
    }
    return null;
  };
  const h1 = document.querySelector('h1');
  const style = h1 ? getComputedStyle(h1) : null;
  const canonical = document.querySelector('link[rel="canonical"]');
  const bodyText = document.body ? document.body.innerText || '' : '';
  return {
    title: document.title || '',
    meta_description: meta(['description', 'og:description']),
    canonical: canonical ? canonical.href : null,
    body_background: getComputedStyle(document.body).backgroundColor,
    body_text: bodyText.replace(/\s+/g, ' ').trim().slice(0, 4000),
    h1: h1 ? h1.textContent.trim().slice(0, 200) : null,
    h1_font_family: style ? style.fontFamily : null,
    h1_font_size: style ? style.fontSize : null,
    h1_font_weight: style ? style.fontWeight : null,
    h1_letter_spacing: style ? style.letterSpacing : null,
  };
}
"""


def _first_match(patterns, text: str) -> bool:
    return any(pattern.search(text) for pattern in patterns)


def classify_capture(meta: dict) -> dict:
    """Classify a captured page as ok or suspect from closed text patterns.

    Missing h1/meta_description/canonical are completeness gaps, not a quality
    failure; only explicit error/challenge pages, parked domains or an HTTP
    error status mark a capture suspect.
    """
    dom = meta.get("dom") or {}
    title = " ".join(str(dom.get("title") or meta.get("title") or "").split())
    h1 = " ".join(str(dom.get("h1") or "").split())
    body = " ".join(str(dom.get("body_text") or "").split())
    status = meta.get("http_status")
    try:
        status_code = int(status) if status is not None else None
    except (TypeError, ValueError):
        status_code = None

    if status_code is not None and status_code >= 400:
        return {
            "state": "suspect",
            "reason": "http_error",
            "detail": f"HTTP {status_code}",
            "matched": "http_status",
            "http_status": status_code,
            "version": CAPTURE_QUALITY_VERSION,
        }

    heads = (("title", title), ("h1", h1))
    for reason, patterns in (
        ("checkpoint", _CHECKPOINT_PATTERNS),
        ("not_found", _NOT_FOUND_PATTERNS),
        ("error_page", _ERROR_PATTERNS),
        ("parked", _PARKED_PATTERNS),
    ):
        for field, text in heads:
            if text and _first_match(patterns, text):
                return {
                    "state": "suspect",
                    "reason": reason,
                    "detail": text[:120],
                    "matched": field,
                    "http_status": status_code,
                    "version": CAPTURE_QUALITY_VERSION,
                }

    # Body text catches challenge pages whose title is generic. Only inspect
    # short bodies so a real article mentioning "404" is not mislabelled.
    if body and len(body) <= 2500:
        for reason, patterns in (
            ("checkpoint", _CHECKPOINT_PATTERNS),
            ("not_found", _NOT_FOUND_PATTERNS),
        ):
            if _first_match(patterns, body):
                return {
                    "state": "suspect",
                    "reason": reason,
                    "detail": body[:120],
                    "matched": "body",
                    "http_status": status_code,
                    "version": CAPTURE_QUALITY_VERSION,
                }

    return {
        "state": "ok",
        "reason": None,
        "detail": None,
        "matched": None,
        "http_status": status_code,
        "version": CAPTURE_QUALITY_VERSION,
    }


def capture_completeness(meta: dict) -> dict:
    """Per-kind completeness for a website capture's measured fields."""
    dom = meta.get("dom") or {}
    viewport = meta.get("viewport") if isinstance(meta.get("viewport"), dict) else {}
    present = {
        "title": bool(meta.get("title") or dom.get("title")),
        "canonical": bool(
            meta.get("canonicalUrl")
            or dom.get("canonical")
            or meta.get("canonical_url")
        ),
        "meta_description": bool(dom.get("meta_description")),
        "h1": bool(dom.get("h1")),
        "h1_font_family": bool(dom.get("h1_font_family")),
        "viewport_width": bool(meta.get("width") or viewport.get("width")),
        "screenshot_frames": bool(
            meta.get("screenshots")
            or meta.get("pages_captured")
            or meta.get("screenshot_frames")
        ),
    }
    return completeness("website_screenshot", present)


def _look(png: bytes) -> tuple[np.ndarray, float]:
    """A small gray copy of the picture, and how much detail is in it."""
    gray = np.asarray(
        Image.open(io.BytesIO(png)).convert("L").resize((320, 200)), dtype=float
    )
    across = (np.abs(np.diff(gray, axis=1)) > 12).mean()
    down = (np.abs(np.diff(gray, axis=0)) > 12).mean()
    return gray, float(across + down)


def settle(page, clock=time.monotonic) -> bytes:
    """Wait until the page shows more than a loader, and return its picture."""
    start = clock()
    before = shown_at = None
    while True:
        png = page.screenshot(type="png")
        now = clock()
        gray, detail = _look(png)
        if detail < EMPTY_DETAIL:
            shown_at = None
        else:
            shown_at = now if shown_at is None else shown_at
            still = before is not None and np.abs(gray - before).mean() < STILL_CHANGE
            if now - start >= SETTLE_MIN and (still or now - shown_at >= SETTLE_MOVING):
                return png
        if now - start >= SETTLE_MAX:
            return png
        before = gray
        page.wait_for_timeout(SETTLE_STEP * 1000)


def capture_url(url: str, library: str, sha: str) -> dict:
    """Capture a public URL with installed Edge. Raises on failure."""
    from .image import raster_meta

    base = os.path.join(library, "rendered", "web", sha)
    ensure_dir(base)

    with public_page(VIEWPORT, "Fovica/1.0") as page:
        response = page.goto(url, wait_until="load", timeout=30_000)
        http_status = response.status if response is not None else None
        try:
            page.wait_for_load_state("networkidle", timeout=5_000)
        except Exception:
            # A live page with a long poll never reaches networkidle; the
            # loaded viewport is still a valid capture.
            pass

        viewport_bytes = settle(page)
        final_url = page.url
        check_public(final_url)
        dom = page.evaluate(_DOM_SCRIPT)
        try:
            # Only the part that is kept, so a very tall page stays cheap.
            full_bytes = page.screenshot(
                full_page=True,
                type="png",
                clip={
                    "x": 0,
                    "y": 0,
                    "width": VIEWPORT["width"],
                    "height": VIEWPORT["height"] * SCREENS,
                },
            )
        except Exception:
            full_bytes = viewport_bytes

    viewport_rel = os.path.join("rendered", "web", sha, "viewport.png")
    pages_rel = os.path.join("rendered", "web", sha, "pages.png")
    with open(os.path.join(library, viewport_rel), "wb") as handle:
        handle.write(viewport_bytes)
    viewport_sha256 = hashlib.sha256(viewport_bytes).hexdigest()

    full = Image.open(io.BytesIO(full_bytes)).convert("RGB")
    clip_height = min(full.height, VIEWPORT["height"] * SCREENS)
    cropped = full.crop((0, 0, min(full.width, VIEWPORT["width"]), clip_height))
    cropped.save(os.path.join(library, pages_rel), "PNG")

    viewport_image = Image.open(io.BytesIO(viewport_bytes)).convert("RGB")
    visual = raster_meta(viewport_image, "image/png")
    thumbnail = _write_thumbnail(viewport_bytes, library, sha)

    title = " ".join((dom.get("title") or "").split())[:200]
    host = urlparse(final_url).hostname or urlparse(url).hostname or "web"
    captured_at = datetime.now(timezone.utc).replace(tzinfo=None).isoformat() + "Z"
    return {
        "id": new_asset_id(),
        "sha256": sha,
        "kind": "website_screenshot",
        "label": title or host,
        "width": VIEWPORT["width"],
        "height": VIEWPORT["height"],
        "thumbnail": thumbnail,
        "sourceUrl": final_url,
        "canonicalUrl": canonical_url(final_url, dom.get("canonical")),
        "capturedAt": captured_at,
        "http_status": http_status,
        "viewportSha256": viewport_sha256,
        "host": host,
        "title": title,
        "contentType": "text/html",
        "seed": int(sha[:8], 16),
        "summary": f"Website capture of {host}",
        "dominant_color": visual["dominant_color"],
        "palette": visual["palette"],
        "colors": visual.get("colors"),
        "dhash": visual["dhash"],
        "mime": visual["mime"],
        "dom": dom,
        "screenshots": {
            "viewport": viewport_rel,
            "pages": pages_rel,
            "pages_height": clip_height,
        },
    }


def ingest_url(url: str, library: str, sha: str | None = None) -> dict:
    check_public(url)
    sha = sha or hashlib.sha256(normalize_url(url).encode()).hexdigest()
    return capture_url(url, library, sha)
