# Component: ClusterCard

**File:** `app/src/cluster/ClusterCard.tsx`
**Type:** Client leaf.
**Renders:** The "strongest region" answer card — the core product surface.

---

## Props API

```ts
interface ClusterCardProps {
  result: ClusterResult;   // anchor, score, grade, components, evidence, alternatives
  onOpen: () => void;
  onPin: () => void;
  onRefine: (q: string) => void;
  onNotQuite: () => void;
  onShowOnMap: () => void;
}
```

## Visual Spec

- **Container:** `--surface`, 8px radius, 16px padding, subtle shadow.
- **Grade banner (top, full width):**
  - `strong`: no banner (clean top).
  - `emerging`: thin amber strip, "Emerging — {strengthening hint}".
  - `thin`: prominent top banner, terracotta, "Thin evidence — closest match",
    source count, what to add.
  - `thin conjunction`: amber strip, "Thin conjunction — no co-visible asset".
  - `nothing yet`: full card replaced by nearest-facets + capture CTA.
- **Breadcrumb:** 12px, `--ink-3`, e.g. "Technique / Dithering / Ordered".
- **Title:** 20px, `--ink`, semibold.
- **Definition:** 14px, `--ink-2`, one sentence, max 2 lines.
- **Score row:** grade icon + grade word + score (e.g. "Strong — 0.82").
  Never a bare percentage.
- **Stats:** "11 references · 6 independent sources" (clickable → sources).
- **Hero exemplar:** 120×160 thumbnail (9:16) + 3–5 smaller thumbnails.
- **"Why this cluster" (3 bullets):** each bullet has an icon + claim +
  clickable evidence (crop / source count / runner-up).
- **Alternatives:** 2 rows, each with name + score + one-line "why it lost".
- **Excluded near-misses:** collapsible, "3 looked like dithering but are
  halftone".
- **Actions:** Open, Pin, Refine (input), "Not quite", Show on map.

## Motion

- Enter: fade + slide up 12px, 300ms `power3.out`.
- Grade banner: if `thin`, pulse once (scale 1.02) on mount, 400ms.
- Evidence thumbnails: stagger 0.05s on cluster change.
- "Not quite" → card shakes 2px (200ms) then settles.

## Accessibility

- Grade banner is `role="alert"` for `thin` / `nothing yet`.
- All clickable evidence opens in inspector (keyboard Enter).
- Score is `aria-label="Cluster score 0.82, grade strong"`.

## Anti-Patterns

- NO bare percentage without grade word.
- NO hiding runner-up.
- NO silent dedup (always show unique source count).
- NO gray footnote for thin evidence (banner at top, in words).

## Pre-Flight

- [ ] All 5 grade states render correctly.
- [ ] Banner prominence correct per grade.
- [ ] Evidence bullets clickable.
- [ ] Alternatives show scores + reasons.
- [ ] "Not quite" triggers feedback.