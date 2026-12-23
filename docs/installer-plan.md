# Compact installer plan

Goal: one Windows installer. No Python, no terminal and no separate browser
download. Fovica already is a desktop app (Tauri draws the interface inside its
own window); what is missing is packing the Python service with it.

## What it weighs today

Measured 2026-12-22 on this machine.

| Part | Size | In the installer |
|---|---|---|
| App shell with the interface (debug build) | 16 MB | Yes, as a release build |
| PyTorch and its helpers | about 860 MB | Gone, see step 1 |
| ONNX Runtime | 17 MB download | Yes |
| Playwright | 117 MB | Yes, most of it is its own runtime |
| Chromium for captures | separate download | No. Installed Edge is used |
| CLIP model | 358 MB, was 610 MB | Yes, or downloaded on first start |
| Whole Python environment | 361 MB, was 1,179 MB | Only the used parts |

## Steps

Each step ends with a check. If a check fails, the step keeps what is there now.

1. **Replace PyTorch: done 2026-12-22.** The service runs CLIP on ONNX Runtime
   from files that `sidecar/tools/export_clip.py` writes, and repeats
   torchvision's resize in `fovica/clip_input.py`. Compared with the library:

   | Check | Result |
   |---|---|
   | Resized pixels, 250 references and 133 other sizes | Identical |
   | Stored image vectors | 248 of 250 identical; the other two differ by one step in one number (cosine 0.99996) |
   | Five nearest neighbours, same order | 250 of 250 |
   | Links on the map | 620 of 620 unchanged |
   | Text queries | 574 of 574 identical |

   Weights are stored in 16 bits where that is exact, which loses nothing.
   Rounding all of them was tried and rejected: 28 of 250 references got
   different neighbours and 13 map links changed.
2. **Capture with installed Edge: done 2026-12-22.** Playwright's own Chromium
   is only used where there is no Edge. With neither, the capture card says that
   Edge is needed.

   Edge on its own signed in with the Windows account and called SmartScreen,
   Office, Bing and shopping services during a capture. `ingest/browser.py`
   turns that off and refuses those hosts. Edge updates itself, so
   `audit/capture_traffic.py` lists what a capture contacts; on Edge 159 that is
   the page and the network's DNS service only. The cost: a page on
   `www.bing.com` cannot be captured, and SmartScreen does not check pages.

   Six library sites were captured in both browsers: metricdesign.no,
   themostbeautifulswissbooks.com, eilidhduffy.com, mistral.ai,
   drams.framer.website and domesiconcepthouse.cz. Size, page height and every
   measured field match. The pictures match too, apart from videos, animations
   and one slideshow that also change between two captures in one browser.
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
