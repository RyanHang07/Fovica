"""Image ingest pipeline (Pillow + numpy).

Two colour facts are kept on purpose:

* `dominant_color` is the old 16-bin quantisation. Many rows and summaries
  already use it, so it stays for compatibility.
* `palette` is a deterministic k-means in CIELAB. LAB distances track perceived
  difference, so a palette is five real colours with a share, not five bins.

The perceptual hash is a 64-bit dHash: resize to 9x8 grayscale and compare each
pixel with its right neighbour. It is stored as 16 hex characters.
"""
import os

import numpy as np
from PIL import Image, ImageOps

from .common import sha256_file, new_asset_id, ensure_dir, copy_to_library
from ..colors import measure
from ..embeddings import embed_image


ALLOWED_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".tiff", ".bmp"}

# sRGB (D65) -> XYZ -> CIELAB. Kept local so the palette has no extra
# dependency beyond numpy.
_RGB_TO_XYZ = np.array(
    [
        [0.4124564, 0.3575761, 0.1804375],
        [0.2126729, 0.7151522, 0.0721750],
        [0.0193339, 0.1191920, 0.9503041],
    ]
)
_WHITE_D65 = np.array([0.95047, 1.0, 1.08883])


def _rgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    channels = rgb.astype(np.float64) / 255.0
    linear = np.where(
        channels <= 0.04045,
        channels / 12.92,
        ((channels + 0.055) / 1.055) ** 2.4,
    )
    xyz = linear @ _RGB_TO_XYZ.T
    xyz = xyz / _WHITE_D65
    delta = 6.0 / 29.0
    f = np.where(
        xyz > delta ** 3,
        np.cbrt(xyz),
        xyz / (3 * delta ** 2) + 4.0 / 29.0,
    )
    return np.stack(
        [
            116.0 * f[..., 1] - 16.0,
            500.0 * (f[..., 0] - f[..., 1]),
            200.0 * (f[..., 1] - f[..., 2]),
        ],
        axis=-1,
    )


def _dominant_color(img: Image.Image) -> str:
    """Most common 16-quantised colour, deterministic across runs."""
    small = np.asarray(
        img.convert("RGB").resize((64, 64), Image.Resampling.BILINEAR),
        dtype=np.int16,
    )
    bins = small // 16
    keys = bins[..., 0] * 256 + bins[..., 1] * 16 + bins[..., 2]
    values, counts = np.unique(keys, return_counts=True)
    best = int(values[int(np.argmax(counts))])
    return "#{:02x}{:02x}{:02x}".format(
        ((best >> 8) & 0xF) * 16,
        ((best >> 4) & 0xF) * 16,
        (best & 0xF) * 16,
    )


def palette_lab(img: Image.Image, k: int = 5, sample: int = 48) -> list[dict]:
    """Deterministic LAB k-means palette.

    Initialisation is farthest-point: the most extreme colour from the mean,
    then the pixel farthest from every chosen centre. Ties always resolve to
    the lowest index, so the same image yields the same palette every time.
    """
    rgb = np.asarray(
        img.convert("RGB").resize((sample, sample), Image.Resampling.BILINEAR),
        dtype=np.float64,
    ).reshape(-1, 3)
    if rgb.size == 0:
        return []
    unique = np.unique(np.round(rgb, 0), axis=0)
    k = min(k, len(unique))
    if k <= 0:
        return []

    lab = _rgb_to_lab(rgb)
    mean = lab.mean(axis=0)
    centres = [lab[int(np.argmax(np.linalg.norm(lab - mean, axis=1)))]]
    while len(centres) < k:
        distances = np.min(
            [np.linalg.norm(lab - centre, axis=1) for centre in centres], axis=0
        )
        centres.append(lab[int(np.argmax(distances))])
    centres_arr = np.array(centres)

    labels = np.zeros(len(lab), dtype=np.int64)
    for _ in range(25):
        distances = np.linalg.norm(lab[:, None, :] - centres_arr[None, :, :], axis=2)
        labels = np.argmin(distances, axis=1)
        updated = centres_arr.copy()
        for index in range(k):
            members = lab[labels == index]
            if len(members):
                updated[index] = members.mean(axis=0)
        if np.allclose(updated, centres_arr):
            break
        centres_arr = updated

    total = len(lab)
    palette: list[dict] = []
    for index in range(k):
        member_rows = np.where(labels == index)[0]
        if not len(member_rows):
            continue
        centre = centres_arr[index]
        # The representative hex is a real pixel, closest to the LAB centre.
        nearest = member_rows[
            int(np.argmin(np.linalg.norm(lab[member_rows] - centre, axis=1)))
        ]
        red, green, blue = (int(round(value)) for value in rgb[nearest])
        palette.append(
            {
                "hex": f"#{red:02x}{green:02x}{blue:02x}",
                "lab": [round(float(value), 2) for value in centre],
                "share": round(len(member_rows) / total, 6),
            }
        )

    palette.sort(key=lambda colour: (-colour["share"], colour["hex"]))
    return palette


def dhash(img: Image.Image, hash_size: int = 8) -> str:
    """64-bit difference hash as 16 hex characters."""
    gray = ImageOps.grayscale(img).resize(
        (hash_size + 1, hash_size), Image.Resampling.LANCZOS
    )
    pixels = np.asarray(gray, dtype=np.int16)
    bits = pixels[:, 1:] > pixels[:, :-1]
    value = 0
    for bit in bits.flatten():
        value = (value << 1) | int(bit)
    return f"{value:016x}"


def analyze_raster(path: str) -> dict:
    """Measure one raster without copying it into the library."""
    ext = os.path.splitext(path)[1].lower().lstrip(".")
    if ext not in {e.lstrip(".") for e in ALLOWED_EXT}:
        raise ValueError(f"unsupported extension: {ext}")

    sha = sha256_file(path)
    img = Image.open(path)
    img.verify()
    img = Image.open(path)
    img = ImageOps.exif_transpose(img)

    width, height = img.size
    return {
        "sha256": sha,
        "width": width,
        "height": height,
        "mime": Image.MIME.get(img.format, "image/jpeg"),
        "dominant_color": _dominant_color(img),
        "palette": palette_lab(img),
        "colors": measure(img),
        "dhash": dhash(img),
        "image": img,
    }


def raster_facts(path: str) -> dict:
    """The measurable part of `analyze_raster`, safe for JSON/fact builders."""
    meta = analyze_raster(path)
    meta.pop("image", None)
    return meta


def raster_meta(img: Image.Image, mime: str = "image/jpeg") -> dict:
    """Measure an already-open raster (for PDF pages and URL screenshots)."""
    return {
        "width": img.width,
        "height": img.height,
        "mime": mime,
        "dominant_color": _dominant_color(img),
        "palette": palette_lab(img),
        "colors": measure(img),
        "dhash": dhash(img),
    }


def make_preview(path: str, library: str) -> dict:
    """Copy one raster into the library and write a 512px WebP preview.

    Font specimens, PDF pages and website captures are rendered images too, so
    every kind shares this step: the library shows the thing itself, not a
    placeholder initial.
    """
    meta = analyze_raster(path)
    img = meta.pop("image")
    sha = meta["sha256"]
    ext = os.path.splitext(path)[1].lower().lstrip(".")

    rel = copy_to_library(path, library, sha, ext)

    thumb_dir = os.path.join(library, "thumbs", sha[:2])
    ensure_dir(thumb_dir)
    thumb_rel = os.path.join("thumbs", sha[:2], f"{sha}_512.webp")
    thumb_abs = os.path.join(library, thumb_rel)
    if not os.path.exists(thumb_abs):
        t = img.convert("RGB").copy()
        t.thumbnail((512, 512))
        t.save(thumb_abs, "WEBP", quality=82)

    meta["thumbnail"] = thumb_rel
    meta["original_rel"] = rel
    meta["seed"] = int(sha[:8], 16)
    return meta


def ingest_image(path: str, library: str) -> dict:
    preview = make_preview(path, library)
    return {
        "id": new_asset_id(),
        "sha256": preview["sha256"],
        "kind": "image",
        "label": os.path.splitext(os.path.basename(path))[0],
        "width": preview["width"],
        "height": preview["height"],
        "thumbnail": preview["thumbnail"],
        "dominant_color": preview["dominant_color"],
        "palette": preview["palette"],
        "colors": preview["colors"],
        "dhash": preview["dhash"],
        "mime": preview["mime"],
        "original_rel": preview["original_rel"],
        "seed": preview["seed"],
        "summary": f"{preview['width']}x{preview['height']} {preview['mime']}, dominant {preview['dominant_color']}",
        "embedding": embed_image(path) or embed_image(path),
    }
