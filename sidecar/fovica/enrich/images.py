"""Batch images: 768px JPEG q80, EXIF stripped, index burned into the corner.

The index is the guard against an asset/description swap in the model context.
Bytes are returned, never a path: MCP ImageContent has no URI.
"""
from __future__ import annotations

import io
import os

from PIL import Image, ImageDraw, ImageFont, ImageOps

LONG_EDGE = 768
QUALITY = 80


def resolve(library_path: str, thumbnail: str | None) -> str | None:
    """Resolve an asset's stored thumbnail to a real file."""
    if not thumbnail:
        return None
    path = thumbnail if os.path.isabs(thumbnail) else os.path.join(library_path, thumbnail)
    path = os.path.normpath(path)
    return path if os.path.isfile(path) else None


def _font(size: int):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # older Pillow
        return ImageFont.load_default()


def encode_indexed(path: str, index: int, long_edge: int = LONG_EDGE, quality: int = QUALITY) -> bytes:
    """Encode one reference with a 1-based corner index."""
    with Image.open(path) as opened:
        image = ImageOps.exif_transpose(opened).convert("RGB")

    image.thumbnail((long_edge, long_edge), Image.Resampling.LANCZOS)
    # Saving a fresh RGB image drops EXIF, ICC and any path metadata.
    canvas = Image.new("RGB", image.size, (255, 255, 255))
    canvas.paste(image, (0, 0))

    draw = ImageDraw.Draw(canvas)
    size = max(16, long_edge // 18)
    font = _font(size)
    label = str(index)
    margin = max(8, size // 3)
    try:
        left, top, right, bottom = draw.textbbox((0, 0), label, font=font)
        text_w, text_h = right - left, bottom - top
    except Exception:  # pragma: no cover - defensive for bitmap fonts
        text_w, text_h = size, size
    pad = max(4, size // 4)
    box = (margin, margin, margin + text_w + pad * 2, margin + text_h + pad * 2)
    draw.rounded_rectangle(box, radius=max(2, size // 6), fill=(12, 12, 12))
    draw.text(
        (margin + pad - left, margin + pad - top),
        label,
        fill=(255, 255, 255),
        font=font,
    )

    buffer = io.BytesIO()
    canvas.save(buffer, "JPEG", quality=quality, optimize=True)
    return buffer.getvalue()
