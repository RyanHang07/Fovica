import type { Asset, Edge, FacetName, LayoutRow, Trait } from '../types'
import { MOCK_EDGES, MOCK_LAYOUT } from './mock'

// The fixture carries authored edges and positions. A real library gets its
// positions from the sidecar and, until v0.1 adds embedding edges, quiet
// facet-neighbour links labelled as grouping rather than likeness.

export function computeEdges(assets: Asset[]): Edge[] {
  if (assets.length === 0) return []
  const mockIds = new Set(MOCK_EDGES.flatMap((e) => [e.source, e.target]))
  const allMatch = assets.every((a) => mockIds.has(a.id))
  return allMatch ? MOCK_EDGES : []
}

export function computeLayout(assets: Asset[]): LayoutRow[] {
  if (assets.length === 0) return []
  const mockIds = new Set(MOCK_LAYOUT.map((r) => r.assetId))
  const allMatch = assets.every((a) => mockIds.has(a.id))
  return allMatch ? MOCK_LAYOUT : []
}

interface AssetFacetSet {
  entries: Array<[FacetName, string, string]>
  keys: Set<string>
}

function facetSets(assets: Asset[]): Map<string, AssetFacetSet> {
  const map = new Map<string, AssetFacetSet>()
  for (const asset of assets) {
    const entries: Array<[FacetName, string, string]> = []
    const keys = new Set<string>()
    for (const [facet, values] of Object.entries(asset.facets) as Array<[FacetName, string[]]>) {
      for (const value of values) {
        keys.add(`${facet}:${value}`)
        entries.push([facet, value, value.replace(/_/g, ' ')])
      }
    }
    map.set(asset.id, { entries, keys })
  }
  return map
}

/**
 * Grouping fallback: each asset links to its nearest neighbours by shared
 * facet values. These are *not* likeness claims; they exist so the field is
 * never a pile of unconnected points after an import.
 */
export function computeFacetEdges(assets: Asset[], k = 4): Edge[] {
  if (assets.length < 2) return []
  const sets = facetSets(assets)
  const seen = new Set<string>()
  const edges: Edge[] = []

  for (const asset of assets) {
    const source = sets.get(asset.id)
    if (!source || source.keys.size === 0) continue
    const scored: Array<{
      id: string
      score: number
      shared: Array<[FacetName, string, string]>
    }> = []

    for (const other of assets) {
      if (other.id === asset.id) continue
      const target = sets.get(other.id)
      if (!target || target.keys.size === 0) continue
      const shared = source.entries.filter(([facet, value]) =>
        target.keys.has(`${facet}:${value}`),
      )
      if (!shared.length) continue
      // Normalise by vocabulary size so a font with many traits does not
      // dominate an image with two. Similarity, not raw overlap.
      const score = shared.length / Math.sqrt(source.keys.size * target.keys.size)
      scored.push({ id: other.id, score, shared })
    }

    scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
    for (const candidate of scored.slice(0, k)) {
      if (candidate.score < 0.12) break
      const key =
        asset.id < candidate.id
          ? `${asset.id}|${candidate.id}`
          : `${candidate.id}|${asset.id}`
      if (seen.has(key)) continue
      seen.add(key)
      const traits: Trait[] = candidate.shared.slice(0, 3).map(([facet, value, label]) => ({
        facet,
        value,
        label,
        weight: 0.3,
      }))
      edges.push({
        id: `group:${key}`,
        source: asset.id,
        target: candidate.id,
        kind: 'group',
        a: Math.min(1, candidate.score),
        traits,
      })
    }
  }

  return edges
}
