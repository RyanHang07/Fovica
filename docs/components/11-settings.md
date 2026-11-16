# Component: Settings

**File:** `app/src/settings/Settings.tsx`
**Type:** Client leaf.

---

## Visual Spec

- **Layout:** sidebar nav (left, 240px) + content panel (right).
- **Sections:** Model/Provider, Budget, Privacy, Analysis Depth, Taxonomy
  Editor, Export/Backup, Local-Only Mode toggle.
- **Form pattern:** label above input, helper text, error below. `gap-2`
  input blocks.

## Motion

- Section switch: crossfade 150ms.
- Toggle: slide 200ms `power2.out`.

## Accessibility

- All form controls labeled.
- Focus management on section change.
- `aria-live` for save confirmation.

## Pre-Flight

- [ ] All settings persist.
- [ ] Local-only mode disables agent calls.
- [ ] Export produces valid backup.
- [ ] Taxonomy editor prevents duplicate slugs.