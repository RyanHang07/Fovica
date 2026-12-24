/* Shared client model for Fovica.
   The sidecar is authoritative in production; these shapes are the wire format
   the React surface codes against. */

export type FacetName =
  | 'format'
  | 'composition'
  | 'type_class'
  | 'type_style'
  | 'hue'
  | 'color_treatment'
  | 'image_kind'
  | 'technique'
  | 'style'

export type AssetKind = 'image' | 'font' | 'pdf' | 'web' | 'pdf_page' | 'website_screenshot' | 'font_specimen'

export type FacetValues = Record<FacetName, string[]>

export interface SourceOrigin {
  name: string
  host: string
  collection: string
  uri?: string
  license?: string
  /** A gallery platform (`awwwards`) or `direct` for a hand-entered URL. */
  platform?: string | null
  listingUrl?: string
  listingTitle?: string
  credit?: string
  award?: string
  discoveredBy?: string
  discoveredAt?: string
}

/** robots.txt and terms evidence recorded with a URL capture. */
export interface CaptureRobots {
  allowed: boolean
  reason?: string
  rule?: string | null
  crawl_delay?: number | null
  checked_at?: string
  override_reason?: string | null
}

export interface CaptureMeta {
  tool?: string
  version?: string
  viewport?: { width: number; height: number }
  pages_captured?: number
  canonical_url?: string
  captured_at?: string
  robots?: CaptureRobots
  /** Why this capture was allowed at all. Mandatory on every URL capture. */
  terms_basis?: string
  rights?: string
  /** A page that looks broken is `suspect` until the reader approves it. */
  quality?: { state?: string; reason?: string | null; approved?: boolean }
}

/** A deterministic measurement from a local extractor. Never an agent claim. */
export interface AssetFact {
  name: string
  value: string
  unit?: string | null
  source?: string
  confidence?: number
  version?: number
}

export interface Asset {
  id: string
  index: number
  region: string
  regionName: string
  regionIndex: number
  /** The title to show: the reader's own once they changed it. */
  label: string
  /** The imported title, kept once the reader has changed it. */
  originalLabel?: string | null
  note?: string | null
  /** When the reader last confirmed this reference. */
  checkedAt?: string | null
  kind: AssetKind
  facets: FacetValues
  summary: string
  sources: SourceOrigin[]
  sourceCount: number
  seed: number
  /** Local preview. Production resolves this to a sidecar file URL. */
  thumbnail: string
  /** The full-size picture, for looking closely. */
  picture?: string
  width?: number
  height?: number
  status?: 'new' | 'enriched' | 'review' | 'failed'
  confidence?: number
  /** Content hash of the imported file or URL. One hash = one document. */
  documentSha?: string
  parentId?: string
  pageIndex?: number
  pageCount?: number
  /** `open-licence` for the seeded corpus, `third-party-site` for captures. */
  rights?: 'open-licence' | 'third-party-site'
  /** Capture identity: the URL alone dedupes, this hashes the capture too. */
  versionHash?: string
  supersedes?: string | null
  supersededBy?: string | null
  retiredAt?: string | null
  capture?: CaptureMeta | null
  /** Measured facts (font family, palette, dHash, page text…). */
  facts?: AssetFact[]
}

export type AssetStatus = NonNullable<Asset['status']>

/** One recorded agent run for an asset, as the sidecar stored it. */
export interface AnalysisRun {
  analyzer: string
  promptVersion: string
  model: string | null
  agent: string | null
  latencyMs: number | null
  abstained: boolean
  createdAt: string
}

/** A tag the agent proposed in that run, with its own confidence and evidence. */
export interface AnalysisHypothesis {
  facet: FacetName
  value: string
  confidence: number
  evidence: string
  status: 'pending' | 'accepted' | 'rejected' | 'conflicted'
}

export interface AssetAnalysis {
  /** Null when the asset has never been analyzed. */
  run: AnalysisRun | null
  hypotheses: AnalysisHypothesis[]
}

export interface LayoutRow {
  assetId: string
  x: number
  y: number
  /** Deterministic depth in [-1, 1]. Positive is nearer the camera. */
  z?: number
  revision: number
  layoutVersion?: number
}

export interface AssetSummary extends Pick<Asset,
  'id' | 'index' | 'region' | 'regionName' | 'regionIndex' |
  'label' | 'kind' | 'facets' | 'thumbnail' | 'width' | 'height' |
  'status' | 'confidence'> {}

export interface Trait {
  facet: FacetName
  value: string
  label: string
  weight: number
}

export interface Edge {
  id: string
  source: string
  target: string
  /** Grouping fallback edges join assets by shared traits only. They are not
   *  likeness claims and say so when explained. */
  kind: 'likeness' | 'trait' | 'group'
  /** Combined likeness and rarity score, 0..1. */
  a: number
  traits?: Trait[]
}

export type ClusterGrade =
  | 'strong'
  | 'emerging'
  | 'thin'
  | 'thin-conjunction'
  | 'nothing'

export interface FacetSlot {
  facet: FacetName
  value: string
  label: string
}

export interface FacetChip extends FacetSlot {
  count: number
  df: number
}

export interface EvidenceItem {
  assetId: string
  reason: string
  crop?: { x: number; y: number; w: number; h: number }
  /** CLIP text-image similarity when embeddings answered the query. */
  similarity?: number
}

/** How the sidecar answered: lexical always, embeddings when warm. */
export interface ClusterMeta {
  embedding?: 'idle' | 'loading' | 'ready' | 'failed' | 'off' | string
  avg_similarity?: number
  max_similarity?: number
}

export interface Alternative {
  id: string
  name: string
  score: number
  count: number
  reason: string
}

export interface NearMiss {
  assetId: string
  label: string
  reason: string
  actual: string
}

export interface ClusterStats {
  references: number
  origins: number
  sources: number
  /** A conjunction has no full references; this counts the assets that carry
   *  at least one anchor and are lit as partial matches. */
  partial?: number
  /** A `nothing` answer counts no references; this counts the nearest rows it
   *  still lights. */
  nearest?: number
}

export interface ClusterResult {
  query: string
  anchor: string
  title: string
  definition: string
  grade: ClusterGrade
  score: number
  confidence: string
  components: FacetSlot[]
  evidence: EvidenceItem[]
  /** Every row the result lights. `stats.references` (or `partial`/`nearest`)
   *  counts exactly this set, so the map and the answer can never disagree. */
  memberIds?: string[]
  /** The group this answer belongs to: its name and its full size, not just
   *  the matched count. The heading names the group; the count is the group. */
  winner?: { id: string; name: string; count: number } | null
  runnerUp: Alternative | null
  alternatives: Alternative[]
  nearMisses: NearMiss[]
  stats: ClusterStats
  winnerRegion: string | null
  facetChips: FacetChip[]
  nearestValues?: FacetChip[]
  meta?: ClusterMeta
}

export interface FacetValueDef {
  value: string
  label: string
  count?: number
}

export interface FacetDef {
  name: FacetName
  label: string
  hue: string
  badge: string
  values: FacetValueDef[]
}

export interface RegionDef {
  id: string
  name: string
  count: number
}

export type ReviewCategory = 'uncertain' | 'conflict' | 'not_merged' | 'failed'

export interface ReviewItem {
  id: string
  category: ReviewCategory
  assetId: string
  label: string
  thumbnail: string
  facet: FacetName | ''
  value: string
  valueLabel: string
  confidence: number
  evidence: string
  state: 'pending' | 'failed'
  /** Tags that make way if this one is added to a full facet. */
  replaces: string[]
  factName?: string
  factValue?: string
  factValueLabel?: string
  jobId?: string
  attempts?: number
  error?: string
  createdAt?: string
}

export interface ReviewCounts {
  uncertain: number
  conflict: number
  not_merged: number
  failed: number
  total: number
}

export interface ReviewQueueResponse {
  items: ReviewItem[]
  counts: ReviewCounts
  /** Changes the sidecar refused, with its reason. Only mutations carry these. */
  errors?: ReviewChangeError[]
  /** Rows to hand back to `restoreReview` to undo this change exactly. */
  undo?: unknown[]
  /** Every tag the touched references have now. */
  facets?: Record<string, FacetValues>
}

export interface ReviewChangeError {
  assetId: string
  facet?: string
  error: string
}

export type CaptureStatus =
  | 'queued'
  | 'analyzing'
  | 'ready'
  | 'needs-review'
  | 'failed'

export interface CaptureItem {
  id: string
  name: string
  kind: AssetKind
  thumbnail?: string
  status: CaptureStatus
  sourceUrl?: string
  /** A local file path, kept so a failed import can be retried. */
  sourcePath?: string
  addedAt: string
  error?: string
}

export type MotionPreference = 'system' | 'reduce' | 'full'

export interface AppSettings {
  provider: string
  model: string
  budget: number
  spent: number
  localOnly: boolean
  analysisDepth: 'facts' | 'standard' | 'deep'
  darkMode: boolean
  highContrast: boolean
  /** The reader's own motion choice. 'system' follows the OS setting. */
  motion: MotionPreference
  /** Resolved from `motion` and the OS setting. Never stored. */
  reducedMotion: boolean
  /** Multiplier on the base-field edge alpha. 1 is the designed value;
      higher values make the unlit web easier to read over thumbnails. */
  edgeBrightness: number
  /** Soft drifting light behind the map. */
  ambient: boolean
  /** The small live map in the corner while a page fills the window. */
  cornerMap: boolean
}

/** Read-only view of the enrichment loop. The sidecar owns every number. */
export interface EnrichmentLease {
  jobId: string
  assetId: string
  label: string
  attempts: number
  expiresInSeconds: number
}

export interface EnrichmentBatch {
  id: string
  kind: string
  status: string
  createdAt: string
  size: number
  runs: number
}

export interface EnrichmentStatus {
  total: number
  pending: number
  leased: number
  done: number
  abstained: number
  completed: number
  failed: number
  enrichedAssets: number
  runs: number
  lastRunAt: string | null
  lastError: string | null
  leaseSeconds: number
  lastBatch: EnrichmentBatch | null
  leases: EnrichmentLease[]
}
