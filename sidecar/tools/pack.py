"""Pack the sidecar with its own Python, for computers that have none.

    sidecar/.venv/Scripts/python sidecar/tools/pack.py [output folder]

The layout matches the repository, so the code finds its files the same way:

    python/    Python itself and only the packages the sidecar uses
    sidecar/   the fovica package and the CLIP files
    schema/    the tag vocabulary

Windows only. Run it from the sidecar's own environment, which holds the
locked versions; Python is copied from the installation behind it.
"""
from __future__ import annotations

import compileall
import os
import py_compile
import re
import shutil
import struct
import subprocess
import sys
from importlib import metadata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SIDECAR = ROOT / "sidecar"
BASE = Path(sys.base_prefix)

# Only used to download models, which the sidecar never does itself.
NOT_NEEDED = {"huggingface-hub"}
# Developer tools inside packages. Some have paths long enough to pass Windows'
# 260-character limit once installed.
UNUSED = tuple(f"onnxruntime/{name}/" for name in ("quantization", "tools", "transformers"))
# Leaves an installation folder up to 100 characters.
LONGEST_PATH = 160
STDLIB_SKIP = shutil.ignore_patterns(
    "__pycache__", "site-packages", "test", "tests", "idlelib", "tkinter", "turtledemo",
    "turtle.py", "ensurepip", "lib2to3", "pydoc_data", "venv",
)
DLL_SKIP = shutil.ignore_patterns(
    "_test*", "_ctypes_test*", "_tkinter*", "tcl*", "tk*", "*.pdb", "*.ico", "*.cat", "zlib1.dll",
    "xx*",
)
# Windows itself does not include these; a package that needs one must bring it.
RUNTIME = re.compile(r"^(msvcp|vcruntime|concrt|vcomp|vccorlib)\d+.*\.dll$", re.I)


def needed(name: str) -> dict[str, metadata.Distribution]:
    """The package and everything it requires on this computer, once each."""
    from packaging.requirements import Requirement
    from packaging.utils import canonicalize_name

    found: dict[str, metadata.Distribution] = {}

    def visit(name: str) -> None:
        key = canonicalize_name(name)
        if key in found or key in NOT_NEEDED:
            return
        found[key] = metadata.distribution(name)
        for line in found[key].requires or []:
            requirement = Requirement(line)
            if requirement.marker is None or requirement.marker.evaluate({"extra": ""}):
                visit(requirement.name)

    visit(name)
    found.pop(canonicalize_name(name))
    return found


def copy_packages(target: Path) -> list[str]:
    packages = needed("fovica-sidecar")
    for package in packages.values():
        for file in package.files or []:
            # Command launchers sit outside site-packages and name this computer.
            if ".." in file.parts or "__pycache__" in file.parts:
                continue
            if file.as_posix().startswith(UNUSED):
                continue
            source = Path(package.locate_file(file))
            if source.is_file():
                destination = target / file
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, destination)
    return sorted(f"{name} {package.version}" for name, package in packages.items())


def imported_dlls(path: Path) -> set[str]:
    """Names in a Windows binary's import table."""
    data = path.read_bytes()
    if data[:2] != b"MZ":
        return set()
    header = struct.unpack_from("<I", data, 0x3C)[0]
    sections, optional = struct.unpack_from("<H12xH", data, header + 6)
    start = header + 24
    wide = struct.unpack_from("<H", data, start)[0] == 0x20B
    table = struct.unpack_from("<I", data, start + (120 if wide else 104))[0]
    ranges = [
        struct.unpack_from("<4I", data, start + optional + 40 * i + 8) for i in range(sections)
    ]

    def offset(address: int) -> int:
        for size, virtual, raw_size, raw in ranges:
            if virtual <= address < virtual + max(size, raw_size):
                return address - virtual + raw
        return 0

    names: set[str] = set()
    position = offset(table) if table else 0
    while position:
        name = struct.unpack_from("<I", data, position + 12)[0]
        if not name:
            break
        begin = offset(name)
        names.add(data[begin : data.index(b"\0", begin)].decode("ascii", "replace"))
        position += 20
    return names


def add_runtime_dlls(python: Path) -> list[str]:
    """Bring the Visual C++ libraries that packages expect to find installed."""
    added = []
    while True:
        binaries = [p for p in python.rglob("*") if p.suffix.lower() in (".dll", ".pyd", ".exe")]
        present = {p.name.lower() for p in binaries}
        wanted = {n.lower() for p in binaries for n in imported_dlls(p) if RUNTIME.match(n)}
        missing = sorted(wanted - present)
        if not missing:
            return added
        for name in missing:
            shutil.copy2(Path(os.environ["SYSTEMROOT"]) / "System32" / name, python / name)
            added.append(name)


def size(folder: Path) -> int:
    return round(sum(p.stat().st_size for p in folder.rglob("*") if p.is_file()) / 2**20)


def main() -> None:
    if os.name != "nt" or sys.prefix == sys.base_prefix:
        raise SystemExit("Run this on Windows with sidecar/.venv/Scripts/python")
    target = Path(sys.argv[1] if len(sys.argv) > 1 else SIDECAR / "dist" / "service").resolve()
    model = SIDECAR / "models" / "clip-vit-base-patch32"
    if not (model / "model.json").is_file():
        raise SystemExit("CLIP is not installed; run sidecar/tools/export_clip.py first")
    if target.exists():
        if any(target.iterdir()) and not (target / "python" / "python.exe").is_file():
            raise SystemExit(f"{target} holds something else; choose another folder")
        shutil.rmtree(target)

    python = target / "python"
    python.mkdir(parents=True)
    tag = f"python{sys.version_info.major}{sys.version_info.minor}"
    for name in ("python.exe", "python3.dll", f"{tag}.dll", "vcruntime140.dll",
                 "vcruntime140_1.dll", "LICENSE.txt"):
        shutil.copy2(BASE / name, python / name)
    shutil.copytree(BASE / "Lib", python / "Lib", ignore=STDLIB_SKIP)
    shutil.copytree(BASE / "DLLs", python / "DLLs", ignore=DLL_SKIP)
    packages = copy_packages(python / "Lib" / "site-packages")
    # With this file Python looks here and nowhere else: not at PYTHONPATH, the
    # registry or another installation.
    (python / f"{tag}._pth").write_text("Lib\nDLLs\nLib\\site-packages\n..\\sidecar\n", "ascii")
    runtime = add_runtime_dlls(python)

    ignore = shutil.ignore_patterns("__pycache__")
    shutil.copytree(SIDECAR / "fovica", target / "sidecar" / "fovica", ignore=ignore)
    shutil.copytree(model, target / "sidecar" / "models" / model.name)
    shutil.copytree(ROOT / "schema", target / "schema", ignore=ignore)

    # Compiled ahead, without file times: an installer may change those.
    mode = py_compile.PycInvalidationMode.UNCHECKED_HASH
    for folder in (python / "Lib", target / "sidecar" / "fovica"):
        # `stripdir` keeps this computer's folders out of the compiled files.
        if not compileall.compile_dir(
            folder, quiet=1, workers=0, invalidation_mode=mode, stripdir=str(target)
        ):
            raise SystemExit(f"could not compile {folder}")

    longest = max((str(p.relative_to(target)) for p in target.rglob("*")), key=len)
    if len(longest) > LONGEST_PATH:
        raise SystemExit(f"path too long for an installer ({len(longest)}): {longest}")

    check = "import fovica.api.app, fovica.mcp.server, onnxruntime, tokenizers, playwright.sync_api"
    subprocess.run([python / "python.exe", "-c", check], check=True, cwd=target, env={
        "SYSTEMROOT": os.environ["SYSTEMROOT"]})
    print(f"longest path: {len(longest)} characters")
    print("packages:", ", ".join(packages))
    print("added from Windows:", ", ".join(runtime) or "nothing")
    print(f"{target}: {size(target)} MB, of which CLIP {size(target / 'sidecar' / 'models')} MB")


if __name__ == "__main__":
    main()
