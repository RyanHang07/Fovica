"""Sidecar configuration."""
import os
from dataclasses import dataclass


@dataclass
class Config:
    host: str
    port: int
    token: str
    db_path: str
    library_path: str
    corpus_path: str
    dev: bool
    cors_origins: list[str]


# What the desktop window calls itself: Windows uses the http form.
APP_ORIGINS = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"]
# Vite's defaults, so any project's dev server matches. Only for `--dev`.
DEV_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
]


def default_cors_origins(dev: bool = False) -> list[str]:
    return APP_ORIGINS + (DEV_ORIGINS if dev else [])


def load_config(args) -> Config:
    db_path = os.environ.get("FOVICA_DB", args.db)
    library_path = os.environ.get("FOVICA_LIBRARY", args.library)
    corpus_path = os.environ.get("FOVICA_CORPUS", args.corpus)
    cors = os.environ.get("FOVICA_CORS_ORIGINS", "").split(",") if os.environ.get("FOVICA_CORS_ORIGINS") else default_cors_origins(args.dev)
    return Config(
        host=args.host,
        port=args.port,
        token=args.token,
        db_path=db_path,
        library_path=library_path,
        corpus_path=corpus_path,
        dev=args.dev,
        cors_origins=[o for o in cors if o],
    )