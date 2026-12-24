"""Starting the API must not load the CLIP runtime.

It once took about 11 s of a cold start on Windows, before /health could answer.
CLIP loads on the first embedding instead.
"""
from __future__ import annotations

import os
import subprocess
import sys

SIDECAR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def test_api_import_leaves_clip_unloaded():
    code = (
        "import sys; sys.path.insert(0, %r); import fovica.api.app; "
        "print(sorted(m for m in ('torch', 'transformers', 'onnxruntime', 'tokenizers') if m in sys.modules))" % SIDECAR
    )
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stderr
    assert out.stdout.strip() == "[]"
