"""List every host the capture browser looks up while one page is open.

    sidecar/.venv/Scripts/python audit/capture_traffic.py [url] [seconds]

Only the page's own hosts, and the network's DNS service, should appear. Edge
updates itself, so repeat this now and then: a new Microsoft host means Edge
found a new way to call home.
"""
from __future__ import annotations

import json
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sidecar"))
from fovica.ingest import browser  # noqa: E402


def main() -> None:
    url = sys.argv[1] if len(sys.argv) > 1 else "https://example.com/"
    seconds = float(sys.argv[2]) if len(sys.argv) > 2 else 25
    with tempfile.TemporaryDirectory() as folder:
        log = Path(folder) / "net.json"
        plain = browser.launch_args
        browser.launch_args = lambda *a: [*plain(*a), f"--log-net-log={log}"]
        with browser.public_page({"width": 1440, "height": 900}, "Fovica/1.0") as page:
            page.goto(url, wait_until="load")
            page.wait_for_timeout(seconds * 1000)
            print("browser", page.context.browser.version)
        data = json.loads(log.read_text(encoding="utf-8", errors="replace"))
    lookup = data["constants"]["logEventTypes"]["HOST_RESOLVER_MANAGER_JOB"]
    asked = {
        (event.get("params") or {}).get("host", "")
        for event in data["events"]
        if event["type"] == lookup
    }
    refused = {
        re.sub(r"^\w+://([^/:]+).*", r"\1", (event.get("params") or {}).get("url", ""))
        for event in data["events"]
    }
    asked = {re.sub(r"^\w+://|:\d+$", "", host) for host in asked if host}
    print("looked up:", ", ".join(sorted(asked)))
    print("wanted but refused:", ", ".join(sorted(h for h in refused - asked if "." in h)))


if __name__ == "__main__":
    main()
