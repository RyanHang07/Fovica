"""Grouping and facets derived from corpus metadata.

The corpus carries curated `demo_tags` and per-kind facts. Groups and facets
come from those, never from row order: an asset with no tag for a facet keeps an
empty list, so the field can say the evidence is thin instead of guessing.
"""
from __future__ import annotations

FACET_NAMES = (
    "format",
    "composition",
    "type_class",
    "type_style",
    "hue",
    "color_treatment",
    "image_kind",
    "technique",
    "style",
)

REGIONS: list[tuple[str, str]] = [
    ("didone", "Didone editorial"),
    ("heroes", "Website heroes"),
    ("soft", "Soft digital"),
    ("rust", "Rust field"),
    ("copy", "Photocopy grain"),
    ("books", "Quiet books"),
    ("halftone", "Halftone press"),
    ("slab", "Slab & packaging"),
    ("wide", "Wide grotesque"),
    ("dither", "Dither & early screen"),
]

REGION_INDEX = {region_id: index for index, (region_id, _name) in enumerate(REGIONS)}
REGION_NAME = {region_id: name for region_id, name in REGIONS}

# First matching tag wins, so the list is ordered: specific groups first, broad
# media last. A red poster belongs to Rust field, not to Halftone press.
TAG_REGION: list[tuple[str, str]] = [
    ("website_hero", "heroes"),
    ("didone_editorial", "didone"),
    ("editorial", "didone"),
    ("didone", "didone"),
    ("wide", "wide"),
    ("dithering", "dither"),
    ("pixel-art", "dither"),
    ("risograph", "dither"),
    ("halftone", "halftone"),
    ("slab", "slab"),
    ("display", "slab"),
    ("book-cover", "books"),
    ("book-page", "books"),
    ("cover", "books"),
    ("blackletter", "books"),
    ("serif", "books"),
    ("old-style", "books"),
    ("red", "rust"),
    ("yellow", "rust"),
    ("monochrome", "copy"),
    ("photograph", "copy"),
    ("pattern", "halftone"),
    ("textile", "halftone"),
    ("poster", "halftone"),
    ("advertising", "halftone"),
    ("illustration", "halftone"),
    ("art-nouveau", "halftone"),
    ("process", "halftone"),
    ("grotesque", "soft"),
    ("sans", "soft"),
    ("geometric", "soft"),
    ("humanist", "soft"),
    ("script", "soft"),
    ("monospace", "soft"),
]
TAG_PRIORITY = {tag: index for index, (tag, _region) in enumerate(TAG_REGION)}
TAG_REGION_MAP = dict(TAG_REGION)

KIND_REGION = {
    "image": "halftone",
    "font": "soft",
    "pdf": "didone",
    "web": "heroes",
}

TAG_FACETS: dict[str, tuple[str, str]] = {
    "red": ("hue", "red"),
    "orange": ("hue", "orange"),
    "yellow": ("hue", "yellow"),
    "green": ("hue", "green"),
    "black": ("color_treatment", "monochrome"),
    "monochrome": ("color_treatment", "monochrome"),
    "halftone": ("technique", "halftone"),
    "dithering": ("technique", "dithering"),
    "risograph": ("technique", "risograph"),
    "pixel-art": ("technique", "pixel_art"),
    "photograph": ("image_kind", "photograph"),
    "illustration": ("image_kind", "illustration"),
    "art-nouveau": ("style", "art_nouveau"),
    "wide": ("type_style", "extended"),
    "didone": ("type_class", "serif_didone"),
    "didone_editorial": ("type_class", "serif_didone"),
    "grotesque": ("type_class", "sans_grotesque"),
    "geometric": ("type_class", "sans_geometric"),
    "humanist": ("type_class", "sans_humanist"),
    "slab": ("type_class", "serif_slab"),
    "old-style": ("type_class", "serif_old_style"),
    "script": ("type_class", "script"),
    "blackletter": ("type_class", "blackletter"),
    "monospace": ("type_class", "monospace"),
    "display": ("type_class", "display"),
    "poster": ("format", "poster"),
    "book-cover": ("format", "book_cover"),
    "cover": ("format", "book_cover"),
}


def region_for(kind: str, tags: list[str]) -> tuple[str, str]:
    """Return (region id, region name) for one manifest row."""
    matches = [tag for tag in tags if tag in TAG_PRIORITY]
    if matches:
        best = min(matches, key=TAG_PRIORITY.__getitem__)
        region_id = TAG_REGION_MAP[best]
    else:
        region_id = KIND_REGION.get(kind, "halftone")
    return region_id, REGION_NAME[region_id]


def facets_for(entry: dict) -> dict[str, list[str]]:
    """Facets for one manifest row, from its tags and its own facts."""
    kind = entry.get("kind", "image")
    tags = [str(tag) for tag in (entry.get("demo_tags") or [])]
    facts = entry.get("facts") or {}
    facets: dict[str, list[str]] = {name: [] for name in FACET_NAMES}

    def add(facet: str, value: str | None) -> None:
        if value and value not in facets[facet]:
            facets[facet].append(value)

    if kind == "image":
        add("format", "poster" if "poster" in tags else "book_cover" if {"book-cover", "cover"} & set(tags) else "other")
    elif kind == "font_specimen":
        add("format", "type_specimen")
    elif kind == "pdf_page":
        add("format", "editorial_page")
    elif kind == "website_screenshot":
        add("format", "website")
        add("composition", "hero")

    for tag in tags:
        facet_value = TAG_FACETS.get(tag)
        if facet_value:
            add(facet_value[0], facet_value[1])

    if kind == "font_specimen":
        # The font file itself is the evidence: the curated class is read from
        # the specimen, and width comes from the rendered instance.
        add("type_class", facts.get("curated_type_class"))
        width_class = facts.get("rendered_width_class") or facts.get("width_class")
        try:
            width = int(width_class)
        except (TypeError, ValueError):
            width = 0
        if width >= 7:
            add("type_style", "extended")
        elif 0 < width <= 3:
            add("type_style", "condensed")

    return facets


def region_counts(entries: list[dict]) -> dict[str, int]:
    counts = {region_id: 0 for region_id, _name in REGIONS}
    for entry in entries:
        kind = {"image": "image", "font_specimen": "font", "pdf_page": "pdf", "website_screenshot": "web"}.get(
            entry.get("kind", "image"), "image"
        )
        region_id, _name = region_for(kind, entry.get("demo_tags") or [])
        counts[region_id] += 1
    return counts
