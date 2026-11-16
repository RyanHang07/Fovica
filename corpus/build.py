#!/usr/bin/env python3
"""Assemble the Phase 0 Fovica corpus.

This script is deliberately a fetcher, not an ingest pipeline. It downloads
open-licence source files, creates deterministic display derivatives, and writes
one manifest row per asset. The app's S1/S2 work will read the same rows later.

Usage:
    python corpus/build.py                 # all four stages
    python corpus/build.py --stage fonts   # one stage
    python corpus/build.py --force         # re-download and re-render

Requirements: requests, Pillow, fontTools, pypdfium2, playwright (URL stage).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

import requests
from PIL import Image, ImageDraw, ImageFont

try:
    from fontTools.ttLib import TTFont
except ImportError:  # pragma: no cover - explicit message is more useful
    TTFont = None

try:
    import pypdfium2 as pdfium
except ImportError:  # pragma: no cover
    pdfium = None


ROOT = Path(__file__).resolve().parents[1]
CORPUS = ROOT / "corpus"
FILES = CORPUS / "files"
SOURCES_PATH = CORPUS / "sources.json"
MANIFEST_PATH = CORPUS / "manifest.jsonl"
AIC_METADATA_PATH = CORPUS / "sources" / "aic_metadata.json"
COMMONS_METADATA_PATH = CORPUS / "sources" / "commons_metadata.json"

USER_AGENT = "FovicaCorpus/0.1 (local research; open-licence corpus)"
HEADERS = {"User-Agent": USER_AGENT}

PAPER = (246, 242, 234)
INK = (30, 27, 23)
RUST = (166, 67, 43)

STAGE_ORDER = {
    "image": 10,
    "font_specimen": 20,
    "pdf_page": 30,
    "website_screenshot": 40,
}

WIDTH_SCALE = [50, 62.5, 75, 87.5, 100, 112.5, 125, 150, 200]


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_json(path: Path):
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def load_manifest() -> dict[str, dict]:
    rows: dict[str, dict] = {}
    if MANIFEST_PATH.exists():
        with MANIFEST_PATH.open("r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line:
                    row = json.loads(line)
                    rows[row["key"]] = row
    return rows


def write_manifest(rows: dict[str, dict]) -> None:
    ordered = sorted(
        rows.values(),
        key=lambda r: (STAGE_ORDER.get(r.get("kind", ""), 99), r.get("key", "")),
    )
    tmp = MANIFEST_PATH.with_suffix(".jsonl.tmp")
    with tmp.open("w", encoding="utf-8", newline="\n") as fh:
        for row in ordered:
            fh.write(json.dumps(row, ensure_ascii=False, sort_keys=False) + "\n")
    tmp.replace(MANIFEST_PATH)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write_bytes(path: Path, data: bytes) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return sha256_bytes(data)


def asset_id(digest: str) -> str:
    return "ast_" + digest[:16]


def rel(path: Path) -> str:
    return path.relative_to(ROOT).as_posix()


def http_get(url: str, *, timeout: int = 120, retries: int = 3) -> bytes:
    last_error: Exception | None = None
    for attempt in range(retries):
        try:
            response = requests.get(url, headers=HEADERS, timeout=timeout)
            if response.status_code == 200:
                return response.content
            last_error = RuntimeError(f"HTTP {response.status_code} for {url}")
        except Exception as exc:  # network error
            last_error = exc
        if attempt + 1 < retries:
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(str(last_error))


def ensure_font_tools() -> None:
    if TTFont is None:
        raise SystemExit("fontTools is required: python -m pip install fonttools")


def ensure_pdf_tools() -> None:
    if pdfium is None:
        raise SystemExit("pypdfium2 is required: python -m pip install pypdfium2")


def system_font(size: int, *, mono: bool = False) -> ImageFont.ImageFont:
    candidates = (
        [
            "C:/Windows/Fonts/consola.ttf",
            "C:/Windows/Fonts/consolas.ttf",
            "/Library/Fonts/SF-Mono-Regular.otf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        ]
        if mono
        else [
            "C:/Windows/Fonts/arial.ttf",
            "/Library/Fonts/Arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    )
    for candidate in candidates:
        if Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size)
            except OSError:
                pass
    return ImageFont.load_default()


def font_name(tt: TTFont, name_id: int) -> str:
    try:
        value = tt["name"].getDebugName(name_id)
        return (value or "").strip()
    except Exception:
        return ""


def clean_text(value: str | None) -> str:
    value = value or ""
    value = re.sub(r"<[^>]+>", " ", value)
    value = value.replace("\uFFFD", "")
    return re.sub(r"\s+", " ", value).strip()


def width_class_from_wdth(wdth: float | None) -> int | None:
    if wdth is None:
        return None
    return min(range(len(WIDTH_SCALE)), key=lambda i: abs(WIDTH_SCALE[i] - wdth)) + 1


def variation_axes(tt: TTFont) -> list:
    if "fvar" not in tt:
        return []
    return list(tt["fvar"].axes)


def axis_values(axes: list, requested: dict[str, float] | None) -> dict[str, float]:
    requested = requested or {}
    values: dict[str, float] = {}
    for axis in axes:
        value = requested.get(axis.axisTag, axis.defaultValue)
        values[axis.axisTag] = max(axis.minValue, min(axis.maxValue, float(value)))
    return values


def load_display_font(
    path: Path,
    size: int,
    axes: list,
    values: dict[str, float],
) -> ImageFont.FreeTypeFont:
    font = ImageFont.truetype(str(path), size)
    if axes:
        font.set_variation_by_axes([values[axis.axisTag] for axis in axes])
    return font


def fit_text(
    draw: ImageDraw.ImageDraw,
    text: str,
    path: Path,
    axes: list,
    values: dict[str, float],
    max_width: int,
    start_size: int,
    min_size: int = 12,
) -> tuple[ImageFont.FreeTypeFont, tuple[int, int, int, int]]:
    size = max(start_size, min_size)
    while True:
        font = load_display_font(path, size, axes, values)
        box = draw.textbbox((0, 0), text, font=font)
        if box[2] - box[0] <= max_width or size <= min_size:
            return font, box
        size = max(min_size, size - max(2, size // 20))


def wrap_lines(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.FreeTypeFont,
    max_width: int,
) -> list[str]:
    words = text.split()
    lines: list[str] = []
    current: list[str] = []
    for word in words:
        trial = " ".join(current + [word])
        box = draw.textbbox((0, 0), trial, font=font)
        if current and box[2] - box[0] > max_width:
            lines.append(" ".join(current))
            current = [word]
        else:
            current.append(word)
    if current:
        lines.append(" ".join(current))
    return lines


def render_specimen(
    path: Path,
    entry: dict,
    index: int,
    total: int,
    axis_order: list,
    selected: dict[str, float],
    facts: dict,
) -> Image.Image:
    width, height = 1200, 1600
    margin = 72
    invert = index % 11 == 0
    bg, fg = (INK, PAPER) if invert else (PAPER, INK)
    accent = RUST

    image = Image.new("RGB", (width, height), bg)
    draw = ImageDraw.Draw(image)
    mono_small = system_font(16, mono=True)
    mono_micro = system_font(13, mono=True)

    draw.text((margin, 52), "FOVICA / TYPE ARCHIVE", font=mono_small, fill=accent)
    draw.text(
        (width - margin, 52),
        f"{index:02d} / {total:02d}",
        font=mono_small,
        fill=fg,
        anchor="ra",
    )
    draw.line((margin, 88, width - margin, 88), fill=fg, width=1)

    category = entry["type_class"].replace("_", " ").upper()
    draw.text((margin, 118), category, font=mono_small, fill=accent)

    layout = entry.get("layout", "serif")
    hero_words = {
        "wide": "WIDE",
        "script": "the quick brown fox",
        "mono": "01 10",
        "display": "LOUD",
        "blackletter": "A",
        "slab": "Aa",
        "geometric": "Aa",
        "humanist": "Aa",
        "grotesque": "Aa",
        "didone": "Aa",
        "serif": "Aa",
    }
    hero = hero_words.get(layout, "Aa")

    display_values = dict(selected)
    if "wght" in display_values:
        display_values["wght"] = min(900, max(100, display_values["wght"]))
    if layout in {"display", "wide"} and "wght" in display_values:
        display_values["wght"] = max(display_values["wght"], 700)

    if layout == "script":
        hero_font = load_display_font(path, 116, axis_order, display_values)
        lines = wrap_lines(draw, hero, hero_font, 1000)
        y = 300
        for line in lines:
            draw.text((margin, y), line, font=hero_font, fill=fg)
            box = draw.textbbox((margin, y), line, font=hero_font)
            y = box[3] + 14
    elif layout == "mono":
        hero_font = load_display_font(path, 290, axis_order, display_values)
        draw.text((margin, 230), "01", font=hero_font, fill=fg)
        draw.text((margin + 530, 230), "10", font=hero_font, fill=accent)
        y = 620
    else:
        start = 560 if layout not in {"wide", "display"} else 460
        hero_font, box = fit_text(
            draw,
            hero,
            path,
            axis_order,
            display_values,
            1000,
            start,
            min_size=80,
        )
        y = 250
        draw.text((margin, y), hero, font=hero_font, fill=fg)
        if layout == "wide":
            accent_y = box[3] + y + 12
            draw.rectangle((margin, accent_y, width - margin, accent_y + 9), fill=accent)
            y = accent_y + 44
        elif layout == "didone":
            draw.rectangle((margin, y + box[3] + 20, margin + 220, y + box[3] + 25), fill=accent)
            y = y + box[3] + 58
        else:
            y = y + box[3] + 32

    family = facts.get("family") or entry["key"]
    family_font, _ = fit_text(
        draw,
        family,
        path,
        axis_order,
        display_values,
        1040,
        108,
        min_size=40,
    )
    draw.text((margin, y), family, font=family_font, fill=fg)
    family_box = draw.textbbox((margin, y), family, font=family_font)
    y = family_box[3] + 28

    descriptor = facts.get("subfamily") or "Regular"
    if layout == "wide":
        descriptor = f"{descriptor} / horizontal axis"
    descriptor_font = system_font(20, mono=True)
    draw.text((margin, y), descriptor.upper(), font=descriptor_font, fill=accent)
    y += 58

    draw.line((margin, y, width - margin, y), fill=fg, width=1)
    y += 34

    # A specimen is a working sheet: glyph coverage, then running text.
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    alphabet_font, _ = fit_text(
        draw,
        alphabet,
        path,
        axis_order,
        display_values,
        1050,
        34,
        min_size=16,
    )
    draw.text((margin, y), alphabet, font=alphabet_font, fill=fg)
    y += 52
    lowercase = "abcdefghijklmnopqrstuvwxyz 0123456789 & @"
    lower_font, _ = fit_text(
        draw,
        lowercase,
        path,
        axis_order,
        display_values,
        1050,
        28,
        min_size=15,
    )
    draw.text((margin, y), lowercase, font=lower_font, fill=fg)
    y += 78

    body_axes = dict(display_values)
    if axis_order:
        for axis in axis_order:
            if axis.axisTag == "wght":
                body_axes["wght"] = max(axis.minValue, min(axis.maxValue, 400))
            if axis.axisTag == "opsz":
                body_axes["opsz"] = max(axis.minValue, min(axis.maxValue, 18))
    body_font = load_display_font(path, 29, axis_order, body_axes)
    body = (
        "The quick brown fox jumps over the lazy dog. "
        "Sphinx of black quartz, judge my vow. "
        "A design reference should show its evidence."
    )
    body_lines = wrap_lines(draw, body, body_font, 1000)
    for line in body_lines[:4]:
        draw.text((margin, y), line, font=body_font, fill=fg)
        y += 42

    draw.line((margin, height - 164, width - margin, height - 164), fill=fg, width=1)
    weight = facts.get("rendered_weight_class") or facts.get("weight_class")
    width_class = facts.get("rendered_width_class") or facts.get("width_class")
    meta_left = f"{entry['license']}  ·  {facts.get('glyph_count', '?')} glyphs"
    meta_right = f"wght {weight}  ·  wdth {width_class}"
    draw.text((margin, height - 138), meta_left, font=mono_micro, fill=accent)
    draw.text((width - margin, height - 138), meta_right, font=mono_micro, fill=fg, anchor="ra")
    draw.text(
        (margin, height - 110),
        "Specimen generated from font metadata. Family name is never inferred.",
        font=mono_micro,
        fill=fg,
    )
    draw.text(
        (width - margin, height - 54),
        "fovica",
        font=system_font(22, mono=True),
        fill=accent,
        anchor="ra",
    )
    return image


def fetch_fonts(sources: dict, rows: dict[str, dict], force: bool = False) -> None:
    ensure_font_tools()
    ttf_dir = FILES / "fonts" / "ttf"
    specimen_dir = FILES / "fonts" / "specimens"
    ttf_dir.mkdir(parents=True, exist_ok=True)
    specimen_dir.mkdir(parents=True, exist_ok=True)
    entries = sources["fonts"]
    total = len(entries)

    for index, entry in enumerate(entries, 1):
        key = entry["key"]
        ttf_path = ttf_dir / f"{key}.ttf"
        source_url = (
            "https://raw.githubusercontent.com/google/fonts/main/"
            + quote(entry["path"], safe="/")
        )
        if force or not ttf_path.exists() or ttf_path.stat().st_size < 1000:
            print(f"[fonts {index:02d}/{total}] download {key}")
            data = http_get(source_url, timeout=180)
            write_bytes(ttf_path, data)
        else:
            print(f"[fonts {index:02d}/{total}] reuse {key}")

        tt = TTFont(ttf_path)
        axes = variation_axes(tt)
        selected = axis_values(axes, entry.get("axes", {}))
        os2 = tt["OS/2"]
        family = font_name(tt, 16) or font_name(tt, 1) or key
        subfamily = font_name(tt, 17) or font_name(tt, 2) or "Regular"
        designer = font_name(tt, 9) or "Google Fonts"
        glyph_count = len(tt.getGlyphOrder())
        font_digest = sha256_bytes(ttf_path.read_bytes())
        rendered_weight = int(selected.get("wght", os2.usWeightClass))
        rendered_width = width_class_from_wdth(selected.get("wdth"))
        if rendered_width is None:
            rendered_width = os2.usWidthClass

        facts = {
            "family": family,
            "subfamily": subfamily,
            "designer": designer,
            "license": entry["license"],
            "glyph_count": glyph_count,
            "weight_class": os2.usWeightClass,
            "width_class": os2.usWidthClass,
            "rendered_weight_class": rendered_weight,
            "rendered_width_class": rendered_width,
            "variable": bool(axes),
            "axes": [
                {
                    "tag": axis.axisTag,
                    "min": axis.minValue,
                    "default": axis.defaultValue,
                    "max": axis.maxValue,
                }
                for axis in axes
            ],
            "selected_axes": selected,
            "source_ttf": rel(ttf_path),
            "font_sha256": font_digest,
            "curated_type_class": entry["type_class"],
        }
        image = render_specimen(
            ttf_path,
            entry,
            index,
            total,
            axes,
            selected,
            facts,
        )
        out_path = specimen_dir / f"{index:02d}_{key}.png"
        out_path.parent.mkdir(parents=True, exist_ok=True)
        image.save(out_path, format="PNG", optimize=True)
        digest = sha256_bytes(out_path.read_bytes())

        notes = (
            f"Google Fonts · {entry['license']} · {entry['type_class']} · "
            f"rendered wght {rendered_weight}, wdth {rendered_width}"
        )
        rows[f"font/{key}"] = {
            "key": f"font/{key}",
            "id": asset_id(digest),
            "path": rel(out_path),
            "kind": "font_specimen",
            "source_url": source_url,
            "creator": designer,
            "license": entry["license"],
            "collected_at": now_iso(),
            "notes": notes,
            "title": family,
            "sha256": digest,
            "facts": facts,
            "demo_tags": entry.get("tags", []),
        }
        tt.close()


def fetch_aic_images(sources: dict, rows: dict[str, dict], force: bool = False) -> None:
    metadata = {item["id"]: item for item in load_json(AIC_METADATA_PATH)}
    out_dir = FILES / "images" / "aic"
    out_dir.mkdir(parents=True, exist_ok=True)
    entries = sources["aic_images"]

    for index, entry in enumerate(entries, 1):
        artwork_id = entry["id"]
        meta = metadata.get(artwork_id)
        if not meta:
            print(f"[images {index:02d}] MISSING metadata for AIC {artwork_id}")
            continue
        if not meta.get("is_public_domain") or not meta.get("image_id"):
            print(f"[images {index:02d}] SKIP AIC {artwork_id}: not public-domain image")
            continue

        out_path = out_dir / f"{artwork_id}.jpg"
        if force or not out_path.exists() or out_path.stat().st_size < 1000:
            print(f"[images {index:02d}] download AIC {artwork_id}: {meta.get('title', '')[:50]}")
            try:
                info = json.loads(
                    http_get(
                        f"https://www.artic.edu/iiif/2/{meta['image_id']}/info.json",
                        timeout=60,
                    )
                )
                # AIC's Cantaloupe refuses upscales. Low-resolution catalogue
                # images must be requested at 100%, never at a fixed 1200px.
                target_width = min(1200, int(info["width"]))
                url = (
                    "https://www.artic.edu/iiif/2/"
                    f"{meta['image_id']}/full/{target_width},/0/default.jpg"
                )
                data = http_get(url, timeout=120)
                write_bytes(out_path, data)
            except Exception as exc:
                print(f"[images {index:02d}] FAILED AIC {artwork_id}: {exc}")
                continue
        else:
            print(f"[images {index:02d}] reuse AIC {artwork_id}")

        with Image.open(out_path) as image:
            stored_width, stored_height = image.size
        digest = sha256_bytes(out_path.read_bytes())
        creator = clean_text(meta.get("artist_title")) or clean_text(
            (meta.get("artist_display") or "").split("\n")[0]
        ) or "Unknown"
        title = clean_text(meta.get("title")) or f"AIC {artwork_id}"
        date = clean_text(meta.get("date_display"))
        medium = clean_text(meta.get("medium_display"))
        notes_parts = ["Art Institute of Chicago", title]
        if date:
            notes_parts.append(date)
        if medium:
            notes_parts.append(medium)
        facts = {
            "source": "Art Institute of Chicago",
            "artwork_id": artwork_id,
            "title": title,
            "artist": creator,
            "artist_display": clean_text(meta.get("artist_display")),
            "date": date,
            "medium": medium,
            "classification": clean_text(meta.get("classification_title")),
            "department": clean_text(meta.get("department_title")),
            "style": clean_text(meta.get("style_title")),
            "terms": meta.get("term_titles") or [],
            "image_id": meta["image_id"],
            "is_public_domain": True,
            "stored_width": stored_width,
            "stored_height": stored_height,
        }
        rows[f"image/aic/{artwork_id}"] = {
            "key": f"image/aic/{artwork_id}",
            "id": asset_id(digest),
            "path": rel(out_path),
            "kind": "image",
            "source_url": f"https://www.artic.edu/artworks/{artwork_id}",
            "creator": creator,
            "license": "Public domain",
            "collected_at": now_iso(),
            "notes": " · ".join(notes_parts),
            "title": title,
            "sha256": digest,
            "facts": facts,
            "demo_tags": entry.get("tags", []),
        }


def fetch_commons_images(sources: dict, rows: dict[str, dict], force: bool = False) -> None:
    metadata = {item["key"]: item for item in load_json(COMMONS_METADATA_PATH)}
    out_dir = FILES / "images" / "commons"
    out_dir.mkdir(parents=True, exist_ok=True)
    entries = sources["commons_images"]

    for index, entry in enumerate(entries, 1):
        key = entry["key"]
        meta = metadata.get(key)
        if not meta:
            print(f"[images {index:02d}] MISSING Wikimedia metadata for {key}")
            continue
        original_width = int(meta.get("width") or 0)
        original_height = int(meta.get("height") or 0)
        is_tiny = max(original_width, original_height) < 600
        suffix = ".png" if meta.get("mime") == "image/png" else ".jpg"
        out_path = out_dir / f"{key}{suffix}"

        if force or not out_path.exists() or out_path.stat().st_size < 1000:
            print(f"[images {index:02d}] download Wikimedia {key}")
            url = meta.get("thumb_url") or meta.get("file_url")
            if url and url.startswith("//"):
                url = "https:" + url
            data = http_get(url, timeout=180)
            if is_tiny and suffix == ".png":
                # The CC0 NES dithering example is 176x200. Keep it pixel-sharp
                # as a 4x nearest-neighbour display copy; the original remains
                # linked from the manifest.
                with Image.open(__import__("io").BytesIO(data)) as image:
                    enlarged = image.convert("RGB").resize(
                        (original_width * 4, original_height * 4),
                        Image.Resampling.NEAREST,
                    )
                    buffer = __import__("io").BytesIO()
                    enlarged.save(buffer, format="PNG", optimize=True)
                    data = buffer.getvalue()
            write_bytes(out_path, data)
        else:
            print(f"[images {index:02d}] reuse Wikimedia {key}")

        with Image.open(out_path) as image:
            stored_width, stored_height = image.size
        digest = sha256_bytes(out_path.read_bytes())
        creator = clean_text(meta.get("artist")) or "Wikimedia Commons contributor"
        title = clean_text(meta.get("title")).removeprefix("File:")
        license_name = clean_text(meta.get("license"))
        description = clean_text(meta.get("description"))
        facts = {
            "source": "Wikimedia Commons",
            "wikimedia_title": meta.get("title"),
            "original_width": original_width,
            "original_height": original_height,
            "stored_width": stored_width,
            "stored_height": stored_height,
            "license": license_name,
            "usage_terms": clean_text(meta.get("usage_terms")),
            "artist": creator,
            "date": clean_text(meta.get("date")),
            "description": description,
            "file_url": meta.get("file_url"),
        }
        rows[f"image/wikimedia/{key}"] = {
            "key": f"image/wikimedia/{key}",
            "id": asset_id(digest),
            "path": rel(out_path),
            "kind": "image",
            "source_url": meta.get("page_url"),
            "creator": creator,
            "license": license_name or "See source",
            "collected_at": now_iso(),
            "notes": f"Wikimedia Commons · {title}. {description[:180]}".strip(),
            "title": title,
            "sha256": digest,
            "facts": facts,
            "demo_tags": entry.get("tags", []),
        }


def pdf_url(identifier: str) -> str:
    return f"https://archive.org/download/{identifier}/{identifier}.pdf"


def fetch_pdfs(sources: dict, rows: dict[str, dict], force: bool = False) -> None:
    ensure_pdf_tools()
    src_dir = FILES / "pdfs" / "src"
    page_dir = FILES / "pdfs" / "pages"
    src_dir.mkdir(parents=True, exist_ok=True)
    page_dir.mkdir(parents=True, exist_ok=True)
    entries = sources["pdfs"]

    counter = 0
    for entry in entries:
        key = entry["key"]
        identifier = entry["identifier"]
        pdf_path = src_dir / f"{key}.pdf"
        if force or not pdf_path.exists() or pdf_path.stat().st_size < 100000:
            print(f"[pdfs] download {key}: {entry['title']}")
            data = http_get(pdf_url(identifier), timeout=600)
            write_bytes(pdf_path, data)
        else:
            print(f"[pdfs] reuse {key}")

        pdf = pdfium.PdfDocument(str(pdf_path))
        page_count = len(pdf)
        for page_number in entry["pages"]:
            counter += 1
            page = pdf[page_number - 1]
            page_width_pt, page_height_pt = page.get_size()
            rendered = page.render(scale=150 / 72).to_pil().convert("RGB")
            out_path = page_dir / f"{key}_p{page_number:03d}.jpg"
            rendered.save(out_path, format="JPEG", quality=90, optimize=True)
            digest = sha256_bytes(out_path.read_bytes())
            stored_width, stored_height = rendered.size
            tags = ["editorial"]
            if page_number in entry.get("didone_pages", []):
                tags.append("didone_editorial")
            facts = {
                "source": "Internet Archive",
                "identifier": identifier,
                "source_pdf": pdf_url(identifier),
                "publication": entry["publication"],
                "title": entry["title"],
                "page_number": page_number,
                "page_count": page_count,
                "page_width_pt": round(page_width_pt, 2),
                "page_height_pt": round(page_height_pt, 2),
                "dpi": 150,
                "stored_width": stored_width,
                "stored_height": stored_height,
                "date": entry.get("date"),
            }
            rows[f"pdf/{key}/p{page_number:03d}"] = {
                "key": f"pdf/{key}/p{page_number:03d}",
                "id": asset_id(digest),
                "path": rel(out_path),
                "kind": "pdf_page",
                "source_url": f"https://archive.org/details/{identifier}",
                "creator": entry["creator"],
                "license": entry["license"],
                "collected_at": now_iso(),
                "notes": (
                    f"PDF page {page_number} of {page_count} · "
                    f"{entry['title']} · {entry['publication']}"
                ),
                "title": f"{entry['publication']} — page {page_number}",
                "sha256": digest,
                "facts": facts,
                "demo_tags": tags,
            }
        pdf.close()
    print(f"[pdfs] rendered {counter} pages")


def find_chromium() -> Path | None:
    roots = []
    if os.environ.get("PLAYWRIGHT_BROWSERS_PATH"):
        roots.append(Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"]))
    if os.environ.get("LOCALAPPDATA"):
        roots.append(Path(os.environ["LOCALAPPDATA"]) / "ms-playwright")
    roots.append(Path.home() / ".cache" / "ms-playwright")
    patterns = [
        "chromium-*/chrome-win*/chrome.exe",
        "chromium-*/chrome-linux/chrome",
        "chromium-*/chrome-mac*/Chromium.app/Contents/MacOS/Chromium",
    ]
    for root in roots:
        if not root.exists():
            continue
        for pattern in patterns:
            matches = sorted(root.glob(pattern))
            if matches:
                return matches[-1]
    return None


def fetch_urls(sources: dict, rows: dict[str, dict], force: bool = False) -> None:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise SystemExit(
            "playwright is required for URL captures: python -m pip install playwright"
        ) from exc

    out_dir = FILES / "urls"
    out_dir.mkdir(parents=True, exist_ok=True)
    entries = sources["urls"]
    collected = 0

    with sync_playwright() as pw:
        launch_args = {"headless": True}
        chromium = find_chromium()
        if chromium:
            launch_args["executable_path"] = str(chromium)
        browser = pw.chromium.launch(**launch_args)
        context = browser.new_context(
            viewport={"width": 1440, "height": 900},
            device_scale_factor=1,
            color_scheme="light",
            locale="en-GB",
        )
        page = context.new_page()

        for index, entry in enumerate(entries, 1):
            key = entry["key"]
            url = f"https://html5up.net/uploads/demos/{entry['slug']}/"
            out_path = out_dir / f"html5up_{key}.jpg"
            print(f"[urls {index:02d}/{len(entries)}] {url}")
            try:
                page.goto(url, wait_until="load", timeout=60000)
                page.wait_for_timeout(2500)
                try:
                    page.wait_for_load_state("networkidle", timeout=12000)
                except Exception:
                    pass
                page.evaluate("window.scrollTo(0, 0)")
                info = page.evaluate(
                    """() => {
                        const h1 = document.querySelector('h1, h2');
                        const body = getComputedStyle(document.body);
                        const style = h1 ? getComputedStyle(h1) : null;
                        const meta = (name) => {
                            const el = document.querySelector(`meta[name="${name}"], meta[property="${name}"]`);
                            return el ? el.getAttribute('content') : '';
                        };
                        return {
                            title: document.title,
                            description: meta('description') || meta('og:description'),
                            canonical: (document.querySelector('link[rel="canonical"]') || {}).href || '',
                            h1: h1 ? h1.innerText.trim().replace(/\\s+/g, ' ').slice(0, 160) : '',
                            h1_font_family: style ? style.fontFamily : '',
                            h1_font_size: style ? style.fontSize : '',
                            h1_font_weight: style ? style.fontWeight : '',
                            h1_letter_spacing: style ? style.letterSpacing : '',
                            body_background: body.backgroundColor,
                            viewport: [window.innerWidth, window.innerHeight],
                        };
                    }"""
                )
                page.screenshot(path=str(out_path), type="jpeg", quality=90, full_page=False)
                digest = sha256_bytes(out_path.read_bytes())
                with Image.open(out_path) as image:
                    stored_width, stored_height = image.size
                facts = {
                    "source": "HTML5 UP",
                    "template": entry["name"],
                    "template_slug": entry["slug"],
                    "title": info.get("title", ""),
                    "meta_description": info.get("description", ""),
                    "canonical": info.get("canonical", ""),
                    "h1": info.get("h1", ""),
                    "h1_font_family": info.get("h1_font_family", ""),
                    "h1_font_size": info.get("h1_font_size", ""),
                    "h1_font_weight": info.get("h1_font_weight", ""),
                    "h1_letter_spacing": info.get("h1_letter_spacing", ""),
                    "body_background": info.get("body_background", ""),
                    "viewport": info.get("viewport", [1440, 900]),
                    "stored_width": stored_width,
                    "stored_height": stored_height,
                    "license_url": "https://html5up.net/license",
                }
                rows[f"url/html5up/{key}"] = {
                    "key": f"url/html5up/{key}",
                    "id": asset_id(digest),
                    "path": rel(out_path),
                    "kind": "website_screenshot",
                    "source_url": url,
                    "creator": "HTML5 UP (AJ)",
                    "license": "Creative Commons Attribution 3.0 (CC BY 3.0)",
                    "collected_at": now_iso(),
                    "notes": f"HTML5 UP template demo: {entry['name']}",
                    "title": entry["name"],
                    "sha256": digest,
                    "facts": facts,
                    "demo_tags": ["website_hero"],
                }
                collected += 1
            except Exception as exc:
                print(f"[urls {index:02d}] FAILED {url}: {exc}")
        browser.close()
    print(f"[urls] captured {collected} pages")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the Fovica Phase 0 corpus")
    parser.add_argument(
        "--stage",
        default="all",
        help="all, or comma-separated: images,fonts,pdfs,urls",
    )
    parser.add_argument("--force", action="store_true", help="re-download and re-render")
    args = parser.parse_args()

    if not SOURCES_PATH.exists():
        raise SystemExit(f"missing source list: {SOURCES_PATH}")
    sources = load_json(SOURCES_PATH)
    rows = load_manifest()
    stages = (
        {"images", "fonts", "pdfs", "urls"}
        if args.stage == "all"
        else {s.strip() for s in args.stage.split(",") if s.strip()}
    )
    unknown = stages - {"images", "fonts", "pdfs", "urls"}
    if unknown:
        raise SystemExit(f"unknown stage(s): {', '.join(sorted(unknown))}")

    if "images" in stages:
        fetch_aic_images(sources, rows, force=args.force)
        fetch_commons_images(sources, rows, force=args.force)
    if "fonts" in stages:
        fetch_fonts(sources, rows, force=args.force)
    if "pdfs" in stages:
        fetch_pdfs(sources, rows, force=args.force)
    if "urls" in stages:
        fetch_urls(sources, rows, force=args.force)

    write_manifest(rows)
    counts: dict[str, int] = {}
    for row in rows.values():
        counts[row["kind"]] = counts.get(row["kind"], 0) + 1
    print("manifest:", MANIFEST_PATH)
    for kind in sorted(counts):
        print(f"  {kind:20} {counts[kind]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
