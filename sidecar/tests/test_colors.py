"""Colors are named the way people name them, and the tags follow the pixels."""
from __future__ import annotations

import pytest
from PIL import Image

from fovica import colors
from fovica.enrich.service import _says_something
from fovica.facts import image_facts
from fovica.ingest.image import raster_meta
from fovica.taxonomy import derive_capture


def picture(*bands: tuple[tuple[int, int, int], int]) -> Image.Image:
    img = Image.new("RGB", (100, 100))
    top = 0
    for color, height in bands:
        img.paste(color, (0, top, 100, top + height))
        top += height
    return img


NAMED = {
    "red": (225, 20, 30),
    "orange": (255, 120, 0),
    "brown": (110, 70, 40),
    "yellow": (255, 225, 0),
    "green": (0, 160, 60),
    "blue": (0, 0, 255),
    "purple": (128, 0, 200),
    "pink": (255, 130, 190),
}


@pytest.mark.parametrize("name,rgb", NAMED.items())
def test_plain_colors_get_their_own_name(name, rgb):
    img = picture((rgb, 100))
    assert colors.hues(colors.measure(img)) == [name]
    # The stored palette of an older capture leads to the same answer.
    facts = [f for f in image_facts(raster_meta(img)) if not f["name"].startswith("color_")]
    assert derive_capture(facts)["facets"]["hue"] == [name]


@pytest.mark.parametrize(
    "rgb", [(255, 255, 255), (0, 0, 0), (128, 128, 128), (250, 246, 236), (24, 24, 28)]
)
def test_white_black_grey_and_cream_are_neutral(rgb):
    measured = colors.measure(picture((rgb, 100)))
    assert colors.hues(measured) == ["neutral"]
    assert colors.measured_treatments(measured) == ["monochrome"]


def test_a_small_strong_accent_counts_and_a_speck_does_not():
    white = (255, 255, 255)
    assert colors.hues(colors.measure(picture((white, 95), ((255, 90, 0), 5)))) == ["orange"]
    assert colors.hues(colors.measure(picture((white, 99), ((255, 90, 0), 1)))) == ["neutral"]


def test_measurement_survives_storage_and_sets_the_group():
    img = picture(((0, 0, 255), 60), ((255, 255, 255), 40))
    facts = image_facts(raster_meta(img))
    assert colors.from_facts(facts) == colors.measure(img)
    derived = derive_capture(facts)
    assert derived["region"] == "capture_cool"
    assert derived["facets"]["color_treatment"] == ["monochrome", "vivid"]


def test_claims_the_pixels_contradict_are_turned_down():
    blue = colors.measure(picture(((0, 0, 200), 60), ((255, 255, 255), 40)))
    keep = lambda facet, value, kind="website_screenshot": _says_something(kind, blue, facet, value)
    assert keep("hue", "blue") and not keep("hue", "pink")
    assert keep("color_treatment", "high_contrast") and not keep("color_treatment", "muted")
    assert not keep("composition", "hero") and keep("composition", "grid")
    assert keep("composition", "hero", "image")
    assert not keep("technique", "none") and keep("technique", "grain")
    # Without a measurement the agent's reading stands.
    assert _says_something("image", None, "hue", "pink")
