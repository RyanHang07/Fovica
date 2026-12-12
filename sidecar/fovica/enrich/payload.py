"""Payload gates: structural, vocabulary, then the fact-conflict check.

Structural validation mirrors `schema/enrichment.schema.json` without adding a
jsonschema dependency. A structural pass is not a vocabulary pass.
"""
from __future__ import annotations

from .dictionary import ABSTAIN_REASONS, FACET_NAMES, SCHEMA_VERSION, Dictionary

TOP_KEYS = {
    "schema_version",
    "facet_dict_version",
    "asset_id",
    "abstain",
    "abstain_reasons",
    "summary",
    "facets",
    "uncertain",
    "notes",
}
REQUIRED_TOP = TOP_KEYS - {"notes"}
CLAIM_KEYS = {"value", "confidence", "evidence"}


def _number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def validate_payload(
    payload: dict,
    dictionary: Dictionary,
    expected_asset_id: str | None = None,
) -> list[str]:
    """Return every gate failure for one asset payload.

    The caller rejects that asset only; a sibling payload in the same batch is
    unaffected. Errors are prefixed with the gate that owns them.
    """
    if not isinstance(payload, dict):
        return ["structural: payload must be an object"]

    errors: list[str] = []
    extra = set(payload) - TOP_KEYS
    if extra:
        errors.append(f"structural: unknown keys {sorted(extra)}")
    missing = REQUIRED_TOP - set(payload)
    if missing:
        errors.append(f"structural: missing keys {sorted(missing)}")

    if payload.get("schema_version") != SCHEMA_VERSION:
        errors.append(f"structural: schema_version must be {SCHEMA_VERSION}")
    if payload.get("facet_dict_version") != dictionary.version:
        errors.append(
            f"structural: facet_dict_version must be {dictionary.version}"
        )
    asset_id = payload.get("asset_id")
    if not isinstance(asset_id, str) or not asset_id.startswith("ast_"):
        errors.append("structural: asset_id is not an ast_ id")
    elif expected_asset_id and asset_id != expected_asset_id:
        errors.append("structural: asset_id does not match the leased job")

    if not isinstance(payload.get("abstain"), bool):
        errors.append("structural: abstain must be a boolean")

    reasons = payload.get("abstain_reasons")
    if not isinstance(reasons, list):
        errors.append("structural: abstain_reasons must be an array")
    else:
        if len(reasons) > 5:
            errors.append("structural: abstain_reasons allows at most 5")
        if len(set(map(str, reasons))) != len(reasons):
            errors.append("structural: abstain_reasons must be unique")
        for reason in reasons:
            if reason not in ABSTAIN_REASONS:
                errors.append(f"vocabulary: unknown abstain reason {reason!r}")

    summary = payload.get("summary")
    if not isinstance(summary, str) or not (1 <= len(summary) <= 240):
        errors.append("structural: summary must be 1-240 characters")

    uncertain = payload.get("uncertain")
    if not isinstance(uncertain, list):
        errors.append("structural: uncertain must be an array")
        uncertain = []
    else:
        if len(set(map(str, uncertain))) != len(uncertain):
            errors.append("structural: uncertain must be unique")
        for facet in uncertain:
            if facet not in FACET_NAMES:
                errors.append(f"structural: unknown uncertain facet {facet!r}")

    if "notes" in payload and not isinstance(payload["notes"], str):
        errors.append("structural: notes must be a string")
    elif isinstance(payload.get("notes"), str) and len(payload["notes"]) > 1000:
        errors.append("structural: notes allows at most 1000 characters")

    facets = payload.get("facets")
    if not isinstance(facets, dict):
        errors.append("structural: facets must be an object")
        return errors

    unknown_facets = set(facets) - set(FACET_NAMES)
    if unknown_facets:
        errors.append(f"structural: unknown facets {sorted(unknown_facets)}")
    missing_facets = set(FACET_NAMES) - set(facets)
    if missing_facets:
        errors.append(f"structural: missing facets {sorted(missing_facets)}")

    for facet in FACET_NAMES:
        claims = facets.get(facet)
        if claims is None:
            continue
        if not isinstance(claims, list):
            errors.append(f"structural: {facet} must be an array")
            continue
        if len(claims) > dictionary.limit(facet):
            errors.append(
                f"structural: {facet} allows {dictionary.limit(facet)} value(s)"
            )
        seen: set[str] = set()
        for index, claim in enumerate(claims):
            where = f"{facet}[{index}]"
            if not isinstance(claim, dict):
                errors.append(f"structural: {where} must be an object")
                continue
            if set(claim) != CLAIM_KEYS:
                errors.append(f"structural: {where} must have value/confidence/evidence")
                continue
            value = claim.get("value")
            confidence = claim.get("confidence")
            evidence = claim.get("evidence")
            if not isinstance(value, str) or not (1 <= len(value) <= 40):
                errors.append(f"structural: {where}.value must be 1-40 characters")
            elif value in seen:
                errors.append(f"structural: {where}.value is duplicated")
            else:
                seen.add(value)
            if not _number(confidence) or not (0.0 <= float(confidence) <= 1.0):
                errors.append(f"structural: {where}.confidence must be 0..1")
            if not isinstance(evidence, str) or not (3 <= len(evidence) <= 140):
                errors.append(
                    f"structural: {where}.evidence must be 3-140 characters"
                )
            if isinstance(value, str) and value:
                if value not in dictionary.values(facet):
                    errors.append(
                        f"vocabulary: {value!r} is not a value of {facet}"
                    )
            if (
                _number(confidence)
                and float(confidence) < 0.5
                and facet not in uncertain
            ):
                errors.append(
                    f"vocabulary: {facet} below 0.5 must be listed in uncertain"
                )

    return errors


def gate_of(errors: list[str]) -> str:
    if any(error.startswith("structural:") for error in errors):
        return "structural"
    return "vocabulary"


# -- conflict gate ---------------------------------------------------------
# Only facts that a deterministic extractor measured can beat a hypothesis.
# The OS/2 classes are numbers; the agent speaks words.

_WIDTH_WORDS = {"condensed": range(1, 4), "extended": range(6, 10)}
_WEIGHT_WORDS = {
    "light": (lambda value: value < 350),
    "bold": (lambda value: 550 <= value <= 750),
    "black": (lambda value: value > 750),
}


def _int_value(value: str) -> int | None:
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def fact_conflicts(asset_id: str, facts: list[dict], claims: dict[str, list[dict]]) -> list[dict]:
    """Pairs where a measured fact overrides a type_style hypothesis."""
    width = None
    weight = None
    for fact in facts:
        if fact.get("name") == "width_class":
            width = _int_value(fact.get("value"))
        elif fact.get("name") == "weight_class":
            weight = _int_value(fact.get("value"))

    expected: dict[str, tuple[str, str]] = {}
    if width is not None:
        for word, values in _WIDTH_WORDS.items():
            if width in values:
                expected[word] = ("width_class", str(width))
                break
    if weight is not None:
        for word, matches in _WEIGHT_WORDS.items():
            if matches(weight):
                expected[word] = ("weight_class", str(weight))
                break

    if not expected:
        return []

    conflicts: list[dict] = []
    for claim in claims.get("type_style", []):
        value = claim.get("value")
        if value not in {"condensed", "extended", "light", "bold", "black"}:
            continue
        # A fact about width says nothing about a weight word, and vice versa.
        if value in {"condensed", "extended"}:
            if width is None:
                continue
            fact = expected.get("condensed") or expected.get("extended")
        else:
            if weight is None:
                continue
            fact = expected.get("light") or expected.get("bold") or expected.get("black")
        if fact is None:
            continue
        if value in expected:
            continue
        conflicts.append(
            {
                "asset_id": asset_id,
                "facet": "type_style",
                "fact_name": fact[0],
                "fact_value": fact[1],
                "hypothesis_value": value,
            }
        )
    return conflicts
