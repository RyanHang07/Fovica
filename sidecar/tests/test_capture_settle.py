"""A capture waits for the page, not for its loader."""
import io

from PIL import Image, ImageDraw

from fovica.ingest.url import SETTLE_MAX, SETTLE_MIN, SETTLE_MOVING, SETTLE_STEP, settle


def picture(lines: int, shift: int = 0) -> bytes:
    image = Image.new("RGB", (1440, 900), "white")
    draw = ImageDraw.Draw(image)
    for index in range(lines):
        left = (index * 60 + shift) % 1440
        draw.rectangle((left, 0, left + 25, 900), fill="black")
    out = io.BytesIO()
    image.save(out, "PNG")
    return out.getvalue()


LOADER, PAGE = picture(0), picture(12)


class Page:
    """Shows `at(seconds)`; waiting moves its clock."""

    def __init__(self, at):
        self.at, self.now = at, 0.0

    def screenshot(self, type):
        return self.at(self.now)

    def wait_for_timeout(self, ms):
        self.now += ms / 1000

    def settle(self):
        return settle(self, clock=lambda: self.now)


def test_a_finished_page_is_taken_soon():
    page = Page(lambda now: PAGE)
    assert page.settle() == PAGE
    assert SETTLE_MIN <= page.now < SETTLE_MIN + SETTLE_STEP


def test_a_loader_is_waited_out():
    page = Page(lambda now: PAGE if now >= 15 else LOADER)
    assert page.settle() == PAGE
    assert 15 <= page.now <= 15 + 2 * SETTLE_STEP


def test_a_page_that_never_holds_still_is_taken():
    page = Page(lambda now: picture(12, int(now * 20)))
    page.settle()
    assert SETTLE_MOVING <= page.now <= SETTLE_MOVING + SETTLE_STEP


def test_a_nearly_empty_design_is_taken_at_the_limit():
    page = Page(lambda now: LOADER)
    assert page.settle() == LOADER
    assert SETTLE_MAX <= page.now <= SETTLE_MAX + SETTLE_STEP
