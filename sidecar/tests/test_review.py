"""Review queue, correction writes and retry, all offline on a temp DB."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

import pytest

from enrich_fixture import make_env, payload_for
from fovica import review
from fovica.db.connection import open_db
from fovica.db.repo import AssetRepo
from fovica.enrich import service
from fovica.enrich.dictionary import load_dictionary
from fovica.enrich.payload import fact_conflicts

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


def test_accept_adds_the_tag_and_remembers_it(tmp_path):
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
    assert "red" in _facets(conn, "ast_n5000")["hue"]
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


def _claim(facet: str, value: str, verdict: str = "accepted", **extra) -> list[dict]:
    return [{"asset_id": "ast_n5000", "facet": facet, "value": value, "verdict": verdict, **extra}]


def _rows(conn) -> list:
    """Every row a verdict may touch, for comparing before and after an undo."""
    return [
        conn.execute(sql).fetchall()
        for sql in (
            "SELECT id, facets_json FROM assets ORDER BY id",
            "SELECT id, status, promoted FROM hypothesis ORDER BY id",
            "SELECT id, resolved FROM conflict ORDER BY id",
            "SELECT asset_id, facet, value, verdict, created_at FROM correction "
            "ORDER BY asset_id, facet, value",
        )
    ]


def test_accept_swaps_the_tag_a_full_facet_would_lose(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    _make_four_sections(conn, cfg)
    item = next(i for i in review.queue(conn)["items"] if i["category"] == "not_merged")
    assert item["state"] == "pending"
    assert item["replaces"] == ["poster"]

    outcome = review.verdict(conn, _claim("format", "editorial_page"))
    assert _facets(conn, "ast_n5000")["format"] == ["editorial_page"]
    assert not [i for i in outcome["queue"]["items"] if i["facet"] == "format"]


def test_every_undecided_claim_is_listed(tmp_path):
    conn, cfg = make_env(tmp_path, count=1)
    service.seed_queue(conn)
    batch = _lease(conn, cfg)["batch"]
    payload = payload_for("ast_n5000")
    # Between "unsure" (0.5) and "sure enough to add" (0.55).
    payload["facets"]["hue"] = [
        {"value": "red", "confidence": 0.52, "evidence": "A red edge on the plate."}
    ]
    _submit(conn, batch["batch_id"], [payload])
    assert "red" not in _facets(conn, "ast_n5000")["hue"]
    items = [i for i in review.queue(conn)["items"] if i["value"] == "red"]
    assert [i["category"] for i in items] == ["uncertain"]


@pytest.mark.parametrize("action", ["accept", "swap", "override", "reject", "edit"])
def test_undo_puts_back_every_row(tmp_path, action):
    conn, cfg = make_env(tmp_path, count=2)
    _make_four_sections(conn, cfg)
    before = _rows(conn)
    if action == "edit":
        outcome = review.edit(
            conn,
            [{"asset_id": "ast_n5000", "facet": "format", "from_value": "poster", "to_value": "logo"}],
        )
    else:
        outcome = review.verdict(
            conn,
            {
                "accept": _claim("hue", "red"),
                "swap": _claim("format", "editorial_page"),
                "override": _claim("type_style", "extended", override_fact=True),
                "reject": _claim("hue", "red", "rejected"),
            }[action],
        )
    assert not outcome["errors"]
    assert _rows(conn) != before
    review.restore(conn, outcome["undo"])
    assert _rows(conn) == before


def test_accepting_against_a_measurement_needs_the_override(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    _make_four_sections(conn, cfg)
    before = _rows(conn)
    outcome = review.verdict(conn, _claim("type_style", "extended"))
    assert outcome["errors"][0]["error"] == "the file measures as Condensed"
    assert _rows(conn) == before


@pytest.mark.parametrize(
    ("facts", "value", "clashes"),
    [
        # The file's default instance is thin; the specimen is not.
        ({"weight_class": "100", "axis": "wght:100..900@100", "rendered_weight_class": "700"}, "bold", False),
        ({"weight_class": "100", "axis": "wght:100..900@100", "rendered_weight_class": "700"}, "light", True),
        ({"weight_class": "100", "axis": "wght:100..900@100"}, "bold", False),
        # An axis for width says nothing about a fixed weight.
        ({"weight_class": "100", "axis": "wdth:50..150@100"}, "bold", True),
        ({"weight_class": "800"}, "bold", False),
        ({"weight_class": "800"}, "black", False),
        ({"weight_class": "400"}, "bold", False),
        ({"width_class": "2"}, "bold", False),
    ],
)
def test_measurements_describe_the_drawn_specimen(facts, value, clashes):
    rows = [{"name": name, "value": fact} for name, fact in facts.items()]
    found = fact_conflicts("a", rows, {"type_style": [{"value": value}]})
    assert bool(found) is clashes


def test_a_false_conflict_already_on_record_becomes_a_plain_suggestion(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    _make_four_sections(conn, cfg)
    conn.execute(
        """INSERT INTO fact (asset_id, name, value, source, confidence, version, ordinal, created_at)
           VALUES ('ast_n5000', 'rendered_width_class', '7', 'manifest', 1.0, 1, 0, ?)""",
        (_now(),),
    )
    conn.commit()
    item = next(i for i in review.queue(conn)["items"] if i["value"] == "extended")
    assert item["category"] == "uncertain"
    assert item["fact_name"] is None
    assert not review.verdict(conn, _claim("type_style", "extended"))["errors"]
    assert "extended" in _facets(conn, "ast_n5000")["type_style"]


def test_title_note_and_checked_are_saved_and_undone(tmp_path):
    from fastapi.testclient import TestClient

    from fovica.api.app import create_app

    conn, cfg = make_env(tmp_path, count=2)
    _make_four_sections(conn, cfg)
    conn.close()
    url = "/api/v1/assets/ast_n5000"
    with TestClient(
        create_app(cfg), base_url="http://127.0.0.1", headers={"Authorization": "Bearer dev"}
    ) as client:
        def claims():
            items = client.get("/api/v1/review/queue").json()["items"]
            return [i for i in items if i["asset_id"] == "ast_n5000" and i["facet"]]

        assert len(claims()) == 3
        saved = client.patch(url, json={"label": "  Red   plate ", "note": "Look at the edge"}).json()
        assert (saved["label"], saved["original_label"]) == ("Red plate", "Reference 00")
        assert saved["note"] == "Look at the edge"
        assert saved["checked_at"] is None

        # A second title keeps the imported one, not the first edit.
        assert client.patch(url, json={"label": "Plate"}).json()["original_label"] == "Reference 00"
        # Checking leaves the rest alone and settles what was still open.
        checked = client.patch(url, json={"checked": True}).json()
        assert checked["checked_at"] and checked["label"] == "Plate"
        assert claims() == []
        assert client.patch(url, json={"checked": False}).json()["checked_at"] is None
        assert len(claims()) == 3

        cleared = client.patch(url, json={"label": ""}).json()
        assert (cleared["label"], cleared["original_label"]) == ("Reference 00", None)
        assert client.patch("/api/v1/assets/nope", json={"checked": True}).status_code == 404
        assert client.patch(url, json={"label": "x" * 201}).status_code == 422


def test_a_later_run_opens_a_checked_reference_again(tmp_path):
    conn, cfg = make_env(tmp_path, count=2)
    _make_four_sections(conn, cfg)
    AssetRepo(conn).edit_details("ast_n5000", {"checked": True}, _now())
    conn.commit()
    assert not [i for i in review.queue(conn)["items"] if i["facet"]]
    conn.execute("UPDATE hypothesis SET created_at='2999-01-01' WHERE value='red'")
    conn.commit()
    assert [i["value"] for i in review.queue(conn)["items"] if i["facet"]] == ["red"]


def test_a_recapture_keeps_the_users_title_and_note(tmp_path):
    conn, _ = make_env(tmp_path, count=2)
    repo = AssetRepo(conn)
    repo.edit_details("ast_n5000", {"label": "Mine", "note": "Keep", "checked": True}, _now())
    repo.mark_superseded("ast_n5000", "ast_n5001")
    new = repo.get("ast_n5001")
    assert (new["label"], new["original_label"], new["note"]) == ("Mine", "Reference 01", "Keep")
    # The page looks different now, so it has not been checked yet.
    assert new["checked_at"] is None


def test_picture_serves_the_full_size_file_of_this_capture(tmp_path):
    from fastapi.testclient import TestClient

    from fovica.api.app import create_app

    conn, cfg = make_env(tmp_path, count=2)
    sha = "ab" * 32
    folder = tmp_path / "library" / "rendered" / "web" / sha
    folder.mkdir(parents=True)
    (folder / "viewport.png").write_bytes(b"full size")
    conn.execute(
        "UPDATE assets SET thumbnail=? WHERE id='ast_n5000'", (f"thumbs\\ab\\{sha}_512.webp",)
    )
    conn.commit()
    conn.close()
    with TestClient(
        create_app(cfg), base_url="http://127.0.0.1", headers={"Authorization": "Bearer dev"}
    ) as client:
        assert client.get("/api/v1/thumbnails/ast_n5000/full").content == b"full size"
        small = client.get("/api/v1/thumbnails/ast_n5001/full")
        assert small.content == client.get("/api/v1/thumbnails/ast_n5001").content
        assert client.get("/api/v1/thumbnails/nope/full").status_code == 404
