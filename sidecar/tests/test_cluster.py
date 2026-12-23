"""The cluster engine's contract: one result object whose count and lit set
agree, the 12 labelled corpus queries, conjunction partials and honest nothing.

These run on the committed corpus manifest (metadata only), so they exercise
the same taxonomy the desktop app seeds, without a database or image files.
"""
import os

import pytest

from fovica.cluster.engine import ClusterEngine
from fovica.seed import KIND_MAP, read_manifest
from fovica.taxonomy import REGIONS, facets_for, region_counts, region_for

HERE = os.path.dirname(__file__)
SCHEMA = os.path.normpath(os.path.join(HERE, "..", "..", "schema", "facet-dictionary.json"))
CORPUS = os.path.normpath(os.path.join(HERE, "..", "..", "app", "public", "corpus"))

EVAL_QUERIES = [
    "dithering",
    "red",
    "wide font",
    "halftone",
    "website heroes",
    "editorial spreads",
    "didone",
    "grotesque",
    "didone editorial",
    "didone poster",
    "editorial",
    "diagonal gradient mesh",
]


@pytest.fixture(scope="module")
def corpus():
    entries = read_manifest(CORPUS)
    assert len(entries) == 120, "the committed corpus fixture should hold 120 rows"

    assets = []
    for index, entry in enumerate(entries):
        kind = KIND_MAP.get(entry.get("kind", "image"), "image")
        region_id, region_name = region_for(kind, entry.get("demo_tags") or [])
        assets.append(
            {
                "id": entry["id"],
                "index": index,
                "region": region_id,
                "regionName": region_name,
                "label": entry.get("title") or entry["id"],
                "kind": kind,
                "facets": facets_for(entry),
                "summary": f"{entry.get('title', '')} {entry.get('creator', '')}",
                "sources": [
                    {
                        "name": entry.get("creator", "unknown"),
                        "host": "local",
                        "collection": entry.get("kind", "corpus"),
                    }
                ],
            }
        )

    counts = region_counts(entries)
    regions = [{"id": rid, "name": name, "count": counts.get(rid, 0)} for rid, name in REGIONS]
    return assets, regions


@pytest.fixture(scope="module")
def engine(corpus):
    assets, regions = corpus
    return ClusterEngine(assets, regions, SCHEMA)


def member_total(result: dict) -> int:
    stats = result["stats"]
    return stats.get("references", 0) + stats.get("partial", 0) + stats.get("nearest", 0)


@pytest.mark.parametrize("query", EVAL_QUERIES)
def test_every_query_answers_and_counts_its_lit_set(engine, corpus, query):
    assets, _regions = corpus
    result = engine.build(query)

    assert result["grade"] in {"strong", "emerging", "thin", "thin-conjunction", "nothing"}
    # The search never returns an empty surface.
    assert result["memberIds"], f"{query} did not light anything"
    assert len(result["memberIds"]) == len(set(result["memberIds"]))
    # The map lights exactly the rows the numbers count.
    assert len(result["memberIds"]) == member_total(result), query

    known = {asset["id"] for asset in assets}
    assert set(result["memberIds"]) <= known
    # Every evidence tile points at a real row.
    evidence_ids = {item["assetId"] for item in result["evidence"]}
    assert evidence_ids <= known
    # Every number names a set of real rows.
    for key in ("winner", "runnerUp"):
        region = result.get(key)
        if region:
            assert region["id"]
            assert region["count"] >= 1


def test_didone_reports_one_count_for_the_panel_and_the_field(engine):
    result = engine.build("didone")
    assert result["grade"] in {"strong", "emerging", "thin"}
    assert result["stats"]["references"] == len(result["memberIds"])
    assert result["stats"]["references"] >= 8
    assert result["stats"].get("partial") is None


def test_conjunctions_name_partial_matches_separately(engine, corpus):
    assets, _regions = corpus
    by_id = {asset["id"]: asset for asset in assets}
    for query in ("didone poster", "brutalist web"):
        result = engine.build(query)
        assert result["grade"] == "thin-conjunction", query
        assert result["stats"]["references"] == 0
        assert result["stats"]["partial"] == len(result["memberIds"]) > 0
        # The card can name both anchors.
        assert "×" in result["anchor"]
        slots = engine.parse_query(query)["slots"]
        covered = {
            slot["facet"]
            for item in result["evidence"]
            for slot in slots
            if engine.slot_matches(by_id[item["assetId"]], slot)
        }
        for slot in slots:
            # The fixture has no brutalist style; only require anchors that
            # actually exist in this corpus.
            if any(engine.slot_matches(asset, slot) for asset in assets):
                assert slot["facet"] in covered, query


def test_origin_key_recovers_a_flattened_source_url(engine):
    archive = {
        "sources": [
            {
                "host": "local",
                "collection": "corpus",
                "uri": "https://archive.org/details/centuryillustra00projgoog",
            }
        ]
    }
    assert engine.origin_key(archive) == "archive.org/centuryillustra00projgoog"
    aic = {
        "sources": [
            {
                "host": "local",
                "collection": "corpus",
                "uri": "https://www.artic.edu/artworks/105719",
            }
        ]
    }
    assert engine.origin_key(aic) == "www.artic.edu/corpus"
    local = {"sources": [{"host": "local", "collection": "corpus", "uri": "C:/files/a.jpg"}]}
    assert engine.origin_key(local) == "local/corpus"


def test_nothing_lights_the_nearest_rows_it_names(engine):
    result = engine.build("diagonal gradient mesh")
    assert result["grade"] == "nothing"
    assert result["stats"]["references"] == 0
    assert result["stats"]["nearest"] == len(result["memberIds"]) == 3
    assert len(result["evidence"]) == 3
    assert all("Nearest reference" in item["reason"] for item in result["evidence"])


def test_website_heroes_is_a_real_cluster(engine):
    result = engine.build("website heroes")
    assert result["stats"]["references"] == 20
    assert len(result["memberIds"]) == 20
    assert result["winner"]["name"] == "Website heroes"
    assert result["stats"]["references"] == len(result["memberIds"])


def test_parse_reads_names_and_facets_together(engine):
    parsed = engine.parse_query("didone poster")
    pairs = {(slot["facet"], slot["value"]) for slot in parsed["slots"]}
    assert ("type_class", "serif_didone") in pairs
    assert ("format", "poster") in pairs


@pytest.mark.parametrize("query", ["font sans", "didone poster", "didone editorial"])
def test_near_misses_name_the_value_each_reference_has(engine, corpus, query):
    """A near miss says what the reference carries instead, in words."""
    assets, _ = corpus
    by_id = {asset["id"]: asset for asset in assets}
    slots = engine.parse_query(query)["slots"]
    result = engine.build(query)
    for miss in result.get("nearMisses", []):
        asset = by_id[miss["assetId"]]
        missing = next(slot for slot in slots if not engine.slot_matches(asset, slot))
        values = asset["facets"].get(missing["facet"], [])
        if values:
            assert miss["actual"] == engine.value_label(missing["facet"], values[0])
            assert miss["actual"] != "no value"
        assert "_" not in miss["reason"], miss["reason"]
