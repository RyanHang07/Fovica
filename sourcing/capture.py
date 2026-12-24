#!/usr/bin/env python3
"""Capture reviewed queue rows through a running sidecar.

    python sourcing/capture.py --dry-run            # show the batches, no calls
    python sourcing/capture.py --skip <url>         # drop a reviewed row
    FOVICA_API=http://127.0.0.1:PORT FOVICA_TOKEN=… python sourcing/capture.py

The sidecar does the capture, robots check, embedding and database write; this
bridge only posts targets and records each row's outcome in `queue-state.json`.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sidecar"))

from fovica.sourcing.capture import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
