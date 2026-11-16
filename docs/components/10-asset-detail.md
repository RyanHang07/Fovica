# Component: AssetDetail

**File:** `app/src/asset/AssetDetail.tsx`
**Type:** Client leaf.

---

## Visual Spec

- **Layout:** two columns — preview (left, 60%) + metadata/analysis (right, 40%).
- **Preview:** large image viewer with zoom/pan. Font specimens render as
  specimen sheet. PDF pages show page nav. URL shows screenshot + metadata.
- **Right column sections:**
  1. Title, source, license, notes (editable).
  2. AI description (2-3 sentences).
  3. Concept associations (list with confidence + evidence + accept/reject/edit).
  4. Attributes (typography/palette/composition/technique).
  5. Provenance (provider, model, prompt version, latency).
  6. Actions: find similar, place in graph, add to cluster, re-analyze.

## Motion

- Enter: fade, 200ms.
- Association accept/reject: row color transition + slide, 200ms.

## Accessibility

- Preview has `alt` text from AI description.
- All actions keyboard-accessible.
- Focus management on open/close.

## Pre-Flight

- [ ] Preview zoom/pan works.
- [ ] Associations editable.
- [ ] Provenance visible in debug mode.
- [ ] Re-analyze triggers job.