"""Capture some websites again, look at them, then put them in the library.

    python audit/recapture.py capture --db <db> --stage <folder> --ids ast_a,ast_b
    python audit/recapture.py apply --db <db> --library <folder> --stage <folder> \
        --backup <new file> --write [--skip ast_a]

`capture` only reads the database and writes to the staging folder. `apply` adds
exactly the staged pictures, so nothing is visited a second time except robots.txt.
The old captures stay in the database, hidden, with their files. Without --write,
`apply` works on a copy in memory and copies no files.
"""
import argparse
import json
import shutil
import sqlite3
import sys
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sidecar"))

from fovica.backup import snapshot, verify  # noqa: E402
from fovica.db.connection import open_db  # noqa: E402
from fovica.db.repo import LIVE  # noqa: E402

SOURCE = ("platform", "listing_url", "listing_title", "credit", "award", "discovered_by", "discovered_at")


def read_only(db: str) -> sqlite3.Connection:
    return sqlite3.connect(f"{Path(db).resolve().as_uri()}?mode=ro", uri=True)


def take(job: tuple[str, str, str]) -> tuple[str, str]:
    from fovica.ingest.robots import RobotsPolicy
    from fovica.ingest.url import ingest_url

    key, url, stage = job
    try:
        decision = RobotsPolicy().check(url)
        if not decision.allowed:
            return key, f"robots: {decision.reason}"
        meta = ingest_url(url, stage)
        Path(stage, f"{key}.json").write_text(json.dumps({"url": url, "meta": meta}), "utf-8")
        return key, "ok"
    except Exception as exc:  # one bad page must not stop the rest
        return key, f"failed: {exc}"


def capture(args) -> None:
    Path(args.stage).mkdir(parents=True, exist_ok=True)
    jobs = []
    with closing(read_only(args.db)) as conn:
        for key in args.ids.split(","):
            row = conn.execute(
                f"SELECT capture_meta FROM assets WHERE id=? AND {LIVE}", (key,)
            ).fetchone()
            if not row:
                raise SystemExit(f"{key} is not a visible capture")
            jobs.append((key, json.loads(row[0])["canonical_url"], args.stage))
    with ProcessPoolExecutor(4) as pool:
        for key, result in pool.map(take, jobs):
            print(key, result, flush=True)


def put(conn, library: str, stage: Path, skip: set[str], write: bool) -> None:
    from fovica import library as service
    from fovica.layout import compute_layout

    for path in sorted(stage.glob("*.json")):
        key = path.stem
        if key in skip:
            continue
        staged = json.loads(path.read_text("utf-8"))
        meta, url = staged["meta"], staged["url"]
        old = conn.execute(
            f"SELECT label, capture_meta FROM assets WHERE id=? AND {LIVE}", (key,)
        ).fetchone()
        if not old:
            print(key, "skipped: no longer visible")
            continue
        sources = [
            dict(zip(SOURCE, row))
            for row in conn.execute(
                f"SELECT {', '.join(SOURCE)} FROM asset_sources WHERE asset_id=?", (key,)
            )
        ]
        # The staged files keep their names; a new folder name avoids the old capture's.
        sha, fresh = meta["sha256"], meta["id"].replace("ast_", "") + meta["sha256"][:32]
        moves = {}
        for name in ("viewport", "pages"):
            moves[meta["screenshots"][name]] = meta["screenshots"][name].replace(sha, fresh)
            meta["screenshots"][name] = meta["screenshots"][name].replace(sha, fresh)
        thumb = str(Path("thumbs", fresh[:2], f"{fresh}_512.webp"))
        moves[meta["thumbnail"]] = thumb
        meta["thumbnail"] = thumb
        folder = Path(library) if write else stage / "dry"
        for source, target in moves.items():
            (folder / target).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(stage / source, folder / target)
        result = service.ingest_urls(
            conn,
            SimpleNamespace(library_path=str(folder)),
            [{
                "url": url,
                "recapture": True,
                "sources": sources,
                "terms_basis": json.loads(old[1]).get("terms_basis"),
            }],
            capture=lambda *_, meta=meta: meta,
            delay_per_host=0,
        )
        if not result["assets"]:
            print(key, old[0], "FAILED", result["failed"])
            continue
        new = result["assets"][0]["id"]
        by = conn.execute("SELECT superseded_by FROM assets WHERE id=?", (key,)).fetchone()[0]
        print(key, "->", new, ascii(old[0]), "" if by == new else "NOT LINKED")
    compute_layout(conn, force=True)
    conn.commit()
    print("visible:", conn.execute(f"SELECT COUNT(*) FROM assets WHERE {LIVE}").fetchone()[0])


def apply(args) -> None:
    if args.write:
        if not args.backup or Path(args.backup).exists():
            raise SystemExit("--write needs --backup with a new file name")
        snapshot(args.db, args.backup)
        report = verify(args.backup)
        print("backup:", args.backup, report)
        if report["integrity"] != "ok":
            raise SystemExit("the backup is not readable; nothing was written")
        conn = open_db(args.db)
    else:
        conn = sqlite3.connect(":memory:")
        with closing(read_only(args.db)) as source:
            source.backup(conn)
    with closing(conn):
        put(conn, args.library, Path(args.stage), set(filter(None, args.skip.split(","))), args.write)
    if not args.write:
        print("dry run: nothing was written")


def main() -> None:
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    one = commands.add_parser("capture")
    one.add_argument("--ids", required=True)
    two = commands.add_parser("apply")
    two.add_argument("--library", required=True)
    two.add_argument("--skip", default="")
    two.add_argument("--backup", help="where to copy the database first")
    two.add_argument("--write", action="store_true", help="without it, nothing is kept")
    for command in (one, two):
        command.add_argument("--db", required=True)
        command.add_argument("--stage", required=True)
    args = parser.parse_args()
    (capture if args.command == "capture" else apply)(args)


if __name__ == "__main__":
    main()
