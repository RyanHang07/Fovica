#!/usr/bin/env python3
"""Snapshot the real Fovica database before the first bulk capture run.

    python sourcing/backup.py --check    # verify the live DB, no copy
    python sourcing/backup.py            # copy DB + library index to sourcing/backups/

Copies the database with SQLite's online backup API and writes an index of the
library. Screenshot files are not copied; the index says which files belong to
the snapshot.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sidecar"))

from fovica.sourcing.backup import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
