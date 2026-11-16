# Component: SearchBar

**File:** `app/src/search/SearchBar.tsx`
**Type:** Client leaf.

---

## Props API

```ts
interface SearchBarProps {
  value: string;
  onChange: (q: string) => void;
  onSubmit: (q: string) => void;
  suggestions: string[];       // recent + facet values
  loading: boolean;
}
```

## Visual Spec

- **Container:** pill shape (9999px radius), 44px height, `--surface`,
  1px `--line` border. Full width up to 560px, centered in top bar.
- **Left icon:** search (MagnifyingGlass from Phosphor), 18px, `--ink-3`.
- **Input:** 14px, `--ink`, placeholder `--ink-3` ("Search a technique, style,
  medium, font, color…").
- **Right affordance:** clear (×) when value non-empty; spinner when loading.
- **Dropdown:** on focus with empty value, show recent queries (max 5) +
  top facet values (max 8). On typing, show matching facet values.

## Motion

- Focus: border color transitions to `--accent` over 150ms.
- Dropdown: fade + slide down 8px, 200ms `power2.out`.
- Clear: icon swap with 100ms crossfade.

## Accessibility

- `role="combobox"`, `aria-expanded`, `aria-controls`.
- Keyboard: Enter submits, Escape clears, ↑↓ navigate suggestions, Tab moves
  focus out.
- `aria-live="polite"` announces result count after submit.

## Anti-Patterns

- NO search button (Enter submits).
- NO full-page search modal.
- NO hiding suggestions until typing.

## Pre-Flight

- [ ] Submit on Enter works.
- [ ] Suggestions keyboard-navigable.
- [ ] Clear button resets value and focus.
- [ ] Loading spinner shows only when >300ms.