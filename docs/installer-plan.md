# Compact installer plan

Goal: one Windows installer. No Python, no terminal and no separate browser
download. Fovica already is a desktop app (Tauri draws the interface inside its
own window); what is missing is packing the Python service with it.

## What it weighs today

Measured 2026-12-22 on this machine.

| Part | Size | In the installer |
|---|---|---|
| App shell with the interface (debug build) | 16 MB | Yes, as a release build |
| PyTorch | 612 MB | Replaced by ONNX Runtime (17 MB download), if step 1 passes |
| transformers, sympy, networkx and other PyTorch helpers | about 250 MB | No, if step 1 passes |
| Playwright | 117 MB | Yes, most of it is its own runtime |
| Chromium for captures | separate download | No. Installed Edge is used |
| CLIP model | about 580 MB | Decided in step 1 |
| Whole Python environment | 1,179 MB | Only the used parts |

## Steps

Each step ends with a check. If a check fails, the step keeps what is there now.

1. **Replace PyTorch.** Export both halves of the pinned CLIP model to ONNX.
   Resizing must be reproduced too: it is `torchvision`'s, and Pillow's gives
   different vectors.
   *Check:* all 250 stored images get the same five nearest neighbours, and
   every vector stays within 0.9999 of the stored one. Text queries are compared
   the same way. If it fails, PyTorch stays and the installer is large.
   Then measure a half-size (16-bit) model with the same check.
2. **Capture with installed Edge.** All 42 capture-protection tests already
   pass on Edge 159.
   *Check:* the six comparison sites look the same as before, and a computer
   without Edge gets a clear message.
3. **Pack the service.** Build it into one folder with its own Python, only
   the used packages, and the schema files. The app starts that program.
   *Check:* the full test suite against the packed service, on a Windows user
   account without Python.
4. **Build the installer.** NSIS, per user, no administrator rights. The model
   is included, or downloaded once on first start with its hash checked.
   *Check:* install, import, capture, restart, upgrade over an older version and
   uninstall. The library in `%APPDATA%\com.fovica.app` survives all of them.

A rewrite of the service in Rust is not planned: with PyTorch gone, Python is a
small share of the size, and a rewrite would put every import and capture
behaviour at risk.

## Decisions for later

- **Model in the installer or downloaded on first start.** Included works
  offline but makes a large file.
- **Code signing.** Without a certificate Windows shows a SmartScreen warning.
  That does not matter while only one person installs it.
