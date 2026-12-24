import { apiFetch } from '../lib/api'
import { sidecarBase } from '../lib/platform'
import type {
  Asset,
  AssetAnalysis,
  Edge,
  EnrichmentStatus,
  FacetName,
  LayoutRow,
  ReviewCategory,
  ReviewItem,
  ReviewQueueResponse,
  SourceOrigin,
  CaptureMeta,
} from '../types'

/** The sidecar speaks snake_case; the renderer speaks the `Asset` type. */
type ApiSource = SourceOrigin & {
  listing_url?: string
  listing_title?: string
  discovered_by?: string
  discovered_at?: string
}

type ApiAsset = Asset & {
  asset_index?: number
  region_name?: string
  region_index?: number
  source_count?: number
  document_sha?: string
  parent_id?: string
  page_index?: number
  page_count?: number
  version_hash?: string
  superseded_by?: string | null
  retired_at?: string | null
  capture_meta?: string | null
  original_label?: string | null
  checked_at?: string | null
  sources?: ApiSource[]
}

function normaliseCapture(raw: ApiAsset): CaptureMeta | null {
  const value = raw.capture ?? raw.capture_meta
  if (!value) return null
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as CaptureMeta
      return parsed && typeof parsed === 'object' ? parsed : null
    } catch {
      return null
    }
  }
  return value
}

/** Every facet has a list, whatever an old or damaged row holds. */
function normaliseFacets(raw: Partial<Asset['facets']> | null | undefined): Asset['facets'] {
  const list = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  return {
    format: list(raw?.format),
    composition: list(raw?.composition),
    type_class: list(raw?.type_class),
    type_style: list(raw?.type_style),
    hue: list(raw?.hue),
    color_treatment: list(raw?.color_treatment),
    image_kind: list(raw?.image_kind),
    technique: list(raw?.technique),
    style: list(raw?.style),
  }
}

/** A capture that looks broken stays out of answers until it is approved. */
export function isSuspect(asset: Asset): boolean {
  const quality = asset.capture?.quality
  return quality?.state === 'suspect' && !quality.approved
}

function normaliseAsset(raw: ApiAsset): Asset {
  const local = raw.thumbnail?.startsWith('/')
  const thumbnail = local ? `${sidecarBase()}${raw.thumbnail}` : raw.thumbnail
  return {
    ...raw,
    label: raw.label || 'Untitled',
    originalLabel: raw.originalLabel ?? raw.original_label ?? null,
    checkedAt: raw.checkedAt ?? raw.checked_at ?? null,
    region: raw.region || 'ungrouped',
    facets: normaliseFacets(raw.facets),
    index: raw.index ?? raw.asset_index ?? 0,
    regionName: raw.regionName || raw.region_name || raw.region || 'Ungrouped',
    regionIndex: raw.regionIndex ?? raw.region_index ?? 0,
    sourceCount: raw.sourceCount ?? raw.source_count ?? raw.sources?.length ?? 0,
    sources: ((raw.sources ?? []) as ApiSource[]).map((source) => ({
      ...source,
      listingUrl: source.listingUrl ?? source.listing_url,
      listingTitle: source.listingTitle ?? source.listing_title,
      discoveredBy: source.discoveredBy ?? source.discovered_by,
      discoveredAt: source.discoveredAt ?? source.discovered_at,
    })),
    summary: raw.summary ?? '',
    seed: raw.seed ?? 0,
    documentSha: raw.documentSha ?? raw.document_sha,
    parentId: raw.parentId ?? raw.parent_id,
    pageIndex: raw.pageIndex ?? raw.page_index,
    pageCount: raw.pageCount ?? raw.page_count,
    rights: raw.rights ?? 'open-licence',
    versionHash: raw.versionHash ?? raw.version_hash,
    supersedes: raw.supersedes ?? null,
    supersededBy: raw.supersededBy ?? raw.superseded_by ?? null,
    retiredAt: raw.retiredAt ?? raw.retired_at ?? null,
    capture: normaliseCapture(raw),
    facts: raw.facts ?? [],
    // The sidecar returns a path so the renderer can prefix the port Tauri
    // chose for this launch.
    thumbnail,
    picture: local ? `${thumbnail}/full` : thumbnail,
  }
}

export interface IngestDuplicate {
  path: string
  sha256: string
  kind: Asset['kind']
  assetIds: string[]
}

export interface IngestFailure {
  path: string
  error: string
}

export interface IngestResponse {
  assets: Asset[]
  duplicates: IngestDuplicate[]
  failed: IngestFailure[]
}

interface RawIngestResponse {
  assets: ApiAsset[]
  duplicates: IngestDuplicate[]
  failed: IngestFailure[]
}

async function postIngest(endpoint: string, paths: string[]): Promise<RawIngestResponse> {
  return apiFetch<RawIngestResponse>(endpoint, {
    method: 'POST',
    body: JSON.stringify({ paths }),
  })
}

function mergeIngest(target: IngestResponse, raw: RawIngestResponse): void {
  target.assets.push(...(raw.assets ?? []).map(normaliseAsset))
  target.duplicates.push(...(raw.duplicates ?? []))
  target.failed.push(...(raw.failed ?? []))
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|tiff?|bmp)$/i
const FONT_EXT = /\.(ttf|otf|woff2?)$/i
const PDF_EXT = /\.pdf$/i
const URL_RE = /^https?:\/\//i

/**
 * Import any mix of paths and URLs. Each bucket posts separately so one bad
 * kind cannot fail the whole drop, and the sidecar's `duplicates`/`failed`
 * lists survive to the caller.
 */
export async function ingestPaths(paths: string[]): Promise<IngestResponse> {
  const result: IngestResponse = { assets: [], duplicates: [], failed: [] }
  const groups = {
    images: [] as string[],
    fonts: [] as string[],
    pdfs: [] as string[],
    urls: [] as string[],
  }

  for (const path of paths) {
    if (URL_RE.test(path)) groups.urls.push(path)
    else if (IMAGE_EXT.test(path)) groups.images.push(path)
    else if (FONT_EXT.test(path)) groups.fonts.push(path)
    else if (PDF_EXT.test(path)) groups.pdfs.push(path)
    else result.failed.push({ path, error: 'Unsupported file type' })
  }

  const run = async (endpoint: string, items: string[]) => {
    if (!items.length) return
    try {
      mergeIngest(result, await postIngest(endpoint, items))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      items.forEach((path) => result.failed.push({ path, error: message }))
    }
  }

  await run('/api/v1/ingest/images', groups.images)
  await run('/api/v1/ingest/fonts', groups.fonts)
  await run('/api/v1/ingest/pdfs', groups.pdfs)
  await run('/api/v1/ingest/urls', groups.urls)
  return result
}

export async function ingestUrls(urls: string[]): Promise<IngestResponse> {
  return ingestPaths(urls)
}

export async function fetchAssets(): Promise<{ items: Asset[]; total: number }> {
  const payload = await apiFetch<{ items: ApiAsset[]; total: number }>('/api/v1/assets')
  return { items: payload.items.map(normaliseAsset), total: payload.total }
}

export async function fetchAnalysis(assetId: string): Promise<AssetAnalysis> {
  return apiFetch<AssetAnalysis>(`/api/v1/assets/${encodeURIComponent(assetId)}/analysis`)
}

export async function fetchLayout(): Promise<{ rows: LayoutRow[]; layoutVersion: number }> {
  // Sidecar may not have /layout yet; fall back to empty.
  try {
    return await apiFetch('/api/v1/layout')
  } catch {
    return { rows: [], layoutVersion: 0 }
  }
}

export async function fetchEdges(): Promise<{ items: Edge[] }> {
  try {
    return await apiFetch('/api/v1/edges')
  } catch {
    return { items: [] }
  }
}

export async function fetchSimilar(q: string, limit = 20): Promise<{ items: Asset[]; total: number }> {
  const payload = await apiFetch<{ items: ApiAsset[]; total: number }>(
    `/api/v1/similar?q=${encodeURIComponent(q)}&limit=${limit}&approved_only=true`,
  )
  return { items: payload.items.map(normaliseAsset), total: payload.total }
}

interface ApiEnrichment {
  total: number
  pending: number
  leased: number
  done: number
  abstained: number
  completed: number
  failed: number
  enriched_assets: number
  runs: number
  last_run_at: string | null
  last_error: string | null
  lease_seconds: number
  last_batch: {
    id: string
    kind: string
    status: string
    created_at: string
    size: number
    runs: number
  } | null
  leases: Array<{
    job_id: string
    asset_id: string
    label: string
    attempts: number
    expires_in_seconds: number
  }>
}

export async function approveSuspect(assetId: string): Promise<void> {
  await apiFetch(`/api/v1/assets/${encodeURIComponent(assetId)}/approve-capture`, { method: 'POST' })
}

/** Copies the whole library to a new folder inside `directory`. */
export async function writeBackup(
  directory: string,
  settings: Record<string, unknown>,
): Promise<{ folder: string; assets: number; files: number; bytes: number }> {
  return apiFetch('/api/v1/backup', {
    method: 'POST',
    body: JSON.stringify({ directory, settings }),
  })
}

/** Local-only is enforced by the sidecar, so it is read from there. */
export async function fetchLocalOnly(): Promise<boolean> {
  return (await apiFetch<{ local_only: boolean }>('/api/v1/settings')).local_only
}

export async function saveLocalOnly(enabled: boolean): Promise<boolean> {
  const saved = await apiFetch<{ local_only: boolean }>('/api/v1/settings', {
    method: 'PUT',
    body: JSON.stringify({ local_only: enabled }),
  })
  return saved.local_only
}

export async function fetchEnrichmentStatus(): Promise<EnrichmentStatus> {
  const raw = await apiFetch<ApiEnrichment>('/api/v1/enrich/status')
  return {
    total: raw.total,
    pending: raw.pending,
    leased: raw.leased,
    done: raw.done,
    abstained: raw.abstained,
    completed: raw.completed,
    failed: raw.failed,
    enrichedAssets: raw.enriched_assets,
    runs: raw.runs,
    lastRunAt: raw.last_run_at,
    lastError: raw.last_error,
    leaseSeconds: raw.lease_seconds,
    lastBatch: raw.last_batch
      ? {
          id: raw.last_batch.id,
          kind: raw.last_batch.kind,
          status: raw.last_batch.status,
          createdAt: raw.last_batch.created_at,
          size: raw.last_batch.size,
          runs: raw.last_batch.runs,
        }
      : null,
    leases: (raw.leases ?? []).map((lease) => ({
      jobId: lease.job_id,
      assetId: lease.asset_id,
      label: lease.label,
      attempts: lease.attempts,
      expiresInSeconds: lease.expires_in_seconds,
    })),
  }
}

/** The sidecar derives the review queue from persisted rows; the client only
 *  maps snake_case and resolves thumbnail URLs against this launch's port. */
interface ApiReviewItem {
  id: string
  category: ReviewCategory
  asset_id: string
  label: string
  thumbnail: string
  facet: string
  value: string
  value_label: string
  confidence: number
  evidence: string
  state: string
  replaces?: string[]
  fact_name: string | null
  fact_value: string | null
  fact_value_label: string | null
  job_id: string | null
  attempts: number
  error: string | null
  created_at: string | null
}

interface ApiReviewQueue {
  items: ApiReviewItem[]
  counts: ReviewQueueResponse['counts']
}

/** Verdict, edit and retry answer with the queue nested beside what changed
    and what was refused. */
interface ApiReviewMutation {
  queue: ApiReviewQueue
  errors?: Array<{ asset_id?: string; facet?: string; error: string }>
  undo?: unknown[]
  facets?: Record<string, Partial<Asset['facets']>>
}

function normaliseReviewMutation(raw: ApiReviewMutation | ApiReviewQueue): ReviewQueueResponse {
  const queue = 'queue' in raw && raw.queue ? raw.queue : (raw as ApiReviewQueue)
  const mutation = raw as Partial<ApiReviewMutation>
  const errors = Array.isArray(mutation.errors) ? mutation.errors : []
  return {
    ...normaliseReviewQueue(queue),
    undo: mutation.undo ?? [],
    facets: Object.fromEntries(
      Object.entries(mutation.facets ?? {}).map(([id, facets]) => [id, normaliseFacets(facets)]),
    ),
    errors: errors.map((entry) => ({
      assetId: entry.asset_id ?? '',
      facet: entry.facet,
      error: entry.error,
    })),
  }
}

function normaliseReviewItem(raw: ApiReviewItem): ReviewItem {
  const thumbnail = raw.thumbnail
  return {
    id: raw.id,
    category: raw.category,
    assetId: raw.asset_id,
    label: raw.label,
    thumbnail:
      thumbnail && thumbnail.startsWith('/') ? `${sidecarBase()}${thumbnail}` : thumbnail,
    facet: (raw.facet as FacetName) || '',
    value: raw.value,
    valueLabel: raw.value_label,
    confidence: raw.confidence ?? 0,
    evidence: raw.evidence ?? '',
    state: raw.state as ReviewItem['state'],
    replaces: raw.replaces ?? [],
    factName: raw.fact_name ?? undefined,
    factValue: raw.fact_value ?? undefined,
    factValueLabel: raw.fact_value_label ?? undefined,
    jobId: raw.job_id ?? undefined,
    attempts: raw.attempts ?? 0,
    error: raw.error ?? undefined,
    createdAt: raw.created_at ?? undefined,
  }
}

function normaliseReviewQueue(raw: ApiReviewQueue): ReviewQueueResponse {
  return {
    items: (raw.items ?? []).map(normaliseReviewItem),
    counts: raw.counts,
  }
}

export async function fetchReviewQueue(): Promise<ReviewQueueResponse> {
  const raw = await apiFetch<ApiReviewQueue>('/api/v1/review/queue')
  return normaliseReviewQueue(raw)
}

export interface ReviewVerdictInput {
  assetId: string
  facet: FacetName
  value: string
  verdict: 'accepted' | 'rejected'
  overrideFact?: boolean
}

export async function submitReviewVerdict(
  claims: ReviewVerdictInput[],
): Promise<ReviewQueueResponse> {
  const raw = await apiFetch<ApiReviewMutation>('/api/v1/review/verdict', {
    method: 'POST',
    body: JSON.stringify({
      items: claims.map((claim) => ({
        asset_id: claim.assetId,
        facet: claim.facet,
        value: claim.value,
        verdict: claim.verdict,
        override_fact: claim.overrideFact ?? false,
      })),
    }),
  })
  return normaliseReviewMutation(raw)
}

export interface ReviewEditInput {
  assetId: string
  facet: FacetName
  fromValue?: string
  toValue?: string
}

export async function editReviewValue(
  changes: ReviewEditInput[],
): Promise<ReviewQueueResponse> {
  const raw = await apiFetch<ApiReviewMutation>('/api/v1/review/edit', {
    method: 'POST',
    body: JSON.stringify({
      items: changes.map((change) => ({
        asset_id: change.assetId,
        facet: change.facet,
        from_value: change.fromValue ?? null,
        to_value: change.toValue ?? null,
      })),
    }),
  })
  return normaliseReviewMutation(raw)
}

/** Undo: puts back the rows an earlier verdict or edit answered with. */
export async function restoreReview(undo: unknown[]): Promise<ReviewQueueResponse> {
  const raw = await apiFetch<ApiReviewMutation>('/api/v1/review/restore', {
    method: 'POST',
    body: JSON.stringify({ items: undo }),
  })
  return normaliseReviewMutation(raw)
}

export interface AssetDetails {
  /** An empty title brings the imported one back. */
  label?: string
  note?: string
  checked?: boolean
}

export async function saveAssetDetails(assetId: string, details: AssetDetails): Promise<Asset> {
  return normaliseAsset(
    await apiFetch<ApiAsset>(`/api/v1/assets/${encodeURIComponent(assetId)}`, {
      method: 'PATCH',
      body: JSON.stringify(details),
    }),
  )
}

/** Takes references out of the library, or brings them back. */
export async function setDeleted(ids: string[], deleted: boolean): Promise<void> {
  await apiFetch('/api/v1/assets/delete', {
    method: 'POST',
    body: JSON.stringify({ ids, deleted }),
  })
}

export async function retryReviewJobs(
  jobIds: string[],
): Promise<ReviewQueueResponse> {
  const raw = await apiFetch<ApiReviewMutation>('/api/v1/review/retry', {
    method: 'POST',
    body: JSON.stringify({ job_ids: jobIds }),
  })
  return normaliseReviewMutation(raw)
}
