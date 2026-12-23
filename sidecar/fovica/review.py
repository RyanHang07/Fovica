"""Review queue and the user-facing correction path.

The queue is derived, never materialised. `hypothesis`, `conflict` and `job`
rows already record what happened, and `correction` is the durable memory that
stops a rejected pair from returning after a later agent run.

Four queues are exposed:

* `uncertain`  — claims the agent was not sure enough about to add;
* `conflict`   — a measured fact disagrees with a `type_style` claim, and the
                 user may override that fact deliberately;
* `not_merged` — confident claims whose facet was already full;
* `failed`     — jobs that exhausted their retry budget.

Every claim in the first three is a tag the reference does not have. Accepting
one adds it, in place of `replaces` when the facet is full. Checking a
reference (`assets.checked_at`) settles whatever was still open on it, without
recording a rejection; a claim from a later run opens it again.

Accept, reject and edit answer with `undo`, the exact rows they changed, which
`restore` puts back. All writes are idempotent.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

from .db.connection import write_lock
from .enrich.dictionary import FACET_NAMES, Dictionary, load_dictionary
from .enrich.payload import class_word, fact_conflicts


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _thumbnail(asset_id: str) -> str:
    return f"/api/v1/thumbnails/{asset_id}"


def _read_facets(conn, asset_id: str) -> dict | None:
    row = conn.execute(
        "SELECT facets_json FROM assets WHERE id=?", (asset_id,)
    ).fetchone()
    if not row:
        return None
    facets = json.loads(row[0]) if row[0] else {}
    for facet in FACET_NAMES:
        facets.setdefault(facet, [])
    return facets


def _write_facets(conn, asset_id: str, facets: dict) -> None:
    conn.execute(
        "UPDATE assets SET facets_json=? WHERE id=?",
        (json.dumps(facets), asset_id),
    )


def _correction(conn, asset_id: str, facet: str, value: str, verdict: str, moment: str) -> None:
    conn.execute(
        """INSERT INTO correction (asset_id, facet, value, verdict, created_at)
           VALUES (?,?,?,?,?)
           ON CONFLICT(asset_id, facet, value)
           DO UPDATE SET verdict=excluded.verdict, created_at=excluded.created_at""",
        (asset_id, facet, value, verdict, moment),
    )


def _item(
    *,
    item_id: str,
    category: str,
    asset_id: str,
    label: str,
    facet: str,
    value: str,
    dictionary: Dictionary,
    confidence: float = 0.0,
    evidence: str = "",
    state: str = "pending",
    promoted: bool = False,
    replaces: list[str] | None = None,
    fact_name: str | None = None,
    fact_value: str | None = None,
    job_id: str | None = None,
    attempts: int = 0,
    error: str | None = None,
    created_at: str | None = None,
) -> dict:
    return {
        "id": item_id,
        "category": category,
        "asset_id": asset_id,
        "label": label,
        "thumbnail": _thumbnail(asset_id),
        "facet": facet,
        "value": value,
        "value_label": dictionary.label(facet, value) if facet and value else value,
        "confidence": round(float(confidence), 3),
        "evidence": evidence,
        "state": state,
        "promoted": bool(promoted),
        "replaces": replaces or [],
        "fact_name": fact_name,
        "fact_value": fact_value,
        "fact_value_label": (
            dictionary.label("type_style", word)
            if (word := class_word(fact_name or "", fact_value))
            else None
        ),
        "job_id": job_id,
        "attempts": int(attempts or 0),
        "error": error,
        "created_at": created_at,
    }


def _outgoing(
    values: list[str], value: str, limit: int, fact_word: str | None = None
) -> list[str]:
    """The tags that make way when `value` joins a facet."""
    if value in values:
        return []
    out = [fact_word] if fact_word and fact_word != value and fact_word in values else []
    kept = [item for item in values if item not in out]
    over = len(kept) - max(1, limit) + 1
    return out + (kept[-over:] if over > 0 else [])


def _facts_by_asset(conn, asset_ids: set[str]) -> dict[str, list[dict]]:
    facts: dict[str, list[dict]] = {asset_id: [] for asset_id in asset_ids}
    for asset_id in asset_ids:
        for name, value in conn.execute(
            "SELECT name, value FROM fact WHERE asset_id=? ORDER BY ordinal", (asset_id,)
        ).fetchall():
            facts[asset_id].append({"name": name, "value": value})
    return facts


def _open_conflicts(conn, asset_id: str, facet: str, value: str, facts: list[dict]) -> list[dict]:
    """The recorded disagreement, checked again against what is measured now."""
    recorded = conn.execute(
        "SELECT 1 FROM conflict WHERE asset_id=? AND facet=? AND hypothesis_value=? "
        "AND resolved='fact' LIMIT 1",
        (asset_id, facet, value),
    ).fetchone()
    return fact_conflicts(asset_id, facts, {facet: [{"value": value}]}) if recorded else []


def queue(conn, dictionary: Dictionary | None = None) -> dict:
    """Return every review row plus per-section counts."""
    dictionary = dictionary or load_dictionary()
    items: list[dict] = []
    seen: set[tuple[str, str, str]] = set()

    # Claims that never became a tag. Newest run wins when a pair appears more
    # than once, and a pair the user has already judged stays judged.
    rows = conn.execute(
        """SELECT h.id, h.asset_id, a.label, h.facet, h.value, h.confidence,
                  h.evidence, h.status, h.created_at, a.facets_json, a.checked_at
           FROM hypothesis h
           JOIN assets a ON a.id = h.asset_id
           WHERE h.status IN ('pending', 'accepted', 'conflicted') AND h.promoted=0
             AND a.superseded_by IS NULL AND a.retired_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM correction c
               WHERE c.asset_id=h.asset_id AND c.facet=h.facet AND c.value=h.value
             )
           ORDER BY h.created_at DESC, h.id"""
    ).fetchall()
    facts = _facts_by_asset(conn, {row[1] for row in rows if row[7] == "conflicted"})
    for row in rows:
        key = (row[1], row[3], row[4])
        if key in seen:
            continue
        seen.add(key)
        values = (json.loads(row[9]) if row[9] else {}).get(row[3], [])
        if row[4] in values or (row[10] and row[8] <= row[10]):
            continue
        fact = None
        category = "not_merged" if row[7] == "accepted" else "uncertain"
        if row[7] == "conflicted":
            found = _open_conflicts(conn, row[1], row[3], row[4], facts[row[1]])
            if found:
                category, fact = "conflict", found[0]
        word = class_word(fact["fact_name"], fact["fact_value"]) if fact else None
        items.append(
            _item(
                item_id=f"hyp:{row[0]}",
                category=category,
                asset_id=row[1],
                label=row[2],
                facet=row[3],
                value=row[4],
                confidence=row[5],
                evidence=row[6],
                replaces=_outgoing(values, row[4], dictionary.limit(row[3]), word),
                fact_name=fact["fact_name"] if fact else None,
                fact_value=fact["fact_value"] if fact else None,
                created_at=row[8],
                dictionary=dictionary,
            )
        )

    # Failures with no proposal to judge.
    for row in conn.execute(
        """SELECT j.id, j.asset_id, a.label, j.attempts, j.last_error, j.updated_at
           FROM job j
           JOIN assets a ON a.id = j.asset_id
           WHERE j.status='failed_permanent'
             AND a.superseded_by IS NULL AND a.retired_at IS NULL
           ORDER BY j.updated_at DESC, j.id"""
    ).fetchall():
        items.append(
            _item(
                item_id=f"job:{row[0]}",
                category="failed",
                asset_id=row[1],
                label=row[2],
                facet="",
                value="",
                state="failed",
                attempts=row[3],
                error=row[4],
                job_id=row[0],
                created_at=row[5],
                dictionary=dictionary,
            )
        )

    order = {"conflict": 0, "uncertain": 1, "not_merged": 2, "failed": 3}
    items.sort(key=lambda item: (order[item["category"]], -float(item["confidence"]), item["label"]))
    counts = {
        "uncertain": sum(1 for item in items if item["category"] == "uncertain"),
        "conflict": sum(1 for item in items if item["category"] == "conflict"),
        "not_merged": sum(1 for item in items if item["category"] == "not_merged"),
        "failed": sum(1 for item in items if item["category"] == "failed"),
    }
    counts["total"] = len(items)
    return {"items": items, "counts": counts}


def _snapshot(conn, pairs: list[tuple[str, str]]) -> list[dict]:
    """Everything a change to these facets can touch, as it is now."""
    entries = []
    for asset_id, facet in dict.fromkeys(pairs):
        facets = _read_facets(conn, asset_id)
        if facets is None or facet not in FACET_NAMES:
            continue
        where = (asset_id, facet)
        entries.append(
            {
                "asset_id": asset_id,
                "facet": facet,
                "values": facets[facet],
                "hypotheses": [
                    {"id": row[0], "status": row[1], "promoted": row[2]}
                    for row in conn.execute(
                        "SELECT id, status, promoted FROM hypothesis WHERE asset_id=? AND facet=?",
                        where,
                    ).fetchall()
                ],
                "conflicts": [
                    {"id": row[0], "resolved": row[1]}
                    for row in conn.execute(
                        "SELECT id, resolved FROM conflict WHERE asset_id=? AND facet=?", where
                    ).fetchall()
                ],
                "corrections": [
                    {"value": row[0], "verdict": row[1], "created_at": row[2]}
                    for row in conn.execute(
                        "SELECT value, verdict, created_at FROM correction "
                        "WHERE asset_id=? AND facet=?",
                        where,
                    ).fetchall()
                ],
            }
        )
    return entries


def _facets_after(conn, entries: list[dict]) -> dict[str, dict]:
    """The tags each touched reference has now, so the app need not guess."""
    return {
        asset_id: facets
        for asset_id in dict.fromkeys(entry["asset_id"] for entry in entries)
        if (facets := _read_facets(conn, asset_id)) is not None
    }


def restore(conn, entries: list[dict], dictionary: Dictionary | None = None) -> dict:
    """Put back the rows an earlier accept, reject or edit answered with."""
    dictionary = dictionary or load_dictionary()
    restored: list[dict] = []
    errors: list[dict] = []
    with write_lock(conn):
        for entry in entries:
            asset_id, facet = entry["asset_id"], entry["facet"]
            facets = _read_facets(conn, asset_id)
            if facets is None or facet not in FACET_NAMES:
                errors.append({"asset_id": asset_id, "facet": facet, "error": "unknown asset"})
                continue
            facets[facet] = list(entry["values"])
            _write_facets(conn, asset_id, facets)
            for row in entry["hypotheses"]:
                conn.execute(
                    "UPDATE hypothesis SET status=?, promoted=? WHERE id=? AND asset_id=?",
                    (row["status"], int(row["promoted"]), row["id"], asset_id),
                )
            for row in entry["conflicts"]:
                conn.execute(
                    "UPDATE conflict SET resolved=? WHERE id=? AND asset_id=?",
                    (row["resolved"], row["id"], asset_id),
                )
            conn.execute(
                "DELETE FROM correction WHERE asset_id=? AND facet=?", (asset_id, facet)
            )
            for row in entry["corrections"]:
                _correction(conn, asset_id, facet, row["value"], row["verdict"], row["created_at"])
            restored.append({"asset_id": asset_id, "facet": facet})
    return {
        "restored": restored,
        "errors": errors,
        "facets": _facets_after(conn, entries),
        "queue": queue(conn, dictionary),
    }


def verdict(
    conn,
    claims: list[dict],
    dictionary: Dictionary | None = None,
) -> dict:
    """Accept or reject claims. `override_fact` lets Accept beat a measured fact."""
    dictionary = dictionary or load_dictionary()
    with write_lock(conn):
        undo = _snapshot(conn, [(c.get("asset_id"), c.get("facet")) for c in claims])
        outcome = _verdict(conn, claims, dictionary)
    return {
        **outcome,
        "undo": undo,
        "facets": _facets_after(conn, undo),
        "queue": queue(conn, dictionary),
    }


def _verdict(conn, claims: list[dict], dictionary: Dictionary) -> dict:
    moment = _now()
    accepted: list[dict] = []
    rejected: list[dict] = []
    errors: list[dict] = []

    for claim in claims:
        asset_id = claim.get("asset_id")
        facet = claim.get("facet") or ""
        value = claim.get("value") or ""
        action = claim.get("verdict")
        if not isinstance(asset_id, str) or not asset_id:
            errors.append({"asset_id": asset_id or "", "error": "asset_id is required"})
            continue
        if facet not in FACET_NAMES:
            errors.append({"asset_id": asset_id, "facet": facet, "error": "unknown facet"})
            continue
        if not isinstance(value, str) or not value.strip():
            errors.append({"asset_id": asset_id, "facet": facet, "error": "value is required"})
            continue
        if action not in {"accepted", "rejected"}:
            errors.append({"asset_id": asset_id, "facet": facet, "error": "verdict must be accepted or rejected"})
            continue
        facets = _read_facets(conn, asset_id)
        if facets is None:
            errors.append({"asset_id": asset_id, "facet": facet, "error": "unknown asset"})
            continue

        if action == "rejected":
            _reject(conn, asset_id, facet, value, moment)
            rejected.append({"asset_id": asset_id, "facet": facet, "value": value})
        else:
            problem = _accept(
                conn,
                asset_id,
                facet,
                value,
                moment,
                dictionary,
                override_fact=bool(claim.get("override_fact")),
            )
            if problem:
                errors.append({"asset_id": asset_id, "facet": facet, "error": problem})
                continue
            accepted.append({"asset_id": asset_id, "facet": facet, "value": value})

    return {"accepted": accepted, "rejected": rejected, "errors": errors}


def _reject(conn, asset_id: str, facet: str, value: str, moment: str) -> None:
    conn.execute(
        "UPDATE hypothesis SET status='rejected' WHERE asset_id=? AND facet=? AND value=?",
        (asset_id, facet, value),
    )
    # Rejecting a claim that had overridden a fact returns the conflict to
    # "fact wins"; the measured value is authoritative again.
    conn.execute(
        """UPDATE conflict SET resolved='fact'
           WHERE asset_id=? AND facet=? AND hypothesis_value=?""",
        (asset_id, facet, value),
    )
    facets = _read_facets(conn, asset_id) or {}
    facets[facet] = [item for item in facets.get(facet, []) if item != value]
    _write_facets(conn, asset_id, facets)
    _correction(conn, asset_id, facet, value, "rejected", moment)


def _accept(
    conn,
    asset_id: str,
    facet: str,
    value: str,
    moment: str,
    dictionary: Dictionary,
    *,
    override_fact: bool,
) -> str | None:
    """Add the tag. Returns why not when a measurement disagrees."""
    facts = _facts_by_asset(conn, {asset_id})[asset_id]
    found = _open_conflicts(conn, asset_id, facet, value, facts)
    word = class_word(found[0]["fact_name"], found[0]["fact_value"]) if found else None
    if found and not override_fact:
        return f"the file measures as {dictionary.label(facet, word)}"
    facets = _read_facets(conn, asset_id) or {}
    values = list(facets.get(facet, []))
    for outgoing in _outgoing(values, value, dictionary.limit(facet), word):
        _reject(conn, asset_id, facet, outgoing, moment)
        values.remove(outgoing)
    if value not in values:
        values.append(value)
    facets[facet] = values
    _write_facets(conn, asset_id, facets)
    conn.execute(
        """UPDATE conflict SET resolved='hypothesis'
           WHERE asset_id=? AND facet=? AND hypothesis_value=?""",
        (asset_id, facet, value),
    )
    conn.execute(
        """UPDATE hypothesis SET status='accepted', promoted=1
           WHERE asset_id=? AND facet=? AND value=?""",
        (asset_id, facet, value),
    )
    _correction(conn, asset_id, facet, value, "accepted", moment)
    return None


def edit(
    conn,
    changes: list[dict],
    dictionary: Dictionary | None = None,
) -> dict:
    """Remove, add or replace a value. Free text is allowed; cardinality is not."""
    dictionary = dictionary or load_dictionary()
    with write_lock(conn):
        undo = _snapshot(conn, [(c.get("asset_id"), c.get("facet")) for c in changes])
        outcome = _edit(conn, changes, dictionary)
    return {
        **outcome,
        "undo": undo,
        "facets": _facets_after(conn, undo),
        "queue": queue(conn, dictionary),
    }


def _edit(conn, changes: list[dict], dictionary: Dictionary) -> dict:
    moment = _now()
    updated: list[dict] = []
    errors: list[dict] = []

    for change in changes:
        asset_id = change.get("asset_id")
        facet = change.get("facet") or ""
        from_value = (change.get("from_value") or "").strip()
        to_value = (change.get("to_value") or "").strip()
        if not isinstance(asset_id, str) or not asset_id:
            errors.append({"asset_id": asset_id or "", "error": "asset_id is required"})
            continue
        if facet not in FACET_NAMES:
            errors.append({"asset_id": asset_id, "facet": facet, "error": "unknown facet"})
            continue
        if not from_value and not to_value:
            errors.append({"asset_id": asset_id, "facet": facet, "error": "nothing to change"})
            continue
        if len(to_value) > 40:
            errors.append({"asset_id": asset_id, "facet": facet, "error": "value allows at most 40 characters"})
            continue
        facets = _read_facets(conn, asset_id)
        if facets is None:
            errors.append({"asset_id": asset_id, "facet": facet, "error": "unknown asset"})
            continue
        values = list(facets.get(facet, []))

        if from_value and from_value in values:
            values.remove(from_value)
        if from_value:
            conn.execute(
                "UPDATE hypothesis SET status='rejected' WHERE asset_id=? AND facet=? AND value=?",
                (asset_id, facet, from_value),
            )
            _correction(conn, asset_id, facet, from_value, "rejected", moment)

        if to_value:
            if to_value not in values:
                limit = max(1, dictionary.limit(facet))
                if len(values) >= limit:
                    facets[facet] = values
                    _write_facets(conn, asset_id, facets)
                    errors.append(
                        {
                            "asset_id": asset_id,
                            "facet": facet,
                            "error": f"{facet} already holds {limit} value(s)",
                        }
                    )
                    continue
                values.append(to_value)
            conn.execute(
                """UPDATE hypothesis SET status='accepted', promoted=1
                   WHERE asset_id=? AND facet=? AND value=?""",
                (asset_id, facet, to_value),
            )
            _correction(conn, asset_id, facet, to_value, "accepted", moment)

        facets[facet] = values
        _write_facets(conn, asset_id, facets)
        updated.append(
            {"asset_id": asset_id, "facet": facet, "from": from_value or None, "to": to_value or None}
        )

    return {"updated": updated, "errors": errors}


def retry(conn, job_ids: list[str], dictionary: Dictionary | None = None) -> dict:
    """Requeue failed_permanent jobs with a fresh attempt budget."""
    dictionary = dictionary or load_dictionary()
    moment = _now()
    retried: list[dict] = []
    skipped: list[dict] = []

    for job_id in job_ids:
        if not isinstance(job_id, str) or not job_id:
            skipped.append({"job_id": job_id or "", "reason": "job_id is required"})
            continue
        row = conn.execute(
            "SELECT id, asset_id, status FROM job WHERE id=?", (job_id,)
        ).fetchone()
        if not row:
            skipped.append({"job_id": job_id, "reason": "unknown job"})
            continue
        if row[2] != "failed_permanent":
            skipped.append({"job_id": job_id, "reason": f"job is {row[2]}"})
            continue
        conn.execute(
            """UPDATE job SET status='queued', attempts=0, repairs=0, lease_misses=0,
               lease_batch_id=NULL, lease_expires_at=NULL, lease_started_at=NULL,
               last_error=NULL, updated_at=? WHERE id=?""",
            (moment, job_id),
        )
        retried.append({"job_id": job_id, "asset_id": row[1]})

    conn.commit()
    return {"retried": retried, "skipped": skipped, "queue": queue(conn, dictionary)}
