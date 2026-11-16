#!/usr/bin/env python3
"""Check the corpus manifest against the files on disk.

This is intentionally factual: it verifies counts, hashes, licences and the
three demo pairs. It does not guess facet labels.

    python corpus/verify.py
"""

from __future__ import annotations

import hashlib
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "corpus" / "manifest.jsonl"

EXPECTED = {
    "image": 40,
    "font_specimen": 40,
    "pdf_page": 20,
    "website_screenshot": 20,
}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def load_rows() -> list[dict]:
    rows = []
    with MANIFEST.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def main() -> int:
    if not MANIFEST.exists():
        print(f"FAIL missing {MANIFEST}")
        return 1
    rows = load_rows()
    errors: list[str] = []
    counts = Counter(row["kind"] for row in rows)

    print(f"manifest: {MANIFEST}")
    print(f"rows: {len(rows)}")
    for kind, expected in EXPECTED.items():
        actual = counts.get(kind, 0)
        flag = "ok" if actual == expected else "FAIL"
        print(f"  {kind:20} {actual:3} / {expected:3} {flag}")
        if actual != expected:
            errors.append(f"{kind}: {actual} rows, expected {expected}")

    ids = Counter(row["id"] for row in rows)
    duplicate_ids = [value for value, count in ids.items() if count > 1]
    if duplicate_ids:
        errors.append(f"duplicate ids: {duplicate_ids[:5]}")

    hashes = Counter(row["sha256"] for row in rows)
    duplicate_hashes = [value for value, count in hashes.items() if count > 1]
    if duplicate_hashes:
        errors.append(f"duplicate content hashes: {duplicate_hashes[:5]}")

    for row in rows:
        key = row.get("key", "?")
        path = ROOT / row.get("path", "")
        if not path.exists():
            errors.append(f"{key}: missing file {path}")
            continue
        if path.stat().st_size == 0:
            errors.append(f"{key}: empty file")
        if sha256(path) != row.get("sha256"):
            errors.append(f"{key}: sha256 mismatch")
        for field in ("source_url", "creator", "license", "collected_at", "notes"):
            if not row.get(field):
                errors.append(f"{key}: empty {field}")

    pair_rows = {
        "didone × editorial": [
            row for row in rows if "didone_editorial" in row.get("demo_tags", [])
        ],
        "halftone × poster": [
            row
            for row in rows
            if "halftone" in row.get("demo_tags", [])
            and "poster" in row.get("demo_tags", [])
        ],
        "wide grotesque × website hero": [
            row for row in rows if "wide" in row.get("demo_tags", [])
        ]
        + [row for row in rows if "website_hero" in row.get("demo_tags", [])],
    }
    print("\ndemo pairs")
    for name, pair in pair_rows.items():
        origins = defaultdict(int)
        for row in pair:
            facts = row.get("facts", {})
            origin = (
                facts.get("publication")
                or urlparse(row.get("source_url", "")).netloc
                or "unknown"
            )
            origins[origin] += 1
        print(f"  {name:32} {len(pair):2} assets · {len(origins)} origins")
        for origin, count in sorted(origins.items()):
            print(f"     {origin}: {count}")

    didone = pair_rows["didone × editorial"]
    if len(didone) < 4:
        errors.append("didone × editorial has fewer than 4 assets")
    if len(
        {
            row.get("facts", {}).get("publication")
            or urlparse(row.get("source_url", "")).netloc
            for row in didone
        }
    ) < 3:
        errors.append("didone × editorial has fewer than 3 origins")
    if len(pair_rows["halftone × poster"]) < 2:
        errors.append("halftone × poster has fewer than 2 assets")
    if len(pair_rows["wide grotesque × website hero"]) < 8:
        errors.append("wide grotesque × website hero is too thin")

    print("\nlicences")
    for license_name, count in Counter(row["license"] for row in rows).most_common():
        print(f"  {count:3}  {license_name}")

    if errors:
        print("\nFAIL")
        for error in errors[:30]:
            print("  -", error)
        if len(errors) > 30:
            print(f"  ... and {len(errors) - 30} more")
        return 1

    print("\nPASS · 120 assets, hashes match, licences present, demo pairs co-visible")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
