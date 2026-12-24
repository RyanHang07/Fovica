"""Turn a picture into CLIP's input, exactly as the stored vectors were made.

Every vector in a library came from torchvision's bicubic resize. Pillow's
looks the same but rounds differently, which is enough to change a reference's
nearest neighbours. This repeats torchvision's 16-bit integer arithmetic, so
the result is the same pixel for pixel without PyTorch installed.
"""
from __future__ import annotations

import numpy as np

SIDE = 224
MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
# One 8-bit step, computed the way the original pipeline does.
_LEVELS = np.float32(1.0 / 0.00392156862745098)


def _cubic(x: np.ndarray) -> np.ndarray:
    a = -0.5
    x = np.abs(x)
    near = ((a + 2.0) * x - (a + 3.0)) * x * x + 1.0
    far = (((x - 5.0) * x + 8.0) * x - 4.0) * a
    return np.where(x < 1.0, near, np.where(x < 2.0, far, 0.0))


def _weights(source: int, target: int) -> tuple[list[tuple[int, np.ndarray]], int]:
    """First source index and integer weights per output pixel, and their scale."""
    scale = source / target
    stretch = max(scale, 1.0)
    support = 2.0 * stretch
    spans = []
    for i in range(target):
        centre = scale * (i + 0.5)
        first = max(int(centre - support + 0.5), 0)
        last = min(int(centre + support + 0.5), source)
        weight = _cubic((np.arange(first, last) - centre + 0.5) / stretch)
        spans.append((first, weight / weight.sum()))
    largest = max(weight.max() for _, weight in spans)
    bits = 0
    while bits < 22 and int(0.5 + largest * (1 << (bits + 1))) < (1 << 15):
        bits += 1
    whole = [
        (first, np.trunc(w * (1 << bits) + np.where(w < 0, -0.5, 0.5)).astype(np.int32))
        for first, w in spans
    ]
    return whole, bits


def _resize_rows(pixels: np.ndarray, target: int, start: int, count: int) -> np.ndarray:
    """Resize the first axis to `target` and return `count` rows from `start`."""
    if pixels.shape[0] == target:
        return pixels[start : start + count]
    spans, bits = _weights(pixels.shape[0], target)
    out = np.empty((count, *pixels.shape[1:]), dtype=np.uint8)
    for row, (first, weight) in enumerate(spans[start : start + count]):
        total = np.tensordot(weight, pixels[first : first + len(weight)].astype(np.int32), 1)
        out[row] = np.clip((total + (1 << (bits - 1))) >> bits, 0, 255)
    return out


def resize_and_crop(pixels: np.ndarray) -> np.ndarray:
    """Shortest side to 224, then the middle 224 x 224. RGB, height first."""
    height, width = pixels.shape[:2]
    if width <= height:
        new_width, new_height = SIDE, int(SIDE * height / width)
    else:
        new_width, new_height = int(SIDE * width / height), SIDE
    left, top = (new_width - SIDE) // 2, (new_height - SIDE) // 2
    # Columns first, then rows: each pass rounds, so the order matters.
    across = _resize_rows(pixels.swapaxes(0, 1), new_width, left, SIDE)
    return _resize_rows(across.swapaxes(0, 1), new_height, top, SIDE)


def pixel_values(image) -> np.ndarray:
    """CLIP's input for a Pillow image: 1 x 3 x 224 x 224, normalised."""
    pixels = resize_and_crop(np.asarray(image.convert("RGB")))
    values = (pixels.astype(np.float32) - MEAN * _LEVELS) / (STD * _LEVELS)
    return values.transpose(2, 0, 1)[None]
