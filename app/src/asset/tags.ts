import { FACET_LIMITS } from '../data/limits'
import { FACET_DEFS, valueLabel } from '../data/mock'
import { assetKind } from '../field/kind'
import type { Asset, FacetName } from '../types'

export { FACET_LIMITS }

export type TagFacets = Partial<Record<FacetName, string[]>>

/** An asset with local tag edits laid over it, so the panel shows a change at
    once instead of waiting for the library to refetch. */
export function withTagEdits(asset: Asset, edits: TagFacets | undefined): Asset {
  if (!edits) return asset
  return { ...asset, facets: { ...asset.facets, ...edits } }
}

/** Facets worth showing as tags. A site is always a website and a font always a
    type specimen, so there the format repeats the kind; search still uses it. */
export function shownFacets(asset: Asset): typeof FACET_DEFS {
  const kind = assetKind(asset)
  const fixed = kind === 'web' || kind === 'capture' || kind === 'font'
  return fixed ? FACET_DEFS.filter((facet) => facet.name !== 'format') : FACET_DEFS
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
  for (const facet of shownFacets(asset)) {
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

/** One reference's facet before and after a tag change. Undo swaps the two. */
export type TagEditRecord = {
  assetId: string
  facet: FacetName
  before: string[]
  after: string[]
}

/** The sidecar's edit list for one record: each removed value is paired with
    an added one as a replacement, and the rest go alone. */
export function recordToChanges(
  record: TagEditRecord,
): Array<{ assetId: string; facet: FacetName; fromValue?: string; toValue?: string }> {
  const removed = record.before.filter((value) => !record.after.includes(value))
  const added = record.after.filter((value) => !record.before.includes(value))
  const changes = []
  for (let index = 0; index < Math.max(removed.length, added.length); index += 1) {
    changes.push({
      assetId: record.assetId,
      facet: record.facet,
      fromValue: removed[index],
      toValue: added[index],
    })
  }
  return changes
}

/** What one tag change does to a single reference. A full facet swaps its
    last value for the new one, as the panel's suggestions say. */
export function planTagEdit(
  asset: Asset,
  facet: FacetName,
  change: { add?: string; remove?: string },
): TagEditRecord | null {
  const before = asset.facets[facet] ?? []
  let after = before.filter((value) => value !== change.remove)
  if (change.add && !after.includes(change.add)) {
    if (after.length >= FACET_LIMITS[facet]) after = after.slice(0, -1)
    after = [...after, change.add]
  }
  if (after.length === before.length && after.every((value, index) => value === before[index])) {
    return null
  }
  return { assetId: asset.id, facet, before, after }
}

/** What adding or removing one tag does across many references. A batch
    never swaps: a reference whose facet is already full is left as it is and
    counted, so nothing is replaced without being seen. */
export function planBatchTagEdit(
  assets: Asset[],
  facet: FacetName,
  change: { add?: string; remove?: string },
): { records: TagEditRecord[]; full: number } {
  const records: TagEditRecord[] = []
  let full = 0
  for (const asset of assets) {
    const before = asset.facets[facet] ?? []
    if (change.add) {
      if (before.includes(change.add)) continue
      if (before.length >= FACET_LIMITS[facet]) {
        full += 1
        continue
      }
      records.push({ assetId: asset.id, facet, before, after: [...before, change.add] })
    } else if (change.remove && before.includes(change.remove)) {
      records.push({ assetId: asset.id, facet, before, after: before.filter((v) => v !== change.remove) })
    }
  }
  return { records, full }
}

/** Known tags to add to a selection: anything not already on every selected
    reference. A batch adds alongside, so no suggestion names a replacement. */
export function suggestBatchTags(assets: Asset[], text: string, limit = 8): TagSuggestion[] {
  const onAll: TagFacets = {}
  for (const facet of FACET_DEFS) {
    const shared = assets.reduce<string[] | null>((common, asset) => {
      const values = asset.facets[facet.name] ?? []
      return common === null ? [...values] : common.filter((value) => values.includes(value))
    }, null)
    if (shared?.length) onAll[facet.name] = shared
  }
  const probe = { ...assets[0], facets: onAll as Asset['facets'] }
  return suggestTags(probe, text, limit).map((suggestion) => ({ ...suggestion, replaces: null }))
}

/** The tags on a selection, most common first, with how many carry each. */
export function selectionTags(
  assets: Asset[],
): Array<{ facet: FacetName; facetLabel: string; value: string; label: string; count: number }> {
  const counts = new Map<string, number>()
  for (const asset of assets) {
    for (const facet of FACET_DEFS) {
      for (const value of new Set(asset.facets[facet.name] ?? [])) {
        const key = `${facet.name}\u0000${value}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
  }
  return [...counts.entries()]
    .map(([key, count]) => {
      const [facet, value] = key.split('\u0000') as [FacetName, string]
      const def = FACET_DEFS.find((entry) => entry.name === facet)
      return { facet, facetLabel: def?.label ?? facet, value, label: valueLabel(facet, value), count }
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}
