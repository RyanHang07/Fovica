"""Review queue, correction writes and retry, all offline on a temp DB."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

import pytest

from enrich_fixture import make_env, payload_for
from fovica import review
from fovica.db.connection import open_db
from fovica.enrich import service
from fovica.enrich.dictionary import load_dictionary

CLIENT = {
    "prompt_version": "fovica-label-v2",
    "facet_dict_version": load_dictionary().version,
    "model": "test-vision",
    "agent": "fovica-analyst",
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _lease(conn, cfg, session: str = "session-a"):
    return service.next_batch(conn, session, cfg.library_path)


def _job_for(batch, asset_id: str) -> dict:
    return next(job for job in batch["jobs"] if job["asset_id"] == asset_id)


def _submit(conn, batch_id: str, payloads: list[dict], session: str = "session-a", client: dict | None = None):
    return service.submit_results(conn, session, batch_id, client or CLIENT, payloads)


def _facets(conn, asset_id: str) -> dict:
    row = conn.execute("SELECT facets_json FROM assets WHERE id=?", (asset_id,)).fetchone()
    return json.loads(row[0]) if row and row[0] else {}


def _make_four_sections(conn, cfg):
    """One asset that produces an uncertain claim, a conflict and a not-merged
    claim, plus a second job that exhausts its retry budget."""
    service.seed_queue(conn)
    conn.execute(
        """INSERT INTO fact (asset_id, name, value, source, confidence, version, ordinal, created_at)
           VALUES ('ast_n5000', 'width_class', '2', 'fontTools', 1.0, 1, 0, ?)""",
        (_now(),),
    )
    conn.commit()

    batch = _lease(conn, cfg)["batch"]
    payload = payload_for("ast_n5000")
    payload["facets"]["format"] = [
        {"value": "editorial_page", "confidence": 0.8, "evidence": "A single sheet with a folio."}
    ]
    payload["facets"]["hue"] = [
        {"value": "red", "confidence": 0.3, "evidence": "A faint red edge on the plate."}
    ]
    payload["uncertain"] = ["hue"]
    payload["facets"]["type_style"] = [
        {"value": "extended", "confidence": 0.9, "evidence": "Wide, open proportions."}
    ]
    outcome = _submit(conn, batch["batch_id"], [payload])
    assert outcome["accepted"][0]["status"] == "done"

    failing = _job_for(batch, "ast_n5001")
    for _ in range(3):
        service.fail_job(conn, failing["job_id"], "unreadable")
    return batch


def test_queue_derives_four_sections(tmp_path):
    conn, cfg = make_env(tmp_path, count=6)
    _make_four_sections(conn, cfg)

    result = review.queue(conn)
    counts = result["counts"]
    assert counts["uncertain"] == 1
    assert counts["conflict"] == 1
    assert counts["not_merged"] == 1
    assert counts["failed"] == 1
    # Actionable excludes informational not-merged rows; total includes them.
    assert counts["actionable"] == 3
    assert counts["total"] == 4

    categories = [item["category"] for item in result["items"]]
    assert categories.count("conflict") == 1
    assert categories.count("uncertain") == 1
    assert categories.count("not_merged") == 1
    assert categories.count("failed") == 1

    uncertain = next(item for item in result["items"] if item["category"] == "uncertain")
    assert uncertain["facet"] == "hue"
    assert uncertain["value"] == "red"
    assert uncertain["confidence"] == pytest.approx(0.3)

    conflict = next(item for item in result["items"] if item["category"] == "conflict")
    assert conflict["facet"] == "type_style"
    assert conflict["value"] == "extended"
    assert conflict["fact_name"] == "width_class"
    assert conflict["fact_value"] == "2"
    assert conflict["fact_value_label"] == "Condensed"

    not_merged = next(item for item in result["items"] if item["category"] == "not_merged")
    assert not_merged["facet"] == "format"
    assert not_merged["value"] == "editorial_page"
    assert not_merged["promoted"] is False

    failed = next(item for item in result["items"] if item["category"] == "failed")
    assert failed["job_id"]
    assert failed["error"]

    # The agent-facing surface never leaks a path; thumbnails are URLs.
    for item in result["items"]:
        assert item["thumbnail"].startswith("/api/v1/thumbnails/")
        assert "thumbs" not in item["thumbnail"]
        assert ".png" not in item["thumbnail"]


def test_accept_writes_a_correction_and_marks_the_claim(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    _make_four_sections(conn, cfg)

    outcome = review.verdict(
        conn,
        [
            {
                "asset_id": "ast_n5000",
                "facet": "hue",
                "value": "red",
                "verdict": "accepted",
            }
        ],
    )
    assert outcome["accepted"]
    row = conn.execute(
        """SELECT verdict FROM correction
           WHERE asset_id='ast_n5000' AND facet='hue' AND value='red'"""
    ).fetchone()
    assert row[0] == "accepted"
    status = conn.execute(
        """SELECT status FROM hypothesis
           WHERE asset_id='ast_n5000' AND facet='hue' AND value='red'"""
    ).fetchone()[0]
    assert status == "accepted"
    assert all(item["category"] != "uncertain" for item in outcome["queue"]["items"])
    # Accept is terminal for the review queue: it is not promoted, but it must
    # not reappear as "not merged" on the next refresh either.
    assert not any(
        item["facet"] == "hue" and item["value"] == "red"
        for item in outcome["queue"]["items"]
    )


def test_reject_removes_the_value_and_survives_restart(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    service.seed_queue(conn)
    batch = _lease(conn, cfg)["batch"]
    # Asset 1 is odd, so its curated format is empty and poster is promoted.
    payload = payload_for("ast_n5001")
    _submit(conn, batch["batch_id"], [payload])
    assert "poster" in _facets(conn, "ast_n5001")["format"]

    review.verdict(
        conn,
        [
            {
                "asset_id": "ast_n5001",
                "facet": "format",
                "value": "poster",
                "verdict": "rejected",
            }
        ],
    )
    assert "poster" not in _facets(conn, "ast_n5001")["format"]
    conn.close()

    reopened = open_db(str(tmp_path / "fovica.db"))
    try:
        row = reopened.execute(
            """SELECT verdict FROM correction
               WHERE asset_id='ast_n5001' AND facet='format' AND value='poster'"""
        ).fetchone()
        assert row[0] == "rejected"
        assert "poster" not in _facets(reopened, "ast_n5001")["format"]
    finally:
        reopened.close()


def test_api_queue_and_query_change_after_rejection(tmp_path):
    from fastapi.testclient import TestClient

    from fovica.api.app import create_app

    conn, cfg = make_env(tmp_path, count=6)
    batch = _make_four_sections(conn, cfg)
    # Asset 3 is odd, so its format is empty until this run promotes poster.
    _submit(conn, batch["batch_id"], [payload_for("ast_n5003")])
    conn.close()

    headers = {"Authorization": "Bearer dev"}
    with TestClient(create_app(cfg), base_url="http://127.0.0.1") as client:
        queue = client.get("/api/v1/review/queue", headers=headers)
        assert queue.status_code == 200
        assert queue.json()["counts"]["total"] >= 4

        rejected = client.post(
            "/api/v1/review/verdict",
            headers=headers,
            json={
                "items": [
                    {
                        "asset_id": "ast_n5003",
                        "facet": "format",
                        "value": "poster",
                        "verdict": "rejected",
                    }
                ]
            },
        )
        assert rejected.status_code == 200
        assert rejected.json()["rejected"]

        answer = client.post(
            "/api/v1/query", headers=headers, json={"query": "poster"}
        )
        assert answer.status_code == 200
        assert "ast_n5003" not in answer.json().get("memberIds", [])


def test_rejected_pair_is_not_resurrected_by_a_later_run(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    service.seed_queue(conn)
    batch = _lease(conn, cfg)["batch"]
    _submit(conn, batch["batch_id"], [payload_for("ast_n5001")])
    review.verdict(
        conn,
        [
            {
                "asset_id": "ast_n5001",
                "facet": "format",
                "value": "poster",
                "verdict": "rejected",
            }
        ],
    )

    # Simulate a second agent run: a fresh batch and lease around the same job.
    rerun_batch = "bat_rerun_review"
    expires = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat()
    conn.execute(
        """INSERT INTO batch (id, session_id, kind, status, created_at)
           VALUES (?, 'session-rerun', 'image', 'open', ?)""",
        (rerun_batch, _now()),
    )
    conn.execute(
        """UPDATE job SET status='running', lease_batch_id=?, lease_started_at=?,
           lease_expires_at=?, last_error=NULL WHERE asset_id='ast_n5001'""",
        (rerun_batch, _now(), expires),
    )
    conn.commit()

    rerun_client = dict(CLIENT, prompt_version="fovica-label-v2-rerun")
    outcome = _submit(
        conn,
        rerun_batch,
        [payload_for("ast_n5001")],
        session="session-rerun",
        client=rerun_client,
    )
    assert outcome["accepted"][0]["status"] == "done"

    assert "poster" not in _facets(conn, "ast_n5001")["format"]
    status = conn.execute(
        """SELECT status FROM hypothesis
           WHERE asset_id='ast_n5001' AND facet='format' AND value='poster'
           ORDER BY created_at DESC LIMIT 1"""
    ).fetchone()[0]
    assert status == "rejected"


def test_conflict_override_rewrites_facets_and_resolves_to_hypothesis(tmp_path):
    conn, cfg = make_env(tmp_path, count=1)
    service.seed_queue(conn)
    conn.execute(
        """INSERT INTO fact (asset_id, name, value, source, confidence, version, ordinal, created_at)
           VALUES ('ast_n5000', 'width_class', '2', 'fontTools', 1.0, 1, 0, ?)""",
        (_now(),),
    )
    conn.commit()
    batch = _lease(conn, cfg)["batch"]
    payload = payload_for("ast_n5000")
    payload["facets"]["type_style"] = [
        {"value": "extended", "confidence": 0.9, "evidence": "Wide proportions across the line."}
    ]
    _submit(conn, batch["batch_id"], [payload])

    conflict = conn.execute(
        "SELECT resolved FROM conflict WHERE asset_id='ast_n5000' AND hypothesis_value='extended'"
    ).fetchone()
    assert conflict[0] == "fact"
    assert "extended" not in _facets(conn, "ast_n5000")["type_style"]

    outcome = review.verdict(
        conn,
        [
            {
                "asset_id": "ast_n5000",
                "facet": "type_style",
                "value": "extended",
                "verdict": "accepted",
                "override_fact": True,
            }
        ],
    )
    assert outcome["accepted"]
    assert "extended" in _facets(conn, "ast_n5000")["type_style"]
    assert conn.execute(
        "SELECT resolved FROM conflict WHERE asset_id='ast_n5000' AND hypothesis_value='extended'"
    ).fetchone()[0] == "hypothesis"
    promoted = conn.execute(
        """SELECT promoted FROM hypothesis
           WHERE asset_id='ast_n5000' AND facet='type_style' AND value='extended'"""
    ).fetchone()[0]
    assert promoted == 1
    assert all(item["category"] != "conflict" for item in outcome["queue"]["items"])


def test_failed_job_retry_requeues_with_a_fresh_budget(tmp_path):
    conn, cfg = make_env(tmp_path, count=1)
    service.seed_queue(conn)
    job_id = _lease(conn, cfg)["batch"]["jobs"][0]["job_id"]
    for _ in range(3):
        service.fail_job(conn, job_id, "unreadable")

    failed = next(item for item in review.queue(conn)["items"] if item["category"] == "failed")
    assert failed["job_id"] == job_id

    result = review.retry(conn, [job_id])
    assert result["retried"] == [{"job_id": job_id, "asset_id": "ast_n5000"}]
    row = conn.execute(
        "SELECT status, attempts, last_error FROM job WHERE id=?", (job_id,)
    ).fetchone()
    assert row[0] == "queued"
    assert row[1] == 0
    assert row[2] is None
    assert all(item["category"] != "failed" for item in review.queue(conn)["items"])
    assert _lease(conn, cfg)["batch"]["jobs"][0]["job_id"] == job_id


def test_edit_supports_closed_vocabulary_and_free_text(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    service.seed_queue(conn)
    batch = _lease(conn, cfg)["batch"]
    _submit(conn, batch["batch_id"], [payload_for("ast_n5001")])
    assert _facets(conn, "ast_n5001")["format"] == ["poster"]

    # Add a free-text override while removing the old value.
    first = review.edit(
        conn,
        [
            {
                "asset_id": "ast_n5001",
                "facet": "format",
                "from_value": "poster",
                "to_value": "riso-poster",
            }
        ],
    )
    assert not first["errors"]
    assert _facets(conn, "ast_n5001")["format"] == ["riso-poster"]

    # Cardinality still wins: format allows one value.
    over = review.edit(
        conn,
        [
            {
                "asset_id": "ast_n5001",
                "facet": "format",
                "to_value": "editorial_page",
            }
        ],
    )
    assert over["errors"][0]["error"] == "format already holds 1 value(s)"
    assert _facets(conn, "ast_n5001")["format"] == ["riso-poster"]

    # Replace, then remove.
    review.edit(
        conn,
        [
            {
                "asset_id": "ast_n5001",
                "facet": "format",
                "from_value": "riso-poster",
                "to_value": "poster",
            }
        ],
    )
    assert _facets(conn, "ast_n5001")["format"] == ["poster"]
    review.edit(
        conn,
        [{"asset_id": "ast_n5001", "facet": "format", "from_value": "poster"}],
    )
    assert _facets(conn, "ast_n5001")["format"] == []
