import os
import sys

# `pytest sidecar/tests` from the repository root should import the package
# exactly as the sidecar process does.
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
