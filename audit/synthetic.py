"""Build a throwaway 500-node library for the Phase 1 map and perf gate.

The real database is opened read-only and copied. Every extra node is a
deterministic clone of an existing corpus asset: unique id, label, seed and
asset index, a jittered copy of its CLIP embedding, the same region and facts,
and a thumbnail path that only reads the real library. Layout is recomputed
once. Neither the live database nor the library is written to.

    python audit/synthetic.py
    python audit/synthetic.py --count 500 --out audit/.work/synthetic-500.db

The output file is throwaway and lives under `audit/.work/` (git ignored).
Run the audit sidecar against it with the real library:

    python audit/runtime.py --db audit/.work/synthetic-500.db \
        --library "%APPDATA%/com.fovica.app/library" --work audit/.work/runtime-500
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sidecar"))

from fovica.layout import compute_layout  # noqa: E402

WORK = ROOT / "audit" / ".work"


def default_db() -> Path:
    appdata = os.environ.get("APPDATA")
    if not appdata:
        raise SystemExit("APPDATA is not set; pass --db")
    return Path(appdata) / "com.fovica.app" / "fovica.db"


def default_out(count: int) -> Path:
    return WORK / f"synthetic-{count}.db"


def clone_embedding(blob: bytes, seed: int, spread: int = 5) -> bytes:
    """A nearby int8 vector: the clone belongs to the same family, not an identical twin."""
    rng = random.Random(seed)
    out = bytearray(len(blob))
    for index, byte in enumerate(blob):
        value = byte if byte < 128 else byte - 256
        jittered = max(-127, min(127, value + rng.randint(-spread, spread)))
        out[index] = jittered & 0xFF
    return bytes(out)


def copy_database(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        target.unlink()
    src = sqlite3.connect(f"file:{source.as_posix()}?mode=ro", uri=True)
    dst = sqlite3.connect(target)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()


def build(source: Path, target: Path, count: int) -> dict:
    if source.resolve() == target.resolve():
        raise SystemExit("refusing to overwrite the source database")
    copy_database(source, target)
    conn = sqlite3.connect(target)
    conn.row_factory = sqlite3.Row
    try:
        base_rows = [
            dict(row)
            for row in conn.execute(
                "SELECT * FROM assets WHERE superseded_by IS NULL AND retired_at IS NULL "
                "ORDER BY asset_index"
            )
        ]
        if not base_rows:
            raise SystemExit("source database has no live assets to duplicate")
        for row in base_rows:
            if row.get("embedding") is None:
                raise SystemExit(
                    f"source asset {row['id']} has no CLIP embedding; the synthetic "
                    "library requires an embedding on every node"
                )

        columns = [column for column in base_rows[0].keys() if column != "id"]
        insert_asset = (
            f"INSERT INTO assets ({', '.join(['id', *columns])}) "
            f"VALUES ({', '.join(['?'] * (len(columns) + 1))})"
        )
        source_columns = [
            row[1]
            for row in conn.execute("PRAGMA table_info(asset_sources)")
            if row[1] != "id"
        ]

        max_index = max(int(row["asset_index"]) for row in base_rows)
        made = 0
        needed = max(0, count - len(base_rows))
        for order in range(needed):
            base = base_rows[order % len(base_rows)]
            variant = order // len(base_rows) + 2
            asset_index = max_index + 1 + order
            asset_id = "ast_syn_" + hashlib.sha256(
                f"{asset_index}:{base['id']}".encode("utf-8")
            ).hexdigest()[:16]
            seeded = (int(base["seed"]) + 0x9E3779B1 * (order + 1)) & 0xFFFFFFFF
            clone = dict(base)
            clone["asset_index"] = asset_index
            clone["label"] = f"{base['label']} {variant}"
            clone["seed"] = seeded
            clone["embedding"] = clone_embedding(base["embedding"], seeded)
            conn.execute(
                insert_asset,
                [asset_id, *(clone[column] for column in columns)],
            )

            placeholders = ", ".join("?" for _ in source_columns)
            for source_row in conn.execute(
                "SELECT * FROM asset_sources WHERE asset_id = ? ORDER BY id", (base["id"],)
            ):
                conn.execute(
                    f"INSERT INTO asset_sources ({', '.join(source_columns)}) "
                    f"VALUES ({placeholders})",
                    [
                        asset_id if column == "asset_id" else source_row[column]
                        for column in source_columns
                    ],
                )
            conn.execute(
                "INSERT INTO fact (asset_id, name, value, unit, source, confidence, \"version\", ordinal, created_at) "
                "SELECT ?, name, value, unit, source, confidence, \"version\", ordinal, created_at "
                "FROM fact WHERE asset_id = ? ORDER BY id",
                (asset_id, base["id"]),
            )
            made += 1

        conn.execute("DELETE FROM layout_rows")
        conn.commit()

        started = time.perf_counter()
        layout = compute_layout(conn, force=True)
        layout_ms = round((time.perf_counter() - started) * 1000, 1)

        live = conn.execute(
            "SELECT COUNT(*) FROM assets WHERE superseded_by IS NULL AND retired_at IS NULL"
        ).fetchone()[0]
        regions = {
            row[0]: row[1]
            for row in conn.execute(
                "SELECT region, COUNT(*) FROM assets WHERE superseded_by IS NULL "
                "AND retired_at IS NULL GROUP BY region ORDER BY 2 DESC"
            )
        }
        embedded = conn.execute(
            "SELECT COUNT(*) FROM assets WHERE embedding IS NOT NULL "
            "AND superseded_by IS NULL AND retired_at IS NULL"
        ).fetchone()[0]
        layout_rows = conn.execute("SELECT COUNT(*) FROM layout_rows").fetchone()[0]
        summary = {
            "source": str(source),
            "output": str(target),
            "requested": count,
            "liveAssets": live,
            "clonesAdded": made,
            "embedded": embedded,
            "layoutRows": layout_rows,
            "layoutMs": layout_ms,
            "layoutVersion": layout.get("layoutVersion"),
            "regions": regions,
        }
        return summary
    finally:
        conn.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=default_db())
    parser.add_argument("--out", type=Path)
    parser.add_argument("--count", type=int, default=500)
    args = parser.parse_args()

    source = args.db.resolve()
    target = (args.out or default_out(args.count)).resolve()
    if not source.exists():
        raise SystemExit(f"database not found: {source}")
    if args.count < 1:
        raise SystemExit("--count must be at least 1")

    summary = build(source, target, args.count)
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
