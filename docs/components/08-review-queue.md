# Component: ReviewQueue

**File:** `app/src/review/ReviewQueue.tsx`
**Type:** Client leaf.

---

## Visual Spec

- **Container:** full-width list, max 720px centered.
- **Row:** thumbnail 48×48 + asset name + concept + confidence sentence +
  accept/reject/edit buttons (icon only, 32px). Spacing 12px.
- **Batch bar:** sticky top, "Accept all above 0.8" + "Reject all below 0.4"
  + count selected.
- **Keyboard:** ↑↓ navigate, A accept, R reject, E edit, Enter open detail.

## Motion

- Accept: row slides right + fades, 200ms.
- Reject: row slides left + fades, 200ms.
- Batch: stagger 0.03s per row.

## Accessibility

- `role="list"`, rows `role="listitem"`.
- Buttons have `aria-label`.
- Focus ring on keyboard nav.

## Pre-Flight

- [ ] Batch actions work.
- [ ] Keyboard shortcuts functional.
- [ ] Empty state shows "Nothing to review".