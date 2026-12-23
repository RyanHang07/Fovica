"""Per-host request spacing, shared by URL capture and the gallery harvest.

One worker, one host at a time: a site's own `Crawl-delay` wins over the
default gap, and a different host never inherits another host's clock. The
class takes injectable `sleep`/`clock` so tests can assert the spacing without
waiting.
"""
from __future__ import annotations

import time
from urllib.parse import urlparse

DEFAULT_HOST_DELAY = 2.0


def host_of(url: str) -> str:
    """The throttle key for a URL: lowercase hostname, port ignored by design."""
    return (urlparse(url).hostname or "").lower()


class HostThrottle:
    """Space requests to one host, remembering the last request per host."""

    def __init__(
        self,
        default_delay: float = DEFAULT_HOST_DELAY,
        *,
        sleep=None,
        clock=None,
    ):
        self.default_delay = float(default_delay)
        self._sleep = sleep or time.sleep
        self._clock = clock or time.monotonic
        self._last: dict[str, float] = {}

    def wait(self, host: str, crawl_delay: float | None = None) -> float:
        """Block until the host's gap has passed. Returns the seconds waited."""
        gap = self.default_delay if crawl_delay is None else float(crawl_delay)
        now = self._clock()
        previous = self._last.get(host)
        waited = 0.0
        if previous is not None and gap > 0:
            waited = max(0.0, previous + gap - now)
            if waited > 0:
                self._sleep(waited)
                now = self._clock()
        self._last[host] = now
        return waited
