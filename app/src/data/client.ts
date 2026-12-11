import { apiFetch } from '../lib/api'
import { sidecarBase } from '../lib/platform'
import type { Asset, Edge, LayoutRow } from '../types'

/** The sidecar speaks snake_case; the renderer speaks the `Asset` type. */
type ApiAsset = Asset & {
  asset_index?: number
  region_name?: string
  region_index?: number
  source_count?: number
  document_sha?: string
  parent_id?: string
  page_index?: number
  page_count?: number
}

function normaliseAsset(raw: ApiAsset): Asset {
  const thumbnail = raw.thumbnail
  return {
    ...raw,
    index: raw.index ?? raw.asset_index ?? 0,
    regionName: raw.regionName ?? raw.region_name ?? raw.region,
    regionIndex: raw.regionIndex ?? raw.region_index ?? 0,
    sourceCount: raw.sourceCount ?? raw.source_count ?? raw.sources?.length ?? 0,
    sources: raw.sources ?? [],
    summary: raw.summary ?? '',
    seed: raw.seed ?? 0,
    documentSha: raw.documentSha ?? raw.document_sha,
    parentId: raw.parentId ?? raw.parent_id,
    pageIndex: raw.pageIndex ?? raw.page_index,
    pageCount: raw.pageCount ?? raw.page_count,
    facts: raw.facts ?? [],
    // The sidecar returns a path so the renderer can prefix the port Tauri
    // chose for this launch.
    thumbnail: thumbnail && thumbnail.startsWith('/') ? `${sidecarBase()}${thumbnail}` : thumbnail,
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
    `/api/v1/similar?q=${encodeURIComponent(q)}&limit=${limit}`,
  )
  return { items: payload.items.map(normaliseAsset), total: payload.total }
}
