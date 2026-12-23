"""The capture browser, limited to public addresses.

A captured page runs its own code, and `page.route` misses redirects, popups
and workers. Three browser-wide controls cover them, with the sandbox on:

- a request guard on the whole browser resolves and checks every HTTP request,
  including each redirect hop, in any tab, frame or worker;
- resolver rules refuse local names and private address literals for every kind
  of connection;
- a proxy rule sends WebSockets to a closed port. Screenshots do not need them.

Captures use the Microsoft Edge that Windows comes with. Left alone, Edge signs
in with the Windows account and reports each visited page to SmartScreen, so
both are off, and its own services are refused by name in case a later Edge
renames a switch. `audit/capture_traffic.py` shows what it still contacts.

One gap is accepted: a name that changes its address between the check and the
connection is not caught.
"""
from __future__ import annotations

import re
from contextlib import contextmanager
from urllib.parse import quote, urlparse

from .. import net

LOCAL_PATTERNS = (
    "localhost",
    "*.localhost",
    "*.local",
    "0.*",
    "10.*",
    "127.*",
    "169.254.*",
    "192.168.*",
    *(f"100.{octet}.*" for octet in range(64, 128)),
    *(f"172.{octet}.*" for octet in range(16, 32)),
    "[::1]",
    "[::]",
    "[::ffff:*",
    "[fc*",
    "[fd*",
    "[fe80:*",
)
EDGE_SERVICES = (
    "edge.microsoft.com",
    "*.smartscreen.microsoft.com",
    "login.live.com",
    "login.microsoftonline.com",
    "mss.office.com",
    "substrate.office.com",
    "www.bing.com",
)
# A second --disable-features replaces Playwright's own, so its list is
# repeated here; a test compares the two when Playwright is upgraded.
DISABLED_FEATURES = (
    "AvoidUnnecessaryBeforeUnloadCheckSync",
    "DestroyProfileOnBrowserClose",
    "HttpsUpgrades",
    "HttpsFirstBalancedModeAutoEnable",
    "LensOverlay",
    "MediaRouter",
    "PaintHolding",
    "SuppressFullscreenFromUnfocusedView",
    "ThirdPartyStoragePartitioning",
    "AvoidCorsURLLoaderRestartOnRedirect",
    "TcpPortRandomizationWin",
    "OptimizationHints",
    "NetworkTimeServiceQuerying",
    "AimEnabled",
    "PreconnectToSearch",
    "msForceBrowserSignIn",
    "msEdgeUpdateLaunchServicesPreferredVersion",
    # Fovica's own.
    "msImplicitSignin",
    "msSmartScreenProtection",
)
NO_BROWSER = (
    "Capturing a page needs Microsoft Edge, which is not installed. "
    "Install Edge, then try again."
)
_NO_WEBSOCKETS = (
    "function FindProxyForURL(url, host) {"
    ' return /^wss?:/i.test(url) ? "PROXY 127.0.0.1:9" : "DIRECT"; }'
)


def launch_args(local_patterns=LOCAL_PATTERNS) -> list[str]:
    rules = ",".join(f"MAP {pattern} ~NOTFOUND" for pattern in (*local_patterns, *EDGE_SERVICES))
    return [
        f"--host-resolver-rules={rules}",
        f"--proxy-pac-url=data:application/x-ns-proxy-autoconfig,{quote(_NO_WEBSOCKETS)}",
        f"--disable-features={','.join(DISABLED_FEATURES)}",
        "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    ]


def _guard(browser) -> None:
    session = browser.new_browser_cdp_session()
    private: dict[str, bool] = {}

    def refused(url: str) -> bool:
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return False
        host = parsed.hostname
        if not host:
            return True
        if host not in private:
            private[host] = net.is_private_host(host)
        return private[host]

    def on_paused(event) -> None:
        request_id = event["requestId"]
        try:
            blocked = refused(event["request"]["url"])
        except Exception:
            blocked = True
        try:
            if blocked:
                session.send(
                    "Fetch.failRequest",
                    {"requestId": request_id, "errorReason": "AccessDenied"},
                )
            else:
                session.send("Fetch.continueRequest", {"requestId": request_id})
        except Exception:
            pass  # The page went away; an unanswered request never leaves.

    session.on("Fetch.requestPaused", on_paused)
    session.send("Fetch.enable", {"patterns": [{"urlPattern": "*"}]})


def _launch(playwright, args: list[str]):
    """Installed Edge, or Playwright's own Chromium where there is no Edge."""
    for channel in ("msedge", None):
        try:
            return playwright.chromium.launch(channel=channel, args=args, chromium_sandbox=True)
        except Exception as exc:
            if not re.search(r"is not found at|executable doesn't exist", str(exc), re.I):
                raise
    raise RuntimeError(NO_BROWSER)


@contextmanager
def public_page(viewport: dict, user_agent: str, local_patterns=LOCAL_PATTERNS):
    """A page in a fresh browser that can only reach public addresses."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as playwright:
        browser = _launch(playwright, launch_args(local_patterns))
        try:
            _guard(browser)
            context = browser.new_context(
                viewport=viewport,
                user_agent=user_agent,
                service_workers="block",
                accept_downloads=False,
            )
            page = context.new_page()
            context.on("page", lambda popup: popup.close())
            yield page
        finally:
            browser.close()
