# Component: CaptureInbox

**File:** `app/src/capture/CaptureInbox.tsx`
**Type:** Client leaf.

---

## Visual Spec

- **Drop zone:** dashed border (2px, `--line`), 200px min height, centered
  icon + "Drop images, fonts, PDFs, or paste a URL" + supported formats line.
- **Active drop:** border color `--accent`, background `--surface-2`, scale 1.02.
- **URL bar:** single input + "Capture" button, 44px height.
- **Recent captures list:** grid of thumbnails with status badge
  (queued / analyzing / ready / needs review / failed). Failed shows retry.

## Motion

- Drop active: scale 1.02, 150ms.
- Status badge: color transition 200ms.
- New item enters: fade + scale from 0.9, 250ms, stagger 0.05s.

## Accessibility

- Drop zone is `role="button"` with keyboard activation (Enter opens picker).
- Status badges have text (not color-only).
- `aria-live` announces new captures.

## Pre-Flight

- [ ] Drag-drop works for all 4 types.
- [ ] URL capture validates http/https.
- [ ] Status badges readable.
- [ ] Retry on failed.