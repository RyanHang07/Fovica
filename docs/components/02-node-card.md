# Component: NodeCard

**File:** `app/src/map/NodeCard.tsx`
**Type:** Pure render helper (used by MapCanvas canvas draw + DOM overlay at high zoom).

---

## Props API

```ts
interface NodeCardProps {
  asset: Asset;
  zoom: number;            // current map zoom
  selected: boolean;
  hovered: boolean;
  highContrast: boolean;
  darkMode: boolean;
}
```

## Visual Spec by Zoom Tier

- **<0.4 (dot):** 4px circle, fill = dominant facet hue, no stroke, no label.
- **0.4–1.2 (thumbnail):** 90×160 rounded rect (8px), object-fit cover,
  1px border at 60% facet hue. Label below: 11px, truncated 24 chars,
  color `--ink-2`.
- **>1.2 (card):** 90×160 thumbnail + 12px padding below containing:
  - Label: 13px, `--ink`, truncated.
  - Confidence sentence: 11px, `--ink-3`, e.g. "Strong — 6 sources".
  - Trailing affordance: 16px icon (arrow-right), `--ink-3`.

## Motion

- Hover: scale 1.05, shadow elevate, 150ms `power2.out`.
- Selected: 2px ring `--accent` + 4px outer glow (opacity 0.2).
- Enter (on first render): fade + scale from 0.9, 250ms `power3.out`, stagger
  0.03s per node (Motion `staggerChildren`).

## Accessibility

- At high zoom (>1.2), render as DOM `<button>` with `aria-label`.
- At low zoom, canvas-drawn; keyboard focus draws a highlight ring on canvas.
- Min hit area: 44×44px even when visual is smaller.

## Anti-Patterns

- NO size variation by importance (position + opacity encode importance).
- NO wrapping labels on canvas.
- NO pure-color-only confidence (always include text).

## Pre-Flight

- [ ] All three tiers render correctly.
- [ ] Hover/selected states visible in both light and dark.
- [ ] Truncation at 24 chars works.
- [ ] Hit area ≥44px.