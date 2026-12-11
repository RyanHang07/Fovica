"""Logging setup."""
import logging


def setup_logging(dev: bool = False) -> None:
    level = logging.DEBUG if dev else logging.INFO
    logging.basicConfig(
        level=level,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )