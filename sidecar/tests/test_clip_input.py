"""CLIP's input must stay pixel-identical to what the stored vectors used.

The expected hashes come from torchvision's bicubic resize. If one changes,
new references stop being comparable with the ones already in a library.
"""
from __future__ import annotations

import hashlib
import os

import numpy as np
import pytest
from PIL import Image

from fovica import clip_input, embeddings

EXPECTED = {
    (224, 224): "e850d442fdf22f2c",
    (640, 480): "d5328f0ce7ebf05d",
    (90, 700): "9458009ca13d73df",
    (1440, 900): "a4e8aaf98de6f85d",
    (37, 911): "15c11d6850212562",
}


def test_resize_matches_torchvision_pixel_for_pixel():
    random = np.random.default_rng(7)
    for (width, height), expected in EXPECTED.items():
        pixels = random.integers(0, 256, (height, width, 3), dtype=np.uint8)
        cropped = clip_input.resize_and_crop(pixels)
        assert cropped.shape == (224, 224, 3)
        found = hashlib.sha256(np.ascontiguousarray(cropped).tobytes()).hexdigest()[:16]
        assert found == expected, (width, height)


def test_any_picture_mode_becomes_one_normalised_input():
    for mode in ("L", "RGBA", "P", "CMYK"):
        values = clip_input.pixel_values(Image.new(mode, (300, 200)))
        assert values.shape == (1, 3, 224, 224) and values.dtype == np.float32


@pytest.mark.skipif(
    not os.path.exists(os.path.join(embeddings.model_dir(), "model.json")),
    reason="CLIP is not installed; run tools/export_clip.py",
)
def test_installed_clip_tells_pictures_and_words_apart(tmp_path):
    for name in ("red", "blue"):
        Image.new("RGB", (300, 200), name).save(tmp_path / f"{name}.png")
    red = embeddings.embed_image(str(tmp_path / "red.png"))
    blue = embeddings.embed_image(str(tmp_path / "blue.png"))
    word = embeddings.embed_text("a plain red image")
    assert len(red) == len(word) == 512
    assert embeddings.cosine_similarity(red, word) > embeddings.cosine_similarity(blue, word)
    assert embeddings.embed_text("poster " * 200) is not None
