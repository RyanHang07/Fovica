import type { Asset, AssetKind } from '../types'

/** Ingest types plus captured sites, in the order the panel shows them. */
export type KindFilter = 'all' | 'image' | 'font' | 'pdf' | 'web' | 'capture'

export const KIND_FILTERS: Array<{ id: KindFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'image', label: 'Images' },
  { id: 'font', label: 'Fonts' },
  { id: 'pdf', label: 'PDFs' },
  { id: 'web', label: 'Links' },
  { id: 'capture', label: 'Captured sites' },
]

/** Derived assets belong to the ingest type that produced them. */
export function kindOf(kind: AssetKind): Exclude<KindFilter, 'all'> {
  if (kind === 'font' || kind === 'font_specimen') return 'font'
  if (kind === 'pdf' || kind === 'pdf_page') return 'pdf'
  if (kind === 'web') return 'web'
  if (kind === 'website_screenshot') return 'capture'
  return 'image'
}

export function assetKind(asset: Asset): Exclude<KindFilter, 'all'> {
  return kindOf(asset.kind)
}

export function countKinds(assets: Asset[]): Record<KindFilter, number> {
  const counts: Record<KindFilter, number> = {
    all: assets.length,
    image: 0,
    font: 0,
    pdf: 0,
    web: 0,
    capture: 0,
  }
  for (const asset of assets) counts[assetKind(asset)] += 1
  return counts
}

/** Stable FNV-1a value in [0, 1). A seed reshuffles without touching the library. */
export function shuffleRank(text: string, seed: number): number {
  const input = `${text}:${seed}`
  let total = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    total ^= input.charCodeAt(index)
    total = Math.imul(total, 16777619)
  }
  return ((total >>> 0) % 100000) / 100000
}

export function matchesText(asset: Asset, text: string): boolean {
  if (!text) return true
  const haystack = [
    asset.label,
    asset.originalLabel,
    asset.summary,
    asset.regionName,
    asset.kind,
    ...Object.values(asset.facets).flat(),
  ]
    .join(' ')
    .toLowerCase()
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word))
}
