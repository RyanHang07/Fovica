"""Font ingest pipeline (fontTools)."""
import os
from PIL import Image, ImageDraw, ImageFont

from fontTools.ttLib import TTFont

from .common import sha256_file, new_asset_id, ensure_dir, copy_to_library


def read_font(path: str) -> dict:
    """Measure a font file. No copy, no thumbnail.

    `family` is only the name-table value. If the font has no usable family
    name it stays `None`; the display `label` falls back to the filename, but
    the fact builder never turns that fallback into a family fact.
    """
    ext = os.path.splitext(path)[1].lower().lstrip(".")
    if ext not in {"ttf", "otf", "woff", "woff2"}:
        raise ValueError(f"unsupported font extension: {ext}")

    sha = sha256_file(path)
    font = TTFont(path)

    name_table = font["name"]

    def name_str(nid):
        try:
            return name_table.getDebugName(nid)
        except Exception:
            return None

    family = name_str(16) or name_str(1)
    subfamily = name_str(17) or name_str(2)
    designer = name_str(9)
    license_text = name_str(13)
    license_url = name_str(14)

    os2 = font.get("OS/2")
    weight = getattr(os2, "usWeightClass", None) if os2 else None
    width_class = getattr(os2, "usWidthClass", None) if os2 else None
    fs_type = getattr(os2, "fsType", None) if os2 else None

    head = font.get("head")
    units_per_em = getattr(head, "unitsPerEm", None) if head else None
    italic = bool(getattr(head, "macStyle", 0) & 2) if head is not None else False

    hhea = font.get("hhea")
    ascender = getattr(hhea, "ascender", None) if hhea else None
    descender = getattr(hhea, "descender", None) if hhea else None
    line_gap = getattr(hhea, "lineGap", None) if hhea else None

    maxp = font.get("maxp")
    glyph_count = getattr(maxp, "numGlyphs", None) if maxp else None

    is_variable = "fvar" in font
    axes = []
    if is_variable:
        for axis in font["fvar"].axes:
            axes.append(
                {
                    "tag": axis.axisTag,
                    "min": axis.minValue,
                    "default": axis.defaultValue,
                    "max": axis.maxValue,
                }
            )

    fmt = "CFF" if "CFF " in font or "CFF2" in font else "TrueType"

    return {
        "sha256": sha,
        "label": family or os.path.splitext(os.path.basename(path))[0],
        "family": family,
        "subfamily": subfamily,
        "designer": designer,
        "license": license_text,
        "license_url": license_url,
        "weight_class": weight,
        "width_class": width_class,
        "italic": italic,
        "glyph_count": glyph_count,
        "units_per_em": units_per_em,
        "ascender": ascender,
        "descender": descender,
        "line_gap": line_gap,
        "format": fmt,
        "is_variable": is_variable,
        "axes": axes,
        "fs_type": fs_type,
    }


def ingest_font(path: str, library: str) -> dict:
    meta = read_font(path)
    sha = meta["sha256"]
    family = meta["family"] or meta["label"]
    ext = os.path.splitext(path)[1].lower().lstrip(".")

    rel = copy_to_library(path, library, sha, ext)

    # specimen thumbnail
    thumb_dir = os.path.join(library, "thumbs", sha[:2])
    ensure_dir(thumb_dir)
    thumb_rel = os.path.join("thumbs", sha[:2], f"{sha}_512.webp")
    thumb_abs = os.path.join(library, thumb_rel)
    if not os.path.exists(thumb_abs):
        try:
            im = Image.new("RGB", (512, 256), (247, 245, 240))
            draw = ImageDraw.Draw(im)
            pil_font = ImageFont.truetype(path, 48)
            draw.text((16, 16), "Aa Bb Cc 0123", font=pil_font, fill=(26, 24, 20))
            draw.text((16, 80), family, font=pil_font, fill=(31, 58, 95))
            im.save(thumb_abs, "WEBP", quality=82)
        except Exception:
            # degrade: blank thumbnail
            Image.new("RGB", (512, 256), (247, 245, 240)).save(thumb_abs, "WEBP", quality=82)

    meta.update(
        {
            "id": new_asset_id(),
            "kind": "font",
            "width": None,
            "height": None,
            "thumbnail": thumb_rel,
            "original_rel": rel,
            "seed": int(sha[:8], 16),
            "summary": f"{family}, weight {meta['weight_class']}, {meta['glyph_count']} glyphs, {meta['format']}",
        }
    )
    return meta
