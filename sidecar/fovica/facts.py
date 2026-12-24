"""Deterministic fact builders.

A fact is something an extractor measured: a font's family from its name table,
a page's pixel size from its raster, a palette share from the pixels. Nothing
here infers a value. When an extractor has no measurement, the fact is omitted
rather than guessed — that is the "zero inferred families" rule.

Facts are written as one row per measurement. Multi-value facts (palette
entries, variable-font axes) share a name and use `ordinal` to keep their
order, so a palette can be rebuilt exactly from the table.
"""
from __future__ import annotations

import json
import os

from .colors import to_facts

# Metadata that describes a curator's judgement rather than a measurement.
# These stay in facets/hypotheses and never enter the fact table.
SUBJECTIVE_KEYS = {
    "style",
    "terms",
    "classification",
    "template",
    "template_slug",
    "curated_type_class",
}


def _text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        text = f"{value:.6f}".rstrip("0").rstrip(".")
        return text or "0"
    if isinstance(value, (list, dict)):
        return json.dumps(value, sort_keys=True, separators=(",", ":"))
    return str(value).strip()


# Per-kind completeness: which measured fields make a record useful for its
# kind. Missing fields are reported as completeness gaps, never as a failed
# capture or a reason to retire a row.
COMPLETENESS_FIELDS: dict[str, tuple[str, ...]] = {
    "website_screenshot": (
        "title",
        "canonical",
        "meta_description",
        "h1",
        "h1_font_family",
        "viewport_width",
        "screenshot_frames",
    ),
    "web": ("title", "source_url", "license"),
    "font": ("family", "weight_class", "width_class", "license"),
    "font_specimen": ("family", "weight_class", "width_class", "license"),
    "image": ("width", "height", "mime", "palette_size"),
    "pdf_page": ("page_number", "page_count", "text_chars"),
}


def completeness(kind: str, present) -> dict:
    """Summarise which of a kind's measured fields are present."""
    fields = list(COMPLETENESS_FIELDS.get(kind, ()))
    if isinstance(present, dict):
        have = {name for name, ok in present.items() if ok}
    else:
        have = {str(name) for name in present}
    present_fields = [field for field in fields if field in have]
    missing = [field for field in fields if field not in have]
    total = len(fields)
    return {
        "kind": kind,
        "fields": fields,
        "present": len(present_fields),
        "total": total,
        "ratio": round(len(present_fields) / total, 3) if total else 1.0,
        "present_fields": present_fields,
        "missing": missing,
    }


def completeness_summary(record: dict | None) -> str:
    if not record or not record.get("total"):
        return ""
    missing = record.get("missing") or []
    base = f"{record.get('present')}/{record.get('total')} fields"
    return base if not missing else f"{base} (missing: {', '.join(missing)})"


def quality_summary(quality: dict | None) -> str:
    if not quality:
        return ""
    if quality.get("state") == "ok":
        return "ok"
    reason = quality.get("reason") or "suspect"
    detail = quality.get("detail")
    return f"suspect: {reason}" + (f" · {detail}" if detail else "")


class FactSet:
    """Collect facts in one asset, deduped by (name, ordinal)."""

    def __init__(self) -> None:
        self._rows: dict[tuple[str, int], dict] = {}

    def add(
        self,
        name: str,
        value,
        *,
        source: str,
        unit: str | None = None,
        confidence: float = 1.0,
        version: int = 1,
        ordinal: int = 0,
    ) -> "FactSet":
        if not name:
            return self
        text = _text(value)
        if not text:
            return self
        key = (name, ordinal)
        if key in self._rows:
            return self
        self._rows[key] = {
            "name": name,
            "value": text,
            "unit": unit,
            "source": source,
            "confidence": confidence,
            "version": version,
            "ordinal": ordinal,
        }
        return self

    def extend(self, facts: list[dict]) -> "FactSet":
        for fact in facts:
            self.add(
                fact["name"],
                fact["value"],
                source=fact.get("source") or "unknown",
                unit=fact.get("unit"),
                confidence=float(fact.get("confidence", 1.0)),
                version=int(fact.get("version", 1)),
                ordinal=int(fact.get("ordinal", 0)),
            )
        return self

    def as_list(self) -> list[dict]:
        return [self._rows[key] for key in sorted(self._rows, key=lambda k: (k[1], k[0]))]


def image_facts(meta: dict) -> list[dict]:
    """Raster facts measured by Pillow: size, mime, palette, perceptual hash."""
    fs = FactSet()
    source = "pillow"
    width, height = meta.get("width"), meta.get("height")
    fs.add("width", width, unit="px", source=source)
    fs.add("height", height, unit="px", source=source)
    if isinstance(width, int) and isinstance(height, int) and height:
        fs.add("aspect", round(width / height, 4), unit="ratio", source=source)
    fs.add("mime", meta.get("mime"), source=source)
    fs.add("dominant_color", meta.get("dominant_color"), unit="hex", source=source)
    fs.add("dhash", meta.get("dhash"), unit="64-bit", source=source)
    fs.add("file_sha256", meta.get("sha256"), source=source)

    palette = meta.get("palette") or []
    fs.add("palette_size", len(palette), unit="colors", source=source)
    for index, colour in enumerate(palette):
        fs.add("palette_hex", colour.get("hex"), unit="hex", source=source, ordinal=index)
        fs.add(
            "palette_share",
            colour.get("share"),
            unit="fraction",
            source=source,
            ordinal=index,
        )
        lab = colour.get("lab")
        if lab and len(lab) == 3:
            fs.add(
                "palette_lab",
                f"{lab[0]:.2f} {lab[1]:.2f} {lab[2]:.2f}",
                unit="Lab",
                source=source,
                ordinal=index,
            )
    if meta.get("colors"):
        for name, value, unit, ordinal in to_facts(meta["colors"]):
            fs.add(name, value, unit=unit, source=source, ordinal=ordinal)
    return fs.as_list()


def font_facts(meta: dict) -> list[dict]:
    """Font facts measured by fontTools. No family name means no family fact."""
    fs = FactSet()
    source = "fontTools"
    if meta.get("family"):
        fs.add("family", meta["family"], source=source)
    fs.add("subfamily", meta.get("subfamily"), source=source)
    fs.add("weight_class", meta.get("weight_class"), source=source)
    fs.add("width_class", meta.get("width_class"), source=source)
    fs.add("italic", meta.get("italic"), source=source)
    fs.add("glyph_count", meta.get("glyph_count"), unit="glyphs", source=source)
    fs.add("units_per_em", meta.get("units_per_em"), source=source)
    fs.add("ascender", meta.get("ascender"), source=source)
    fs.add("descender", meta.get("descender"), source=source)
    fs.add("line_gap", meta.get("line_gap"), source=source)
    fs.add("format", meta.get("format"), source=source)
    fs.add("is_variable", meta.get("is_variable"), source=source)
    fs.add("fs_type", meta.get("fs_type"), source=source)
    fs.add("license", meta.get("license"), source=source)
    fs.add("license_url", meta.get("license_url"), source=source)
    fs.add("designer", meta.get("designer"), source=source)
    fs.add("file_sha256", meta.get("sha256"), source=source)
    for index, axis in enumerate(meta.get("axes") or []):
        tag = axis.get("tag")
        if not tag:
            continue
        fs.add(
            "axis",
            f"{tag}:{axis.get('min')}..{axis.get('max')}@{axis.get('default')}",
            source=source,
            ordinal=index,
        )
    return fs.as_list()


def pdf_page_facts(page: dict, document: dict | None = None) -> list[dict]:
    """Per-page PDF facts measured by pypdfium2."""
    document = document or {}
    fs = FactSet()
    source = "pypdfium2"
    fs.add("page_number", (page.get("pageIndex") or 0) + 1, source=source)
    fs.add("page_count", page.get("pageCount"), source=source)
    fs.add("width_px", page.get("width"), unit="px", source=source)
    fs.add("height_px", page.get("height"), unit="px", source=source)
    fs.add("dpi", page.get("dpi"), unit="dpi", source=source)
    text = page.get("text") or ""
    fs.add("text_chars", len(text), unit="chars", source=source)
    fs.add("text_words", len(text.split()), unit="words", source=source)
    fs.add("has_text", bool(text.strip()), source=source)
    fs.add("title", document.get("title"), source=source)
    fs.add("author", document.get("author"), source=source)
    fs.add("file_sha256", page.get("sha256"), source=source)
    return fs.as_list()


def url_facts(meta: dict) -> list[dict]:
    """URL facts captured by Playwright: title, meta, DOM styles, screenshots."""
    fs = FactSet()
    source = "playwright"
    dom = meta.get("dom") or {}
    shots = meta.get("screenshots") or {}
    fs.add("title", meta.get("title"), source=source)
    fs.add("source_url", meta.get("sourceUrl"), source=source)
    fs.add("meta_description", dom.get("meta_description"), source=source)
    fs.add("canonical", dom.get("canonical"), source=source)
    fs.add("body_background", dom.get("body_background"), unit="css", source=source)
    fs.add("h1", dom.get("h1"), source=source)
    fs.add("h1_font_family", dom.get("h1_font_family"), source=source)
    fs.add("h1_font_size", dom.get("h1_font_size"), unit="css", source=source)
    fs.add("h1_font_weight", dom.get("h1_font_weight"), source=source)
    fs.add("h1_letter_spacing", dom.get("h1_letter_spacing"), unit="css", source=source)
    fs.add("viewport_width", meta.get("width"), unit="px", source=source)
    fs.add("viewport_height", meta.get("height"), unit="px", source=source)
    fs.add("screenshot_height", shots.get("pages_height"), unit="px", source=source)
    fs.add("screenshot_frames", 2, unit="frames", source=source)
    fs.add("file_sha256", meta.get("sha256"), source=source)
    fs.add("http_status", meta.get("http_status"), source=source)
    quality = meta.get("quality")
    if quality:
        fs.add("capture_quality", quality_summary(quality), source=source)
    completeness_record = meta.get("completeness")
    if completeness_record:
        fs.add(
            "capture_completeness",
            completeness_summary(completeness_record),
            source=source,
        )
    return fs.as_list()


def manifest_facts(entry: dict) -> list[dict]:
    """Facts already curated in the corpus manifest. Measurements only.

    Subjective labels (style, classification, the curated type class) are left
    to facets; they are hypotheses, not extractor output.
    """
    fs = FactSet()
    source = "manifest"
    facts = entry.get("facts") or {}
    for key, value in facts.items():
        if key in SUBJECTIVE_KEYS:
            continue
        if isinstance(value, (list, dict)):
            continue
        fs.add(key, value, source=source)
    for index, axis in enumerate(facts.get("axes") or []):
        if isinstance(axis, dict) and axis.get("tag"):
            fs.add(
                "axis",
                f"{axis['tag']}:{axis.get('min')}..{axis.get('max')}@{axis.get('default')}",
                source=source,
                ordinal=index,
            )
    fs.add("title", entry.get("title"), source=source)
    fs.add("creator", entry.get("creator"), source=source)
    fs.add("license", entry.get("license"), source=source)
    fs.add("source_url", entry.get("source_url"), source=source)
    return fs.as_list()


def combine_facts(*groups: list[dict]) -> list[dict]:
    """Merge fact groups, first writer per (name, ordinal) wins."""
    seen: set[tuple[str, int]] = set()
    rows: list[dict] = []
    for group in groups:
        for fact in group:
            key = (fact["name"], int(fact.get("ordinal", 0)))
            if key in seen:
                continue
            seen.add(key)
            rows.append(fact)
    return sorted(rows, key=lambda fact: (int(fact.get("ordinal", 0)), fact["name"]))


def seeded_facts(
    entry: dict, repo_root: str, preview: dict | None = None
) -> list[dict]:
    """Facts for a corpus row, measured from the real file where possible.

    A font's family/weight/width come from the TTF, not from the manifest copy.
    Rasters get a fresh LAB palette and dHash. The manifest supplies the rest
    (page count, publication, curated licence) and never overwrites a value an
    extractor already measured.
    """
    kind = entry.get("kind")
    groups: list[dict] = []

    if kind == "font_specimen":
        source_ttf = (entry.get("facts") or {}).get("source_ttf")
        if source_ttf:
            path = (
                source_ttf
                if os.path.isabs(source_ttf)
                else os.path.normpath(os.path.join(repo_root, source_ttf))
            )
            if os.path.exists(path):
                try:
                    from .ingest.font import read_font

                    groups.append(font_facts(read_font(path)))
                except Exception:
                    pass

    if preview:
        groups.append(image_facts(preview))
    elif kind in ("image", "pdf_page", "website_screenshot"):
        rel = entry.get("path")
        if rel:
            path = (
                rel
                if os.path.isabs(rel)
                else os.path.normpath(os.path.join(repo_root, rel))
            )
            if os.path.exists(path):
                try:
                    from .ingest.image import raster_facts

                    groups.append(image_facts(raster_facts(path)))
                except Exception:
                    pass

    groups.append(manifest_facts(entry))
    return combine_facts(*groups)

