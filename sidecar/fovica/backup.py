"""Library backups: a full export, and automatic copies before an upgrade."""
from __future__ import annotations

import json
import os
import shutil
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path

from .db.migrations import schema_version
from .sourcing.backup import library_index, snapshot, verify

KEEP = 5
AUTO_PREFIX = "fovica-before-upgrade-"

RESTORE = """To restore this backup:

1. Close Fovica.
2. Open %APPDATA%\\com.fovica.app and move its fovica.db, fovica.db-wal,
   fovica.db-shm and library somewhere safe.
3. Copy fovica.db and the library folder from here into it.

settings.json is a record of your settings and renamed groups. Fovica does not
read it back, so set those again in the app.
"""


def _stamp() -> str:
    return datetime.now().strftime("%Y-%m-%d-%H%M%S-%f")[:-3]


def before_upgrade(db_path: str, schema_path: str) -> Path | None:
    """Copy a library whose structure is about to change. Keeps the last 5."""
    source = Path(db_path)
    if not source.exists():
        return None
    with closing(sqlite3.connect(db_path)) as conn:
        has_assets = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='assets'"
        ).fetchone()
        if not has_assets or not conn.execute("SELECT 1 FROM assets LIMIT 1").fetchone():
            return None
        if conn.execute("PRAGMA user_version").fetchone()[0] == schema_version(schema_path):
            return None
    folder = source.parent / "backups"
    copy = folder / f"{AUTO_PREFIX}{_stamp()}.db"
    snapshot(source, copy)
    if verify(copy)["integrity"] != "ok":
        copy.unlink(missing_ok=True)
        raise RuntimeError("the copy made before upgrading the library is damaged")
    for old in sorted(folder.glob(f"{AUTO_PREFIX}*.db"))[:-KEEP]:
        old.unlink(missing_ok=True)
    return copy


def export(db_path: str, library_path: str, directory: str, settings: dict) -> dict:
    """Write the database and every library file to a new folder in `directory`."""
    parent = Path(directory)
    if not parent.is_absolute() or not parent.is_dir():
        raise ValueError("choose an existing folder")
    library = Path(library_path).resolve()
    if parent.resolve() == library or library in parent.resolve().parents:
        raise ValueError("choose a folder outside the library")

    needed = library_index(library)["bytes"] + os.path.getsize(db_path)
    if shutil.disk_usage(parent).free < needed * 1.05:
        raise ValueError("not enough free space in that folder")

    folder = parent / f"Fovica backup {_stamp()}"
    folder.mkdir()
    try:
        snapshot(db_path, folder / "fovica.db")
        counts = verify(folder / "fovica.db")
        if counts["integrity"] != "ok":
            raise RuntimeError("the copied database is damaged")
        shutil.copytree(library, folder / "library")
        copied = library_index(folder / "library")
        (folder / "settings.json").write_text(json.dumps(settings, indent=2), encoding="utf-8")
        (folder / "How to restore.txt").write_text(RESTORE, encoding="utf-8")
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)  # only the folder made above
        raise
    return {
        "folder": str(folder),
        "assets": counts["assets"],
        "files": copied["files"],
        "bytes": copied["bytes"] + os.path.getsize(folder / "fovica.db"),
    }
