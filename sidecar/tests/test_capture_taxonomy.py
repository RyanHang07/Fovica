"""Deterministic capture classification: derived facts, backfill and live regions.

Captures carry measured facts (palette LAB/share, computed H1 style) and no
curator tags. These tests keep the derived facet values inside the closed
dictionary, record provenance for every derived value, make the backfill
idempotent, and keep `region_defs` mirroring live assets only.
"""
from __future__ import annotations

from pathlib import Path

from fovica.db.connection import open_db
from fovica.db.migrations import run_migrations
from fovica.db.repo import AssetRepo
from fovica.enrich.dictionary import load_dictionary
from fovica.seed import backfill_capture_facets, sync_region_defs
from fovica.taxonomy import CAPTURE_REGIONS, FACET_NAMES, derive_capture

SCHEMA = Path(__file__).resolve().parents[1] / "fovica" / "db" / "schema.sql"
DICTIONARY = load_dictionary()
CAPTURE_REGION_IDS = {region_id for region_id, _name in CAPTURE_REGIONS}


def fact(name: str, value, ordinal: int = 0, unit: str | None = None) -> dict:
    return {
        "name": name,
        "value": value,
        "unit": unit,
        "source": "test",
        "confidence": 1.0,
        "version": 1,
        "ordinal": ordinal,
    }


def palette(entries: list[tuple[float, float, float, float, str]]) -> list[dict]:
    facts: list[dict] = []
    for index, (lightness, a, b, share, hex_value) in enumerate(entries):
        facts.append(fact("palette_lab", f"{lightness} {a} {b}", index, "Lab"))
        facts.append(fact("palette_share", share, index, "fraction"))
        facts.append(fact("palette_hex", hex_value, index, "hex"))
    return facts


def assert_closed(facets: dict[str, list[str]]) -> None:
    assert set(facets) == set(FACET_NAMES)
    for name, values in facets.items():
        limit = DICTIONARY.limit(name)
        assert len(values) <= limit
        allowed = DICTIONARY.values(name)
        for value in values:
            assert value in allowed, f"{name}={value} is outside the closed dictionary"


def test_neutral_light_palette_derives_closed_facets_and_light_region():
    facts = palette(
        [
            (95.0, 0.0, 0.0, 0.8, "#f5f5f5"),
            (15.0, 0.0, 0.0, 0.2, "#202020"),
        ]
    ) + [
        fact("h1_font_weight", "450"),
        fact("h1_font_size", "48px", unit="css"),
        fact("h1_letter_spacing", "normal", unit="css"),
    ]

    derived = derive_capture(facts)

    assert_closed(derived["facets"])
    facets = derived["facets"]
    assert facets["format"] == ["website"]
    assert facets["composition"] == ["hero"]
    assert facets["hue"] == ["neutral"]
    assert facets["color_treatment"] == ["monochrome", "high_contrast"]
    assert facets["type_style"] == []
    assert derived["region"] == "capture_light"
    assert derived["region_name"] == "Light captures"
    assert derived["region"] in CAPTURE_REGION_IDS
    assert derived["region_index"] >= 10
    assert "weighted L" in derived["basis"]["region"]
    assert "type_style:bold" not in derived["basis"]

    derived_facts = [f for f in derived["provenance"] if f["name"] == "derived_facet"]
    assert {f["value"] for f in derived_facts} == {
        "format=website",
        "composition=hero",
        "hue=neutral",
        "color_treatment=monochrome",
        "color_treatment=high_contrast",
    }
    assert all(f["source"].startswith("derived:") for f in derived["provenance"])
    basis = [f for f in derived["provenance"] if f["name"] == "region_basis"]
    assert len(basis) == 1
    assert basis[0]["source"] == "derived:palette_lab"
    assert basis[0]["value"].startswith("capture_light:")


def test_warm_red_palette_with_heavy_condensed_h1():
    facts = palette(
        [
            (50.0, 60.0, 8.0, 0.7, "#cc2222"),
            (20.0, 0.0, 0.0, 0.3, "#1a1a1a"),
        ]
    ) + [
        fact("h1_font_weight", "900"),
        fact("h1_font_size", "100px", unit="css"),
        fact("h1_letter_spacing", "-4px", unit="css"),
    ]

    derived = derive_capture(facts)
    assert_closed(derived["facets"])
    facets = derived["facets"]
    assert facets["hue"] == ["red", "neutral"]
    assert facets["color_treatment"] == ["monochrome"]
    assert set(facets["type_style"]) == {"black", "condensed"}
    assert derived["region"] == "capture_warm"
    assert derived["region_name"] == "Warm captures"
    assert "tracking ratio" in derived["basis"]["type_style:condensed"]


def test_light_and_extended_styles_come_from_computed_tracking():
    facts = palette([(80.0, 0.0, 0.0, 0.7, "#e5e5e5"), (30.0, 0.0, 0.0, 0.3, "#303030")]) + [
        fact("h1_font_weight", "300"),
        fact("h1_font_size", "40px", unit="css"),
        fact("h1_letter_spacing", "4px", unit="css"),
    ]

    derived = derive_capture(facts)
    assert_closed(derived["facets"])
    assert derived["facets"]["type_style"] == ["light", "extended"]


def test_neutral_plurality_uses_the_chromatic_family_for_the_region():
    facts = palette(
        [
            (90.0, 0.0, 0.0, 0.6, "#eeeeee"),
            (50.0, -30.0, -30.0, 0.4, "#3060cc"),
        ]
    ) + [fact("h1_font_weight", "700"), fact("h1_font_size", "48px", unit="css")]

    derived = derive_capture(facts)
    assert_closed(derived["facets"])
    # Both colour families are reported, dominant first.
    assert derived["facets"]["hue"] == ["neutral", "blue"]
    # Region follows the chromatic family, never the neutral plurality.
    assert derived["region"] == "capture_cool"
    assert derived["region_name"] == "Cool captures"


def test_missing_palette_falls_back_to_library_without_guessing():
    derived = derive_capture(
        [fact("h1_font_weight", "800"), fact("h1_font_size", "64px", unit="css")]
    )

    assert_closed(derived["facets"])
    assert derived["facets"]["format"] == ["website"]
    assert derived["facets"]["composition"] == ["hero"]
    assert derived["facets"]["hue"] == []
    assert derived["facets"]["type_style"] == []
    assert derived["region"] == "library"
    assert derived["region_name"] == "Library"
    assert derived["region_index"] == 0
    assert [f["name"] for f in derived["provenance"]] == [
        "derived_facet",
        "derived_facet",
        "region_basis",
    ]
    assert derived["provenance"][-1]["source"] == "derived:palette_lab"
    assert derived["provenance"][-1]["value"] == "library: no measured palette facts"


def test_derive_is_deterministic():
    facts = palette([(90.0, 0.0, 0.0, 0.6, "#eeeeee"), (50.0, -30.0, -30.0, 0.4, "#3060cc")]) + [
        fact("h1_font_weight", "700"),
        fact("h1_font_size", "48px", unit="css"),
        fact("h1_letter_spacing", "3px", unit="css"),
    ]
    assert derive_capture(facts) == derive_capture(list(reversed(facts)))


def _insert_asset(repo: AssetRepo, **overrides) -> None:
    asset = {
        "id": "ast_test",
        "asset_index": 0,
        "region": "soft",
        "region_name": "Soft digital",
        "region_index": 2,
        "label": "Test",
        "kind": "font_specimen",
        "facets": {name: [] for name in FACET_NAMES},
        "summary": None,
        "seed": 1,
        "thumbnail": None,
        "width": None,
        "height": None,
        "status": "new",
        "confidence": None,
        "document_sha": None,
        "created_at": "2026-12-18T00:00:00Z",
        "rights": "open-licence",
    }
    asset.update(overrides)
    repo.insert(asset, [{"name": "test", "host": "local", "collection": "test"}])


def test_backfill_is_idempotent_and_region_defs_mirror_live_assets(tmp_path):
    conn = open_db(str(tmp_path / "fovica.db"))
    run_migrations(conn, str(SCHEMA))
    repo = AssetRepo(conn)

    # Stale zero-count legacy definitions must disappear on sync.
    conn.execute(
        "INSERT INTO region_defs (id, name, count) VALUES ('library', 'Library', 0)"
    )
    conn.execute(
        "INSERT INTO region_defs (id, name, count) VALUES ('didone', 'Didone editorial', 0)"
    )
    _insert_asset(repo, id="ast_font", asset_index=0)
    _insert_asset(
        repo,
        id="ast_cap",
        asset_index=1,
        region="library",
        region_name="Library",
        region_index=0,
        kind="website_screenshot",
        label="Captured page",
    )
    facts = palette([(95.0, 0.0, 0.0, 0.8, "#f5f5f5"), (15.0, 0.0, 0.0, 0.2, "#202020")]) + [
        fact("h1_font_weight", "450"),
        fact("h1_font_size", "48px", unit="css"),
        fact("h1_letter_spacing", "normal", unit="css"),
    ]
    repo.replace_facts("ast_cap", facts, "2026-12-18T00:00:00Z")
    conn.commit()

    assert backfill_capture_facets(conn) == 1
    updated = repo.get("ast_cap")
    assert updated["region"] == "capture_light"
    assert updated["region_name"] == "Light captures"
    assert updated["region_index"] >= 10
    assert updated["facets"]["format"] == ["website"]
    assert updated["facets"]["hue"] == ["neutral"]
    assert_closed(updated["facets"])

    stored_facts = repo.facts_for("ast_cap")
    assert len([f for f in stored_facts if f["name"] == "derived_facet"]) == 5
    assert len([f for f in stored_facts if f["name"] == "region_basis"]) == 1
    assert all(
        f["source"].startswith("derived:")
        for f in stored_facts
        if f["name"] in ("derived_facet", "region_basis")
    )
    snapshot = [(f["name"], f["value"], f["ordinal"]) for f in stored_facts]

    # A second run leaves the already-derived row and its facts untouched.
    assert backfill_capture_facets(conn) == 0
    assert [
        (f["name"], f["value"], f["ordinal"]) for f in repo.facts_for("ast_cap")
    ] == snapshot

    sync_region_defs(conn)
    definitions = conn.execute(
        "SELECT id, name, count FROM region_defs ORDER BY rowid"
    ).fetchall()
    assert definitions == [
        ("soft", "Soft digital", 1),
        ("capture_light", "Light captures", 1),
    ]
    conn.close()
