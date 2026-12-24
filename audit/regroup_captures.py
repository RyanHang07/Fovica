"""Move captures out of the wrong Warm, Cool or Rose group.

Those groups were set from wrong color angles. This applies the current rule to
the captures in them, then lays the map out again. Captures in Light, Mid-tone
and Dark that the rule would move are only listed, unless --all is given.

    python audit/regroup_captures.py --db <db> [--all] [--write --backup <new file>]
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sidecar"))

from fovica.db.connection import open_db  # noqa: E402
from fovica.db.repo import AssetRepo  # noqa: E402
from fovica.layout import compute_layout  # noqa: E402
from fovica.seed import sync_region_defs  # noqa: E402
from fovica.sourcing.backup import snapshot, verify  # noqa: E402
from fovica.taxonomy import derive_capture  # noqa: E402

COLOR_GROUPS = ("capture_warm", "capture_cool", "capture_rose")


def regroup(conn, everywhere: bool = False) -> tuple[int, list[str]]:
    repo = AssetRepo(conn)
    moved, listed = 0, []
    for key, label, region in conn.execute(
        "SELECT id, label, region FROM assets WHERE region LIKE 'capture_%' "
        "AND superseded_by IS NULL AND retired_at IS NULL ORDER BY asset_index"
    ).fetchall():
        measured = [f for f in repo.facts_for(key) if not f["source"].startswith("derived")]
        new = derive_capture(measured)
        if new["region"] == region:
            continue
        if region not in COLOR_GROUPS and not everywhere:
            listed.append(f"{label}: {region} -> {new['region']}")
            continue
        conn.execute(
            "UPDATE assets SET region=?, region_name=?, region_index=? WHERE id=?",
            (new["region"], new["region_name"], new["region_index"], key),
        )
        conn.execute(
            "UPDATE fact SET value=? WHERE asset_id=? AND name='region_basis'",
            (f"{new['region']}: {new['basis']['region']}", key),
        )
        print(f"  {label}: {region} -> {new['region']}")
        moved += 1
    sync_region_defs(conn)
    compute_layout(conn, force=True)  # commits the moves and the new map together
    return moved, listed


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    parser.add_argument("--all", action="store_true", help="also move out of Light, Mid-tone, Dark")
    parser.add_argument("--backup", help="where to copy the database first")
    parser.add_argument("--write", action="store_true", help="without it, nothing is kept")
    args = parser.parse_args()
    if args.write:
        if not args.backup or Path(args.backup).exists():
            raise SystemExit("--write needs --backup with a new file name")
        snapshot(args.db, args.backup)
        report = verify(args.backup)
        print("backup:", args.backup, report)
        if report["integrity"] != "ok":
            raise SystemExit("the backup is not readable; nothing was written")
        conn = open_db(args.db)
    else:
        conn = sqlite3.connect(":memory:")
        source = sqlite3.connect(f"{Path(args.db).resolve().as_uri()}?mode=ro", uri=True)
        with closing(source):
            source.backup(conn)
    with closing(conn):
        moved, listed = regroup(conn, args.all)
        print("moved:", moved)
        print("groups:", conn.execute("SELECT name, count FROM region_defs").fetchall())
        print("left in place:", *listed, sep="\n  ")
    if not args.write:
        print("dry run: nothing was written")


if __name__ == "__main__":
    main()
