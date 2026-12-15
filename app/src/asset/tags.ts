import { FACET_DEFS, valueLabel } from '../data/mock'
import type { Asset, FacetName } from '../types'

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

export type TagFacets = Partial<Record<FacetName, string[]>>

/** An asset with local tag edits laid over it, so the panel shows a change at
    once instead of waiting for the library to refetch. */
export function withTagEdits(asset: Asset, edits: TagFacets | undefined): Asset {
  if (!edits) return asset
  return { ...asset, facets: { ...asset.facets, ...edits } }
}

export type TagSuggestion = {
  facet: FacetName
  facetLabel: string
  value: string
  label: string
  /** For a facet that is already full, the value this one would replace. */
  replaces: string | null
}

/** Known tags that match the typed text, best first. Free text never becomes
    a tag: a typo cannot create a new value. */
export function suggestTags(asset: Asset, text: string, limit = 8): TagSuggestion[] {
  const needle = text.trim().toLowerCase()
  if (!needle) return []
  const scored: Array<TagSuggestion & { score: number }> = []
  for (const facet of FACET_DEFS) {
    const current = asset.facets[facet.name] ?? []
    const facetLabel = facet.label.toLowerCase()
    for (const entry of facet.values) {
      if (current.includes(entry.value) || entry.value === 'other' || entry.value === 'none') continue
      const label = entry.label.toLowerCase()
      let score = -1
      if (label.startsWith(needle)) score = 0
      else if (label.split(/[\s-]+/).some((word) => word.startsWith(needle))) score = 1
      else if (label.includes(needle)) score = 2
      else if (facetLabel.startsWith(needle)) score = 3
      if (score < 0) continue
      const full = current.length >= FACET_LIMITS[facet.name]
      scored.push({
        facet: facet.name,
        facetLabel: facet.label,
        value: entry.value,
        label: entry.label,
        replaces: full ? current[current.length - 1] ?? null : null,
        score,
      })
    }
  }
  return scored
    .sort((a, b) => a.score - b.score || a.label.localeCompare(b.label))
    .slice(0, limit)
    .map(({ score: _score, ...rest }) => rest)
}

export function tagLabel(facet: FacetName, value: string): string {
  return valueLabel(facet, value)
}
