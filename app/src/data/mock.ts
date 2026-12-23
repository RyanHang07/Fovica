import type {
  Asset,
  Edge,
  FacetDef,
  FacetName,
  LayoutRow,
  RegionDef,
  ReviewItem,
  Trait,
} from '../types'
import { FACET_LIMITS } from './limits'
import { makeThumbnail, FACET_HUES } from '../lib/thumbnails'
import { removeOverlaps } from '../lib/overlap'
import {
  FACETS as RAW_FACETS,
  FACET_ORDER as RAW_FACET_ORDER,
  REGION_DEFS as RAW_REGIONS,
  SEED,
  assets as RAW_ASSETS,
  facetLabel,
  mulberry32,
} from './synthetic-data.js'

type RawFacetDictionary = Record<FacetName, { label: string; values: Record<string, string> }>
type RawRegion = {
  id: string
  name: string
  seed: { x: number; y: number }
  radius: number
  blurb: string
}

const FACET_BADGES: Record<FacetName, string> = {
  format: 'FM',
  composition: 'CP',
  type_class: 'TC',
  type_style: 'TS',
  hue: 'HU',
  color_treatment: 'CT',
  image_kind: 'IK',
  technique: 'TQ',
  style: 'ST',
}

const dictionary = RAW_FACETS as RawFacetDictionary
const regions = RAW_REGIONS as RawRegion[]
const FACET_ORDER = RAW_FACET_ORDER as FacetName[]

export const MOCK_ASSETS: Asset[] = (RAW_ASSETS as Array<Omit<Asset, 'thumbnail'>>).map((asset) => ({
  ...asset,
  thumbnail: makeThumbnail(asset),
  status: 'enriched',
  confidence: 0.62 + ((asset.seed >>> 0) % 33) / 100,
}))

export const MOCK_REGIONS: RegionDef[] = regions.map((region) => ({
  id: region.id,
  name: region.name,
  count: MOCK_ASSETS.filter((asset) => asset.region === region.id).length,
}))

export const FACET_DEFS: FacetDef[] = FACET_ORDER.map((name) => {
  const facet = dictionary[name]
  const values = Object.entries(facet.values as Record<string, string>).map(([value, label]) => ({
    value,
    label,
    count: MOCK_ASSETS.filter((asset) => asset.facets[name].includes(value)).length,
  }))
  return {
    name,
    label: facet.label,
    hue: FACET_HUES[name],
    badge: FACET_BADGES[name],
    values,
  }
})

const FACET_LOOKUP = new Map(
  FACET_DEFS.flatMap((facet) =>
    facet.values.map((value) => [`${facet.name}:${value.value}`, value.label] as const),
  ),
)

export function valueLabel(facet: FacetName, value: string): string {
  return FACET_LOOKUP.get(`${facet}:${value}`) ?? facetLabel(facet, value)
}

/* Deterministic home positions are computed after MOCK_EDGES so degree is available. */

const VALUE_DF = (() => {
  const df = new Map<string, number>()
  MOCK_ASSETS.forEach((asset) => {
    FACET_ORDER.forEach((facet) => {
      asset.facets[facet].forEach((value) => {
        const key = `${facet}:${value}`
        df.set(key, (df.get(key) ?? 0) + 1)
      })
    })
  })
  return df
})()

function sharedTraitList(a: Asset, b: Asset): Trait[] {
  const traits: Trait[] = []
  FACET_ORDER.forEach((facet) => {
    const bValues = new Set(b.facets[facet])
    a.facets[facet].forEach((value) => {
      if (!bValues.has(value)) return
      const df = VALUE_DF.get(`${facet}:${value}`) ?? 1
      traits.push({
        facet,
        value,
        label: valueLabel(facet, value),
        weight: 1 / Math.log2(df + 1.5),
      })
    })
  })
  return traits.sort((x, y) => y.weight - x.weight)
}

function facetJaccard(a: Asset, b: Asset): number {
  let shared = 0
  let union = 0
  FACET_ORDER.forEach((facet) => {
    const av = new Set(a.facets[facet])
    const bv = new Set(b.facets[facet])
    av.forEach((value) => {
      union += 1
      if (bv.has(value)) shared += 1
    })
    bv.forEach((value) => {
      if (!av.has(value)) union += 1
    })
  })
  return union ? shared / union : 0
}

export const MOCK_EDGES: Edge[] = (() => {
  const byRegion = new Map<string, Asset[]>()
  MOCK_ASSETS.forEach((asset) => {
    const list = byRegion.get(asset.region) ?? []
    list.push(asset)
    byRegion.set(asset.region, list)
  })

  const chosen = new Map<string, Edge>()
  const add = (a: Asset, b: Asset) => {
    if (a.id === b.id) return
    const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
    if (chosen.has(key)) return
    const traits = sharedTraitList(a, b)
    const jaccard = facetJaccard(a, b)
    const rare = Math.min(1, traits.filter((trait) => (VALUE_DF.get(`${trait.facet}:${trait.value}`) ?? 99) <= 3).length / 3)
    const score = Math.min(0.96, 0.44 + jaccard * 0.4 + rare * 0.16)
    const kind: Edge['kind'] = rare > 0.32 && jaccard < 0.55 ? 'trait' : 'likeness'
    chosen.set(key, {
      id: `edge-${chosen.size}`,
      source: a.id,
      target: b.id,
      kind,
      a: score,
      traits: traits.slice(0, 2),
    })
  }

  byRegion.forEach((assets) => {
    assets.forEach((asset) => {
      const neighbours = assets
        .filter((other) => other.id !== asset.id)
        .map((other) => {
          const shared = sharedTraitList(asset, other)
          return { other, score: facetJaccard(asset, other) + shared.length * 0.015 }
        })
        .sort((x, y) => y.score - x.score)
        .slice(0, 3)
      neighbours.forEach(({ other }) => add(asset, other))
    })
  })

  // A small number of cross-region bridges keep the field from becoming ten islands.
  for (const asset of MOCK_ASSETS) {
    let best: { other: Asset; score: number } | null = null
    for (const other of MOCK_ASSETS) {
      if (other.region === asset.region) continue
      const traits = sharedTraitList(asset, other)
      const rare = traits.filter((trait) => (VALUE_DF.get(`${trait.facet}:${trait.value}`) ?? 99) <= 4)
      if (!rare.length) continue
      const score = facetJaccard(asset, other) + rare.length * 0.05
      if (!best || score > best.score) best = { other, score }
    }
    if (best && best.score >= 0.38 && chosen.size < 360) add(asset, best.other)
  }

  return Array.from(chosen.values()).sort((x, y) => y.a - x.a).slice(0, 360)
})()

export const MOCK_LAYOUT: LayoutRow[] = (() => {
  // Degree from all edges.
  const degree = new Map<string, number>()
  MOCK_ASSETS.forEach((asset) => degree.set(asset.id, 0))
  MOCK_EDGES.forEach((edge) => {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1)
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1)
  })
  const maxDegree = Math.max(1, ...Array.from(degree.values()))

  // Region angular sectors.
  const regionOrder = MOCK_REGIONS.map((region) => region.id)
  const sector = (Math.PI * 2) / regionOrder.length
  const regionAngle = new Map(regionOrder.map((id, index) => [id, index * sector]))

  const rng = mulberry32(SEED ^ 0x1a2b3c)
  const innerRadius = 400
  const outerRadius = 2200

  // Group assets by region to spread them within their sector.
  const byRegion = new Map<string, Asset[]>()
  MOCK_ASSETS.forEach((asset) => {
    const list = byRegion.get(asset.region) ?? []
    list.push(asset)
    byRegion.set(asset.region, list)
  })

  const rawPositions = MOCK_ASSETS.map((asset) => {
    const sectorCenter = regionAngle.get(asset.region) ?? 0
    const regionAssets = byRegion.get(asset.region) ?? [asset]
    const localIndex = regionAssets.findIndex((item) => item.id === asset.id)
    const localCount = regionAssets.length
    const spread = sector * 0.85
    const angleOffset = (localCount > 1 ? (localIndex / (localCount - 1) - 0.5) * spread : 0)
    const angle = sectorCenter + angleOffset + (rng() - 0.5) * 0.18

    const d = degree.get(asset.id) ?? 0
    const normalized = d / maxDegree
    const radius = outerRadius - normalized * (outerRadius - innerRadius) + (rng() - 0.5) * 90

    return {
      assetId: asset.id,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      region: asset.region,
      degree: d,
      radius,
      angle: sectorCenter + angleOffset,
    }
  })

  // Overlap removal: measure node bounds and push apart
  const nodeBounds = rawPositions.map((p) => {
    // At default zoom (~0.5), nodes are thumbnails (~50px)
    const size = 50
    return { id: p.assetId, x: p.x, y: p.y, w: size, h: size, region: p.region }
  })

  const sectorCenterMap = new Map(regionOrder.map((id, i) => [id, i * sector]))
  const adjusted = removeOverlaps(nodeBounds, sectorCenterMap, sector * 0.42)

  return rawPositions.map((p) => {
    const pos = adjusted.get(p.assetId) ?? { x: p.x, y: p.y }
    return {
      assetId: p.assetId,
      x: pos.x,
      y: pos.y,
      revision: 3,
    }
  })
})()

export const MOCK_REVIEW_ITEMS: ReviewItem[] = (() => {
  const items: ReviewItem[] = []
  const claim = (
    id: string,
    category: ReviewItem['category'],
    asset: Asset,
    facet: FacetName,
    value: string,
    extra: Partial<ReviewItem>,
  ) => {
    const current = asset.facets[facet]
    items.push({
      id,
      category,
      assetId: asset.id,
      label: asset.label,
      thumbnail: asset.thumbnail,
      facet,
      value,
      valueLabel: valueLabel(facet, value),
      confidence: 0.5,
      evidence: '',
      state: 'pending',
      replaces: current.length >= FACET_LIMITS[facet] ? current.slice(-1) : [],
      ...extra,
    })
  }
  /** A tag the reference does not have, as the queue only holds those. */
  const missing = (asset: Asset, facet: FacetName) =>
    FACET_DEFS.find((entry) => entry.name === facet)?.values.find(
      (entry) =>
        !asset.facets[facet].includes(entry.value) && !['none', 'other'].includes(entry.value),
    )?.value ?? 'none'
  const uncertainFacets: FacetName[] = ['technique', 'composition', 'hue']
  MOCK_ASSETS.slice(0, 3).forEach((asset, index) => {
    const facet = uncertainFacets[index]
    claim(`review-uncertain-${index}`, 'uncertain', asset, facet, missing(asset, facet), {
      confidence: Math.round((0.32 + index * 0.06) * 100) / 100,
      evidence: 'Read from the fixture record; the agent was not sure.',
    })
  })
  MOCK_ASSETS.slice(3, 5).forEach((asset, index) => {
    claim(`review-conflict-${index}`, 'conflict', asset, 'type_style', index === 0 ? 'extended' : 'bold', {
      confidence: 0.88,
      evidence: 'Wide proportions across the line.',
      factName: 'width_class',
      factValue: '2',
      factValueLabel: valueLabel('type_style', 'condensed'),
    })
  })
  MOCK_ASSETS.slice(5, 7).forEach((asset, index) => {
    claim(`review-merged-${index}`, 'not_merged', asset, 'format', missing(asset, 'format'), {
      confidence: 0.81,
      evidence: 'Reads as a page, not a poster.',
    })
  })
  MOCK_ASSETS.slice(7, 9).forEach((asset, index) => {
    items.push({
      id: `review-failed-${index}`,
      category: 'failed',
      assetId: asset.id,
      label: asset.label,
      thumbnail: asset.thumbnail,
      facet: '',
      value: '',
      valueLabel: '',
      confidence: 0,
      evidence: '',
      state: 'failed',
      replaces: [],
      jobId: `job-fixture-${index}`,
      attempts: 3,
      error: 'unreadable: the fixture preview could not be decoded',
    })
  })
  return items
})()

export const MOCK_CAPTURES = [
  {
    id: 'capture-1',
    name: 'Wide grotesque specimen 04',
    kind: 'font' as const,
    thumbnail: MOCK_ASSETS[2].thumbnail,
    status: 'ready' as const,
    addedAt: '2 min ago',
  },
  {
    id: 'capture-2',
    name: 'html5up.net/editorial',
    kind: 'web' as const,
    thumbnail: MOCK_ASSETS[7].thumbnail,
    status: 'needs-review' as const,
    sourceUrl: 'https://html5up.net/uploads/demos/editorial/',
    addedAt: '14 min ago',
  },
  {
    id: 'capture-3',
    name: 'Harper’s Weekly, 1857, p. 12',
    kind: 'pdf' as const,
    thumbnail: MOCK_ASSETS[12].thumbnail,
    status: 'analyzing' as const,
    addedAt: '21 min ago',
  },
  {
    id: 'capture-4',
    name: 'scan_0441.tif',
    kind: 'image' as const,
    status: 'failed' as const,
    addedAt: '1 hr ago',
    error: 'Unsupported colour profile',
  },
]
