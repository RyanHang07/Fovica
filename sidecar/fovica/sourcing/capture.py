"""Capture queued targets through the running sidecar.

The sidecar owns the browser, the robots gate, the embedding and the database;
this bridge only posts grouped targets to `/api/v1/ingest/urls` and records each
queue row's outcome in `sourcing/queue-state.json`. A rerun therefore skips
what is already captured and retries what failed.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Callable, Iterable

from ..http import fetch
from .harvest import (
    QueueError,
    build_targets,
    load_queue,
    load_state,
    queue_key,
    save_state,
    set_state,
)


class CaptureError(RuntimeError):
    """The sidecar refused the request or could not be reached."""


def _chunks(items: list, size: int):
    size = max(1, int(size))
    for start in range(0, len(items), size):
        yield items[start : start + size]


def post_targets(
    base_url: str,
    token: str,
    targets: Iterable[dict],
    *,
    timeout: float = 900.0,
    sender: Callable[..., tuple[int, bytes, dict]] | None = None,
) -> dict:
    """POST one batch of targets. Raises `CaptureError` on a non-200 answer."""
    payload = json.dumps({"targets": list(targets)}).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    url = base_url.rstrip("/") + "/api/v1/ingest/urls"
    status, body, _headers = (sender or fetch)(
        url, data=payload, headers=headers, method="POST", timeout=timeout
    )
    if status == 0:
        raise CaptureError(f"sidecar not reachable at {base_url}")
    if status == 401:
        raise CaptureError("sidecar rejected the token")
    if status != 200:
        detail = body.decode("utf-8", errors="replace")[:300]
        raise CaptureError(f"sidecar returned {status}: {detail}")
    try:
        result = json.loads(body)
    except json.JSONDecodeError as error:
        raise CaptureError("sidecar returned invalid JSON") from error
    if not isinstance(result, dict):
        raise CaptureError("sidecar returned an unexpected payload")
    return result


def outcomes(result: dict) -> dict[str, tuple[str, dict]]:
    """Map each requested URL key to `(status, extra)` for the state file."""
    marks: dict[str, tuple[str, dict]] = {}
    for asset in result.get("assets") or []:
        # `requested_url` survives a redirect; the canonical alone would not
        # map back to the queue row that produced the capture.
        url = asset.get("requested_url") or (asset.get("capture") or {}).get(
            "canonical_url"
        )
        if url:
            marks[queue_key(url)] = (
                "captured",
                {"asset_id": asset.get("id"), "duplicate": False},
            )
    for duplicate in result.get("duplicates") or []:
        url = duplicate.get("path")
        if not url:
            continue
        asset_ids = duplicate.get("assetIds") or []
        marks[queue_key(url)] = (
            "captured",
            {"asset_id": asset_ids[0] if asset_ids else None, "duplicate": True},
        )
    for failure in result.get("failed") or []:
        url = failure.get("path")
        if not url:
            continue
        marks[queue_key(url)] = ("failed", {"error": failure.get("error")})
    return marks


def run_capture(
    rows: list[dict],
    state: dict,
    *,
    base_url: str,
    token: str = "",
    state_path: str | os.PathLike | None = None,
    limit: int | None = None,
    batch: int = 5,
    timeout: float = 900.0,
    dry_run: bool = False,
    sender=None,
    log: Callable[[str], None] = print,
) -> dict:
    """Capture pending targets in batches and persist state after each one."""
    targets = build_targets(rows, state, limit=limit)
    summary: dict = {
        "targets": len(targets),
        "captured": 0,
        "duplicates": 0,
        "failed": 0,
    }
    if dry_run:
        summary["preview"] = targets
        return summary

    for chunk in _chunks(targets, batch):
        result = post_targets(base_url, token, chunk, timeout=timeout, sender=sender)
        marks = outcomes(result)
        for target in chunk:
            key = queue_key(target["url"])
            status, extra = marks.get(
                key, ("failed", {"error": "sidecar did not report this target"})
            )
            set_state(state, key, status, url=target["url"], **extra)
            if status != "captured":
                summary["failed"] += 1
                log(f"failed: {target['url']}: {extra.get('error')}")
            elif extra.get("duplicate"):
                summary["duplicates"] += 1
            else:
                summary["captured"] += 1
        if state_path:
            # Save per batch: a crash or a closed laptop keeps the work.
            save_state(state_path, state)

    return summary


def skip_urls(state: dict, urls: Iterable[str]) -> list[str]:
    """Mark reviewed-and-rejected queue rows without touching the network."""
    skipped = []
    for url in urls:
        set_state(state, queue_key(url), "skipped", url=url)
        skipped.append(url)
    return skipped


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="sourcing/capture.py",
        description="Capture queued URLs through a running Fovica sidecar.",
    )
    parser.add_argument("--base", default=os.environ.get("FOVICA_API", ""))
    parser.add_argument("--token", default=os.environ.get("FOVICA_TOKEN", ""))
    parser.add_argument("--queue", default=os.path.join("sourcing", "queue.jsonl"))
    parser.add_argument(
        "--state", default=os.path.join("sourcing", "queue-state.json")
    )
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--batch", type=int, default=5)
    parser.add_argument("--timeout", type=float, default=900.0)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument(
        "--skip",
        action="append",
        default=[],
        metavar="URL",
        help="mark a reviewed row as skipped and exit",
    )
    args = parser.parse_args(argv)

    try:
        state = load_state(args.state)
    except QueueError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1

    if args.skip:
        skipped = skip_urls(state, args.skip)
        save_state(args.state, state)
        print(json.dumps({"skipped": skipped}, indent=2))
        return 0

    if not args.base:
        parser.error("--base or FOVICA_API is required")

    try:
        rows = load_queue(args.queue)
        summary = run_capture(
            rows,
            state,
            base_url=args.base,
            token=args.token,
            state_path=args.state,
            limit=args.limit,
            batch=args.batch,
            timeout=args.timeout,
            dry_run=args.dry_run,
        )
    except (CaptureError, QueueError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":  # pragma: no cover - exercised through the wrapper
    raise SystemExit(main())
