"""Common ingest helpers."""
import hashlib
import os
import shutil
import uuid


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def new_asset_id() -> str:
    return "ast_" + uuid.uuid4().hex[:16]


def ensure_dir(path: str) -> None:
    os.makedirs(path, exist_ok=True)


def copy_to_library(src: str, library: str, sha: str, ext: str) -> str:
    sub = sha[:2]
    dest_dir = os.path.join(library, "originals", sub)
    ensure_dir(dest_dir)
    dest = os.path.join(dest_dir, f"{sha}.{ext}")
    if not os.path.exists(dest):
        shutil.copy2(src, dest)
    return os.path.relpath(dest, library)