import type { FacetName } from '../types'

/** How many values each facet may hold. Mirrors the cardinality in
    schema/facet-dictionary.json, which the sidecar enforces on every edit. */
export const FACET_LIMITS: Record<FacetName, number> = {
  format: 1,
  composition: 2,
  type_class: 1,
  type_style: 3,
  hue: 3,
  color_treatment: 2,
  image_kind: 1,
  technique: 2,
  style: 1,
}
