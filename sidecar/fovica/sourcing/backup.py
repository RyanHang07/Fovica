"""Pre-bulk backup: a consistent DB snapshot plus a library index.

Bulk capture writes through the sidecar, never by editing SQLite. This script
takes a snapshot with sqlite3's online backup API (safe while the app is
running), writes an index of the library files so a restore knows what belongs
to the snapshot, and verifies the copy before printing where it went.

It copies the database, not the library: screenshots are large and the index
plus a filesystem copy is enough to reconstruct.
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path


def default_data_dir() -> Path:
    """Match the desktop app's `app_data_dir` resolution."""
    if os.name == "nt":
        base = os.environ.get("APPDATA") or (Path.home() / "AppData" / "Roaming")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local" / "share")
    return Path(base) / "com.fovica.app"


def default_paths() -> tuple[Path, Path]:
    data = default_data_dir()
    db = Path(os.environ.get("FOVICA_DB") or data / "fovica.db")
    library = Path(os.environ.get("FOVICA_LIBRARY") or data / "library")
    return db, library


def snapshot(db_path: str | os.PathLike, dest_path: str | os.PathLike) -> None:
    """One consistent SQLite copy, even while the sidecar holds the DB open."""
    dest = Path(dest_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(str(db_path))) as source, closing(
        sqlite3.connect(str(dest))
    ) as target:
        source.backup(target)


def verify(db_path: str | os.PathLike) -> dict:
    """Integrity and counts for the DB (live or copied)."""
    with closing(sqlite3.connect(str(db_path))) as conn:
        integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
        assets = conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0]
        embedded = conn.execute(
            "SELECT COUNT(*) FROM assets WHERE embedding IS NOT NULL"
        ).fetchone()[0]
        sources = conn.execute("SELECT COUNT(*) FROM asset_sources").fetchone()[0]
    return {
        "integrity": integrity,
        "assets": assets,
        "embedded": embedded,
        "sources": sources,
    }


def library_index(library_path: str | os.PathLike) -> dict:
    """Every file under the library, relative to it, with size and mtime."""
    root = Path(library_path)
    entries: list[dict] = []
    total = 0
    if root.exists():
        for path in sorted(root.rglob("*")):
            if not path.is_file():
                continue
            try:
                stat = path.stat()
            except OSError:
                continue
            total += stat.st_size
            entries.append(
                {
                    "path": path.relative_to(root).as_posix(),
                    "bytes": stat.st_size,
                    "mtime": int(stat.st_mtime),
                }
            )
    return {
        "root": str(root),
        "files": len(entries),
        "bytes": total,
        "entries": entries,
    }


def backup(
    db_path: str | os.PathLike,
    library_path: str | os.PathLike,
    dest_dir: str | os.PathLike,
    *,
    now: datetime | None = None,
) -> dict:
    """Write `fovica.db`, `library-index.json` and `meta.json` to `dest_dir`."""
    db_path = Path(db_path)
    if not db_path.exists():
        raise FileNotFoundError(f"no database at {db_path}")
    dest = Path(dest_dir)
    if dest.exists() and any(dest.iterdir()):
        raise FileExistsError(f"{dest} is not empty")

    dest.mkdir(parents=True, exist_ok=True)
    snapshot(db_path, dest / "fovica.db")
    counts = verify(dest / "fovica.db")
    if counts["integrity"] != "ok":
        raise RuntimeError(f"copied database failed integrity_check: {counts}")

    index = library_index(library_path)
    (dest / "library-index.json").write_text(
        json.dumps(index, indent=2) + "\n", encoding="utf-8"
    )
    taken = (now or datetime.now(timezone.utc)).strftime("%Y%m%dT%H%M%SZ")
    meta = {
        "taken_at": taken,
        "source_db": str(db_path),
        "source_library": str(library_path),
        **counts,
        "library_files": index["files"],
        "library_bytes": index["bytes"],
    }
    (dest / "meta.json").write_text(
        json.dumps(meta, indent=2) + "\n", encoding="utf-8"
    )
    return {"dest": str(dest), **meta}


def main(argv: list[str] | None = None) -> int:
    db_default, library_default = default_paths()
    parser = argparse.ArgumentParser(
        prog="sourcing/backup.py",
        description="Snapshot the Fovica database before a bulk capture run.",
    )
    parser.add_argument("--db", default=str(db_default))
    parser.add_argument("--library", default=str(library_default))
    parser.add_argument(
        "--dest",
        default=None,
        help="backup directory (default: sourcing/backups/<UTC timestamp>)",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="verify the live database and print counts without copying",
    )
    args = parser.parse_args(argv)

    try:
        if args.check:
            print(json.dumps(verify(args.db), indent=2))
            return 0
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        dest = args.dest or os.path.join("sourcing", "backups", stamp)
        summary = backup(args.db, args.library, dest)
    except (OSError, RuntimeError, sqlite3.Error) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":  # pragma: no cover - exercised through the wrapper
    raise SystemExit(main())
