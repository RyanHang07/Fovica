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
| CLIP model | 358 MB, was 610 MB | Yes |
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
3. **Pack the service: done 2026-12-22.** `sidecar/tools/pack.py` writes
   `sidecar/dist/service`: Python, the 26 packages the service uses, the code,
   the CLIP files and the tag vocabulary. 662 MB, of which CLIP is 339 MB and
   Playwright 117 MB. It brings two Visual C++ libraries that ONNX Runtime
   needs and a clean Windows may lack, and refuses paths too long to install. A release build of the app starts the
   `service` folder beside it and never looks in the repository or on PATH.

   `sidecar/tools/test_pack.py` runs all 219 tests inside a pack. The release
   app was also run beside one: ready in 1.8 s, one page captured, and every
   file its service loaded came from the pack, Windows or Windows Defender.
   This was on the development computer with Python taken off PATH, not on one
   that never had Python; step 4 has to cover that.
4. **Build the installer: paused 2026-12-22, not finished.** NSIS, per user, no
   administrator rights, CLIP model included (decided 2026-12-22). `npm run
   installer` in `app/` packs the service and builds it; `-- --keep-pack` skips
   the packing. One build takes about 5 minutes and gives a 385 MB file.

   Done:
   - `app/scripts/installer.mjs` and `app/src-tauri/installer/`: the build, its
     settings, the install steps and the texts.
   - An upgrade closes the app, waits until its service has stopped and removes
     the old service files. Uninstalling does the same. Written, not yet tested.
   - The uninstaller's checkbox says that it deletes the library and its
     backups. The library stays unless someone ticks it.
   - Build paths with the Windows user name are gone from the program.
   - Fovica's own icon and the name `Fovica.exe`, instead of Tauri's icon and
     `app.exe`. No finished build has these two yet.

   Seen in Windows Sandbox, which has no Python: an earlier build installed in
   35 seconds with its shortcuts. The app could not open there, because the
   sandbox registers WebView2 as installed but lacks its program file. The test
   now removes that entry, so the installer has to download WebView2.

   Left:
   1. Build version 0.0.9 (`npm run installer -- --keep-pack --config
      '{"version":"0.0.9"}'`), then the real 0.1.0. The setup file now in
      `target/release/bundle/nsis` is outdated; do not use it.
   2. Run `audit/installer_sandbox.py`: install, import, capture, restart,
      upgrade while the app runs, uninstall and reinstall, with the library
      surviving all of them.
   3. Look at the app, the icon and the uninstaller window in its screenshots.
   4. Record the results here and in `docs/current-state.md` and the README.

A rewrite of the service in Rust is not planned: with PyTorch gone, Python is a
small share of the size, and a rewrite would put every import and capture
behaviour at risk.

## After 0.1.0 is closed out

Asked for on 2026-12-22. None of these has started.

- **Explore icon designs** the same way as for the Bridge project. Read that
  project's conversation history first to see how it was done. The current F with
  a purple dot is the old mark in the current colours, not a final choice.
- **Review the populated tags:** whether the tags now on the references are right
  and useful.
- **Review the friction in the tagging system:** how much effort it takes to tag,
  check and correct references today, and what could be removed.

## Decisions for later

- **Code signing.** Without a certificate Windows shows a SmartScreen warning.
  That does not matter while only one person installs it.
