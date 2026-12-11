"""Deterministic layout for the field.

The product groups references by what they are, so the map is laid out the same
way: one group, one lobe. This is a placement in three dimensions, not a flat
disc with decorative depth:

* group centres are distributed through a spherical volume with a
  golden-angle spiral, so lobes sit at different x, y and z positions;
* each group fills a small 3D ball around its centre with a spherical
  Fibonacci spiral, ordered by kind so like still sits beside like;
* z is normalised to [-1, 1] for the renderer. The scene maps it back to a
  world depth comparable with x and y, then packs every pair of nodes apart in
  all three axes.

Nothing here depends on row order or on a model, so the same library always
produces the same field. `LAYOUT_ALGORITHM` is part of the persisted layout
version: an older database recomputes itself on startup.
"""
from __future__ import annotations

import math
import threading

KIND_ORDER = ["image", "font", "pdf", "web"]
MAX_RADIUS = 340.0
GOLDEN = math.pi * (3 - math.sqrt(5))
# Must match `DEPTH` in app/src/field/scene.ts. A node at z=1 is one world
# depth unit toward/away from the camera.
DEPTH_UNITS = 260.0
LAYOUT_ALGORITHM = 2


def _sphere_point(index: int, count: int, phase: float = 0.0) -> tuple[float, float, float]:
    """Evenly spread a point on a unit sphere (spherical Fibonacci)."""
    polar = math.acos(max(-1.0, min(1.0, 1.0 - 2.0 * (index + 0.5) / count)))
    azimuth = index * GOLDEN + phase
    ring = math.sin(polar)
    return ring * math.cos(azimuth), ring * math.sin(azimuth), math.cos(polar)


def _stable(text: str) -> int:
    """Stable small integer for a name. `hash()` is salted per process."""
    total = 0
    for index, char in enumerate(text):
        total = (total * 131 + ord(char) + index) % 8191
    return total


def _read(conn) -> dict:
    rows = conn.execute(
        "SELECT asset_id, x, y, z, revision, layout_version FROM layout_rows "
        "ORDER BY asset_id"
    ).fetchall()
    items = [
        {
            "assetId": r[0],
            "x": r[1],
            "y": r[2],
            "z": r[3] if r[3] is not None else 0.0,
            "revision": r[4],
            "layoutVersion": r[5],
        }
        for r in rows
    ]
    version = max((item["layoutVersion"] or 1 for item in items), default=1)
    return {
        "rows": items,
        "layoutVersion": version,
        "computedAt": "",
        "meta": {"computedMs": 0, "assetCount": len(items)},
    }


def compute_layout(conn, force: bool = False) -> dict:
    rows = conn.execute(
        "SELECT id, region, region_index, kind, seed FROM assets ORDER BY asset_index"
    ).fetchall()
    count = len(rows)
    if count == 0:
        conn.execute("DELETE FROM layout_rows")
        conn.commit()
        return _read(conn)

    existing = conn.execute(
        "SELECT COUNT(*), MAX(layout_version) FROM layout_rows"
    ).fetchone()
    if (
        not force
        and existing[0] == count
        and existing[0] > 0
        and (existing[1] or 0) >= LAYOUT_ALGORITHM
    ):
        return _read(conn)

    version = int((existing[1] or 0) + 1)

    groups: dict[str, list[tuple]] = {}
    for row in rows:
        groups.setdefault(row[1], []).append(row)

    # Largest groups take the steadiest anchors. The anchor is a direction on
    # a sphere, so depth is a layout axis rather than a value invented later by
    # the renderer. Anchors grow outward with rank, keeping the big lobes near
    # the middle of the cloud while the smaller groups orbit in front/behind.
    ranked = sorted(
        groups.items(),
        key=lambda item: (-len(item[1]), item[0]),
    )
    total = len(ranked)
    anchor_of: dict[str, tuple[float, float, float]] = {}
    for rank, (name, _members) in enumerate(ranked):
        t = math.sqrt((rank + 0.55) / max(1, total))
        radius = 70.0 + t * 245.0 if total > 1 else 0.0
        jitter = ((rank * 2654435761) % 1000) / 1000.0
        direction = _sphere_point(rank, total, phase=(jitter - 0.5) * 0.24)
        anchor_depth = min(0.85, (radius / DEPTH_UNITS) * 0.78)
        anchor_of[name] = (
            direction[0] * radius,
            direction[1] * radius,
            direction[2] * anchor_depth,
        )

    positions: dict[str, tuple[float, float, float]] = {}
    for name, members in groups.items():
        anchor_x, anchor_y, anchor_z = anchor_of[name]
        # One group is one lobe. Kind orders the spiral so like sits beside like,
        # but it never grows its own offset: groups have to stay separated in a
        # field that already holds ten of them.
        ordered = sorted(
            members,
            key=lambda row: (
                KIND_ORDER.index(row[3]) if row[3] in KIND_ORDER else 99,
                row[4] or 0,
                row[0],
            ),
        )
        # A shallow ball, not a disc: the local z spread is comparable to the
        # local x/y spread, so rotating the camera reveals real structure
        # inside each lobe.
        lobe_radius = 26.0 + 2.4 * math.sqrt(len(ordered))
        salt = _stable(name)
        for index, row in enumerate(ordered):
            u = (index + 0.5) / len(ordered)
            radius = lobe_radius * (0.35 + 0.65 * (u ** (1.0 / 3.0)))
            direction = _sphere_point(
                index,
                len(ordered),
                phase=(salt / 8191.0) * math.tau,
            )
            local_x = direction[0] * radius
            local_y = direction[1] * radius
            local_z = direction[2] * radius
            x = anchor_x + local_x
            y = anchor_y + local_y
            z = anchor_z + local_z / DEPTH_UNITS
            positions[row[0]] = (x, y, max(-1.0, min(1.0, z)))

    # Clamp the whole field into a sane radius without destroying relative order.
    furthest = max((math.hypot(x, y) for x, y, _ in positions.values()), default=0.0)
    scale = MAX_RADIUS / furthest if furthest > MAX_RADIUS else 1.0

    payload = [
        (asset_id, x * scale, y * scale, z, 1, version)
        for asset_id, (x, y, z) in positions.items()
    ]
    conn.execute("DELETE FROM layout_rows")
    conn.executemany(
        "INSERT INTO layout_rows (asset_id, x, y, z, revision, layout_version) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        payload,
    )
    conn.commit()
    return _read(conn)


def schedule_recompute(db_path: str) -> None:
    """Recompute off the request path so ingest never waits on layout.

    The worker opens its own connection: SQLite connections are not safe to share
    across threads even with `check_same_thread=False`, and a background write
    should not race the request thread's transaction.
    """

    def work():
        from .db.connection import open_db

        conn = open_db(db_path)
        try:
            compute_layout(conn, force=True)
        except Exception as exc:  # pragma: no cover - logged by caller
            print(f"[fovica] layout recompute failed: {exc}", flush=True)
        finally:
            conn.close()

    threading.Thread(target=work, name="fovica-layout", daemon=True).start()
