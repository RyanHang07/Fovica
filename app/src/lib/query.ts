import type {
  Asset,
  ClusterGrade,
  ClusterResult,
  FacetChip,
  FacetName,
  FacetSlot,
  NearMiss,
  Alternative,
  RegionDef,
} from '../types'
import { FACET_DEFS, MOCK_ASSETS, valueLabel } from '../data/mock'

const FACET_NAMES = FACET_DEFS.map((facet) => facet.name)
const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'around', 'as', 'at', 'be', 'by', 'for', 'from',
  'has', 'have', 'in', 'into', 'is', 'it', 'of', 'on', 'or', 'that', 'the',
  'their', 'them', 'this', 'to', 'with', 'without', 'no', 'not', 'very',
  'more', 'most', 'show', 'showing', 'look', 'like', 'find', 'me', 'some',
])

const ALIASES: Array<{ phrase: string; facet: FacetName; value: string }> = [
  { phrase: 'wide', facet: 'type_style', value: 'extended' },
  { phrase: 'font', facet: 'format', value: 'type_specimen' },
  { phrase: 'typeface', facet: 'format', value: 'type_specimen' },
  { phrase: 'web', facet: 'format', value: 'website' },
  { phrase: 'webpage', facet: 'format', value: 'website' },
  { phrase: 'hero', facet: 'format', value: 'website' },
  { phrase: 'heroes', facet: 'format', value: 'website' },
  { phrase: 'editorial', facet: 'format', value: 'editorial_page' },
  { phrase: 'magazine', facet: 'format', value: 'magazine_cover' },
  { phrase: 'cover', facet: 'format', value: 'book_cover' },
  { phrase: 'dither', facet: 'technique', value: 'dithering' },
  { phrase: 'riso', facet: 'technique', value: 'risograph' },
  { phrase: 'screenprint', facet: 'technique', value: 'screen_print' },
  { phrase: 'screen print', facet: 'technique', value: 'screen_print' },
  { phrase: 'serif', facet: 'type_class', value: 'serif_old_style' },
  { phrase: 'sans', facet: 'type_class', value: 'sans_grotesque' },
  { phrase: 'mono', facet: 'type_class', value: 'monospace' },
  { phrase: 'blackletter', facet: 'type_class', value: 'blackletter' },
  { phrase: 'rust', facet: 'hue', value: 'red' },
  { phrase: 'terracotta', facet: 'hue', value: 'orange' },
  { phrase: 'cream', facet: 'hue', value: 'neutral' },
]

const REGION_HINTS: Array<[string, string]> = [
  ['dithering', 'dither'],
  ['dither', 'dither'],
  ['halftone', 'halftone'],
  ['wide', 'wide'],
  ['website', 'heroes'],
  ['web', 'heroes'],
  ['hero', 'heroes'],
  ['didone', 'didone'],
  ['editorial', 'didone'],
  ['red', 'rust'],
  ['rust', 'rust'],
  ['book', 'books'],
  ['slab', 'slab'],
  ['packaging', 'slab'],
  ['photocopy', 'copy'],
  ['soft', 'soft'],
]

const NORMALISE_MAP: Record<string, string> = {
  colour: 'color',
  colours: 'color',
  gray: 'grey',
  typography: 'type',
}

function normalise(query: string): string {
  return query
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .map((word) => NORMALISE_MAP[word] ?? word)
    .filter(Boolean)
    .join(' ')
}

function words(query: string): string[] {
  return query.split(' ').filter((word) => word.length > 1 && !STOPWORDS.has(word))
}

function phraseInQuery(query: string, phrase: string): boolean {
  if (!phrase) return false
  return ` ${query} `.includes(` ${phrase} `)
}

export function parseQuery(query: string): { normalised: string; slots: FacetSlot[]; unknown: string[] } {
  const normalised = normalise(query)
  const found: FacetSlot[] = []
  const claimedFacets = new Set<FacetName>()
  const claim = (facet: FacetName, value: string) => {
    if (claimedFacets.has(facet)) return
    claimedFacets.add(facet)
    found.push({ facet, value, label: valueLabel(facet, value) })
  }

  // Longest aliases first so "screen print" wins over "print".
  ALIASES.slice()
    .sort((a, b) => b.phrase.length - a.phrase.length)
    .forEach((alias) => {
      if (phraseInQuery(normalised, alias.phrase)) claim(alias.facet, alias.value)
    })

  FACET_DEFS.forEach((facet) => {
    facet.values
      // Every website is a hero, so the alias for it means websites.
      .filter((value) => facet.name !== 'composition' || value.value !== 'hero')
      .sort((a, b) => b.label.length - a.label.length)
      .forEach((value) => {
        const forms = new Set([
          normalise(value.label),
          normalise(value.value.replace(/_/g, ' ')),
        ])
        for (const form of forms) {
          if (phraseInQuery(normalised, form)) {
            claim(facet.name, value.value)
            break
          }
        }
      })
  })

  const matchedWords = new Set<string>()
  found.forEach((slot) => {
    normalise(slot.label).split(' ').forEach((word) => matchedWords.add(word))
    normalise(slot.value.replace(/_/g, ' ')).split(' ').forEach((word) => matchedWords.add(word))
  })
  ALIASES.forEach((alias) => alias.phrase.split(' ').forEach((word) => matchedWords.add(word)))

  const unknown = words(normalised).filter((word) => !matchedWords.has(word))
  return { normalised, slots: found, unknown }
}

function slotMatches(asset: Asset, slot: FacetSlot): boolean {
  return asset.facets[slot.facet].includes(slot.value)
}

function slotMatchCount(asset: Asset, slots: FacetSlot[]): number {
  return slots.reduce((total, slot) => total + (slotMatches(asset, slot) ? 1 : 0), 0)
}

function summaryHits(asset: Asset, terms: string[]): number {
  if (!terms.length) return 0
  const haystack = `${asset.label} ${asset.originalLabel ?? ''} ${asset.regionName} ${asset.summary} ${FACET_NAMES.map((facet) =>
    asset.facets[facet].map((value) => valueLabel(facet, value)).join(' '),
  ).join(' ')}`.toLowerCase()
  return terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0)
}

function originKey(asset: Asset): string {
  const source = asset.sources[0]
  if (!source) return 'unknown/unknown'
  let host = source.host?.trim() ?? ''
  let collection = source.collection?.trim() ?? ''
  if (source.uri) {
    try {
      const url = new URL(source.uri)
      if (!host || host === 'local') host = url.hostname
      const parts = url.pathname.split('/').filter(Boolean)
      if (parts.length >= 2 && parts[0] === 'details') collection = parts[1]
    } catch {
      // A local path has no host; keep the stored identity.
    }
  }
  return `${host || 'unknown'}/${collection || 'unknown'}`
}

function uniqueOrigins(assets: Asset[]): string[] {
  return Array.from(new Set(assets.map(originKey)))
}

function uniqueSources(assets: Asset[]): string[] {
  const keys = new Set<string>()
  assets.forEach((asset) => {
    asset.sources.forEach((source) => keys.add(`${source.host}/${source.collection}`))
  })
  return Array.from(keys)
}

function uniqueById(assets: Asset[]): Asset[] {
  return Array.from(new Map(assets.map((asset) => [asset.id, asset])).values())
}

function labelList(slots: FacetSlot[]): string {
  if (!slots.length) return 'the query'
  return slots.map((slot) => slot.label.toLowerCase()).join(' and ')
}

function definitionFor(slots: FacetSlot[]): string {
  if (!slots.length) return 'References nearest to this question, with their receipts.'
  if (slots.length === 1) return `References where ${slots[0].label.toLowerCase()} is the organising idea.`
  return `References that carry ${labelList(slots)} together.`
}

function gradeFor(references: number, origins: number, conjunction: boolean): ClusterGrade {
  if (conjunction) return 'thin-conjunction'
  if (references >= 3 && origins >= 3) return 'strong'
  if (references >= 3 && origins >= 2) return 'emerging'
  return 'thin'
}

function scoreFor(grade: ClusterGrade, references: number, origins: number): number {
  const base = grade === 'strong' ? 0.78 : grade === 'emerging' ? 0.65 : grade === 'thin' ? 0.47 : grade === 'thin-conjunction' ? 0.4 : 0
  return Math.min(0.94, base + Math.min(references, 12) * 0.01 + Math.min(origins, 6) * 0.008)
}

function confidenceFor(
  grade: ClusterGrade,
  references: number,
  origins: number,
  slots: FacetSlot[],
  unknown: string[],
): string {
  const noun = references === 1 ? 'reference' : 'references'
  if (grade === 'strong') {
    return `${references} ${noun} from ${origins} independent origins agree on ${labelList(slots)}.`
  }
  if (grade === 'emerging') {
    return `${references} ${noun} from ${origins} origins line up, but the pattern needs another source.`
  }
  if (grade === 'thin-conjunction') {
    return `${slots.length === 2 ? slots[0].label : 'The first anchor'} and ${slots[1]?.label.toLowerCase() ?? 'the second anchor'} exist separately, but no single reference shows both.`
  }
  if (grade === 'thin') {
    return `${references} ${noun} ${references === 1 ? 'is' : 'are'} close enough to point at, but the group is not yet consistent.`
  }
  const slotText = slots.map((slot) => slot.label.toLowerCase()).join(' and ')
  const unknownText = unknown.join(' ')
  const missing = slotText && unknownText ? `${slotText} with ${unknownText}` : slotText || unknownText || 'this combination'
  return `No reference combines ${missing}. The nearest values are below.`
}

function facetChipsFor(
  cluster: Asset[],
  slots: FacetSlot[],
  dictionary: Map<string, number>,
): FacetChip[] {
  const counts = new Map<string, number>()
  cluster.forEach((asset) => {
    FACET_NAMES.forEach((facet) => {
      asset.facets[facet].forEach((value) => {
        const key = `${facet}:${value}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
      })
    })
  })
  const chips: FacetChip[] = Array.from(counts.entries()).map(([key, count]) => {
    const [facet, value] = key.split(':') as [FacetName, string]
    return {
      facet,
      value,
      label: valueLabel(facet, value),
      count,
      df: dictionary.get(key) ?? 1,
    }
  })
  slots.forEach((slot) => {
    if (chips.some((chip) => chip.facet === slot.facet && chip.value === slot.value)) return
    chips.unshift({
      ...slot,
      count: cluster.filter((asset) => slotMatches(asset, slot)).length,
      df: dictionary.get(`${slot.facet}:${slot.value}`) ?? 1,
    })
  })
  return chips
    .sort((a, b) => a.df - b.df || b.count - a.count)
    .filter((chip, index, array) => array.findIndex((other) => other.facet === chip.facet && other.value === chip.value) === index)
    .slice(0, 6)
}

function valueDf(assets: Asset[]): Map<string, number> {
  const df = new Map<string, number>()
  assets.forEach((asset) => {
    FACET_NAMES.forEach((facet) => {
      asset.facets[facet].forEach((value) => {
        const key = `${facet}:${value}`
        df.set(key, (df.get(key) ?? 0) + 1)
      })
    })
  })
  return df
}

/** The live library is the only region source; the fixture derives the same
 *  groups from its own assets so there is no second, stale region list. */
function regionsFromAssets(assets: Asset[]): RegionDef[] {
  const byRegion = new Map<string, RegionDef>()
  assets.forEach((asset) => {
    const current = byRegion.get(asset.region)
    if (current) current.count += 1
    else byRegion.set(asset.region, { id: asset.region, name: asset.regionName, count: 1 })
  })
  return Array.from(byRegion.values()).sort((a, b) => b.count - a.count)
}

function regionAffinity(
  regionId: string,
  candidates: Asset[],
  allAssets: Asset[],
  regions: RegionDef[],
): Alternative {
  const region = regions.find((item) => item.id === regionId)
  const regionAssets = allAssets.filter((asset) => asset.region === regionId)
  const count = candidates.filter((asset) => asset.region === regionId).length
  return {
    id: regionId,
    name: region?.name ?? 'Nearest group',
    count: regionAssets.length,
    score: regionAssets.length ? count / regionAssets.length : 0,
    reason: count
      ? `Shares the visual temperature, but only ${count} of its ${regionAssets.length} references answer the full question.`
      : `Close in the field, but none of its ${regionAssets.length} references carry the anchors.`,
  }
}

function regionInfo(
  regionId: string | null | undefined,
  allAssets: Asset[],
  regions: RegionDef[],
): { id: string; name: string; count: number } | null {
  if (!regionId) return null
  const region = regions.find((item) => item.id === regionId)
  if (!region) return null
  const size = allAssets.filter((asset) => asset.region === regionId).length
  return { id: regionId, name: region.name, count: size || region.count }
}

function makeNearMisses(
  clusterIds: Set<string>,
  slots: FacetSlot[],
  allAssets: Asset[],
  limit = 3,
): NearMiss[] {
  if (!slots.length) return []
  return allAssets
    .filter((asset) => !clusterIds.has(asset.id))
    .map((asset) => {
      const hits = slotMatchCount(asset, slots)
      if (hits !== 1 || slots.length < 2) return null
      const missing = slots.find((slot) => !slotMatches(asset, slot))
      if (!missing) return null
      const actual = asset.facets[missing.facet][0]
      return {
        assetId: asset.id,
        label: asset.label,
        actual: actual ? valueLabel(missing.facet, actual) : 'no value',
        reason: `Looks close, but is ${actual ? valueLabel(missing.facet, actual).toLowerCase() : 'unlabelled'}, not ${missing.label.toLowerCase()}.`,
      }
    })
    .filter((item): item is NearMiss => item !== null)
    .slice(0, limit)
}

export function buildClusterResult(
  query: string,
  assets: Asset[] = MOCK_ASSETS,
  regions?: RegionDef[],
): ClusterResult {
  const trimmed = query.trim()
  const regionDefs = regions && regions.length ? regions : regionsFromAssets(assets)
  const dictionary = valueDf(assets)
  const { slots, unknown } = parseQuery(trimmed)
  const normalised = normalise(trimmed)
  const hintRegion = REGION_HINTS.find(([phrase]) => phraseInQuery(normalised, phrase))?.[1]
  const allSlotMatches = assets.filter((asset) => slots.length > 0 && slots.every((slot) => slotMatches(asset, slot)))
  const anySlotMatches = assets.filter((asset) => slotMatchCount(asset, slots) > 0)
  const textMatches = unknown.length
    ? assets
        .map((asset) => ({ asset, hits: summaryHits(asset, unknown) }))
        .filter((item) => item.hits > 0)
        .sort((a, b) => b.hits - a.hits)
        .map((item) => item.asset)
    : []

  const pool = slots.length ? (allSlotMatches.length ? allSlotMatches : anySlotMatches) : textMatches
  const forcedNothing = unknown.length >= 2 && slots.length <= 1
  const nothing = !trimmed || forcedNothing || (slots.length === 0 && textMatches.length === 0) || (slots.length > 0 && anySlotMatches.length === 0)

  if (nothing) {
    const nearest = slots.length
      ? assets
          .map((asset) => ({ asset, score: slotMatchCount(asset, slots) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, 3)
          .map((item) => item.asset)
      : assets.slice(0, 3)
    const nearestValues: FacetChip[] = slots.map((slot) => ({
      ...slot,
      count: assets.filter((asset) => slotMatches(asset, slot)).length,
      df: dictionary.get(`${slot.facet}:${slot.value}`) ?? 1,
    }))
    ;['composition:diagonal', 'color_treatment:pastel', 'technique:vector_flat', 'style:y2k'].forEach((key) => {
      if (nearestValues.length >= 4) return
      const [facet, value] = key.split(':') as [FacetName, string]
      if (nearestValues.some((item) => item.facet === facet && item.value === value)) return
      nearestValues.push({
        facet,
        value,
        label: valueLabel(facet, value),
        count: assets.filter((asset) => asset.facets[facet].includes(value)).length,
        df: dictionary.get(key) ?? 1,
      })
    })
    const winner = nearest[0]
    const runnerId = regionDefs.find((region) => region.id !== winner?.region)?.id ?? regionDefs[0]?.id
    const runnerCandidate = runnerId ? regionAffinity(runnerId, [], assets, regionDefs) : null
    // A zero-score runner-up is not a comparison, it is a zero.
    const runnerUp = runnerCandidate && runnerCandidate.score > 0 ? runnerCandidate : null
    return {
      query: trimmed || 'the field',
      anchor: slots.length ? slots.map((slot) => slot.label).join(' × ') : unknown.join(' '),
      title: trimmed || 'the field',
      definition: slots.length ? definitionFor(slots) : 'References nearest to this question, with their receipts.',
      grade: 'nothing',
      score: 0,
      confidence: confidenceFor('nothing', 0, 0, slots, unknown),
      components: slots,
      evidence: nearest.map((asset) => ({
        assetId: asset.id,
        reason: 'Nearest reference. Inspect it, but do not treat it as a match.',
      })),
      // Nothing clears the bar, but the nearest references are still lit so
      // the card's "nearest 3" and the map's highlight name the same rows.
      memberIds: nearest.map((asset) => asset.id),
      winner: regionInfo(winner?.region, assets, regionDefs),
      runnerUp,
      alternatives: runnerUp ? [runnerUp] : [],
      nearMisses: [],
      stats: { references: 0, origins: 0, sources: 0, nearest: nearest.length },
      winnerRegion: winner?.region ?? null,
      facetChips: [],
      nearestValues: nearestValues.slice(0, 4),
    }
  }

  if (!slots.length) {
    const winnerAsset = pool[0]
    const winnerRegion = winnerAsset?.region ?? regionDefs[0]?.id
    const cluster = uniqueById(pool.slice(0, 9))
    const references = cluster.length
    const origins = uniqueOrigins(cluster).length
    const grade: ClusterGrade =
      references >= 3 && origins >= 3 ? 'strong' : references >= 3 && origins >= 2 ? 'emerging' : 'thin'
    const winner = regionDefs.find((region) => region.id === winnerRegion) ?? regionDefs[0]
    const runnerCandidate = regionAffinity(
      regionDefs.find((region) => region.id !== winnerRegion)?.id ?? regionDefs[0]?.id ?? '',
      pool,
      assets,
      regionDefs,
    )
    const runnerUp = runnerCandidate.score > 0 ? runnerCandidate : null
    return {
      query: trimmed,
      anchor: unknown.join(' '),
      title: trimmed,
      definition: 'References whose summaries and traits answer the words in the query.',
      grade,
      score: scoreFor(grade, references, origins),
      confidence: confidenceFor(grade, references, origins, slots, unknown),
      components: [],
      evidence: cluster.slice(0, 6).map((asset) => ({
        assetId: asset.id,
        reason: `Mentions ${unknown.filter((term) => summaryHits(asset, [term]) > 0).join(' and ') || 'the query'} in its own record.`,
      })),
      memberIds: cluster.map((asset) => asset.id),
      winner: regionInfo(winnerRegion, assets, regionDefs),
      runnerUp,
      alternatives: runnerUp ? [runnerUp] : [],
      nearMisses: [],
      stats: { references, origins, sources: uniqueSources(cluster).length },
      winnerRegion: winner?.id ?? null,
      facetChips: facetChipsFor(cluster, [], dictionary),
    }
  }

  const regionCounts = regionDefs.map((region) => {
    const inRegion = anySlotMatches.filter((asset) => asset.region === region.id)
    const tight = inRegion.filter((asset) => slots.every((slot) => slotMatches(asset, slot)))
    return { region, any: inRegion, tight, count: tight.length || inRegion.length }
  }).sort((a, b) => {
    const hintA = hintRegion === a.region.id && a.any.length ? 1 : 0
    const hintB = hintRegion === b.region.id && b.any.length ? 1 : 0
    return hintB - hintA || b.tight.length - a.tight.length || b.any.length - a.any.length
  })

  const winner = regionCounts[0]
  // A conjunction is two anchors that no single reference carries together.
  const conjunction = slots.length > 1 && allSlotMatches.length === 0
  let cluster = allSlotMatches.length >= 2
    ? uniqueById(allSlotMatches)
    : uniqueById([...winner.tight, ...winner.any])
  if (cluster.length < 3) {
    const extras = anySlotMatches
      .filter((asset) => !cluster.some((item) => item.id === asset.id))
      .sort((a, b) => slotMatchCount(b, slots) - slotMatchCount(a, slots))
      .slice(0, 3 - cluster.length)
    cluster = uniqueById([...cluster, ...extras])
  }
  // For a conjunction the lit set is every asset carrying at least one anchor,
  // and `stats.partial` names that count. Every other grade lights exactly the
  // references that `stats.references` counts.
  const memberAssets = conjunction ? uniqueById(anySlotMatches) : cluster
  const memberIds = memberAssets.map((asset) => asset.id)
  const references = conjunction ? 0 : cluster.length
  const origins = conjunction ? 0 : uniqueOrigins(cluster).length
  const grade: ClusterGrade = conjunction
    ? 'thin-conjunction'
    : allSlotMatches.length < 3
      ? 'thin'
      : gradeFor(references, origins, false)
  const clusterIds = new Set(memberIds)

  const runnerRegion = regionCounts.find((item) => item.region.id !== winner.region.id) ?? regionCounts[1] ?? regionCounts[0]
  const runnerCandidate: Alternative = {
    id: runnerRegion.region.id,
    name: runnerRegion.region.name,
    count: runnerRegion.region.count,
    score: runnerRegion.any.length / Math.max(1, runnerRegion.region.count),
    reason: runnerRegion.any.length
      ? `Shares ${(runnerRegion.any[0]?.facets[slots[0].facet][0] && valueLabel(slots[0].facet, runnerRegion.any[0].facets[slots[0].facet][0])) || slots[0].label.toLowerCase()}, but only ${runnerRegion.any.length} of its ${runnerRegion.region.count} references carry ${labelList(slots)}.`
      : `Close in the field, but none of its ${runnerRegion.region.count} references carry ${labelList(slots)}.`,
  }
  // A runner-up with nothing in common is a zero, not a comparison.
  const runnerUp = runnerRegion.any.length ? runnerCandidate : null
  const third = regionCounts.find(
    (item) =>
      item.region.id !== winner.region.id &&
      item.region.id !== runnerCandidate.id &&
      item.any.length > 0,
  )
  const alternatives: Alternative[] = runnerUp ? [runnerUp] : []
  if (third) {
    alternatives.push({
      id: third.region.id,
      name: third.region.name,
      count: third.region.count,
      score: third.count / Math.max(1, third.region.count),
      reason: `A smaller group, with ${third.any.length} partial matches and no shared anchor.`,
    })
  }

  const evidenceAssets = conjunction
    ? uniqueById(slots.flatMap((slot) => assets.filter((asset) => slotMatches(asset, slot)).slice(0, 3)))
    : cluster.slice(0, 6)
  const evidence = evidenceAssets.map((asset) => {
    const hits = slotMatchCount(asset, slots)
    return {
      assetId: asset.id,
      reason: hits === slots.length
        ? `Carries ${slots.map((slot) => slot.label.toLowerCase()).join(' and ')}.`
        : hits === 0
          ? 'Nearest reference. It does not carry the anchors.'
          : `Carries ${slots.filter((slot) => slotMatches(asset, slot)).map((slot) => slot.label.toLowerCase()).join(' and ')} only.`,
    }
  })

  const winnerRegionDef = regionDefs.find((region) => region.id === winner.region.id) ?? regionDefs[0]
  return {
    query: trimmed,
    anchor: slots.map((slot) => slot.label).join(' × '),
    title: trimmed,
    definition: conjunction
      ? `Two anchors, ${slots.map((slot) => slot.label.toLowerCase()).join(' and ')}, with no single reference showing both.`
      : definitionFor(slots),
    grade,
    score: scoreFor(grade, references, origins),
    confidence: confidenceFor(grade, references, origins, slots, unknown),
    components: slots,
    evidence,
    memberIds,
    winner: winnerRegionDef ? regionInfo(winnerRegionDef.id, assets, regionDefs) : null,
    runnerUp,
    alternatives,
    nearMisses: makeNearMisses(clusterIds, slots, assets),
    stats: conjunction
      ? { references: 0, origins: 0, sources: 0, partial: memberIds.length }
      : { references, origins, sources: uniqueSources(cluster).length },
    winnerRegion: winnerRegionDef?.id ?? null,
    facetChips: facetChipsFor(memberAssets, slots, dictionary),
  }
}
