"""Review queue and the user-facing correction path.

The queue is derived, never materialised. `hypothesis`, `conflict` and `job`
rows already record what happened, and `correction` is the durable memory that
stops a rejected pair from returning after a later agent run.

Four queues are exposed:

* `uncertain`  — pending claims below 0.5 confidence (the agent's own hedge);
* `conflict`   — a measured fact beat a `type_style` claim, and the user may
                 override that fact deliberately;
* `not_merged` — agent-accepted claims that had no free cardinality slot.
                 Once the user accepts one, its durable correction makes it
                 terminal, so it does not return here on a later refresh;
* `failed`     — jobs that exhausted their retry budget.

All writes are idempotent: accepting or rejecting the same pair twice changes
nothing beyond the timestamp.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

from .enrich.dictionary import FACET_NAMES, Dictionary, load_dictionary

UNCERTAIN_CONFIDENCE = 0.5

# Mirrors `enrich.payload`: the OS/2 classes are numbers, the facet is words.
_WIDTH_WORDS = {"condensed": range(1, 4), "extended": range(6, 10)}
_WEIGHT_WORDS = {
    "light": lambda value: value < 350,
    "bold": lambda value: 550 <= value <= 750,
    "black": lambda value: value > 750,
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _thumbnail(asset_id: str) -> str:
    return f"/api/v1/thumbnails/{asset_id}"


def _fact_word(fact_name: str, fact_value: str) -> str | None:
    try:
        number = int(float(fact_value))
    except (TypeError, ValueError):
        return None
    if fact_name == "width_class":
        for word, span in _WIDTH_WORDS.items():
            if number in span:
                return word
    if fact_name == "weight_class":
        for word, matches in _WEIGHT_WORDS.items():
            if matches(number):
                return word
    return None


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
        "fact_name": fact_name,
        "fact_value": fact_value,
        "fact_value_label": (
            dictionary.label("type_style", _fact_word(fact_name, fact_value))
            if fact_name and fact_value and _fact_word(fact_name, fact_value)
            else None
        ),
        "job_id": job_id,
        "attempts": int(attempts or 0),
        "error": error,
        "created_at": created_at,
    }


def queue(conn, dictionary: Dictionary | None = None) -> dict:
    """Return every review row plus per-section counts."""
    dictionary = dictionary or load_dictionary()
    items: list[dict] = []
    seen: set[tuple[str, str, str]] = set()

    # Uncertain: the agent said it was not sure. Newest run wins when a pair
    # appears more than once.
    for row in conn.execute(
        """SELECT h.id, h.asset_id, a.label, h.facet, h.value, h.confidence,
                  h.evidence, h.status, h.promoted, h.created_at
           FROM hypothesis h
           JOIN assets a ON a.id = h.asset_id
           WHERE h.status='pending' AND h.confidence < ?
           ORDER BY h.created_at DESC, h.id""",
        (UNCERTAIN_CONFIDENCE,),
    ).fetchall():
        key = (row[1], row[3], row[4])
        if key in seen:
            continue
        seen.add(key)
        items.append(
            _item(
                item_id=f"hyp:{row[0]}",
                category="uncertain",
                asset_id=row[1],
                label=row[2],
                facet=row[3],
                value=row[4],
                confidence=row[5],
                evidence=row[6],
                state=row[7],
                promoted=row[8],
                created_at=row[9],
                dictionary=dictionary,
            )
        )

    # Accepted by the agent but the facet was already full. A user-accepted
    # claim leaves this list for good: its accepted correction is terminal even
    # though accepting does not promote the value into the facet.
    for row in conn.execute(
        """SELECT h.id, h.asset_id, a.label, h.facet, h.value, h.confidence,
                  h.evidence, h.status, h.promoted, h.created_at
           FROM hypothesis h
           JOIN assets a ON a.id = h.asset_id
           WHERE h.status='accepted' AND h.promoted=0
             AND NOT EXISTS (
               SELECT 1 FROM correction c
               WHERE c.asset_id=h.asset_id AND c.facet=h.facet
                 AND c.value=h.value AND c.verdict='accepted'
             )
           ORDER BY h.created_at DESC, h.id"""
    ).fetchall():
        key = (row[1], row[3], row[4])
        if key in seen:
            continue
        seen.add(key)
        items.append(
            _item(
                item_id=f"hyp:{row[0]}",
                category="not_merged",
                asset_id=row[1],
                label=row[2],
                facet=row[3],
                value=row[4],
                confidence=row[5],
                evidence=row[6],
                state=row[7],
                promoted=row[8],
                created_at=row[9],
                dictionary=dictionary,
            )
        )

    # Fact conflicts that have not been overridden yet. A conflict whose
    # hypothesis the user has already rejected is no longer actionable.
    conflicts_seen: set[tuple[str, str, str]] = set()
    for row in conn.execute(
        """SELECT c.id, c.asset_id, a.label, c.facet, c.hypothesis_value,
                  c.fact_name, c.fact_value, c.created_at,
                  (SELECT h.confidence FROM hypothesis h
                    WHERE h.asset_id=c.asset_id AND h.facet=c.facet
                      AND h.value=c.hypothesis_value
                    ORDER BY h.created_at DESC LIMIT 1),
                  (SELECT h.evidence FROM hypothesis h
                    WHERE h.asset_id=c.asset_id AND h.facet=c.facet
                      AND h.value=c.hypothesis_value
                    ORDER BY h.created_at DESC LIMIT 1),
                  (SELECT h.id FROM hypothesis h
                    WHERE h.asset_id=c.asset_id AND h.facet=c.facet
                      AND h.value=c.hypothesis_value
                    ORDER BY h.created_at DESC LIMIT 1),
                  (SELECT h.status FROM hypothesis h
                    WHERE h.asset_id=c.asset_id AND h.facet=c.facet
                      AND h.value=c.hypothesis_value
                    ORDER BY h.created_at DESC LIMIT 1)
           FROM conflict c
           JOIN assets a ON a.id = c.asset_id
           WHERE c.resolved='fact'
           ORDER BY c.created_at DESC, c.id"""
    ).fetchall():
        key = (row[1], row[3], row[4])
        if key in conflicts_seen or row[11] == "rejected":
            continue
        conflicts_seen.add(key)
        items.append(
            _item(
                item_id=f"cnf:{row[0]}",
                category="conflict",
                asset_id=row[1],
                label=row[2],
                facet=row[3],
                value=row[4],
                confidence=row[8] or 0.0,
                evidence=row[9] or "",
                state="pending",
                promoted=False,
                fact_name=row[5],
                fact_value=row[6],
                created_at=row[7],
                dictionary=dictionary,
            )
        )

    # Failures with no proposal to judge.
    for row in conn.execute(
        """SELECT j.id, j.asset_id, a.label, j.attempts, j.last_error, j.updated_at
           FROM job j
           JOIN assets a ON a.id = j.asset_id
           WHERE j.status='failed_permanent'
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
    counts["actionable"] = counts["uncertain"] + counts["conflict"] + counts["failed"]
    counts["total"] = len(items)
    return {"items": items, "counts": counts}


def verdict(
    conn,
    claims: list[dict],
    dictionary: Dictionary | None = None,
) -> dict:
    """Accept or reject claims. `override_fact` lets Accept beat a measured fact."""
    dictionary = dictionary or load_dictionary()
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
            _accept(
                conn,
                asset_id,
                facet,
                value,
                moment,
                dictionary,
                override_fact=bool(claim.get("override_fact")),
            )
            accepted.append({"asset_id": asset_id, "facet": facet, "value": value})

    conn.commit()
    return {
        "accepted": accepted,
        "rejected": rejected,
        "errors": errors,
        "queue": queue(conn, dictionary),
    }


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
) -> None:
    conn.execute(
        "UPDATE hypothesis SET status='accepted' WHERE asset_id=? AND facet=? AND value=?",
        (asset_id, facet, value),
    )
    if override_fact:
        facets = _read_facets(conn, asset_id) or {}
        values = list(facets.get(facet, []))
        rows = conn.execute(
            """SELECT fact_name, fact_value FROM conflict
               WHERE asset_id=? AND facet=? AND hypothesis_value=?""",
            (asset_id, facet, value),
        ).fetchall()
        for fact_name, fact_value in rows:
            word = _fact_word(fact_name, fact_value)
            if word and word != value:
                values = [item for item in values if item != word]
        if value not in values:
            limit = max(1, dictionary.limit(facet))
            while len(values) >= limit:
                values.pop()
            values.append(value)
        facets[facet] = values
        _write_facets(conn, asset_id, facets)
        conn.execute(
            """UPDATE conflict SET resolved='hypothesis'
               WHERE asset_id=? AND facet=? AND hypothesis_value=?""",
            (asset_id, facet, value),
        )
        conn.execute(
            "UPDATE hypothesis SET promoted=1 WHERE asset_id=? AND facet=? AND value=?",
            (asset_id, facet, value),
        )
    _correction(conn, asset_id, facet, value, "accepted", moment)


def edit(
    conn,
    changes: list[dict],
    dictionary: Dictionary | None = None,
) -> dict:
    """Remove, add or replace a value. Free text is allowed; cardinality is not."""
    dictionary = dictionary or load_dictionary()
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

    conn.commit()
    return {"updated": updated, "errors": errors, "queue": queue(conn, dictionary)}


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
