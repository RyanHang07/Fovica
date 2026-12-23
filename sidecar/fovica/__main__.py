"""Fovica sidecar entry point."""
import argparse
import json
import os
import sys
import threading
import time

import uvicorn

from .config import load_config
from .api.app import create_app


def _stop_with_parent(server, thread) -> None:
    """The app holds our stdin open. It closes when the app exits, even by a crash."""
    try:
        while sys.stdin.buffer.read(1):
            pass
    except (OSError, ValueError):
        pass
    server.should_exit = True
    thread.join(3)
    os._exit(0)  # A request still running must not keep the database open.


def main() -> None:
    parser = argparse.ArgumentParser(prog="fovica-sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument(
        "--token",
        default=os.environ.get("FOVICA_TOKEN", ""),
        help="Required. FOVICA_TOKEN keeps it out of the process list.",
    )
    parser.add_argument("--db", required=True)
    parser.add_argument("--library", required=True)
    parser.add_argument("--corpus", default="", help="Path to corpus directory for seeding")
    parser.add_argument("--dev", action="store_true")
    args = parser.parse_args()
    if not args.token:
        parser.error("a token is required: pass --token or set FOVICA_TOKEN")

    # The served sidecar warms CLIP off the request path; tests and imports that
    # construct the app directly stay model-free.
    os.environ.setdefault("FOVICA_WARM_EMBEDDINGS", "1")
    cfg = load_config(args)
    app = create_app(cfg)

    # When port 0, pick a free loopback port before uvicorn binds it.
    if args.port == 0:
        import socket

        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        args.port = port

    server = uvicorn.Server(
        uvicorn.Config(app, host=args.host, port=args.port, log_level="info")
    )
    thread = threading.Thread(target=server.run, name="fovica-uvicorn", daemon=True)
    thread.start()

    # Print the handoff only once the socket accepts requests, so the webview
    # never races the first fetch against server startup.
    while not server.started and thread.is_alive():
        time.sleep(0.02)
    if not thread.is_alive() and not server.started:
        raise SystemExit("sidecar failed to start")

    print(json.dumps({"status": "ready", "host": args.host, "port": args.port}), flush=True)

    if os.environ.get("FOVICA_PARENT_PIPE") == "1":
        threading.Thread(
            target=_stop_with_parent, args=(server, thread), name="fovica-parent", daemon=True
        ).start()

    try:
        while thread.is_alive():
            thread.join(0.5)
    except KeyboardInterrupt:
        server.should_exit = True
        thread.join()


if __name__ == "__main__":
    main()
