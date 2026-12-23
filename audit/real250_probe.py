"""Read-only measurements of the audit sidecar on the real 250-asset library.

Run while `python audit/runtime.py` is serving on 127.0.0.1:8765:

    python audit/real250_probe.py --out audit/artifacts/<run>/real-250/sidecar.json
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import statistics
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE = "http://127.0.0.1:8765"
TOKEN = "dev"


def request(path: str, method: str = "GET", payload: dict | None = None, timeout: float = 300):
    data = None
    headers = {"Authorization": f"Bearer {TOKEN}"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    started = time.perf_counter()
    with urllib.request.urlopen(req, timeout=timeout) as response:
        raw = response.read()
        elapsed = (time.perf_counter() - started) * 1000
        return response.status, raw, elapsed, dict(response.headers)


def stats(times: list[float]) -> dict:
    ordered = sorted(times)

    def pct(q: float) -> float:
        if not ordered:
            return 0.0
        idx = min(len(ordered) - 1, max(0, round(q * (len(ordered) - 1))))
        return round(ordered[idx], 1)

    return {
        "n": len(ordered),
        "p50_ms": pct(0.5),
        "p95_ms": pct(0.95),
        "max_ms": round(max(ordered), 1) if ordered else 0.0,
        "mean_ms": round(statistics.fmean(ordered), 1) if ordered else 0.0,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    report: dict = {"base": BASE, "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}

    # Assets payload.
    times: list[float] = []
    body = None
    for _ in range(10):
        status, raw, elapsed, _headers = request("/api/v1/assets?limit=1000")
        assert status == 200
        body = json.loads(raw)
        times.append(elapsed)
    assets = body["items"]
    report["assets"] = {
        **stats(times),
        "payload_bytes": len(raw),
        "count": len(assets),
        "total": body.get("total"),
    }

    # Layout (cached read).
    times = []
    for _ in range(10):
        status, raw, elapsed, _headers = request("/api/v1/layout")
        assert status == 200
        times.append(elapsed)
    layout = json.loads(raw)
    report["layout_cached"] = {
        **stats(times),
        "payload_bytes": len(raw),
        "rows": len(layout.get("rows", [])),
        "layout_version": layout.get("layoutVersion"),
    }

    # Edges.
    times = []
    edges = None
    for _ in range(10):
        status, raw, elapsed, _headers = request("/api/v1/edges")
        assert status == 200
        edges = json.loads(raw)
        times.append(elapsed)
    report["edges"] = {
        **stats(times),
        "payload_bytes": len(raw),
        "items": len(edges.get("items", [])),
    }

    # Query, lexical only (app engine path).
    query_terms = ["portfolio", "editorial", "sans", "didone", "minimal", "dark"]
    all_times: list[float] = []
    per_query: dict[str, float] = {}
    examples: dict[str, dict] = {}
    for term in query_terms:
        status, raw, elapsed, _headers = request(
            "/api/v1/query", "POST", {"query": term, "use_embeddings": False}
        )
        assert status == 200
        result = json.loads(raw)
        per_query[term] = round(elapsed, 1)
        all_times.append(elapsed)
        stats_block = result.get("stats") or {}
        examples[term] = {
            "grade": result.get("grade"),
            "evidence": len(result.get("evidence") or []),
            "members": len(result.get("memberIds") or []),
            "stats": stats_block,
            "winnerRegion": result.get("winnerRegion"),
            "nearMisses": len(result.get("nearMisses") or []),
        }
    report["query_lexical"] = {
        **stats(all_times),
        "per_query_ms": per_query,
        "results": examples,
    }

    # Query with embeddings: first call includes lazy torch/CLIP text load.
    cold = None
    warm_times: list[float] = []
    for index, term in enumerate(["portfolio", "editorial", "minimal"]):
        status, raw, elapsed, _headers = request(
            "/api/v1/query", "POST", {"query": term, "use_embeddings": True}
        )
        assert status == 200
        if index == 0:
            cold = elapsed
        else:
            warm_times.append(elapsed)
    report["query_embeddings"] = {
        "first_call_ms": round(cold or 0.0, 1),
        "warm": stats(warm_times),
    }

    # Similar.
    status, raw, elapsed, _headers = request("/api/v1/similar?q=portfolio&limit=20")
    similar_first = elapsed
    times = []
    for _ in range(5):
        status, raw, elapsed, _headers = request("/api/v1/similar?q=portfolio&limit=20")
        assert status == 200
        times.append(elapsed)
    report["similar"] = {
        "first_call_ms": round(similar_first, 1),
        **stats(times),
        "items": len(json.loads(raw).get("items", [])),
    }

    # All 250 thumbnails concurrently.
    ids = [asset["id"] for asset in assets]
    thumb_times: list[float] = []
    statuses: dict[int, int] = {}
    content_types: dict[str, int] = {}
    total_bytes = 0
    failures: list[str] = []

    def fetch_thumbnail(asset_id: str):
        try:
            status, raw_t, elapsed, headers = request(f"/api/v1/thumbnails/{asset_id}", timeout=60)
            return asset_id, status, elapsed, headers.get("Content-Type", ""), len(raw_t)
        except urllib.error.HTTPError as exc:
            return asset_id, exc.code, 0.0, "", 0
        except Exception as exc:  # noqa: BLE001
            failures.append(f"{asset_id}: {exc}")
            return asset_id, 0, 0.0, "", 0

    started = time.perf_counter()
    with concurrent.futures.ThreadPoolExecutor(max_workers=32) as pool:
        for asset_id, status, elapsed, ctype, size in pool.map(fetch_thumbnail, ids):
            statuses[status] = statuses.get(status, 0) + 1
            if status == 200:
                thumb_times.append(elapsed)
                total_bytes += size
                content_types[ctype] = content_types.get(ctype, 0) + 1
            else:
                failures.append(f"{asset_id}: HTTP {status}")
    wall = (time.perf_counter() - started) * 1000
    report["thumbnails"] = {
        "requested": len(ids),
        "statuses": {str(k): v for k, v in sorted(statuses.items())},
        "content_types": content_types,
        "total_bytes": total_bytes,
        "wall_ms": round(wall, 1),
        **stats(thumb_times),
        "failures": failures[:20],
        "failure_count": len(failures),
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
