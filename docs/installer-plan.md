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
4. **Build the installer: done 2026-12-22.** `npm run installer` in `app/`
   packs the service and writes a 385 MB setup file to
   `app/src-tauri/target/release/bundle/nsis`; `-- --keep-pack` skips the
   packing. NSIS, per user, no administrator rights, CLIP model included. A
   build takes 5 to 7 minutes.

   - An upgrade closes the app, waits until its service has stopped and removes
     the old service whole. Uninstalling does the same.
   - The library stays unless someone ticks the box in the uninstaller, which
     says that it deletes the library and its backups.
   - No file it installs contains the Windows user name of whoever built it.
   - The first-run screen gives the packed service's own OpenCode command,
     because an installed app has no `fovica-mcp` on PATH.

   Checked with `audit/installer_sandbox.py` in Windows Sandbox, a clean Windows
   10 that never had Python, the Visual C++ libraries or a working WebView2:

   | Step | Result |
   |---|---|
   | Install | About 100 s, including Microsoft's WebView2 download |
   | Start | Service ready in 2 to 3 s |
   | Import an image, capture a page with Edge | Both stored with embeddings |
   | Restart | Same library |
   | Upgrade from 0.0.9 while the app runs | Same library, no old files left |
   | Uninstall while the app runs | Only a file that is not ours stays; library identical |
   | Reinstall | Finds the library again |

   Not covered: Windows 11, an account without administrator rights (the sandbox
   account has them), and clicking through the setup windows; the installs were
   silent. The capture was requested from the service, not in the window.

   Run again on 2026-12-23 with the installer built from `e840a40`: every step
   passed. The script's own screenshots were blank, so the installed window was
   opened by hand in the Sandbox. The map, Library and Approve display properly,
   the Library starts on Latest, and a changed order survives a restart.

   Found there and fixed after it: Enter on Approve did not mark a reference as
   checked while a button clicked with the mouse still had focus, such as the
   Approve tab itself.
   The installer rebuilt from `552f791` differs from the tested one only in
   `Fovica.exe`, out of 5,292 files. It was not run in the Sandbox again; the fix
   itself is covered by the browser tests.

A rewrite of the service in Rust is not planned: with PyTorch gone, Python is a
small share of the size, and a rewrite would put every import and capture
behaviour at risk.

## After 0.1.0 is closed out

Asked for on 2026-12-22.

- **Icon: done 2026-12-23.** R4-09, see `design/icon-dna.md`.
- **Review of the tags and of the tagging friction: done 2026-12-23.** Findings and
  proposed order in `docs/audit/2026-12-23-tags-and-review.md`. No fixes started.

## Decisions for later

- **Code signing.** Without a certificate Windows shows a SmartScreen warning.
  That does not matter while only one person installs it.
