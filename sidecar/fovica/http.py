"""Small HTTP helpers shared by robots.txt and the sourcing scripts.

`urllib` rather than a client library: the sidecar already depends on it, and
one place decides TLS trust. `certifi` is used when installed because a Windows
Python often cannot see the certificates the OS store exposes to OpenSSL.
"""
from __future__ import annotations

import ssl
import urllib.error
import urllib.request

try:  # A Windows Python often has no CA bundle the OS store exposes to OpenSSL.
    import certifi
except ImportError:  # pragma: no cover - stdlib default is the fallback
    certifi = None

USER_AGENT = "Fovica/1.0 (+local personal study)"


def ssl_context() -> ssl.SSLContext:
    cafile = certifi.where() if certifi is not None else None
    try:
        return ssl.create_default_context(cafile=cafile)
    except Exception:  # pragma: no cover - fall back to the stdlib store
        return ssl.create_default_context()


def fetch(
    url: str,
    *,
    timeout: float = 10.0,
    headers: dict[str, str] | None = None,
    data: bytes | None = None,
    method: str | None = None,
) -> tuple[int, bytes, dict[str, str]]:
    """Fetch a URL. Returns `(status, body, headers)`; status 0 is unreachable."""
    request = urllib.request.Request(
        url,
        data=data,
        headers={"User-Agent": USER_AGENT, **(headers or {})},
        method=method,
    )
    try:
        with urllib.request.urlopen(
            request, timeout=timeout, context=ssl_context()
        ) as response:
            return int(response.status), response.read(), dict(response.headers)
    except urllib.error.HTTPError as error:
        try:
            body = error.read()
        except Exception:
            body = b""
        return int(error.code), body, dict(error.headers or {})
    except Exception:
        return 0, b"", {}
