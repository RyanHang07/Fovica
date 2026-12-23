"""Which colors a picture is made of, measured from its pixels.

Every pixel is named in OKLCH, where hue angles follow what people call a
color. (CIELAB angles do not: pure blue sits where the eye expects pink.) The
shares become facts, and the hue and color treatment tags follow from them, so
neither is left to an agent's guess.
"""
from __future__ import annotations

import numpy as np

NEUTRAL = "neutral"
FAMILIES = ("red", "orange", "brown", "yellow", "green", "blue", "purple", "pink")
SAMPLE = 180

_RGB_TO_LMS = np.array(
    [
        [0.4122214708, 0.5363325363, 0.0514459929],
        [0.2119034982, 0.6806995451, 0.1073969566],
        [0.0883024619, 0.2817188376, 0.6299787005],
    ]
)
_LMS_TO_OKLAB = np.array(
    [
        [0.2104542553, 0.7936177850, -0.0040720468],
        [1.9779984951, -2.4285922050, 0.4505937099],
        [0.0259040371, 0.7827717662, -0.8086757660],
    ]
)
_XYZ_TO_RGB = np.array(
    [
        [3.2404542, -1.5371385, -0.4985314],
        [-0.9692660, 1.8760108, 0.0415560],
        [0.0556434, -0.2040259, 1.0572252],
    ]
)


def _oklch(linear_rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    lab = np.cbrt(linear_rgb @ _RGB_TO_LMS.T) @ _LMS_TO_OKLAB.T
    a, b = lab[..., 1], lab[..., 2]
    return lab[..., 0], np.hypot(a, b), np.degrees(np.arctan2(b, a)) % 360


def _families(L: np.ndarray, C: np.ndarray, H: np.ndarray) -> np.ndarray:
    # Tints that read as white, cream, grey or black are neutral. Pale pinks
    # and mints are visible at a lower chroma than creams.
    cream = (H >= 45) & (H < 125)
    neutral = (
        ((C < 0.035) & ~((L > 0.8) & (C >= 0.02) & ~cream))
        | ((L > 0.9) & (C < 0.05) & cream)
        | ((L < 0.25) & (C < 0.04))
        | (L < 0.12)
    )
    out = np.full(L.shape, "pink", dtype="<U8")
    out[(H >= 15) & (H < 33)] = "red"
    out[(H >= 33) & (H < 75)] = "orange"
    out[(H >= 75) & (H < 112)] = "yellow"
    out[(H >= 112) & (H < 190)] = "green"
    out[(H >= 190) & (H < 276)] = "blue"
    out[(H >= 276) & (H < 325)] = "purple"
    # Light red is pink, deep pink is red, and dark or dull orange is brown.
    out[(H >= 15) & (H < 40) & (L > 0.65) & (C < 0.13)] = "pink"
    out[((H < 15) | (H >= 350)) & (L < 0.6) & (C > 0.12)] = "red"
    out[(H >= 15) & (H < 100) & (L < 0.55) & (C < 0.13)] = "brown"
    out[(H >= 45) & (H < 100) & (L < 0.8) & (C < 0.08)] = "brown"
    out[(H >= 15) & (H < 45) & (L < 0.65) & (C < 0.08)] = "brown"
    out[neutral] = NEUTRAL
    return out


def _summary(L: np.ndarray, C: np.ndarray, H: np.ndarray, weight: np.ndarray) -> dict:
    names = _families(L, C, H)
    total = float(weight.sum()) or 1.0
    shares: dict[str, tuple[float, float]] = {}
    for family in (NEUTRAL, *FAMILIES):
        picked = names == family
        part = float(weight[picked].sum())
        if part > 0:
            chroma = float((C[picked] * weight[picked]).sum() / part)
            shares[family] = (round(part / total, 4), round(chroma, 4))
    order = np.argsort(L)
    reached = np.cumsum(weight[order]) / total
    low, high = (
        float(L[order][min(int(np.searchsorted(reached, point)), len(L) - 1)])
        for point in (0.02, 0.98)
    )
    return {
        "shares": shares,
        "chroma": round(float((C * weight).sum() / total), 4),
        "lightness": round(float((L * weight).sum() / total), 4),
        "range": round(high - low, 4),
    }


def measure(img) -> dict:
    """Measure one open picture."""
    from PIL import Image

    small = img.convert("RGB")
    small.thumbnail((SAMPLE, SAMPLE), Image.Resampling.BOX)
    c = np.asarray(small, dtype=np.float64).reshape(-1, 3) / 255.0
    linear = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return _summary(*_oklch(linear), np.ones(len(linear)))


def from_palette(entries: list[dict]) -> dict | None:
    """The same summary from a stored CIELAB palette, for older captures."""
    if not entries:
        return None
    lab = np.array([[entry["L"], entry["a"], entry["b"]] for entry in entries], dtype=np.float64)
    fy = (lab[:, 0] + 16) / 116
    f = np.stack([fy + lab[:, 1] / 500, fy, fy - lab[:, 2] / 200], axis=1)
    xyz = np.where(f > 6 / 29, f**3, (f - 16 / 116) / 7.787) * [0.95047, 1.0, 1.08883]
    linear = np.clip(xyz @ _XYZ_TO_RGB.T, 0.0, 1.0)
    return _summary(*_oklch(linear), np.array([entry["share"] for entry in entries]))


def to_facts(colors: dict) -> list[tuple[str, str, str, int]]:
    """(name, value, unit, ordinal) rows that `from_facts` reads back."""
    rows = [
        ("color_share", f"{family} {share} {chroma}", "family share chroma", index)
        for index, (family, (share, chroma)) in enumerate(colors["shares"].items())
    ]
    summary = f"{colors['chroma']} {colors['lightness']} {colors['range']}"
    return [*rows, ("color_summary", summary, "chroma lightness range", 0)]


def from_facts(facts: list[dict]) -> dict | None:
    shares: dict[str, tuple[float, float]] = {}
    summary = None
    for fact in facts:
        parts = str(fact.get("value") or "").split()
        if fact.get("name") == "color_share" and len(parts) == 3:
            shares[parts[0]] = (float(parts[1]), float(parts[2]))
        elif fact.get("name") == "color_summary" and len(parts) == 3:
            summary = [float(part) for part in parts]
    if not shares or not summary:
        return None
    return {"shares": shares, "chroma": summary[0], "lightness": summary[1], "range": summary[2]}


def hues(colors: dict) -> list[str]:
    """Up to three hues that carry the picture, or neutral when none does."""
    found = [
        (share * chroma**0.5, family)
        for family, (share, chroma) in colors["shares"].items()
        if family != NEUTRAL and (share >= 0.08 or (share >= 0.02 and chroma >= 0.12))
    ]
    return [family for _weight, family in sorted(found, reverse=True)][:3] or [NEUTRAL]


def measured_treatments(colors: dict) -> list[str]:
    """The treatments pixels can prove: one hue or none, and high saturation."""
    real = [hue for hue in hues(colors) if hue != NEUTRAL]
    out = []
    if not real or (len(real) == 1 and colors["shares"][real[0]][0] >= 0.4):
        out.append("monochrome")
    if colors["chroma"] >= 0.11:
        out.append("vivid")
    return out


def allows_treatment(colors: dict, value: str) -> bool:
    """Whether the pixels leave room for a color treatment claim."""
    measured = measured_treatments(colors)
    if value in ("monochrome", "vivid"):
        return value in measured
    real = [hue for hue in hues(colors) if hue != NEUTRAL]
    colored = [pair for family, pair in colors["shares"].items() if family != NEUTRAL]
    area = sum(share for share, _chroma in colored)
    strength = sum(share * chroma for share, chroma in colored) / area if area > 0.02 else 0.0
    if value == "duotone":
        return 1 <= len(real) <= 2
    if value == "limited":
        return len(real) >= 2
    if value == "pastel":
        return bool(real) and colors["lightness"] >= 0.75
    if value == "muted":
        return bool(real) and strength <= 0.1 and "vivid" not in measured
    if value == "high_contrast":
        return colors["range"] >= 0.6
    if value == "low_contrast":
        return colors["range"] <= 0.6
    return True


def treatments(colors: dict, claimed: list[str]) -> list[str]:
    """Measured treatments first, then the claims the pixels allow; at most two."""
    out = measured_treatments(colors)
    out += [value for value in claimed if value not in out and allows_treatment(colors, value)]
    return out[:2]
