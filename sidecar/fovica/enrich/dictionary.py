"""The closed facet vocabulary, read from the root schema copy.

The runtime engine already reads `schema/facet-dictionary.json`; enrichment
reads the same file so the two can never disagree about a version or a value.
"""
from __future__ import annotations

import json
import os

SCHEMA_VERSION = "2.0"
PROMPT_VERSION = "fovica-label-v2"
ANALYZER = "fovica-mcp"

CARDINALITY_LIMITS = {"one": 1, "up_to_two": 2, "up_to_three": 3}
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
ABSTAIN_REASONS = (
    "unreadable",
    "blank_page",
    "text_only",
    "ambiguous",
    "unsupported",
)


def default_path() -> str:
    """The repository's root dictionary, falling back to older layouts."""
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = [
        os.path.normpath(os.path.join(here, "..", "..", "..", "schema", "facet-dictionary.json")),
        os.path.normpath(os.path.join(os.getcwd(), "..", "schema", "facet-dictionary.json")),
        os.path.normpath(os.path.join(here, "..", "..", "schema", "facet-dictionary.json")),
    ]
    for candidate in candidates:
        if os.path.exists(candidate):
            return candidate
    raise FileNotFoundError("facet-dictionary.json not found")


class Dictionary:
    """Typed view of one dictionary file."""

    def __init__(self, payload: dict, path: str | None = None):
        version = payload.get("version")
        if not isinstance(version, str) or not version:
            raise ValueError("facet dictionary has no version")
        facets = payload.get("facets")
        if not isinstance(facets, dict):
            raise ValueError("facet dictionary has no facets")
        self.payload = payload
        self.path = path
        self.version = version
        self.facets = facets

    def limit(self, facet: str) -> int:
        definition = self.facets.get(facet) or {}
        return CARDINALITY_LIMITS.get(definition.get("cardinality", ""), 1)

    def values(self, facet: str) -> set[str]:
        definition = self.facets.get(facet) or {}
        return set((definition.get("values") or {}).keys())

    def label(self, facet: str, value: str) -> str:
        definition = self.facets.get(facet) or {}
        claim = (definition.get("values") or {}).get(value) or {}
        return claim.get("label") or value

    def vocabulary_block(self) -> str:
        """Compact text block for the agent prompt."""
        lines: list[str] = []
        for facet in FACET_NAMES:
            definition = self.facets.get(facet) or {}
            values = sorted((definition.get("values") or {}).keys())
            lines.append(
                f"{facet} ({definition.get('cardinality', 'one')}): {', '.join(values)}"
            )
        return "\n".join(lines)


def load_dictionary(path: str | None = None) -> Dictionary:
    target = path or default_path()
    with open(target, encoding="utf-8") as handle:
        return Dictionary(json.load(handle), target)
