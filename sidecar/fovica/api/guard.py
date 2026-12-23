"""Who may call the loopback API.

Loopback is shared by every program on the machine, and a website can reach it
through DNS rebinding, so two things are checked on every request: the `Host`
header names this machine, and the launch token is present.
"""
from __future__ import annotations

import hmac

from starlette.responses import JSONResponse

ALLOWED_HOSTS = frozenset({"127.0.0.1", "localhost", "[::1]"})
THUMBNAILS = "/api/v1/thumbnails/"


def host_name(value: str) -> str:
    """The name part of a Host header, or "" when it is not `name[:port]`."""
    name, port = value, ""
    if value.startswith("["):
        end = value.find("]")
        name, rest = value[: end + 1], value[end + 1 :]
        if rest and not rest.startswith(":"):
            return ""
        port = rest[1:]
    elif ":" in value:
        name, port = value.split(":", 1)
    if port and not port.isdigit():
        return ""
    return name.lower()


class LoopbackGuard:
    """Works on the raw ASGI scope.

    `request.url` is assembled from the client's Host header, so its path can be
    forged. `scope["path"]` is what the router matches.
    """

    def __init__(self, app, token: str):
        if not token:
            raise ValueError("the sidecar needs a token")
        self.app = app
        self._expected = f"Bearer {token}".encode()

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            await self.app(scope, receive, send)
            return
        if scope["type"] != "http":
            return  # The API has no websockets; an unanswered one is refused.

        hosts = [v for k, v in scope["headers"] if k == b"host"]
        if len(hosts) != 1 or host_name(hosts[0].decode("latin-1")) not in ALLOWED_HOSTS:
            await JSONResponse({"detail": "unknown host"}, 421)(scope, receive, send)
            return

        # <img> tags cannot send a header, so thumbnails can be read without one.
        open_read = scope["method"] in ("GET", "HEAD") and scope["path"].startswith(THUMBNAILS)
        if not open_read:
            given = next((v for k, v in scope["headers"] if k == b"authorization"), b"")
            if not hmac.compare_digest(given, self._expected):
                await JSONResponse({"detail": "unauthorized"}, 401)(scope, receive, send)
                return
        await self.app(scope, receive, send)
