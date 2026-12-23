# Stability and security audit — 2026-12-22

Read-only pass over the working tree at `15cde05` plus its uncommitted changes.
No code was changed during the audit; the fixes came after it. Live probes ran against a throwaway sidecar on a random
port with a copy of the library, never the live database.

**How sure each finding is:** *Proven* means reproduced in this pass. *By
reading* means the code shows it but it was not triggered.

Threat model: a single-user desktop app. The realistic attackers are another
program on the same machine, a website open in the user's browser, and a
hostile page that gets captured.

## Summary

| ID | Sev | Finding | Status |
|---|---|---|---|
| SEC-01 | P1 | The API login can be bypassed with a crafted `Host` header | Proven |
| SEC-02 | P1 | "Local-only mode" is not enforced; images are handed to an agent with it on | Proven |
| SEC-03 | P1 | Packaged Windows app would be blocked from its own API (CORS origin) | Proven on the API; not run packaged |
| SEC-04 | P2 | Fixed `dev` token and no `Host` check | Proven / by reading |
| SEC-05 | P2 | Three ways round the capture's private-network guard; Chromium runs unsandboxed | Proven |
| SEC-06 | P2 | No content security policy, plus unused SQL and shell permissions | By reading |
| SEC-07 | P2 | Dependencies with published advisories, two of them relevant here | Proven (versions) |
| SEC-08 | P3 | A captured page controls its stored link and identity | Proven |
| SEC-09 | P3 | Captured page titles are passed to the labelling agent | By reading |
| STA-01 | P1 | Several agents can lease the same labelling jobs | Proven |
| STA-02 | P2 | First parallel imports are stored without an embedding, silently | Proven |
| STA-03 | P2 | The same image imported in parallel creates duplicate rows | Proven |
| STA-04 | P2 | One malformed asset row blanks the whole app | Proven |
| STA-05 | P2 | A sidecar crash after startup is never shown | Proven in preview / by reading in desktop |
| STA-06 | P2 | The map goes blank after a graphics reset | Proven |
| STA-07 | P2 | Every import starts its own full layout recompute | Proven |
| STA-08 | P2 | "Export backup" saves settings and counts, not the library | By reading |
| STA-09 | P3 | Unclean exits leave a stale `runtime.json`; no single-instance guard | Proven / by reading |
| STA-10 | P3 | Unbounded or invalid API parameters | Proven |

## Decisions (2026-12-22)

Answered by the project owner, finding by finding. These settle the approach;
each finding's status is updated as its fix lands.

| Finding | Decision |
|---|---|
| SEC-01, SEC-04 | Full fix: close the bypass, check `Host`, random token per launch, refuse to start without a token, dev origins only in dev mode |
| SEC-02 | Enforce local-only in the sidecar, on by default |
| SEC-03 | Add the missing origin, and build a real installer after all fixes. Goal: small and self-contained. Replace PyTorch with a compact runtime only if the embeddings match; avoid bundling Chromium if Edge can do the captures |
| SEC-05 | Block every route found and turn the Chromium sandbox on. No filtering proxy |
| SEC-06, SEC-07 | Remove unused plugins, add a CSP, upgrade affected packages, lock versions |
| SEC-08 | Same-site http(s) links only |
| SEC-09 | Keep sending titles, shortened and marked as untrusted. The remaining risk of a title influencing the agent is accepted |
| STA-01 | Several sessions may label at once, each with different assets |
| STA-02, STA-03, STA-07 | Strict imports: load CLIP once, retry then report a failed embedding, return the existing item for duplicates, merge layout runs |
| STA-04, STA-06 | Fix both |
| STA-05 | Restart the sidecar once, then show a notice with a Restart button |
| STA-08 | Real export of database and files, plus automatic database copies before migrations, keeping the last 5 |
| STA-09, STA-10 | Fix all; a second launch focuses the open window |

Related open issues settled at the same time:

- **Cluster rename:** rename by clicking the title in the opened answer.
- **Suspect captures:** stay in the Library, but do not count in answers until
  approved or recaptured.
- **Node spacing:** fix the sample map to meet 12 px; the test stays unchanged.
- **Commits:** local commits on a branch, existing work first as a checkpoint.
  Nothing is pushed.

## Status after the fixes (2026-12-22)

Everything above is fixed on the branch `audit-2026-12-22-fixes`, except the
installer (SEC-03), which is planned in
[`installer-plan.md`](../installer-plan.md). The sections below describe the
code as it was audited.

| Finding | What changed | Checked by |
|---|---|---|
| SEC-01, SEC-04 | `api/guard.py` checks the raw path, `Host` and token. The app makes a random token per launch and the sidecar will not start without one | `test_guard.py`; desktop app run |
| SEC-02 | The sidecar holds the setting, on by default, and refuses `next_batch` while it is on | `test_guard.py`, `test_mcp.py` |
| SEC-03 | `http://tauri.localhost` is allowed. A desktop build with the bundled interface loads the library | Desktop app run |
| SEC-05 | `ingest/browser.py`: sandbox on, private addresses blocked for pages, redirects, popups, workers and WebSockets | `test_capture_guard.py` |
| SEC-06 | SQL and shell plugins removed, content policy added. Pixi needs `pixi.js/unsafe-eval` under it, or the map is blank | Desktop app run |
| SEC-07 | `sidecar/requirements.lock`, own environment in `sidecar/.venv`, CLIP pinned to one revision | All 250 stored vectors reproduced byte for byte |
| SEC-08 | Links are http(s) only; a page can only name an address on its own site | `test_capture_guard.py` |
| SEC-09 | Titles go out as `untrusted_label`, one line, 80 characters | `test_capture_guard.py` |
| STA-01 | Leases are taken under one write lock | `test_enrich.py`, five sessions at once |
| STA-02, STA-03, STA-07 | CLIP loads once, a failed embedding is retried then reported, duplicates are checked under the write lock, one layout worker | `test_stability.py` |
| STA-04, STA-06 | Row defaults and an error screen with Reload; the map redraws after a graphics reset | `recovery.spec.ts` |
| STA-05 | One automatic restart, then a notice with Restart | Desktop app run |
| STA-08 | Full export to a chosen folder; a copy before each structure change, last 5 kept | `test_stability.py`; the folder picker itself was not clicked |
| STA-09 | Second launch focuses the first. The sidecar stops when its pipe to the app closes, so it also goes when the app is killed. A leftover `runtime.json` is ignored | Desktop app run, `test_stability.py` |
| STA-10 | Out-of-range values get a 422 | `test_stability.py` |

`torchvision` is a real dependency, although nothing imports it by name:
without it CLIP resizes images differently, and new vectors drift from stored
ones (13 of 250 references got different nearest neighbours).

Later the same day PyTorch was replaced by ONNX Runtime. `fovica/clip_input.py`
now does that resize itself and `test_clip_input.py` guards it.

## Security

### SEC-01 — Login bypass through the `Host` header (P1)

The token check in `sidecar/fovica/api/app.py` skips any request whose
`request.url.path` starts with `/api/v1/thumbnails/`. In the installed
Starlette 1.0.0 that value is built partly from the client's `Host` header
(GHSA-86qp-5c8j-p5mr), while routing uses the real path.

With **no token** and `Host: x/api/v1/thumbnails/?`:

- `GET /api/v1/assets` returned 200 with data (401 with a normal host).
- `POST /api/v1/review/verdict` returned 200, so writes are open too.

A browser page cannot set `Host`, so this is reachable by local programs only.

**Fix:** check `request.scope["path"]`, upgrade Starlette, and add an exact
`Host` allow-list. Add a regression test.

### SEC-02 — Local-only mode does nothing (P1)

`localOnly` defaults to `true`, and Settings says "Agent calls are off" and
"With local-only on, nothing is sent". The setting lives only in the browser's
local storage. The sidecar never receives it, and `/enrich/next` returned images
regardless.

The live library's 250 runs are recorded as
`opencode/deepseek-v4.1-flash-free`. If that is a hosted model, as the name
suggests, previews of all 250 assets left the machine. Whoever ran the
labelling should confirm where that model runs.

**Fix:** store the setting in the sidecar and refuse `/enrich/next` while it is
on. Until then the copy should not make the promise.

### SEC-03 — The packaged app would be refused by its own API (P1 for release)

On Windows, Tauri serves the window from `http://tauri.localhost` unless
`useHttpsScheme` is set, and it is not. The allow-list only has
`https://tauri.localhost`. A preflight from the `http` origin got 400 with no
allow header. Development uses `localhost:5173`, so it does not show there.

**Fix:** add `http://tauri.localhost`, then test one packaged build. The README
already notes that packaged builds cannot start the sidecar yet, so fix both
together.

### SEC-04 — Fixed token and no `Host` check (P2)

- `TOKEN` is the constant `"dev"` in `app/src-tauri/src/lib.rs`, so the token
  protects nothing from a local program that knows Fovica.
- A request with `Host: evil.example` and the token was accepted. Together with
  a known token, that allows DNS rebinding: a website the user visits could
  reach the API once it finds the random port.
- `localhost:5173` and `localhost:4173` are allowed origins in every build.
  Those are Vite's defaults, so any other project's dev server qualifies.
- Thumbnails need no token by design.
- A sidecar started by hand without `--token` has no login at all.

**Fix:** generate a random token per launch, refuse to start without one, check
`Host`, and allow the dev origins only with `--dev`. The MCP shim already reads
the token from `runtime.json`, so it keeps working.

### SEC-05 — Capture can reach private addresses (P2)

A test page was captured with the guard active and a private server listening.
Direct requests were blocked. These got through:

- a redirect (public URL answering 302 to a private one);
- a WebSocket;
- a popup, because the guard is attached to the page, not the context.

Also:

- `robots.txt` is fetched **before** the private-address check. Submitting
  `http://127.0.0.1:<port>/admin` made the sidecar request `/robots.txt` there.
- `100.64.0.0/10`, used by Tailscale and carrier NAT, counts as public.
- The guard continues the request when its own check throws.
- Capture starts Chromium with `--no-sandbox`, so a browser exploit in a
  captured page would run with the user's rights.

**Fix:** check the address first; put routing and WebSocket blocking on the
context, block service workers, and close popups; re-check redirects; fail
closed; require `ip.is_global`; pass `chromium_sandbox=True`. A filtering proxy
is the sturdier option because it also covers DNS rebinding.

### SEC-06 — No CSP and unused permissions (P2)

`csp` is `null`. The window is granted `sql:allow-load/select/execute` and
`shell:allow-execute`, but no frontend file imports either plugin. No injection
point was found: there is no `dangerouslySetInnerHTML` or `eval`. This is a
missing second line of defence, not an open hole.

**Fix:** remove both permissions and plugins, and set a CSP that allows the app
itself and the loopback API.

### SEC-07 — Dependencies (P2)

Installed versions were checked against OSV. npm reports no advisories.

| Package | Installed | Fixed in | Relevance |
|---|---|---|---|
| starlette | 1.0.0 | 1.3.1 covers all five | **Direct:** SEC-01 |
| pillow | 12.2.0 | 13.0.0 | **Direct:** opens imported files; includes decoder denial-of-service bugs. The critical one is TIFF saving, which Fovica does not do |
| transformers | 5.9.0 | 5.25.0 | Low: affects `serve` and `save_pretrained`, both unused |
| torch | 2.12.0 | 2.13.0 | Low: `torch.jit.script` is unused |
| libsqlite3-sys | 0.30.1 | 0.39.0 | Goes away with the SQL plugin (SEC-06) |

`python-multipart`, `anyio`, `urllib3`, `certifi` and seven other Rust crates
also have advisories; those were not reviewed one by one.

There is no Python lockfile, and `requirements.txt` and `pyproject.toml`
disagree: `torch` and `transformers` are only in the first, `playwright`,
`pypdfium2`, `numpy` and `certifi` only in the second. The CLIP model is not
pinned to a revision.

### SEC-08 — A captured page controls its link and identity (P3)

`canonical_url()` accepts whatever the page declares:

- `ms-settings:`, `search-ms:`, `file:` and `javascript:` values come back
  unchanged, and the detail view renders the stored value as a link.
- A page can declare another site's URL and be treated as that site for
  duplicate detection.

None of the 190 live captures has a non-http canonical.

**Fix:** accept only http(s) on the same site, and check the scheme again when
rendering links.

### SEC-09 — Page titles reach the labelling agent (P3)

Each job sends the asset's label, which for captures is the page's own title. A
hostile title could carry instructions to an agent that may have other tools.
Results are limited to a closed vocabulary, which protects the library but not
the agent.

**Fix:** drop or clearly delimit titles, and run labelling in an agent with only
the Fovica tools.

### Checked and clean

- No credentials in the 51 commits or the uncommitted files, by pattern match
  for common key formats. No `.env`, key or database file is tracked.
- The GitHub repository is private.
- The sidecar listens on loopback only, and unknown web origins are refused.
- SQL uses bound parameters for user values. The interpolated names in
  migrations are constants.
- Images sent for labelling have EXIF and paths stripped.

## Stability

### STA-01 — Duplicate leases (P1)

Eight sessions asked for work at once. They received 48 jobs, but only 6
different assets: every session got the same batch. `next_batch` reads the
candidates and then updates them without a write lock or a status check. The
later sessions take over the lease, so earlier work is wasted or rejected.

**Fix:** `BEGIN IMMEDIATE` around select and update, and
`AND status IN ('queued','failed')` on the update.

### STA-02 — Assets stored without an embedding (P2)

After a cold start, 8 parallel imports left 5 without an embedding, in both
runs. All 8 reported success. `_load_model()` sets the model before the
processor with no lock, so a second thread sees a half-loaded pair, and
`embed_image()` turns any error into `None`. File imports accept that; URL
capture correctly refuses it.

The live library is complete (250 of 250).

**Fix:** lock the load, and make file imports fail or retry like captures do.

### STA-03 — Duplicate rows (P2)

The same image sent 8 times in parallel created 8 assets. The duplicate check
and the insert are separate steps with nothing in the database to stop the
second one. The live library has none.

**Fix:** let the `documents` insert decide the winner inside one write
transaction, or serialise imports.

### STA-04 — One bad row blanks the app (P2)

An asset with null `facets` and `sources` left an empty window. There is no
error boundary. The live schema makes this unlikely, not impossible.

**Fix:** an error boundary with a reload action, and defaults when reading rows.

### STA-05 — A dead sidecar goes unnoticed (P2)

With the API cut mid-session, a search still showed "Didone editorial 21
strong" from the local fallback, with nothing to say the sidecar was gone. In
the desktop shell, `lib.rs` only reports failure while the status is
`starting`, so a crash after startup is neither shown nor restarted.

**Fix:** report any exit, show it, and offer or attempt a restart.

### STA-06 — Blank map after a graphics reset (P2)

After the WebGL context was lost and restored, which driver updates and sleep
can cause, the map had 0 bright pixels (17,844 before). Pressing **Fit** brought
content back. Nothing in the app listens for the event.

**Fix:** redraw when the context is restored.

### STA-07 — Recompute pile-up (P2)

One layout recompute takes 4.75 s at about 270 assets, and every import request
starts its own. After 9 separate imports, a query went from 0.02 s to 2.66 s. In
the heavier probe, 12 parallel queries right after 24 imports had a median of
6.7 s.

**Fix:** keep one worker and merge pending requests.

### STA-08 — The backup is not a backup (P2)

"Export backup" writes `fovica-backup.json` with settings and three counts. It
contains no assets, labels, corrections or files. The database copies in the app
folder were made by hand or by the sourcing tools, not by the app.

**Fix:** rename it, or have the sidecar write a real database copy plus the
library manifest. Automatic copies before migrations would be a cheap win.

### STA-09 — Unclean exits (P3)

- `runtime.json` in the app folder still names a process that no longer exists,
  so the MCP shim could send its token to whatever later uses that port.
- If the window is killed, nothing stops the sidecar.
- Two app windows would run two sidecars on one database.

**Fix:** tie the sidecar to the app with a Windows job object, check the pid
before trusting the file, and add a single-instance guard.

### STA-10 — API parameters (P3)

`limit=-1` returns everything, a huge `offset` and a malformed `assets` body
return 500, and a 200,000-character query is accepted. None of it corrupts data.

### Held up well

- A sidecar killed mid-import left a healthy database, and the next start
  rebuilt the layout for every asset. One orphaned file remained.
- 16 different images imported in parallel all succeeded, with no lock errors.
- Serial queries took about 12 ms, without the CLIP step.
- 138 sidecar tests and 27 viewport tests pass.

## Suggested order

1. **Before the next labelling run:** SEC-02, STA-01.
2. **Small, high value:** SEC-01, SEC-04, STA-02, STA-04, STA-06.
3. **Before capturing more sites:** SEC-05, SEC-08.
4. **Before packaging:** SEC-03, SEC-06, SEC-07, STA-05, STA-09.
5. **Then:** STA-03, STA-07, STA-08, SEC-09, STA-10.

## Not covered

- An installer. The Tauri window was run after the fixes, from a debug build.
- Malformed fonts, PDFs and images beyond missing files (no fuzzing).
- Long sessions; `memory.spec.ts` was not re-run.
- Corpus licences.
- One probe run got an unreadable response from parallel imports. Three later
  runs did not reproduce it, so it is recorded here and not as a finding.
