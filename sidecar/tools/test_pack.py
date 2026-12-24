"""Run every sidecar test inside a packed service, away from the repository.

    sidecar/.venv/Scripts/python sidecar/tools/test_pack.py [service folder]

The pack is copied to a temporary folder whose name has a space and an accent.
The tests get the packed Python, a nearly empty environment and no Python on
PATH. pytest and httpx come from the sidecar's environment and are looked up
last, so they cannot stand in for something the pack is missing, except the
packages in TOOLS.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TOOLS = ("pytest", "_pytest", "pluggy", "iniconfig", "colorama", "pygments", "httpx", "httpcore")
# What the tests read, besides the service itself.
DATA = ("schema", "sourcing", "corpus", "app/public/corpus", "sidecar/tests", "sidecar/fovica/db")
KEEP = ("SYSTEMROOT", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMFILES",
        "PROGRAMFILES(X86)")
RUN = """
import sys
sys.path.append(sys.argv[1])
import pytest

class Origin:
    def pytest_sessionfinish(self, session):
        files = [getattr(module, "__file__", None) for module in list(sys.modules.values())]
        outside = [f for f in files if isinstance(f, str) and not f.startswith(sys.argv[2])]
        if outside:
            print("\\nloaded from outside the pack:", outside)
            session.exitstatus = 1

sys.exit(pytest.main(["-q", "-rs", "-p", "no:cacheprovider", "sidecar/tests"], plugins=[Origin()]))
"""


def main() -> None:
    pack = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "sidecar" / "dist" / "service")
    site = Path(sys.prefix) / "Lib" / "site-packages"
    skip = shutil.ignore_patterns("__pycache__", "*.py[co]")
    with tempfile.TemporaryDirectory(prefix="fóvica pack ") as folder:
        work = Path(folder).resolve()
        shutil.copytree(pack, work / "service")
        for name in DATA:
            # Only the database folder's SQL: its code must come from the pack.
            ignore = shutil.ignore_patterns("*.py", "__pycache__") if name.endswith("/db") else skip
            if (ROOT / name).exists():
                shutil.copytree(ROOT / name, work / "suite" / name, ignore=ignore)
        for name in TOOLS:
            shutil.copytree(site / name, work / "tools" / name, ignore=skip)
        shutil.copy2(site / "py.py", work / "tools" / "py.py")
        # pytest reads its own version from here.
        for info in site.glob("pytest-*.dist-info"):
            shutil.copytree(info, work / "tools" / info.name)
        env = {key: os.environ[key] for key in KEEP if key in os.environ}
        env["PATH"] = str(Path(os.environ["SYSTEMROOT"]) / "System32")
        python = work / "service" / "python" / "python.exe"
        command = [python, "-X", "utf8", "-c", RUN, work / "tools", work]
        code = subprocess.run(command, cwd=work / "suite", env=env).returncode
    raise SystemExit(code)


if __name__ == "__main__":
    main()
