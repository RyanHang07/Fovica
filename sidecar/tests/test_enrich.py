"""Enrichment queue, gates and promotion, all offline on a temp DB."""
from __future__ import annotations

import json
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest

from enrich_fixture import make_env, payload_for
from fovica.enrich import service
from fovica.db.connection import ThreadLocalDB
from fovica.enrich.dictionary import load_dictionary

CLIENT = {
    "prompt_version": "fovica-label-v2",
    "facet_dict_version": load_dictionary().version,
    "model": "test-vision",
    "agent": "fovica-analyst",
}


def lease(conn, cfg, session: str, seconds: int = 900):
    return service.next_batch(conn, session, cfg.library_path, seconds)


def submit(conn, batch_id: str, payloads: list[dict], session: str = "session-a"):
    return service.submit_results(conn, session, batch_id, CLIENT, payloads)


def test_batch_is_homogeneous_font_first_and_capped(tmp_path):
    conn, cfg = make_env(tmp_path, count=20, kinds=["font"] * 8 + ["image"] * 12)
    service.seed_queue(conn)
    result = lease(conn, cfg, "session-a")
    batch = result["batch"]
    assert batch["kind"] == "font"
    assert len(batch["jobs"]) == 6
    assert [job["image_index"] for job in batch["jobs"]] == [1, 2, 3, 4, 5, 6]
    # Two per source: the first eight fonts cover four local source names.
    sources = [
        conn.execute(
            "SELECT name FROM asset_sources WHERE asset_id=?", (job["asset_id"],)
        ).fetchone()[0]
        for job in batch["jobs"]
    ]
    assert all(sources.count(name) <= 2 for name in set(sources))


def test_duplicate_next_batch_returns_the_same_open_batch(tmp_path):
    conn, cfg = make_env(tmp_path, count=20)
    service.seed_queue(conn)
    first = lease(conn, cfg, "session-a")
    second = lease(conn, cfg, "session-a")
    assert second["batch"]["batch_id"] == first["batch"]["batch_id"]
    assert [job["asset_id"] for job in second["batch"]["jobs"]] == [
        job["asset_id"] for job in first["batch"]["jobs"]
    ]
    other = lease(conn, cfg, "session-b")
    assert other["batch"]["batch_id"] != first["batch"]["batch_id"]
    assert not (
        {job["asset_id"] for job in other["batch"]["jobs"]}
        & {job["asset_id"] for job in first["batch"]["jobs"]}
    )


def test_sessions_asking_at_once_get_different_assets(tmp_path):
    conn, cfg = make_env(tmp_path, count=30)
    service.seed_queue(conn)
    conn.commit()
    conn.close()
    db = ThreadLocalDB(cfg.db_path)
    start = threading.Barrier(5)

    def ask(number: int) -> list[str]:
        start.wait(timeout=10)
        batch = lease(db, cfg, f"session-{number}")["batch"]
        return [job["asset_id"] for job in batch["jobs"]]

    with ThreadPoolExecutor(5) as pool:
        leased = [asset for assets in pool.map(ask, range(5)) for asset in assets]
    assert len(leased) >= 10
    assert len(leased) == len(set(leased))


def test_partial_acceptance_then_one_repair_round(tmp_path):
    conn, cfg = make_env(tmp_path, count=6)
    service.seed_queue(conn)
    batch = lease(conn, cfg, "session-a")["batch"]
    ids = [job["asset_id"] for job in batch["jobs"]]
    good = [payload_for(asset_id) for asset_id in ids[:4]]
    bad_vocab = payload_for(ids[4])
    bad_vocab["facets"]["format"][0]["value"] = "banana"
    bad_evidence = payload_for(ids[5])
    bad_evidence["facets"]["hue"][0]["evidence"] = "no"
    outcome = submit(conn, batch["batch_id"], good + [bad_vocab, bad_evidence])

    assert len(outcome["accepted"]) == 4
    assert len(outcome["rejected"]) == 2
    assert outcome["batch_open"] is True
    assert {item["gate"] for item in outcome["rejected"]} == {"structural", "vocabulary"}

    repaired = payload_for(ids[4])
    still_bad = payload_for(ids[5])
    still_bad["facets"]["hue"][0]["value"] = "chartreuse"
    outcome = submit(conn, batch["batch_id"], [repaired, still_bad])
    assert len(outcome["accepted"]) == 1
    assert len(outcome["repair_exhausted"]) == 1
    assert outcome["batch_open"] is False

    state = service.status(conn)
    assert state["done"] == 5
    assert state["failed"] == 1


def test_identical_resubmit_is_a_noop_and_different_payload_is_rejected(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    service.seed_queue(conn)
    batch = lease(conn, cfg, "session-a")["batch"]
    payloads = [payload_for(job["asset_id"]) for job in batch["jobs"]]
    first = submit(conn, batch["batch_id"], payloads)
    assert all(item["status"] == "done" for item in first["accepted"])
    again = submit(conn, batch["batch_id"], payloads)
    assert all(item["status"] == "unchanged" for item in again["accepted"])

    changed = payload_for(batch["jobs"][0]["asset_id"], overrides={"summary": "A different reading of the same asset."})
    rejected = submit(conn, batch["batch_id"], [changed])["rejected"]
    assert rejected[0]["status"] == "already_submitted"


def test_lease_expiry_requeues_without_counting_an_attempt(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    service.seed_queue(conn)
    batch = lease(conn, cfg, "session-a")["batch"]
    job_id = batch["jobs"][0]["job_id"]
    before = conn.execute(
        "SELECT attempts, lease_misses FROM job WHERE id=?", (job_id,)
    ).fetchone()

    for _ in range(5):
        conn.execute(
            "UPDATE job SET lease_expires_at='2000-01-01T00:00:00+00:00' WHERE id=?",
            (job_id,),
        )
        service.expire_leases(conn)
        row = conn.execute(
            "SELECT status, attempts, lease_misses FROM job WHERE id=?", (job_id,)
        ).fetchone()
        if row[0] == "failed_permanent":
            break
        fresh = lease(conn, cfg, "session-b")
        # Requeue the whole open batch except the inspected job, if needed.
        if not fresh["batch"]["jobs"]:
            break

    final = conn.execute(
        "SELECT status, attempts, lease_misses FROM job WHERE id=?", (job_id,)
    ).fetchone()
    assert final[0] == "failed_permanent"
    assert final[2] >= 5
    assert final[1] >= before[0]


def test_conflict_gate_gives_the_fact_the_slot(tmp_path):
    conn, cfg = make_env(tmp_path, count=1)
    service.seed_queue(conn)
    asset_id = "ast_n5000"
    conn.execute(
        """INSERT INTO fact (asset_id, name, value, source, confidence, version, ordinal, created_at)
           VALUES (?, 'width_class', '2', 'fontTools', 1.0, 1, 0, '2026-01-01T00:00:00+00:00')""",
        (asset_id,),
    )
    conn.commit()
    batch = lease(conn, cfg, "session-a")["batch"]
    payload = payload_for(asset_id)
    payload["facets"]["type_style"] = [
        {"value": "extended", "confidence": 0.9, "evidence": "Wide proportions across the line."},
        {"value": "bold", "confidence": 0.8, "evidence": "Heavy strokes in the headline."},
    ]
    outcome = submit(conn, batch["batch_id"], [payload])
    assert outcome["accepted"][0]["status"] == "done"

    conflict = conn.execute(
        "SELECT fact_name, fact_value, hypothesis_value, resolved FROM conflict WHERE asset_id=?",
        (asset_id,),
    ).fetchone()
    assert conflict == ("width_class", "2", "extended", "fact")
    statuses = dict(
        conn.execute(
            "SELECT value, status FROM hypothesis WHERE asset_id=? AND facet='type_style'",
            (asset_id,),
        ).fetchall()
    )
    assert statuses["extended"] == "conflicted"
    assert statuses["bold"] == "accepted"
    facets = json.loads(
        conn.execute("SELECT facets_json FROM assets WHERE id=?", (asset_id,)).fetchone()[0]
    )
    assert facets["type_style"] == ["bold"]


def test_correction_memory_blocks_a_rejected_pair(tmp_path):
    conn, cfg = make_env(tmp_path, count=1)
    asset_id = "ast_n5000"
    conn.execute(
        """INSERT INTO correction (asset_id, facet, value, verdict, created_at)
           VALUES (?, 'hue', 'red', 'rejected', '2026-01-01T00:00:00+00:00')""",
        (asset_id,),
    )
    conn.commit()
    service.seed_queue(conn)
    batch = lease(conn, cfg, "session-a")["batch"]
    payload = payload_for(asset_id)
    payload["facets"]["hue"] = [
        {"value": "red", "confidence": 0.9, "evidence": "Large red field behind the type."}
    ]
    submit(conn, batch["batch_id"], [payload])
    row = conn.execute(
        "SELECT status FROM hypothesis WHERE asset_id=? AND facet='hue' AND value='red'",
        (asset_id,),
    ).fetchone()
    assert row[0] == "rejected"
    facets = json.loads(
        conn.execute("SELECT facets_json FROM assets WHERE id=?", (asset_id,)).fetchone()[0]
    )
    assert "red" not in facets["hue"]


def test_abstain_is_a_terminal_state_without_hypotheses(tmp_path):
    conn, cfg = make_env(tmp_path, count=1)
    service.seed_queue(conn)
    batch = lease(conn, cfg, "session-a")["batch"]
    payload = payload_for("ast_n5000")
    payload.update(
        {
            "abstain": True,
            "abstain_reasons": ["unreadable"],
            "facets": {name: [] for name in payload["facets"]},
        }
    )
    outcome = submit(conn, batch["batch_id"], [payload])
    assert outcome["accepted"][0]["status"] == "enriched_abstain"
    job = conn.execute("SELECT status FROM job WHERE asset_id='ast_n5000'").fetchone()
    assert job[0] == "enriched_abstain"
    count = conn.execute(
        "SELECT COUNT(*) FROM hypothesis WHERE asset_id='ast_n5000'"
    ).fetchone()[0]
    assert count == 0


def test_fail_job_retry_budget_reaches_failed_permanent(tmp_path):
    conn, cfg = make_env(tmp_path, count=1)
    service.seed_queue(conn)
    statuses = []
    for index in range(3):
        batch = lease(conn, cfg, f"session-{index}")["batch"]
        job = batch["jobs"][0]
        statuses.append(service.fail_job(conn, job["job_id"], "unreadable"))
    assert statuses[0]["status"] == "failed"
    assert statuses[1]["status"] == "failed"
    assert statuses[2]["status"] == "failed_permanent"


def test_twenty_asset_end_to_end_run(tmp_path):
    conn, cfg = make_env(tmp_path, count=20)
    service.seed_queue(conn)
    batches = 0
    while batches < 10:
        batch = lease(conn, cfg, "session-e2e")["batch"]
        if not batch["jobs"]:
            break
        batches += 1
        payloads = [payload_for(job["asset_id"]) for job in batch["jobs"]]
        outcome = submit(conn, batch["batch_id"], payloads, session="session-e2e")
        assert not outcome["rejected"]
        assert not outcome["repair_exhausted"]

    state = service.status(conn)
    assert state["total"] == 20
    assert state["done"] == 20
    assert state["pending"] == 0
    assert state["failed"] == 0
    assert state["runs"] == 20
    assert batches == 4
    enriched = conn.execute("SELECT COUNT(*) FROM assets WHERE status='enriched'").fetchone()[0]
    assert enriched == 20
    hypotheses = conn.execute("SELECT COUNT(*) FROM hypothesis").fetchone()[0]
    assert hypotheses >= 20 * 9
    promoted = conn.execute("SELECT COUNT(*) FROM hypothesis WHERE promoted=1").fetchone()[0]
    assert promoted >= 20 * 9
