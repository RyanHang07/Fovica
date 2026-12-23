"""CLIP embedding pipeline for visual similarity.

CLIP runs on ONNX Runtime from three local files that `tools/export_clip.py`
writes. Weights are in 16 bits only where that is exact: rounding all of them
gave 28 of 250 references different nearest neighbours.

ONNX Runtime is imported on first use, not at module import, so the sidecar
answers /health before the model is read.
"""
import json
import os
import threading
from typing import Optional

import numpy as np
from PIL import Image

from . import clip_input

MODEL_ID = "openai/clip-vit-base-patch32"
# Pinned, so every vector in a library comes from the same weights.
MODEL_REVISION = "3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268"

# CLIP reads at most this many tokens; longer queries are cut.
MAX_TOKENS = 77

_LOADED = None
_LOAD_LOCK = threading.Lock()

# Reading both halves of CLIP takes seconds on a cold process. Loading them on the first query puts that wait on the interaction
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


def model_dir() -> str:
    return os.environ.get("FOVICA_MODEL_DIR") or os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "models",
        "clip-vit-base-patch32",
    )


def _load_model():
    """The image half, text half and tokenizer, loaded once and published together."""
    global _LOADED
    with _LOAD_LOCK:
        if _LOADED is None:
            folder = model_dir()
            try:
                with open(os.path.join(folder, "model.json"), encoding="utf-8") as handle:
                    revision = json.load(handle)["revision"]
            except FileNotFoundError:
                raise RuntimeError(
                    f"CLIP is not installed in {folder}; run sidecar/tools/export_clip.py"
                ) from None
            if revision != MODEL_REVISION:
                raise RuntimeError(f"CLIP in {folder} is revision {revision}, not {MODEL_REVISION}")

            import onnxruntime
            from tokenizers import Tokenizer

            options = onnxruntime.SessionOptions()
            # Idle workers sleep instead of keeping processor cores busy.
            options.add_session_config_entry("session.intra_op.allow_spinning", "0")

            def session(name):
                return onnxruntime.InferenceSession(
                    os.path.join(folder, name), options, providers=["CPUExecutionProvider"]
                )

            tokenizer = Tokenizer.from_file(os.path.join(folder, "tokenizer.json"))
            tokenizer.no_padding()
            tokenizer.enable_truncation(MAX_TOKENS)
            _LOADED = (session("vision.onnx"), session("text.onnx"), tokenizer)
    return _LOADED


def _quantized(vector: np.ndarray) -> bytes:
    """Unit length, then one signed byte per dimension: the stored format."""
    vector = vector / np.linalg.norm(vector)
    return (vector * 127).clip(-128, 127).astype(np.int8).tobytes()


def embed_image(path: str) -> Optional[bytes]:
    """Generate a quantized (int8) CLIP image embedding. Returns bytes or None."""
    try:
        vision, _, _ = _load_model()
        with Image.open(path) as image:
            values = clip_input.pixel_values(image)
        return _quantized(vision.run(None, {"pixel_values": values})[0][0])
    except Exception as exc:
        print(f"[fovica] embedding failed: {exc!r}", flush=True)
        return None


def embed_text(text: str) -> Optional[bytes]:
    """Generate a quantized (int8) CLIP text embedding. Returns bytes or None."""
    try:
        _, words, tokenizer = _load_model()
        ids = np.array([tokenizer.encode(text).ids], dtype=np.int64)
        return _quantized(words.run(None, {"input_ids": ids})[0][0])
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