"""CLIP embedding pipeline for visual similarity.

torch and transformers are imported on first use, not at module import. The
API imports this module through the ingest package, and loading torch there
cost the sidecar seconds at every start before it could answer /health.
"""
import io
import os
from typing import Optional

import numpy as np
from PIL import Image

_MODEL = None
_PROCESSOR = None


def _load_model():
    global _MODEL, _PROCESSOR
    if _MODEL is None:
        from transformers import CLIPModel, CLIPProcessor

        _MODEL = CLIPModel.from_pretrained("openai/clip-vit-base-patch32")
        _PROCESSOR = CLIPProcessor.from_pretrained("openai/clip-vit-base-patch32")
        _MODEL.eval()
    return _MODEL, _PROCESSOR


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
    except Exception:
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
    except Exception:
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