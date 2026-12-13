import type { Asset, Edge, FacetName, Trait } from '../types'
import { valueLabel } from '../data/mock'

/** One edge, explained for the floating tooltip and the screen-reader live
    region. Traits are recomputed from the assets so the client never depends
    on the sidecar's stubbed `/edges/{a}/{b}/explain` route. */
export interface EdgeExplanation {
  edgeId: string
  title: string
  detail: string
  score: number
  kind: Edge['kind']
  traits: Trait[]
}

const FACET_ORDER: FacetName[] = [
  'format',
  'composition',
  'type_class',
  'type_style',
  'hue',
  'color_treatment',
  'image_kind',
  'technique',
  'style',
]

/** Intersection of the two assets' facet values, rarest-looking first. */
export function sharedTraits(source: Asset, target: Asset): Trait[] {
  const traits: Trait[] = []
  for (const facet of FACET_ORDER) {
    const targetValues = new Set(target.facets[facet] ?? [])
    for (const value of source.facets[facet] ?? []) {
      if (!targetValues.has(value)) continue
      traits.push({
        facet,
        value,
        label: valueLabel(facet, value),
        weight: 0.3,
      })
    }
  }
  return traits
}

function traitList(traits: Trait[], limit = 3): string {
  return traits
    .slice(0, limit)
    .map((trait) => trait.label)
    .join(' · ')
}

export function explainEdge(edge: Edge, source: Asset, target: Asset): EdgeExplanation {
  const traits = sharedTraits(source, target)
  const title = `${source.label} ↔ ${target.label}`
  const score = Math.round(Math.min(1, Math.max(0, edge.a)) * 100)
  let detail: string

  if (edge.kind === 'likeness') {
    detail = `Likeness ${score}%`
    detail += traits.length ? ` · Shared ${traitList(traits)}` : ' · No shared facet values'
  } else if (edge.kind === 'trait') {
    detail = `Shared traits only, not a likeness claim`
    detail += traits.length ? ` · ${traitList(traits)}` : ''
  } else {
    detail = `Grouped by shared traits, not a likeness claim`
    detail += traits.length ? ` · ${traitList(traits)}` : ''
  }

  return {
    edgeId: edge.id,
    title,
    detail,
    score: edge.a,
    kind: edge.kind,
    traits,
  }
}
