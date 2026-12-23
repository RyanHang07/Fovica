"""Settings the sidecar has to enforce, so they live beside the library."""
from __future__ import annotations

LOCAL_ONLY = "local_only"


def local_only(conn) -> bool:
    """On unless it was explicitly turned off."""
    row = conn.execute("SELECT value FROM setting WHERE key=?", (LOCAL_ONLY,)).fetchone()
    return row is None or row[0] != "0"


def set_local_only(conn, enabled: bool) -> None:
    conn.execute(
        "INSERT INTO setting (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (LOCAL_ONLY, "1" if enabled else "0"),
    )
    conn.commit()
