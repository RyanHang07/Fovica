# Component: InspectorColumn

**File:** `app/src/inspector/InspectorColumn.tsx`
**Type:** Client leaf.
**Renders:** Right-hand reading column — cluster card, evidence list, runner-up.

---

## Props API

```ts
interface InspectorColumnProps {
  selectedAsset: Asset | null;
  cluster: ClusterResult | null;   // strongest region result
  onClose: () => void;
  onRefine: (query: string) => void;
  onPin: () => void;
  onNotQuite: () => void;
  darkMode: boolean;
}
```

## Visual Spec

- **Container:** fixed right panel, 380px wide, full height, scroll-y.
  Background `--surface`, left border `--line`.
- **Sections (top to bottom):**
  1. **Header:** breadcrumb (12px, `--ink-3`), close button (top-right).
  2. **ClusterCard** (see `06-cluster-card.md`).
  3. **Evidence list:** dense list pattern (thumbnail 48×48 + label + confidence
     sentence + trailing open icon). Spacing 8px between rows, no dividers.
  4. **Runner-up:** card with score + "why it lost" (2 lines).
  5. **Excluded near-misses:** collapsible list of 3+ items with reason.
  6. **Actions:** refine input, pin, "not quite" button.

## Motion

- Enter: slide in from right, 300ms `power3.out`, opacity 0→1.
- Exit: slide out right, 200ms `power2.in`.
- Evidence list items: stagger 0.04s on cluster change.

## Accessibility

- `role="complementary"`, `aria-label="Reference inspector"`.
- Skip link from map to inspector.
- Focus trapped while open; Escape closes.
- Screen reader announces grade change via `aria-live="polite"`.

## Mobile Fallback

- On <768px, render as bottom sheet (peek 30%, expand on tap/drag).
- Scrim dims map; drag handle affordance.

## Anti-Patterns

- NO dividers between evidence rows (spacing only).
- NO truncated confidence (always full sentence).
- NO hiding the runner-up.

## Pre-Flight

- [ ] Slides in/out smoothly.
- [ ] Evidence list scrolls independently.
- [ ] Bottom sheet works on mobile.
- [ ] Escape closes; focus returns to map.