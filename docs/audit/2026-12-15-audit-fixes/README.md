# Audit fixes, 2026-12-15

Fixes for the OpenCode audit of `ab332e6`, in the order the findings were
ranked after validation. Each item has a spec written before the change, the
root cause as probed, the change, and how it was tested. All probes used a
scratch database and a scratch library, never the real one.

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
