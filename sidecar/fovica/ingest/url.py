"""URL ingest pipeline: Playwright capture at 1440x900.

A URL is captured, not merely fetched: the import stores a viewport screenshot
and the first three screens of the page, plus the title, meta description and
the heading's computed type styles. Private and loopback hosts are refused
before a browser starts, and redirects/subresources are re-checked so a public
URL cannot pivot onto the local machine.
"""
from __future__ import annotations

import hashlib
import io
import ipaddress
import os
import socket
from urllib.parse import urlparse

from PIL import Image

from .common import ensure_dir, new_asset_id

VIEWPORT = {"width": 1440, "height": 900}
SCREENS = 3


def _is_private_ip(host: str) -> bool:
    try:
        for info in socket.getaddrinfo(host, None):
            addr = info[4][0]
            ip = ipaddress.ip_address(addr)
            if (
                ip.is_private
                or ip.is_loopback
                or ip.is_link_local
                or ip.is_multicast
                or ip.is_reserved
            ):
                return True
    except Exception:
        return True
    return False


def _check_public(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("invalid scheme")
    host = parsed.hostname
    if not host:
        raise ValueError("missing host")
    if _is_private_ip(host):
        raise ValueError("ssrf: private host")
    return host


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


_DOM_SCRIPT = """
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
  return {
    title: document.title || '',
    meta_description: meta(['description', 'og:description']),
    canonical: canonical ? canonical.href : null,
    body_background: getComputedStyle(document.body).backgroundColor,
    h1: h1 ? h1.textContent.trim().slice(0, 200) : null,
    h1_font_family: style ? style.fontFamily : null,
    h1_font_size: style ? style.fontSize : null,
    h1_font_weight: style ? style.fontWeight : null,
    h1_letter_spacing: style ? style.letterSpacing : null,
  };
}
"""


def capture_url(url: str, library: str, sha: str) -> dict:
    """Capture a public URL with bundled Chromium. Raises on failure."""
    from playwright.sync_api import sync_playwright

    from .image import raster_meta

    base = os.path.join(library, "rendered", "web", sha)
    ensure_dir(base)

    host_cache: dict[str, bool] = {}

    def private(host: str | None) -> bool:
        if not host:
            return False
        if host not in host_cache:
            host_cache[host] = _is_private_ip(host)
        return host_cache[host]

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        context = browser.new_context(viewport=VIEWPORT, user_agent="Fovica/1.0")
        page = context.new_page()

        def guard(route):
            try:
                if private(urlparse(route.request.url).hostname):
                    route.abort()
                else:
                    route.continue_()
            except Exception:
                try:
                    route.continue_()
                except Exception:
                    pass

        page.route("**/*", guard)
        try:
            page.goto(url, wait_until="load", timeout=30_000)
            try:
                page.wait_for_load_state("networkidle", timeout=5_000)
            except Exception:
                # A live page with a long poll never reaches networkidle; the
                # loaded viewport is still a valid capture.
                pass

            final_url = page.url
            _check_public(final_url)
            dom = page.evaluate(_DOM_SCRIPT)

            viewport_bytes = page.screenshot(type="png")
            try:
                full_bytes = page.screenshot(full_page=True, type="png")
            except Exception:
                full_bytes = viewport_bytes
        finally:
            context.close()
            browser.close()

    viewport_rel = os.path.join("rendered", "web", sha, "viewport.png")
    pages_rel = os.path.join("rendered", "web", sha, "pages.png")
    with open(os.path.join(library, viewport_rel), "wb") as handle:
        handle.write(viewport_bytes)

    full = Image.open(io.BytesIO(full_bytes)).convert("RGB")
    clip_height = min(full.height, VIEWPORT["height"] * SCREENS)
    cropped = full.crop((0, 0, min(full.width, VIEWPORT["width"]), clip_height))
    cropped.save(os.path.join(library, pages_rel), "PNG")

    viewport_image = Image.open(io.BytesIO(viewport_bytes)).convert("RGB")
    visual = raster_meta(viewport_image, "image/png")
    thumbnail = _write_thumbnail(viewport_bytes, library, sha)

    title = " ".join((dom.get("title") or "").split())[:200]
    host = urlparse(final_url).hostname or urlparse(url).hostname or "web"
    return {
        "id": new_asset_id(),
        "sha256": sha,
        "kind": "website_screenshot",
        "label": title or host,
        "width": VIEWPORT["width"],
        "height": VIEWPORT["height"],
        "thumbnail": thumbnail,
        "sourceUrl": final_url,
        "host": host,
        "title": title,
        "contentType": "text/html",
        "seed": int(sha[:8], 16),
        "summary": f"Website capture of {host}",
        "dominant_color": visual["dominant_color"],
        "palette": visual["palette"],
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
    _check_public(url)
    sha = sha or hashlib.sha256(url.encode()).hexdigest()
    return capture_url(url, library, sha)
