import type { Asset } from '../types'

/**
 * Local search: names + facets, parsed once into an inverted index.
 *
 * A query is the intersection of the per-word asset sets — every word must be
 * present somewhere in the searchable fields, across label, summary, region
 * name, kind and facet values. Word sets mean "simultaneously": one lookup per
 * word, no scanning the library, and the parse runs once at startup.
 */
export interface SearchIndex {
  assets: Asset[]
  byId: Map<string, Asset>
  byWord: Map<string, Set<string>>
  /** Per-asset word -> relevance weight (label hits count most). */
  weights: Map<string, Map<string, number>>
}

function tokens(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? []
}

function add(index: Map<string, Set<string>>, word: string, id: string): void {
  let set = index.get(word)
  if (!set) {
    set = new Set<string>()
    index.set(word, set)
  }
  set.add(id)
}

export function buildSearchIndex(assets: Asset[]): SearchIndex {
  const byId = new Map<string, Asset>()
  const byWord = new Map<string, Set<string>>()
  const weights = new Map<string, Map<string, number>>()

  for (const asset of assets) {
    byId.set(asset.id, asset)
    const terms = new Map<string, number>()
    const nameWords = new Set(tokens(asset.label))
    const note = tokens([asset.originalLabel, asset.summary, asset.regionName, asset.kind, ...Object.values(asset.facets).flat()].join(' '))
    for (const word of nameWords) terms.set(word, Math.max(terms.get(word) ?? 0, 4))
    for (const word of note) terms.set(word, Math.max(terms.get(word) ?? 0, 2))
    for (const [word, weight] of terms) {
      if (weight < 1) continue
      add(byWord, word, asset.id)
    }
    weights.set(asset.id, terms)
  }
  return { assets, byId, byWord, weights }
}

export function searchAssets(index: SearchIndex, text: string): Asset[] {
  const words = [...new Set(tokens(text))]
  if (words.length === 0) return index.assets

  let candidates: Set<string> | null = null
  for (const word of words) {
    const set = index.byWord.get(word)
    if (!set || set.size === 0) return []
    const next = new Set<string>()
    const prev = candidates ?? set
    for (const id of prev) {
      if (candidates === null || set.has(id)) next.add(id)
    }
    candidates = next
    if (candidates.size === 0) return []
  }

  const scored = []
  for (const id of candidates ?? []) {
    const asset = index.byId.get(id)
    if (!asset) continue
    const terms = index.weights.get(id) ?? new Map<string, number>()
    const score = words.reduce((sum, word) => sum + (terms.get(word) ?? 0), 0)
    scored.push({ asset, score })
  }
  scored.sort((a, b) => b.score - a.score || a.asset.label.localeCompare(b.asset.label))
  return scored.map((entry) => entry.asset)
}
