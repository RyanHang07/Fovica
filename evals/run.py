"""The 12-query map gate.

Copies the real database, starts the real sidecar against the copy, asks every
query twice, runs the app's own query engine over the same rows, and writes
`evals/report.md`. Nothing here touches the development library in place.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import queue
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EVALS = Path(__file__).resolve().parent
PASS_MEAN_RANK = 3.0
PASS_STATE = 10
STAT_KEYS = ("references", "origins", "partial", "nearest")


def sidecar_python() -> str:
    """The sidecar's own environment, or this Python where it isn't set up."""
    local = ROOT / "sidecar" / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    return str(local) if local.is_file() else sys.executable


def default_db() -> Path:
    appdata = os.environ.get("APPDATA")
    if not appdata:
        raise SystemExit("APPDATA is not set; pass --db")
    return Path(appdata) / "com.fovica.app" / "fovica.db"


def default_library(db: Path) -> Path:
    return db.parent / "library"


def copy_database(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    src = sqlite3.connect(f"file:{source.as_posix()}?mode=ro", uri=True)
    dst = sqlite3.connect(target)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()


class Sidecar:
    """Start the sidecar on a free port and wait for its ready line."""

    def __init__(self, db: Path, library: Path, corpus: Path, token: str):
        self.db = db
        self.library = library
        self.corpus = corpus
        self.token = token
        self.process: subprocess.Popen | None = None
        self.base = ""
        self.logs: list[str] = []

    def __enter__(self) -> "Sidecar":
        cmd = [
            sidecar_python(),
            "-m",
            "fovica",
            "--host",
            "127.0.0.1",
            "--port",
            "0",
            "--token",
            self.token,
            "--db",
            str(self.db),
            "--library",
            str(self.library),
            "--corpus",
            str(self.corpus),
            "--dev",
        ]
        self.process = subprocess.Popen(
            cmd,
            cwd=str(ROOT / "sidecar"),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        lines: queue.Queue[str] = queue.Queue()

        def reader() -> None:
            assert self.process is not None and self.process.stdout is not None
            for line in self.process.stdout:
                lines.put(line)

        threading.Thread(target=reader, name="eval-sidecar-log", daemon=True).start()
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            try:
                line = lines.get(timeout=0.5)
            except queue.Empty:
                if self.process.poll() is not None:
                    raise RuntimeError(
                        "sidecar exited before ready\n" + "".join(self.logs[-20:])
                    )
                continue
            self.logs.append(line)
            stripped = line.strip()
            if stripped.startswith("{") and '"status"' in stripped:
                try:
                    ready = json.loads(stripped)
                except json.JSONDecodeError:
                    continue
                if ready.get("status") == "ready":
                    self.base = f"http://{ready['host']}:{ready['port']}"
                    return self
        raise RuntimeError("sidecar did not become ready\n" + "".join(self.logs[-20:]))

    def __exit__(self, *_exc) -> None:
        if self.process is None:
            return
        self.process.terminate()
        try:
            self.process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=10)

    def api(self, path: str, method: str = "GET", payload: dict | None = None):
        data = None
        headers = {"Authorization": f"Bearer {self.token}"}
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(
            self.base + path, data=data, headers=headers, method=method
        )
        try:
            with urllib.request.urlopen(request, timeout=180) as response:
                return json.load(response)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")
            raise RuntimeError(f"{method} {path} failed: {exc.code} {detail}") from exc


def canon(result: dict) -> dict:
    stats = result.get("stats") or {}
    return {
        "grade": result.get("grade"),
        "memberIds": sorted(result.get("memberIds") or []),
        "evidenceIds": [item.get("assetId") for item in result.get("evidence") or []],
        "nearMissIds": [item.get("assetId") for item in result.get("nearMisses") or []],
        "winnerRegion": result.get("winnerRegion"),
        "stats": {key: stats.get(key, 0) or 0 for key in STAT_KEYS},
    }


def layout_digest(layout: dict) -> str:
    payload = json.dumps(layout, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def first_good_rank(
    evidence_ids: list[str],
    tags: dict[str, set[str]],
    good: set[str],
    facets_by_id: dict[str, dict[str, list[str]]] | None = None,
    good_facets: list[dict] | None = None,
):
    if not good and not good_facets:
        return None
    good_facets = good_facets or []
    for index, asset_id in enumerate(evidence_ids):
        if tags.get(asset_id, set()) & good:
            return index + 1
        facets = (facets_by_id or {}).get(asset_id) or {}
        if any(
            rule.get("value") in (facets.get(rule.get("facet")) or [])
            for rule in good_facets
        ):
            return index + 1
    return 99


def dead_end(result: dict) -> bool:
    return not (
        result.get("evidence") or result.get("memberIds") or result.get("nearMisses")
    )


def parity_note(server: dict, client: dict) -> str:
    for key in ("grade", "memberIds", "evidenceIds", "nearMissIds", "winnerRegion", "stats"):
        if server.get(key) != client.get(key):
            return f"{key}: server {server.get(key)!r} != client {client.get(key)!r}"
    return ""


def run_client(
    assets: list[dict], queries: list[str], regions: list[dict], work: Path
) -> list[dict] | None:
    assets_path = work / "assets.json"
    queries_path = work / "queries.json"
    regions_path = work / "regions.json"
    out_path = work / "client.json"
    assets_path.write_text(json.dumps(assets), encoding="utf-8")
    queries_path.write_text(json.dumps(queries), encoding="utf-8")
    regions_path.write_text(json.dumps(regions), encoding="utf-8")
    npx = shutil.which("npx")
    if not npx:
        return None
    command = [
        npx,
        "tsx",
        str(EVALS / "client_query.ts"),
        str(assets_path),
        str(queries_path),
        str(out_path),
        str(regions_path),
    ]
    if os.name == "nt":
        command = [os.environ.get("COMSPEC", "cmd.exe"), "/c", *command]
    completed = subprocess.run(
        command,
        cwd=str(ROOT / "app"),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=300,
    )
    if completed.returncode != 0:
        (work / "client-error.log").write_text(
            f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}", encoding="utf-8"
        )
        return None
    return json.loads(out_path.read_text(encoding="utf-8"))


def write_report(
    rows: list[dict],
    gate: dict,
    db: Path,
    assets: list[dict],
    embeddings: int,
    corpus: Path,
    layout_unchanged: bool,
    started: str,
    parity_ok: bool,
) -> None:
    lines = [
        "# Fovica eval — map and answer gate",
        "",
        f"- Run: {started}",
        f"- Database: `{db}` (copy; the development library is untouched)",
        f"- Corpus tags: `{corpus / 'manifest.jsonl'}`",
        f"- Assets: {len(assets)} · CLIP vectors: {embeddings}",
        "- Sidecar queries ran with `use_embeddings=false`: the route only adds a",
        "  similarity annotation today and does not reorder evidence. The app engine",
        "  never used embeddings, so both sides are scored on the same signals.",
        "",
        "## Gate",
        "",
        "| metric | result | pass |",
        "|---|---|---|",
        f"| mean `first_good_rank` | {gate['mean_rank']:.2f} (n={gate['ranked']}) | {'yes' if gate['rank_pass'] else 'no'} |",
        f"| `state_correct` | {gate['state_correct']}/{gate['total']} | {'yes' if gate['state_pass'] else 'no'} |",
        f"| `field_stable` | {gate['stable']}/{gate['total']} | {'yes' if gate['stable_pass'] else 'no'} |",
        f"| `dead_end` | {gate['dead_ends']} | {'yes' if gate['dead_pass'] else 'no'} |",
        f"| client parity | {gate['parity']}/{gate['total']} | {'yes' if parity_ok else 'no'} |",
        f"| layout unchanged | {'yes' if layout_unchanged else 'no'} | {'yes' if layout_unchanged else 'no'} |",
        "",
        f"**{'PASS' if gate['overall'] else 'FAIL'}**",
        "",
        "## Queries",
        "",
        "| # | query | expected | actual | rank | stable | dead end | parity | first good |",
        "|---:|---|---|---|---:|---|---|---|---|",
    ]
    for row in rows:
        rank = "—" if row["rank"] is None else str(row["rank"])
        lines.append(
            f"| {row['index']} | {row['query']} | {row['expect']} | {row['actual']} | {rank} | "
            f"{'yes' if row['stable'] else 'no'} | {'yes' if row['dead_end'] else 'no'} | "
            f"{'yes' if row['parity'] else 'no'} | {row['first_good']} |"
        )
    mismatches = [row for row in rows if not row["parity"]]
    if mismatches:
        lines.extend(["", "### Parity mismatches", ""])
        for row in mismatches:
            lines.append(f"- `{row['query']}` — {row['parity_note']}")
    if not layout_unchanged:
        lines.extend(
            ["", "The layout digest changed during the run; field stability fails.", ""]
        )
    lines.extend(
        [
            "",
            "## Reading the metrics",
            "",
            "- `first_good_rank` is the 1-based position of the first evidence row",
            "  carrying a labelled `demo_tags` value or a labelled derived facet",
            "  for the query; 99 means none of the six evidence rows carried it.",
            "  Queries labelled `nothing` have no good row and are excluded from",
            "  the mean.",
            "- `state_correct` compares the sidecar grade bucket with the committed",
            "  expectation in `evals/labels.json`.",
            "- `field_stable` asks the same query twice and compares grade, member",
            "  set, evidence order, near misses and winner region, and checks the",
            "  persisted layout digest did not change.",
            "- `dead_end` is true only when the response has no evidence, no lit",
            "  members and no near misses. A `nothing` card with nearest references",
            "  is not a dead end.",
            "- Parity compares the sidecar route with `app/src/lib/query.ts` on the",
            "  same asset rows: grade, member ids, evidence order, near misses,",
            "  winner region and counts.",
            "",
        ]
    )
    # The report is committed, so it must not name this computer's folders.
    text = "\n".join(lines).replace(str(ROOT) + os.sep, "")
    if os.environ.get("APPDATA"):
        text = text.replace(os.environ["APPDATA"], "%APPDATA%")
    (EVALS / "report.md").write_text(text, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=default_db())
    parser.add_argument("--library", type=Path)
    parser.add_argument("--corpus", type=Path, default=ROOT / "corpus")
    parser.add_argument("--workspace", type=Path, default=EVALS / ".work")
    parser.add_argument("--no-check", action="store_true", help="write the report but exit 0")
    args = parser.parse_args()

    db = args.db.expanduser()
    if not db.exists():
        raise SystemExit(f"database not found: {db}")
    library = (args.library or default_library(db)).expanduser()
    corpus = args.corpus.expanduser()
    if not (corpus / "manifest.jsonl").exists():
        raise SystemExit(f"corpus manifest not found: {corpus / 'manifest.jsonl'}")
    args.workspace.mkdir(parents=True, exist_ok=True)
    eval_db = args.workspace / "eval.db"
    begun = datetime.now().strftime("%Y-%m-%d %H:%M")

    copy_database(db, eval_db)
    labels = json.loads((EVALS / "labels.json").read_text(encoding="utf-8"))["queries"]
    queries = [item["query"] for item in labels]
    manifest = [
        json.loads(line)
        for line in (corpus / "manifest.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    tags = {entry["id"]: set(entry.get("demo_tags") or []) for entry in manifest}

    token = "eval-token"
    with Sidecar(eval_db, library, corpus, token) as sidecar:
        payload = sidecar.api("/api/v1/assets?limit=1000")
        assets = payload["items"]
        labels_by_id = {asset["id"]: asset["label"] for asset in assets}
        facets_by_id = {asset["id"]: asset.get("facets") or {} for asset in assets}
        layout_before = layout_digest(sidecar.api("/api/v1/layout"))

        first = [
            sidecar.api("/api/v1/query", "POST", {"query": query, "use_embeddings": False})
            for query in queries
        ]
        second = [
            sidecar.api("/api/v1/query", "POST", {"query": query, "use_embeddings": False})
            for query in queries
        ]
        layout_after = layout_digest(sidecar.api("/api/v1/layout"))
        layout_unchanged = layout_before == layout_after

    # Read the migrated copy after the sidecar has run its startup backfill and
    # region sync, so the client engine sees the same live regions as the API.
    local = sqlite3.connect(f"file:{eval_db.as_posix()}?mode=ro", uri=True)
    try:
        embeddings = local.execute(
            "SELECT COUNT(*) FROM assets WHERE embedding IS NOT NULL"
        ).fetchone()[0]
        regions = [
            {"id": row[0], "name": row[1], "count": row[2]}
            for row in local.execute("SELECT id, name, count FROM region_defs").fetchall()
        ]
        # The app leaves captures that look broken out of answers until the
        # reader approves them, so its engine never sees these rows.
        suspect = {
            row[0]
            for row in local.execute(
                "SELECT id FROM assets WHERE json_extract(capture_meta, '$.quality.state')"
                " = 'suspect' AND coalesce("
                "json_extract(capture_meta, '$.quality.approved'), 0) = 0"
            )
        }
    finally:
        local.close()

    answerable = [asset for asset in assets if asset["id"] not in suspect]
    client = run_client(answerable, queries, regions, args.workspace)
    rows: list[dict] = []
    for index, (label, result, again) in enumerate(zip(labels, first, second), start=1):
        canonical = canon(result)
        expected = label["expect"]
        good = set(label.get("goodTagsAny") or [])
        rank = first_good_rank(
            canonical["evidenceIds"],
            tags,
            good,
            facets_by_id=facets_by_id,
            good_facets=label.get("goodFacetsAny") or [],
        )
        first_good = "—"
        if rank and rank <= 6:
            first_good = labels_by_id.get(canonical["evidenceIds"][rank - 1], "—")
        client_row = client[index - 1] if client else None
        row = {
            "index": index,
            "query": label["query"],
            "expect": expected,
            "actual": canonical["grade"],
            "rank": rank,
            "stable": canonical == canon(again) and layout_unchanged,
            "dead_end": dead_end(result),
            "parity": client_row is not None and client_row == canonical,
            "parity_note": parity_note(canonical, client_row) if client_row else "client run failed",
            "first_good": first_good,
        }
        rows.append(row)

    ranks = [row["rank"] for row in rows if row["rank"] is not None]
    mean_rank = sum(ranks) / len(ranks) if ranks else 99.0
    state_correct = sum(1 for row in rows if row["expect"] == row["actual"])
    stable = sum(1 for row in rows if row["stable"])
    dead_ends = sum(1 for row in rows if row["dead_end"])
    parity = sum(1 for row in rows if row["parity"])
    gate = {
        "mean_rank": mean_rank,
        "ranked": len(ranks),
        "rank_pass": mean_rank <= PASS_MEAN_RANK,
        "state_correct": state_correct,
        "total": len(rows),
        "state_pass": state_correct >= PASS_STATE,
        "stable": stable,
        "stable_pass": stable == len(rows),
        "dead_ends": dead_ends,
        "dead_pass": dead_ends == 0,
        "parity": parity,
    }
    gate["overall"] = all(
        gate[key] for key in ("rank_pass", "state_pass", "stable_pass", "dead_pass")
    ) and parity == len(rows) and layout_unchanged

    write_report(
        rows,
        gate,
        db,
        assets,
        embeddings,
        corpus,
        layout_unchanged,
        begun,
        parity == len(rows),
    )
    print(
        f"mean rank {mean_rank:.2f} · state {state_correct}/{len(rows)} · "
        f"stable {stable}/{len(rows)} · dead ends {dead_ends} · parity {parity}/{len(rows)}"
    )
    print(f"report: {EVALS / 'report.md'}")
    if not gate["overall"]:
        print("GATE FAILED", file=sys.stderr)
        return 0 if args.no_check else 1
    print("GATE PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
