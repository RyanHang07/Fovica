"""CLIP embedding pipeline for visual similarity.

torch and transformers are imported on first use, not at module import. The
API imports this module through the ingest package, and loading torch there
cost the sidecar seconds at every start before it could answer /health.
"""
import io
import os
import threading
from typing import Optional

import numpy as np
from PIL import Image

MODEL_ID = "openai/clip-vit-base-patch32"
# Pinned, so every vector in a library comes from the same weights.
MODEL_REVISION = "3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268"

_LOADED = None
_LOAD_LOCK = threading.Lock()

# CLIP text/vision towers take ~15 s to import and load on a cold Windows
# process. Loading them on the first query puts that wait on the interaction
# path, so the sidecar warms them in a background thread once it is serving
# and reports progress; requests never block on the load.
_WARM_LOCK = threading.Lock()
_WARM_STARTED = False
_WARM_STATE = "idle"  # idle | loading | ready | failed
_WARM_ERROR: str | None = None


def _set_warm_state(state: str, error: str | None = None) -> None:
    global _WARM_STATE, _WARM_ERROR
    with _WARM_LOCK:
        _WARM_STATE = state
        _WARM_ERROR = error


def embedding_status() -> dict:
    with _WARM_LOCK:
        return {
            "state": _WARM_STATE,
            "ready": _WARM_STATE == "ready",
            "error": _WARM_ERROR,
        }


def is_ready() -> bool:
    with _WARM_LOCK:
        return _WARM_STATE == "ready"


def _warm_worker() -> None:
    try:
        import torch  # noqa: F401  (imported here, off the request path)

        _load_model()
    except Exception as exc:  # pragma: no cover - depends on local model cache
        _set_warm_state("failed", str(exc))
        return
    _set_warm_state("ready")


def start_warmup() -> bool:
    """Begin loading CLIP in the background once per process.

    Safe to call from startup and from request handlers: only the first call
    starts the thread. A failed load leaves the state `failed` rather than
    retrying on every query.
    """
    global _WARM_STARTED, _WARM_STATE, _WARM_ERROR
    with _WARM_LOCK:
        if _WARM_STARTED:
            return False
        _WARM_STARTED = True
        _WARM_STATE = "loading"
        _WARM_ERROR = None
    threading.Thread(
        target=_warm_worker, name="fovica-clip-warmup", daemon=True
    ).start()
    return True


def _load_model():
    """The model and its processor, loaded once and published together."""
    global _LOADED
    with _LOAD_LOCK:
        if _LOADED is None:
            from transformers import CLIPModel, CLIPProcessor

            def load(kind, **options):
                try:  # The local copy needs no network once it is downloaded.
                    return kind.from_pretrained(
                        MODEL_ID, revision=MODEL_REVISION, local_files_only=True, **options
                    )
                except OSError:
                    return kind.from_pretrained(MODEL_ID, revision=MODEL_REVISION, **options)

            model = load(CLIPModel)
            # Named, because without torchvision installed this quietly falls
            # back to Pillow's resize and vectors stop matching stored ones.
            processor = load(CLIPProcessor, backend="torchvision")
            model.eval()
            _LOADED = (model, processor)
    return _LOADED


def embed_image(path: str) -> Optional[bytes]:
    """Generate a quantized (int8) CLIP image embedding. Returns bytes or None."""
    try:
        import torch

        model, processor = _load_model()
        image = Image.open(path).convert("RGB")
        inputs = processor(images=image, return_tensors="pt")
        with torch.no_grad():
            out = model.get_image_features(**inputs)
            features = out.pooler_output if hasattr(out, 'pooler_output') else out.last_hidden_state[:, 0]
        # Normalize
        features = features / features.norm(dim=-1, keepdim=True)
        vec = features.squeeze().cpu().numpy().astype(np.float32)
        # Quantize to int8
        q = (vec * 127).clip(-128, 127).astype(np.int8)
        return q.tobytes()
    except Exception as exc:
        print(f"[fovica] embedding failed: {exc!r}", flush=True)
        return None


def embed_text(text: str) -> Optional[bytes]:
    """Generate a quantized (int8) CLIP text embedding. Returns bytes or None."""
    try:
        import torch

        model, processor = _load_model()
        inputs = processor(text=[text], return_tensors="pt", padding=True)
        with torch.no_grad():
            out = model.get_text_features(**inputs)
            features = out.pooler_output if hasattr(out, 'pooler_output') else out.last_hidden_state[:, 0]
        features = features / features.norm(dim=-1, keepdim=True)
        vec = features.squeeze().cpu().numpy().astype(np.float32)
        q = (vec * 127).clip(-128, 127).astype(np.int8)
        return q.tobytes()
    except Exception as exc:
        print(f"[fovica] embedding failed: {exc!r}", flush=True)
        return None


def cosine_similarity(a: bytes, b: bytes) -> float:
    """Compute cosine similarity between two quantized embeddings."""
    va = np.frombuffer(a, dtype=np.int8).astype(np.float32) / 127.0
    vb = np.frombuffer(b, dtype=np.int8).astype(np.float32) / 127.0
    na = np.linalg.norm(va)
    nb = np.linalg.norm(vb)
    if na == 0 or nb == 0:
        return 0.0
    return float(np.dot(va, vb) / (na * nb))