"""Apply the reviewed tag, title and capture changes to one library database.

Reads the plan the preview was built from. Stops without writing anything when
a reference no longer looks the way it did in the preview. Titles keep the
imported one, captures that are set aside are hidden (`retired_at`) and keep
their rows, and the map keeps every other position.

    python audit/apply_better_tags.py --db <db> --plan <plan.json> [--write]
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from collections import Counter
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sidecar"))

from fovica import colors  # noqa: E402
from fovica.backup import before_upgrade  # noqa: E402
from fovica.db.connection import open_db  # noqa: E402
from fovica.db.migrations import run_migrations  # noqa: E402
from fovica.seed import sync_region_defs  # noqa: E402

SCHEMA = ROOT / "sidecar" / "fovica" / "db" / "schema.sql"
MEASURED = ("hue", "color_treatment")


def apply(conn, plan: list[dict]) -> Counter:
    now = datetime.now(timezone.utc).isoformat()
    done: Counter = Counter()
    for item in plan:
        key = item["id"]
        label, facets = conn.execute(
            "SELECT label, facets_json FROM assets WHERE id=?", (key,)
        ).fetchone()
        if label != item["label"] or json.loads(facets) != item["facets"]:
            raise SystemExit(f"{label} changed since the preview; nothing was written")

        first = conn.execute(
            "SELECT COALESCE(MAX(ordinal), -1) FROM fact WHERE asset_id=? AND name='color_share'",
            (key,),
        ).fetchone()[0]
        if first < 0:
            conn.executemany(
                "INSERT INTO fact (asset_id, name, value, unit, source, ordinal, created_at) "
                "VALUES (?,?,?,?,'pillow',?,?)",
                [(key, *row, now) for row in colors.to_facts(item["colors"])],
            )
        if item["aside"]:
            conn.execute("UPDATE assets SET retired_at=? WHERE id=?", (now, key))
            conn.execute("DELETE FROM layout_rows WHERE asset_id=?", (key,))
            done["set aside"] += 1
            continue

        new = item["new_facets"]
        if new != item["facets"]:
            conn.execute("UPDATE assets SET facets_json=? WHERE id=?", (json.dumps(new), key))
            done["tags changed"] += 1
        if item["new_label"] != label:
            conn.execute(
                "UPDATE assets SET label=?, original_label=? WHERE id=?",
                (item["new_label"], label, key),
            )
            done["titles"] += 1

        # Keep each claim in step with whether its tag is on the reference.
        for claim, facet, value, status in conn.execute(
            "SELECT id, facet, value, status FROM hypothesis WHERE asset_id=? AND status!='rejected'",
            (key,),
        ).fetchall():
            if value in new.get(facet, []):
                conn.execute(
                    "UPDATE hypothesis SET status='accepted', promoted=1 WHERE id=?", (claim,)
                )
            elif facet in MEASURED or value in item["facets"].get(facet, []):
                conn.execute(
                    "UPDATE hypothesis SET status='rejected', promoted=0 WHERE id=?", (claim,)
                )
                done["claims settled"] += 1
    sync_region_defs(conn)
    return done


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    parser.add_argument("--plan", required=True)
    parser.add_argument("--write", action="store_true", help="without it, nothing is kept")
    args = parser.parse_args()
    plan = json.loads(Path(args.plan).read_text(encoding="utf-8"))
    if not args.write:
        # Rehearse on a copy in memory, so an older database layout works too.
        with closing(sqlite3.connect(":memory:")) as copy:
            with closing(sqlite3.connect(f"{Path(args.db).resolve().as_uri()}?mode=ro", uri=True)) as source:
                source.backup(copy)
            run_migrations(copy, str(SCHEMA))
            print(dict(apply(copy, plan)))
        print("dry run: nothing was written")
        return

    print("backup:", before_upgrade(args.db, str(SCHEMA)))
    with closing(open_db(args.db)) as conn:
        run_migrations(conn, str(SCHEMA))
        conn.execute("BEGIN IMMEDIATE")
        try:
            print(dict(apply(conn, plan)))
        except BaseException:
            conn.rollback()
            raise
        conn.commit()


if __name__ == "__main__":
    main()
