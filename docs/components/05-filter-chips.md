# Component: FilterChips

**File:** `app/src/filters/FilterChips.tsx`
**Type:** Client leaf.

---

## Props API

```ts
interface FilterChipsProps {
  facets: FacetDef[];          // taxonomy facets
  selected: Record<string, string[]>;  // facet -> values
  onChange: (facet: string, values: string[]) => void;
  counts: Record<string, number>;      // value -> count
}
```

## Visual Spec

- **Layout:** horizontal scroll row, gap 8px, no wrap on desktop; wrap on mobile.
- **Chip:** pill (9999px), 32px height, padding 0 12px, 13px text.
  - Default: `--surface` bg, 1px `--line` border, `--ink-2` text.
  - Selected: `--accent` bg, white text, no border.
  - Hover: border color `--accent` (default state).
- **Leading icon:** 2-letter facet badge (TY, PH, …) in facet hue, 11px, bold.
  Always present (redundant encoding — not color-only).
- **Count:** small pill inside chip showing count, `--ink-3` on default,
  white at 70% on selected.
- **Dropdown:** clicking a chip opens a popover with facet values (checkboxes)
  + search within values.

## Motion

- Select: background fill expands from center, 150ms `power2.out`.
- Deselect: reverse, 100ms.
- Popover: fade + scale 0.95→1, 150ms.

## Accessibility

- `role="button"` with `aria-pressed`.
- Keyboard: Space/Enter toggles, Escape closes popover.
- Screen reader: "Typography filter, 3 selected, 12 available".

## Anti-Patterns

- NO color-only selected state (always icon + text + border change).
- NO wrapping chips to multiple rows on desktop (horizontal scroll).
- NO hiding counts.

## Pre-Flight

- [ ] Selected/unselected visually distinct without color alone.
- [ ] Horizontal scroll works on mobile.
- [ ] Popover keyboard-accessible.
- [ ] Counts update on filter change.