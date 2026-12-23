"""Grouping and facets derived from corpus metadata.

The corpus carries curated `demo_tags` and per-kind facts. Groups and facets
come from those, never from row order: an asset with no tag for a facet keeps an
empty list, so the field can say the evidence is thin instead of guessing.
"""
from __future__ import annotations

import math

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


# -- Deterministic capture classification (Decision 1 option a) -------------
# URL captures have no curator tags. Their facets and region are derived only
# from measured facts (palette LAB/share, H1 computed style, capture kind), and
# every derived value records the fact that produced it. Values stay inside the
# closed facet dictionary; a measurement that is absent leaves its facet empty.

CAPTURE_REGIONS: list[tuple[str, str]] = [
    ("capture_light", "Light captures"),
    ("capture_mid", "Mid-tone captures"),
    ("capture_dark", "Dark captures"),
    ("capture_warm", "Warm captures"),
    ("capture_cool", "Cool captures"),
    ("capture_rose", "Rose captures"),
]
CAPTURE_REGION_INDEX = {
    region_id: 10 + index for index, (region_id, _name) in enumerate(CAPTURE_REGIONS)
}
CAPTURE_REGION_NAME = dict(CAPTURE_REGIONS)

# Closed hue facet values. Hue families absent from the dictionary (brown is
# a dark orange in LAB) are not invented; the palette only maps to these eight.
_HUE_ORDER = ("red", "orange", "yellow", "green", "blue", "purple", "pink")
_HUE_CHROMA_MIN = 8.0
_HUE_SHARE_MIN = 0.10
_CHROMA_SHARE_MIN = 0.12
_CHROMATIC_FAMILY_MIN = 0.08


def _fact_ordinals(facts: list[dict], name: str) -> dict[int, str]:
    found: dict[int, str] = {}
    for fact in facts:
        if fact.get("name") != name:
            continue
        try:
            ordinal = int(fact.get("ordinal") or 0)
        except (TypeError, ValueError):
            ordinal = 0
        value = fact.get("value")
        if value not in (None, ""):
            found[ordinal] = str(value)
    return found


def _palette_entries(facts: list[dict]) -> list[dict]:
    """Pair palette_lab, palette_share and palette_hex by ordinal."""
    labs = _fact_ordinals(facts, "palette_lab")
    shares = _fact_ordinals(facts, "palette_share")
    hexes = _fact_ordinals(facts, "palette_hex")
    entries: list[dict] = []
    for ordinal in sorted(labs):
        parts = labs[ordinal].split()
        if len(parts) != 3:
            continue
        try:
            lightness, a, b = (float(part) for part in parts)
            share = float(shares.get(ordinal, 0.0))
        except (TypeError, ValueError):
            continue
        entries.append(
            {
                "ordinal": ordinal,
                "L": lightness,
                "a": a,
                "b": b,
                "chroma": math.hypot(a, b),
                "share": max(0.0, share),
                "hex": hexes.get(ordinal),
            }
        )
    total = sum(entry["share"] for entry in entries)
    if total > 0:
        for entry in entries:
            entry["share"] = entry["share"] / total
    elif entries:
        for entry in entries:
            entry["share"] = 1.0 / len(entries)
    return entries


def _hue_family(entry: dict) -> str:
    if entry["chroma"] < _HUE_CHROMA_MIN:
        return "neutral"
    angle = math.degrees(math.atan2(entry["b"], entry["a"])) % 360.0
    if angle < 15.0 or angle >= 345.0:
        return "red"
    if angle < 45.0:
        return "orange"
    if angle < 70.0:
        return "yellow"
    if angle < 165.0:
        return "green"
    if angle < 255.0:
        return "blue"
    if angle < 300.0:
        return "purple"
    if angle < 345.0:
        return "pink"
    return "red"


def _css_px(value) -> float | None:
    if value is None:
        return None
    text = str(value).strip().lower()
    if not text or text == "normal":
        return None
    if text.endswith("px"):
        text = text[:-2]
    try:
        return float(text)
    except ValueError:
        return None


def _num(value) -> float | None:
    if value is None:
        return None
    text = str(value).strip().lower()
    if text.endswith("px"):
        text = text[:-2]
    try:
        return float(text)
    except ValueError:
        return None


def derive_capture(facts: list[dict], capture: dict | None = None) -> dict:
    """Derive facets and a region for one URL capture from measured facts.

    Returns `{facets, region, region_name, region_index, basis, provenance}`.
    `provenance` holds fact rows with source `derived:<basis>`; `basis` is a
    short audit-friendly map of the measured signals used.
    """
    facets: dict[str, list[str]] = {name: [] for name in FACET_NAMES}
    provenance: list[dict] = []
    basis: dict[str, str] = {}
    capture = capture or {}

    def add_facet(facet: str, value: str, basis_key: str) -> None:
        if value in facets[facet]:
            return
        facets[facet].append(value)
        provenance.append(
            {
                "name": "derived_facet",
                "value": f"{facet}={value}",
                "source": f"derived:{basis_key}",
                "unit": None,
                "confidence": 1.0,
                "version": 1,
                "ordinal": len(provenance),
            }
        )

    # Surface facts: a viewport capture is a website, captured above the fold.
    add_facet("format", "website", "kind")
    add_facet("composition", "hero", "capture.viewport")
    basis["format"] = "asset kind is website_screenshot"
    basis["composition"] = "above-the-fold viewport capture"

    entries = _palette_entries(facts)
    if entries:
        hue_shares: dict[str, float] = {}
        for entry in entries:
            family = _hue_family(entry)
            hue_shares[family] = hue_shares.get(family, 0.0) + entry["share"]
        weighted_l = sum(entry["L"] * entry["share"] for entry in entries)
        mean_chroma = sum(entry["chroma"] * entry["share"] for entry in entries)
        chroma_share = sum(
            entry["share"] for entry in entries if entry["chroma"] >= _HUE_CHROMA_MIN
        )
        chromatic = [
            (family, share)
            for family, share in hue_shares.items()
            if family != "neutral" and share >= _CHROMATIC_FAMILY_MIN
        ]

        # Hue: up to three families carrying real share; otherwise the top one.
        ranked_hues = sorted(hue_shares.items(), key=lambda item: (-item[1], item[0]))
        chosen_hues = [
            family for family, share in ranked_hues if share >= _HUE_SHARE_MIN
        ][:3]
        if not chosen_hues:
            chosen_hues = [ranked_hues[0][0]]
        for family in chosen_hues:
            add_facet("hue", family, "palette_lab")
        basis["hue"] = ", ".join(
            f"{family} {hue_shares.get(family, 0.0):.2f}" for family in chosen_hues
        )

        # Colour treatment: palette structure, then saturation and value range.
        treatments: list[tuple[str, str]] = []
        if chroma_share < _CHROMA_SHARE_MIN:
            treatments.append(("monochrome", "palette chroma < 8"))
        elif len(chromatic) == 1:
            treatments.append(("monochrome", "one chromatic hue family"))
        elif len(chromatic) == 2:
            treatments.append(("duotone", "two chromatic hue families"))
        elif 3 <= len(chromatic) <= 4:
            treatments.append(("limited", "three or four chromatic hue families"))
        if mean_chroma >= 45.0:
            treatments.append(("vivid", f"weighted chroma {mean_chroma:.1f}"))
        elif chroma_share >= _CHROMA_SHARE_MIN and mean_chroma <= 18.0:
            treatments.append(("muted", f"weighted chroma {mean_chroma:.1f}"))
        lightness_values = [entry["L"] for entry in entries if entry["share"] > 0]
        lightness_range = (
            max(lightness_values) - min(lightness_values) if lightness_values else 0.0
        )
        if len(treatments) < 2:
            if lightness_range >= 75.0:
                treatments.append(("high_contrast", f"palette L range {lightness_range:.1f}"))
            elif lightness_range <= 20.0 and len(lightness_values) > 1:
                treatments.append(("low_contrast", f"palette L range {lightness_range:.1f}"))
        for value, reason in treatments[:2]:
            add_facet("color_treatment", value, "palette_lab")
            basis[f"color_treatment:{value}"] = reason

        # Region: measured palette temperature / lightness group.
        if chroma_share < 0.15 or not chromatic:
            if weighted_l >= 65.0:
                region_id = "capture_light"
            elif weighted_l >= 35.0:
                region_id = "capture_mid"
            else:
                region_id = "capture_dark"
            region_reason = (
                f"near-neutral palette: chromatic share {chroma_share:.2f}, "
                f"weighted L {weighted_l:.1f}"
            )
        else:
            top_hue, top_share = max(chromatic, key=lambda item: (item[1], item[0]))
            if top_hue in ("red", "orange", "yellow"):
                region_id = "capture_warm"
            elif top_hue in ("green", "blue"):
                region_id = "capture_cool"
            else:
                region_id = "capture_rose"
            region_reason = f"dominant hue {top_hue} ({top_share:.2f})"
    else:
        # No measured palette: keep the row in Library rather than guessing.
        region_id = "library"
        region_reason = "no measured palette facts"
        provenance.append(
            {
                "name": "region_basis",
                "value": f"{region_id}: {region_reason}",
                "source": "derived:palette_lab",
                "unit": None,
                "confidence": 1.0,
                "version": 1,
                "ordinal": len(provenance),
            }
        )
        basis["region"] = region_reason
        return {
            "facets": facets,
            "region": region_id,
            "region_name": "Library",
            "region_index": 0,
            "basis": basis,
            "provenance": provenance,
        }

    # H1 typography: weight and tracking ratios are measured computed styles.
    weight = _num(_fact_ordinals(facts, "h1_font_weight").get(0))
    if weight is not None and weight > 0:
        if weight >= 800:
            add_facet("type_style", "black", "h1_font_weight")
            basis["type_style:black"] = f"h1 weight {weight:g}"
        elif weight >= 600:
            add_facet("type_style", "bold", "h1_font_weight")
            basis["type_style:bold"] = f"h1 weight {weight:g}"
        elif weight <= 300:
            add_facet("type_style", "light", "h1_font_weight")
            basis["type_style:light"] = f"h1 weight {weight:g}"
    tracking = _css_px(_fact_ordinals(facts, "h1_letter_spacing").get(0))
    size = _css_px(_fact_ordinals(facts, "h1_font_size").get(0))
    if tracking is not None and size and size > 0:
        ratio = tracking / size
        if ratio <= -0.02:
            add_facet("type_style", "condensed", "h1_letter_spacing")
            basis["type_style:condensed"] = f"tracking ratio {ratio:.3f}"
        elif ratio >= 0.05:
            add_facet("type_style", "extended", "h1_letter_spacing")
            basis["type_style:extended"] = f"tracking ratio {ratio:.3f}"

    region_name = CAPTURE_REGION_NAME.get(region_id, "Library")
    region_index = CAPTURE_REGION_INDEX.get(region_id, 0)
    provenance.append(
        {
            "name": "region_basis",
            "value": f"{region_id}: {region_reason}",
            "source": "derived:palette_lab",
            "unit": None,
            "confidence": 1.0,
            "version": 1,
            "ordinal": len(provenance),
        }
    )
    basis["region"] = region_reason
    return {
        "facets": facets,
        "region": region_id,
        "region_name": region_name,
        "region_index": region_index,
        "basis": basis,
        "provenance": provenance,
    }
