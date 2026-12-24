# Audit fixes, 2026-12-15

Fixes for the OpenCode audit of `ab332e6`, in the order the findings were
ranked after validation. Each item has a spec written before the change, the
root cause as probed, the change, and how it was tested. All probes used a
scratch database and a scratch library, never the real one.

## Summary of what changed

| Item | What a user sees now | Where |
| --- | --- | --- |
| A-017 | Map thumbnails load even after the library page cached them | sidecar thumbnail route |
| A-007 | A real record shows its own analysis (agent, model, prompt version, confidence), or says it is not analyzed yet; no fixture copy | new analysis route, AssetDetail |
| A-013 | A click during a page switch lands on the first try | App |
| A-012 | The answer sheet scrolls inside its dock on short windows | field.css |
| A-016 | The Settings sidebar stays above the corner map | Settings |
| A-004 | The sidecar starts without loading torch; it loads on the first embedding | embeddings.py |
| A-001/2/5 | No blur behind the panel, HUD and banner, so hovering the map is smoother | field.css |
| A-009 | Near misses name the value a reference has ("Didone"), not "no value" or a raw slug | cluster engine |
| A-008 | Faint text is at least 4.5:1 on every surface in both themes | tokens.css |
| A-015 | With an empty library the corner map is hidden and "Go to search" is clear | App, field.css |
| A-010 | Closing a reference puts focus back on the tile or row that opened it | AssetDetail |
| A-014 | Motion follows the system until you choose Reduce or Full in Settings | MapState, Settings |
| A-006 | Switching the theme closes the menu | Controller |
| A-011 | Settings has a High contrast switch | Settings |
| A-003 | Rechecked: dots draw at the opening zoom; no change needed | none |
| Paths | Docs no longer name a personal Windows user folder | PRODUCT.md, app/README.md, evals/report.md |

Tests added: sidecar thumbnail headers, analysis route, start-up imports, near
misses; browser tests for focus return, motion, theme menu and high contrast.
Final run: sidecar 61 passed, 2 skipped; browser suite 74 passed; typecheck
and build clean; lint unchanged at 16 existing warnings.

Not done: Ctrl+Z stays armed after an edit with no time limit; Re-analyze only
shows a toast; agent hypotheses are not yet fed into accept and reject.

## Sensitive-information audit

Read-only check of the 327 tracked files and all 36 commits on the 7 branches,
with a pattern scan and detect-secrets (run from a scratch environment, not
added to the project).

- No API keys, tokens, private keys, passwords, `.env` files, databases or
  library images in the current files or in any commit. The scanners' only
  hits were a web address slug in the research notes and the hashes in
  `skills-lock.json`.
- A personal Windows user folder appeared in `PRODUCT.md`, `app/README.md`
  and `evals/report.md`. These now use `%USERPROFILE%`, `$env:TEMP`,
  `%APPDATA%` and repo-relative paths. Older commits still hold the old paths;
  the history was not rewritten.
- The sidecar launch token stays the fixed `dev` value by the owner's choice.
- The 120 corpus items are public domain or openly licensed, and `.gitignore`
  keeps `.env*`, `*.db` and `library/` out.

## A-017 (P1): thumbnails fail after a plain image load

**Symptom.** On the map, some thumbnails never appear and stay as dots. The
console shows CORS errors for `/api/v1/thumbnails/<id>`.

**Root cause (probed).** Starlette's `CORSMiddleware` before 1.7.0 returns
early when a request has no `Origin` header, so the response to a plain
image tag (no-cors, used by the mosaic, detail view and review queue) is
cached with no `Vary: Origin` and no `Access-Control-Allow-Origin`. When the
map later fetches the same URL in CORS mode, the browser reuses that cached
response and the fetch fails. Starlette 1.7.0 and newer always add
`Vary: Origin`, so the bug depends on which Starlette is installed, and
`requirements.txt` does not pin it.

Measured with the real sidecar and a scratch library of 120 assets, with the
old Starlette behaviour simulated: 64 failed thumbnail requests and 62 map
thumbnails shown. With `Vary: Origin` on the response: 0 failures, 90 shown.

**Spec.**
- The thumbnail route sets `Vary: Origin` itself, so the fix does not depend
  on the Starlette version and no dependency changes.
- It sets `Cache-Control: private, max-age=3600`. A thumbnail URL is keyed
  by asset id and its file is named by content hash, so an hour of reuse is
  safe; a row only gains a thumbnail when it had none.
- `.webp` is registered with `mimetypes`, because some Windows Python
  installs do not know it and the route would send
  `application/octet-stream`.
- Out of scope: adding `crossOrigin` to the plain image tags. The server
  header is enough; this can follow if wanted.

**Test.** `sidecar/tests/test_thumbnails.py` checks the headers and the
`image/webp` type, with and without an `Origin` header. The browser probe
was re-run against the patched sidecar with old Starlette behaviour.

**Result.** Real sidecar, scratch library, browser opens the library page
(plain image tags) and then the map:

| Server | Failed thumbnail requests | Map thumbnails shown |
| --- | --- | --- |
| Starlette 1.6.0, before | 84 | 46 |
| Starlette 1.6.0, after | 0 | 90 |
| Simulated old CORS behaviour, after | 0 | 86 |

The new test fails on Starlette 1.6.0 without the change and passes with it.
Sidecar suite: 54 passed, 2 skipped (corpus-only tests).

## A-007 (P1): fixture copy and invented values on real records

**Symptom.** Opening a real reference shows "Synthetic fixture", provider
"Local fixture", model "vision-agent (fixture)", "Values are invented for the
fixture", an invented latency, and a percent confidence on every concept.

**Root cause (probed).** `AssetDetail` has no idea whether it is showing
fixture data. The fixture only loads in a dev build with no sidecar
(`MapState`), so in the desktop app every record is real, yet the panel
always prints fixture copy. The concept confidences come from the asset's
seed, the evidence lines from a template, the latency from the seed, and the
web address is built from the source name when the record has none.

The sidecar does keep the real values: the `run` table records analyzer,
prompt version, model, agent, latency and time per analysis, and the
`hypothesis` table keeps each proposed tag with its confidence and evidence.
None of it reached the app.

**Spec.**
- New sidecar route `GET /api/v1/assets/{id}/analysis` returns the latest
  run and its hypotheses, or `run: null` when the record was never analyzed.
- The app fetches it when a reference opens, only when the sidecar is live.
- `AssetDetail` takes `isFixture`. With fixture data nothing changes.
- With real data:
  - no "Synthetic fixture" chips or fixture hints;
  - Provenance shows the recorded agent, model, prompt version, latency and
    date, or "Not analyzed yet";
  - a concept shows the agent's confidence and evidence when a hypothesis
    backs it, and otherwise says it came from the record's tags, with no
    percentage;
  - the web address shows only a recorded URL.
- Out of scope: what "Re-analyze" does, and seeding accept/reject state from
  hypothesis status.

**Test.** Sidecar test for the new route with and without a run. Browser
check against a scratch sidecar: no fixture text on a real record, and real
run values shown after a scratch enrichment.

**Result.** Scratch sidecar with one scratch agent run:
- Analyzed record: no fixture text; Provenance shows the recorded agent,
  model, prompt version, latency (1 ms) and date; each concept shows the
  agent's own confidence and evidence.
- Unanalyzed record: "Not analyzed yet"; concepts show without a
  percentage and say they came from the record's tags.
- Dev fixture: unchanged, still labelled as fixture.

Sidecar suite 57 passed, 2 skipped. Browser suite 70 passed.

## A-013 (P2): clicks lost while a page transition runs

**Symptom.** Right after moving between the map and a full page (Library,
Settings), the first clicks on the new page do nothing for about half a
second.

**Root cause (probed).** `goToPage` runs the change inside
`document.startViewTransition`. While the transition animates, its overlay
covers the page and every pointer event targets the page root: a probe
logged `pointerdown` on `HTML` for each lost click, and the first click
landed only after the transition finished (615 to 714 ms after the nav
click). `::view-transition { pointer-events: none }` was tried and does not
change this in Chromium. Element-scoped transitions would, but they need
Chromium 147 and would still block the app root, which is the scope here.

**Spec.**
- Keep the animation.
- A left press while a page transition runs skips the rest of it, then the
  press is passed to the control under the pointer as a real click (with
  Ctrl, Shift and Cmd, so tile picking still works), or focuses a field.
- Presses on anything else (the map canvas) just end the animation.

**Test.** Probe at 1440×900, 1280×720 and 900×700 clicking a Library tile
as soon as the page appears.

| Viewport | Before: first click lands | After |
| --- | --- | --- |
| 1440×900 | 615 ms, 7th try | 159 ms, 1st try |
| 1280×720 | 714 ms, 8th try | 136 ms, 1st try |
| 900×700 | 650 ms, 7th try (with the CSS-only try) | 123 ms, 1st try |

Browser suite 70 passed.

## A-012 (P2): answer sheet cut off on short windows

**Symptom.** At 1366×600 and similar sizes, evidence rows, chips and the
runner-up line in the answer sheet run past the bottom of the window and
cannot be reached.

**Root cause (probed).** The dock caps its height (`max-height:
min(68%, 560px)`) but lays the sheet out in a row, so the sheet's
`height: 100%` resolves against an unset height and the sheet grows to its
content. The sheet's own scroller never scrolls. Probe, before:

| Viewport | Dock bottom | Sheet bottom | Body scrolls | Cut after scrolling |
| --- | --- | --- | --- | --- |
| 1366×600 | 587 | 728 | no | 141 px |
| 1280×720 | 707 | 766 | no | 59 px |
| 900×700 | 687 | 760 | no | 73 px |
| 1024×768 | 747 | 784 | no | 37 px |

**Spec.** Lay the dock out as a column and let the sheet shrink to the cap,
so its body scrolls and its footer (runner-up) stays in view. No change at
sizes where it already fit.

**Result.** At every size above the sheet now ends at the dock, the body
scrolls, and nothing is cut once scrolled (0 px). 1440×900 is unchanged.

Browser suite 70 passed.

## A-016 (P2): Settings sidebar under the corner map

**Symptom.** On Settings, the last sidebar items (Export and backup,
Local-only mode, the Agent calls toggle) sit under the corner map preview
and cannot be clicked.

**Root cause (probed).** The sidebar is `position: sticky; top: 0` and 441
px tall. The preview is fixed at the bottom-left, 180 px tall. The page's
210 px bottom padding lets the content column scroll clear of the preview,
but a sticky sidebar never moves up, so at any window shorter than about
860 px its bottom items stay covered. At 1280×720, 1024×768 and 900×700 the
page does not scroll at all.

**Spec.** Keep the sidebar sticky and keep the preview. On a full-window
page, cap the sidebar's height so it ends 12 px above the preview, and let
it scroll on its own. The cap is measured from the preview's position and
updated when the window, the page or the preview changes size. Floor of
160 px for very short windows.

**Result.** Controls under the preview after scrolling, before and after:

| Viewport | Before | After |
| --- | --- | --- |
| 1280×720 | 2 | 0 |
| 1366×600 | 3 | 0 |
| 1024×768 | 2 | 0 |
| 900×700 | 3 | 0 |
| 1440×900 | 0 | 0 (sidebar not capped below its height) |

Browser suite 70 passed.

## A-004 (P2): torch loads at every sidecar start

**Symptom.** A cold sidecar start took 39.5 s on Windows in the audit;
an import timing log (since removed) showed 11.8 s of that is importing
`fovica.api.app`.

**Root cause (probed).** `fovica.library` imports `fovica.ingest.common`,
which runs `fovica/ingest/__init__.py`. That imports `ingest.image`, which
imports `fovica.embeddings`, which imported `torch` and `transformers` at
module top. So every start paid for torch even though CLIP itself already
loaded lazily. In a venv without torch, `import fovica.api.app` failed
outright.

**Spec.** Import torch and transformers inside the functions that use
them. Embedding calls already return `None` on any error, so a missing or
broken torch now degrades similarity search instead of stopping the
sidecar. No dependency change.

**Test.** `tests/test_startup_imports.py` imports the API in a fresh
process and checks neither module loaded; it fails before the change. Here,
without torch, `import fovica.api.app` now takes about 0.33 s. The real
cold-start number needs a run on your PC: the rest of the 39.5 s is likely
the first-run seed and layout, which this does not change.
Sidecar suite 58 passed, 2 skipped.

## A-001, A-002, A-005 (P2): backdrop blur over the map

**Symptom.** Hover and pan on the map hitch while the window is open.

**Root cause (probed).** The window (`.fld-panel`, `blur(18px)
saturate(1.15)`), the Fit/HUD buttons and the fixture banner (`blur(12px)`)
use `backdrop-filter` over the WebGL canvas, so the browser re-samples and
blurs the map under them on every map frame. The window is already 93%
opaque, so the blur is barely visible.

**Spec (design default).** Remove all three blurs. The window becomes
fully opaque `--surface-2`; the HUD buttons and banner go from 68 to 74%
opacity up to 92% so text stays as readable without the blur. Nothing else
changes.

**Result.** Hover sweep over 30 nodes, dev fixture, three runs each
(software renderer, so direction only; real GPUs differ):

| | p95 frame | Frames over 50 ms | Frames drawn |
| --- | --- | --- | --- |
| Before | 167 to 183 ms | 72 to 75 | 101 to 105 |
| After | 117 to 150 ms | 53 to 69 | 111 to 124 |

A screenshot at 1440×900 looks the same as before.
Browser suite: 70 passed.

## A-009 Near misses say "no value" and show raw slugs

**Symptom.** With the sidecar, a near miss under the answer reads
"Looks close, but is serif_didone, not grotesque." and its value chip reads
"no value", even when the reference does carry a value.

**Root cause probed.** `ClusterEngine.build` called a module-level copy of
`make_near_misses`, not the class method of the same name. The copy set
`actual` with `(actual and None) or 'no value'`, which is always "no value",
and put the raw facet slug into the reason. The class method had the right
wording but had never run, and it hid a second bug: a reference whose facet
list is present but empty raised `IndexError` (the "wide font" query hits
this). The app's own fixture engine in `app/src/lib/query.ts` already words
it correctly, so only the sidecar differed.

**Spec.** `build` calls the class method, the module copy is deleted, and an
empty facet list counts as unlabelled instead of crashing. Output shape is
unchanged (`assetId`, `label`, `actual`, `reason`).

**Test.** `test_near_misses_name_the_value_each_reference_has` builds three
queries and checks that `actual` is the readable label of the value the
reference carries and that no reason holds an underscore. It fails on two
of three queries before the fix.

| Query | Before | After |
| --- | --- | --- |
| font sans | "no value", "is serif_didone" | "Didone", "is didone" |
| didone editorial | "no value", "is type_specimen" | "Type specimen", "is type specimen" |
| wide font | "unlabelled" (via the copy) | "unlabelled", no crash |

Sidecar suite: 61 passed, 2 skipped.

## A-008 Faint text under 4.5:1

**Symptom.** Labels, counts, hints and metadata set in the faint ink token
(`--ink-3`) read below the WCAG AA 4.5:1 minimum for small text.

**Root cause probed.** One token. Its contrast on each surface:

| Theme | Old value | on `--bg` | on `--surface` | on `--surface-2` |
| --- | --- | --- | --- | --- |
| Light | `#77757f` | 4.05 | 4.53 | 3.67 |
| Dark | `#6e6c78` | 3.91 | 3.80 | 3.57 |

The high contrast variants already passed and are unchanged. Tag hints use
the token directly, so they follow it.

**Spec.** Keep the hue and scale the lightness only as far as needed to
reach 4.6:1 on all three surfaces: light `#67656e` (5.12, 5.73, 4.64), dark
`#807e8c` (5.06, 4.91, 4.62). It stays clearly fainter than `--ink-2` in both
themes, so the hierarchy holds.

**Test.** A browser sweep reads every visible text element whose colour is
the faint token, finds its nearest opaque background, and computes contrast,
on the map, the library and an open reference, in both themes.

| | Faint labels checked | Under 4.5:1 |
| --- | --- | --- |
| Before | about 300 per theme | nearly all in light (every label on the map and library pages), all in dark |
| After | same | 0 (one dev-only banner flagged, a measurement artifact: its mixed background reads back in a form the sweep misparses; it is about 5.5:1) |

Browser suite: 70 passed.

## A-015 Empty corner map covers the first-run steps

**Symptom.** With no library, the 280×180 corner map sits over step 03 of the
first-run page and its "Go to search" button at 1440×900. It shows nothing,
since there is nothing to draw.

**Root cause probed.** The corner preview is shown on every expanded page,
whatever the library holds. The existing rule that hides it while a reference
is open was the right shape to reuse.

**Spec.** The app root gets `is-empty` while the library is empty, and the
corner map is hidden then, the same way as while reading (hidden, not
unmounted, so it returns at once once something is imported). The Settings
sidebar cap from A-016 ignores a hidden preview, so it does not reserve space
for it. The 210 px bottom padding stays.

**Test.** A probe opens the Library page with `?empty=1` and with the fixture,
and checks every control on the page for whether the corner map is on top of
its centre.

| | Empty library | Fixture library |
| --- | --- | --- |
| Before | preview shown, "Go to search" covered | preview shown (scrolls clear, by design) |
| After | preview hidden, nothing covered | unchanged |

Typecheck clean. Browser suite: 70 passed.

## A-010 Closing a reference loses keyboard position

**Symptom.** Opening a reference focuses its close button. Closing it with
Escape leaves focus on the page body, so a keyboard user starts over from
the top.

**Root cause probed.** The detail did try to restore focus, but it read the
opener too late. The panel swaps the page for the detail in the same render,
so the tile or answer row that opened it is already gone when the detail's
effect runs, and focus has fallen to the body. In development React also
mounts the detail twice, and the second mount recorded the detail's own close
button as the opener. Probe, three entry points, before: library tile by
keyboard, library tile by click and answer evidence row all ended on `BODY`.

**Spec.**
- Rows and tiles that open a reference carry `data-asset-id` (mosaic tiles,
  answer evidence and near-miss rows, the review queue's open button).
- The detail records the opener once, from the element that held focus just
  before it opened (within 1.5 s), along with its asset id and class.
- On close it focuses the opener if it still exists, otherwise the new element
  with the same asset id and class (retrying for two frames while the page
  mounts), otherwise the panel search box.
- The development remount neither records nor restores.

**Test.** New browser test `detail: closing returns focus to the tile or row
that opened it` covers a keyboard-opened tile and an answer evidence row. It
fails without the fix ("Received: inactive"). Probe after: all three entry
points return to the exact tile or row.

Browser suite: 71 passed (70 plus the new test).

## A-014 Reduced motion stops following the system

**Symptom.** With the OS set to reduce motion, the first launch respects it.
From the second launch on, transitions play anyway.

**Root cause probed.** There was no in-app motion control. The first launch
copied the OS setting into `reducedMotion`, and the settings writer saved the
whole object, so later launches read the saved value and it outranked the OS.
The app also never listened for the OS setting changing while open.

| Probe (OS set to reduce) | Before | After |
| --- | --- | --- |
| Fresh launch | reduced | reduced |
| Relaunch with a stored `false` | full motion | reduced |
| OS switched to full, no reload | full | full |
| OS back to reduce, no reload | full (missed) | reduced |

**Spec.**
- Settings store a choice, `motion: 'system' | 'reduce' | 'full'`, default
  `system`. `reducedMotion` is still what the app reads, but it is derived
  from the choice and a live `prefers-reduced-motion` listener, and never
  stored.
- A stored `reducedMotion` from earlier builds is ignored, since it was only
  ever the OS value copied at first launch.
- Settings, Map appearance, gets a Motion choice: Match system, Reduce, Full.
  Its section intro now mentions motion.

**Test.** New browser test `settings: motion follows the system until a choice
is made, then keeps it`: an old stored `false` is ignored, Match system tracks
the OS live, Full outranks an OS that reduces and survives a reload (and
`reducedMotion` is not stored), Reduce outranks an OS that allows motion.
Screenshot of the new control at 1440×900 matches the Analysis depth cards.

Typecheck clean, lint unchanged (16 existing warnings). Browser suite: 72
passed.

## A-006 Theme switch leaves the menu open

**Symptom.** Choosing Light mode or Dark mode in the menu switches the theme
but leaves the menu open. Every other item closes it.

**Root cause probed.** The theme item called `onTheme` directly. The other
items call `onMenuOpen(false)` first. The scrim behind the open menu already
closes it on any outside click, so nothing else was wrong.

**Spec.** The theme item closes the menu, then switches the theme.

**Test.** New browser test `menu: switching the theme closes the menu, and
Menu opens it again`. It fails before the fix (the menu is still there) and
passes after, along with the existing Settings menu test. The full suite
runs with A-011.

## A-011 High contrast has no control

**Symptom.** The app ships high contrast tokens (`data-contrast="high"`, wired
to `settings.highContrast`), but nothing in the app turns them on.

**Root cause probed.** Settings had no control bound to `highContrast`. The
tokens and the dataset wiring already work.

**Spec.** Settings, Map appearance, gets a High contrast switch in the same
style as the Local-only switch, above Motion. The section intro mentions
contrast and motion. Default stays off.

**Test.** New browser test `settings: high contrast switches the tokens and
persists`: the switch flips `data-contrast` to `high`, `--ink-3` changes, and
it survives a reload. The A-008 contrast sweep with high contrast on, both
themes: 0 faint labels under 4.5:1 (the same dev-only banner artifact as
A-008; it reads back as white at 92% opacity, about 5.7:1 in fact).
Screenshot at 1440×900 matches the existing switch.

Browser suite: 74 passed (with the A-006 and A-011 tests).

## A-003 Map too dark at the default zoom (recheck)

**Symptom in the audit.** At the zoom the app opens on, the map read as almost
black (p99 luminance 20.9 of 255). The audit traced it to thumbnails served as
`application/octet-stream`, which Pixi's loader turned into an empty 1×1
texture, after which the render loop hid the node's dot.

**Root cause probed now.**
- The content type is fixed in A-017 (`.webp` is mapped explicitly and a test
  asserts `image/webp`).
- The map no longer uses Pixi's asset loader. An earlier PR replaced it with
  `loadMapTexture`, which fetches, decodes with `createImageBitmap` or an
  image element, and throws if decoding fails. A failure leaves the node as a
  dot, so an empty texture can no longer hide one.

**Spec.** No code change.

**Test.** Production build (`?audit=1`) against the scratch sidecar, 1440×900,
dark, served once with the old wrong content type and once fixed. Luminance is
sampled over the exposed map area as in the audit's own script.

| | Content type | At open: mean, p99 | Zoomed in: thumbnails drawn, empty-but-ready | Zoomed: mean, p99 |
| --- | --- | --- | --- | --- |
| Audit, before | octet-stream | 8.3, 20.9 | 0 visible | 9.0, 14.4 |
| Now, wrong type | octet-stream | 10.5, 132.5 | 88, 0 | 49.5, 201.4 |
| Now, fixed type | image/webp | 10.5, 132.5 | 95, 0 | 49.5, 201.4 |

At the opening zoom the dots now draw (p99 132, the level the audit measured
with its forced dot fallback). Chromium on Linux decodes WebP whatever the
header says, so the Windows WebView difference cannot be reproduced here; the
content type fix covers it there. Worth a look on the Windows PC.
