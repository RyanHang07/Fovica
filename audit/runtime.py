"""Start the real sidecar for a repeatable audit run.

The development database and library are never written to. The DB is copied to
`audit/.work/fovica.db`; the library is opened read-only by the sidecar for
thumbnails. The process stays in the foreground and removes its runtime file on
exit.

    python audit/runtime.py
    python audit/runtime.py --port 8765 --token dev

Requires the app's Vite preview on http://localhost:4173 and allows that origin
through CORS by default.
"""
from __future__ import annotations

import argparse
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
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "audit" / ".work"
DEFAULT_ORIGINS = ",".join(
    [
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "tauri://localhost",
        "https://tauri.localhost",
    ]
)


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
    if target.exists():
        target.unlink()
    src = sqlite3.connect(f"file:{source.as_posix()}?mode=ro", uri=True)
    dst = sqlite3.connect(target)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()


def approve_all(path: Path) -> None:
    """The map shows approved references only; audits measure a full one."""
    conn = sqlite3.connect(path)
    try:
        columns = {row[1] for row in conn.execute("pragma table_info(assets)")}
        if "checked_at" not in columns:
            conn.execute("alter table assets add column checked_at text")
        conn.execute(
            "update assets set checked_at=? where checked_at is null",
            (datetime.now(timezone.utc).isoformat(),),
        )
        conn.commit()
    finally:
        conn.close()


def db_counts(path: Path) -> dict[str, int]:
    conn = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    try:
        tables = {
            row[0]
            for row in conn.execute("select name from sqlite_master where type='table'")
        }
        counts = {
            "assets": conn.execute("select count(*) from assets").fetchone()[0]
            if "assets" in tables
            else 0,
            "images": conn.execute(
                "select count(*) from assets where kind='image'"
            ).fetchone()[0]
            if "assets" in tables
            else 0,
            "layout": conn.execute("select count(*) from layout_rows").fetchone()[0]
            if "layout_rows" in tables
            else 0,
        }
        if "assets" in tables:
            counts["embeddings"] = conn.execute(
                "select count(*) from assets where embedding is not null"
            ).fetchone()[0]
        return counts
    finally:
        conn.close()


def port_free(host: str, port: int) -> bool:
    import socket

    with socket.socket() as sock:
        try:
            sock.bind((host, port))
        except OSError:
            return False
    return True


def health(base: str, token: str) -> dict:
    request = urllib.request.Request(
        base + "/api/v1/health",
        headers={"Authorization": f"Bearer {token}"},
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)


def stop_process(process: subprocess.Popen) -> None:
    """Stop the sidecar and any child that inherited the listening socket."""
    debug = os.environ.get("FOVICA_AUDIT_DEBUG")
    if debug:
        print(f"debug: sidecar pid={process.pid} poll={process.poll()}", file=sys.stderr)
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
    if os.name == "nt":
        # uvicorn can leave the socket owned by a child process on Windows.
        result = subprocess.run(
            ["taskkill", "/PID", str(process.pid), "/T", "/F"],
            capture_output=True,
            text=True,
            check=False,
        )
        if debug:
            print(
                f"debug: taskkill rc={result.returncode} out={result.stdout.strip()} err={result.stderr.strip()}",
                file=sys.stderr,
            )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=default_db())
    parser.add_argument("--library", type=Path)
    parser.add_argument("--corpus", type=Path, default=ROOT / "corpus")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--token", default="dev")
    parser.add_argument("--work", type=Path, default=WORK)
    parser.add_argument(
        "--no-copy",
        action="store_true",
        help="Use the source DB directly (not recommended: writes are possible).",
    )
    parser.add_argument(
        "--keep-approvals",
        action="store_true",
        help="Keep the copy's own approvals instead of approving every reference.",
    )
    parser.add_argument(
        "--once",
        action="store_true",
        help="Report readiness, then stop and clean up (for cold/warm startup timing).",
    )
    args = parser.parse_args()

    source_db: Path = args.db.resolve()
    library: Path = (args.library or default_library(source_db)).resolve()
    corpus: Path = args.corpus.resolve()
    work: Path = args.work.resolve()
    work.mkdir(parents=True, exist_ok=True)

    if not source_db.exists():
        raise SystemExit(f"database not found: {source_db}")
    if not library.exists():
        raise SystemExit(f"library not found: {library}")
    if not port_free(args.host, args.port):
        raise SystemExit(
            f"{args.host}:{args.port} is already in use; stop the other sidecar first"
        )

    if args.no_copy:
        run_db = source_db
    else:
        run_db = work / "fovica.db"
        copy_database(source_db, run_db)
        if not args.keep_approvals:
            approve_all(run_db)

    counts = db_counts(run_db)
    env = os.environ.copy()
    env.setdefault("FOVICA_CORS_ORIGINS", DEFAULT_ORIGINS)

    cmd = [
        sidecar_python(),
        "-m",
        "fovica",
        "--host",
        args.host,
        "--port",
        str(args.port),
        "--token",
        args.token,
        "--db",
        str(run_db),
        "--library",
        str(library),
        "--corpus",
        str(corpus),
        "--dev",
    ]
    log_path = work / "sidecar.log"
    log = log_path.open("w", encoding="utf-8")
    process = subprocess.Popen(
        cmd,
        cwd=str(ROOT / "sidecar"),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert process.stdout is not None

    lines: queue.Queue[str] = queue.Queue()
    ready_line = threading.Event()

    def reader() -> None:
        for line in process.stdout:
            log.write(line)
            log.flush()
            lines.put(line)
            if '"status": "ready"' in line or '"status":"ready"' in line:
                ready_line.set()

    thread = threading.Thread(target=reader, name="sidecar-log", daemon=True)
    thread.start()

    started = time.monotonic()
    while not ready_line.is_set():
        if process.poll() is not None:
            log.close()
            print("".join(lines.queue), file=sys.stderr)
            raise SystemExit("sidecar exited before reporting ready")
        if time.monotonic() - started > 60:
            process.terminate()
            raise SystemExit("sidecar did not report ready within 60 s")
        time.sleep(0.05)

    base = f"http://{args.host}:{args.port}"
    try:
        status = health(base, args.token)
    except (urllib.error.URLError, TimeoutError) as exc:
        process.terminate()
        raise SystemExit(f"sidecar reported ready but health failed: {exc}") from exc

    runtime = {
        "base": base,
        "token": args.token,
        "pid": process.pid,
        "db": str(run_db),
        "sourceDb": str(source_db),
        "library": str(library),
        "corpus": str(corpus),
        "startedAt": datetime.now(timezone.utc).isoformat(),
        "readySeconds": round(time.monotonic() - started, 3),
        "counts": counts,
        "health": status,
    }
    runtime_path = work / "runtime.json"
    runtime_path.write_text(json.dumps(runtime, indent=2), encoding="utf-8")

    print(json.dumps({"runtime": str(runtime_path), **runtime}, indent=2), flush=True)
    print(f"sidecar log: {log_path}", flush=True)
    try:
        if args.once:
            print("one-shot startup complete; stopping.", flush=True)
            return 0
        print("Ctrl+C to stop.", flush=True)
        while process.poll() is None:
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        stop_process(process)
        runtime_path.unlink(missing_ok=True)
        log.close()
        if not port_free(args.host, args.port):
            print(
                f"warning: {args.host}:{args.port} is still in use after shutdown",
                file=sys.stderr,
            )
        shutil.rmtree(work, ignore_errors=True)
        print("sidecar stopped; audit runtime removed.", flush=True)
    return 0 if process.returncode in (None, 0, 1, 143, -15) else process.returncode


if __name__ == "__main__":
    raise SystemExit(main())
