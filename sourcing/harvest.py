#!/usr/bin/env python3
"""Run the allowlist-gated gallery harvest from the repository root.

    python sourcing/harvest.py --check        # validate the gate, no network
    python sourcing/harvest.py --dry-run      # show rows, write nothing
    python sourcing/harvest.py                # append new links to the queue

The collector rules and the terms gate live in `sourcing/allowlist.json`.
Nothing is enabled until a platform's terms have been read and recorded there.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sidecar"))

from fovica.sourcing.harvest import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
