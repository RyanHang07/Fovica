"""Measure the map's pixel luminance from audit screenshots.

The panel occupies the right side; only the exposed map area is sampled. Prints
JSON and writes `luminance.json` beside the screenshots.

    python audit/luminance.py audit/artifacts/<run>/screenshots/clarity
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from PIL import Image


def stats(values: list[float]) -> dict[str, float]:
    values.sort()
    total = len(values)

    def at(q: float) -> float:
        return round(values[min(total - 1, max(0, round(q * (total - 1))))], 2)

    return {
        "mean": round(sum(values) / total, 2),
        "p10": at(0.1),
        "median": at(0.5),
        "p90": at(0.9),
        "p99": at(0.99),
        "nearBlackUnder8": round(sum(1 for value in values if value < 8) / total, 4),
        "darkUnder24": round(sum(1 for value in values if value < 24) / total, 4),
        "brightOver200": round(sum(1 for value in values if value > 200) / total, 4),
    }


def measure(path: Path) -> dict:
    image = Image.open(path).convert("RGB")
    width, height = image.size
    # Right window starts at 1440 - 625 px at 1440×900. Keep a margin so the
    # panel edge and its shadow never enter the sample.
    left = int(width * 0.02)
    right = int(width * 0.55)
    top = int(height * 0.12)
    bottom = int(height * 0.9)
    crop = image.crop((left, top, right, bottom))
    pixels = list(crop.getdata())
    luminance = [0.2126 * r + 0.7152 * g + 0.0722 * b for r, g, b in pixels]
    return {
        "file": path.name,
        "size": [width, height],
        "sample": [left, top, right, bottom],
        **stats(luminance),
    }


def main(argv: list[str]) -> int:
    target = Path(argv[1]) if len(argv) > 1 else None
    if not target or not target.is_dir():
        print(__doc__, file=sys.stderr)
        return 2
    files = sorted(target.glob("*.png"))
    rows = [measure(path) for path in files]
    payload = {"dir": str(target), "images": rows}
    (target / "luminance.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(json.dumps(payload, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
