import { useState, type ReactNode } from 'react'
import type { Asset, Edge, EnrichmentStatus } from '../types'
import { KIND_FILTERS, type KindFilter } from './kind'
import { Mosaic } from './Mosaic'

export type NavPage =
  | 'search'
  | 'library'
  | 'clusters'
  | 'upload'
  | 'approve'
  | 'audit'
  | 'settings'

/** Navbar tabs. Settings is reached from the header menu, not a tab. */
export const NAV_TABS: Array<{ id: NavPage; label: string }> = [
  { id: 'search', label: 'Search' },
  { id: 'library', label: 'Library' },
  { id: 'clusters', label: 'Clusters' },
  { id: 'upload', label: 'Upload' },
  { id: 'approve', label: 'Approve' },
  { id: 'audit', label: 'Audit' },
]

/** Search stays a side window beside the map; every other page takes over the
 *  screen and the map shrinks to a live corner preview. */
export function isExpandedPage(page: NavPage): boolean {
  return page !== 'search'
}

export const PAGE_TITLE: Record<NavPage, string> = {
  search: 'References',
  library: 'Library',
  clusters: 'Clusters',
  upload: 'Upload',
  approve: 'Approve',
  audit: 'Audit',
  settings: 'Settings',
}

export type LibrarySort = 'relevant' | 'shuffled' | 'recent'

export type LibraryStatus = 'all' | 'new' | 'enriched' | 'review' | 'failed'

const SORTS: Array<{ id: LibrarySort; label: string }> = [
  { id: 'relevant', label: 'Relevant' },
  { id: 'shuffled', label: 'Shuffled' },
  { id: 'recent', label: 'Recent' },
]

const STATUS_FILTERS: Array<{ id: LibraryStatus; label: string }> = [
  { id: 'all', label: 'All status' },
  { id: 'new', label: 'New' },
  { id: 'enriched', label: 'Enriched' },
  { id: 'review', label: 'Review' },
  { id: 'failed', label: 'Failed' },
]

interface TileHandlers {
  selectedId: string | null
  onSelect: (assetId: string) => void
  onHover: (assetId: string | null) => void
}

/** Library: the whole collection as a wide masonry, Cosmos-style. */
export function LibraryPage({
  assets,
  total,
  kind,
  counts,
  onKind,
  status,
  statusCounts,
  onStatus,
  sort,
  onSort,
  searchText,
  onClearSearch,
  selecting,
  onSelecting,
  selection,
  onToggleSelect,
  batchBar,
  ...tiles
}: TileHandlers & {
  /** Picking references for a batch tag change. */
  selecting: boolean
  onSelecting: (selecting: boolean) => void
  selection: ReadonlySet<string>
  onToggleSelect: (assetId: string, range: boolean) => void
  batchBar: ReactNode
  assets: Asset[]
  total: number
  kind: KindFilter
  counts: Record<KindFilter, number>
  onKind: (kind: KindFilter) => void
  status: LibraryStatus
  statusCounts: Record<LibraryStatus, number>
  onStatus: (status: LibraryStatus) => void
  sort: LibrarySort
  onSort: (sort: LibrarySort) => void
  searchText: string
  onClearSearch: () => void
}) {
  if (!total) {
    return (
      <section className="fld-page fld-page--library" aria-label="Library">
        <div className="fld-panel-empty">
          <p>The library is empty.</p>
          <span>Add references from the search window, the Upload page, or by dropping files.</span>
        </div>
      </section>
    )
  }

  return (
    <section className="fld-page fld-page--library" aria-label="Library">
      <div className="fld-page-bar">
        <div className="fld-filters" role="group" aria-label="Filter references by type">
          {KIND_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              className="fld-filter"
              aria-pressed={kind === filter.id}
              onClick={() => onKind(filter.id)}
              title={`${counts[filter.id]} ${filter.label.toLowerCase()}`}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <p className="fld-page-count">
          {searchText ? (
            <>
              <span className="fld-panel-word">{searchText}</span> ·{' '}
            </>
          ) : null}
          {assets.length} of {total}
        </p>
        <button
          type="button"
          className="fld-filter fld-select-toggle"
          aria-pressed={selecting}
          onClick={() => onSelecting(!selecting)}
          title="Pick references to tag them together. Ctrl-click also picks one."
        >
          Select
        </button>
        <div className="fld-sort" role="group" aria-label="Sort references">
          {SORTS.map((option) => (
            <button
              key={option.id}
              type="button"
              className="fld-filter"
              aria-pressed={sort === option.id}
              onClick={() => onSort(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <div className="fld-filters fld-page-status" role="group" aria-label="Filter references by status">
        {STATUS_FILTERS.map((filter) => (
          <button
            key={filter.id}
            type="button"
            className="fld-filter"
            aria-pressed={status === filter.id}
            onClick={() => onStatus(filter.id)}
            title={`${statusCounts[filter.id]} ${filter.label.toLowerCase()}`}
          >
            {filter.label}
          </button>
        ))}
      </div>
      {selecting ? batchBar : null}
      <div className="fld-page-scroll">
        {assets.length ? (
          <Mosaic
            assets={assets}
            density="wide"
            selection={selection}
            selecting={selecting}
            onToggleSelect={onToggleSelect}
            {...tiles}
          />
        ) : (
          <div className="fld-panel-empty">
            <p>
              {searchText
                ? 'Nothing in this type matches that word.'
                : 'No references match this filter.'}
            </p>
            <button type="button" onClick={onClearSearch}>
              Clear search
            </button>
          </div>
        )}
      </div>
    </section>
  )
}

/** Clusters: one section per group, PebbloScope "community" style. Clicking a
 *  name lights that cluster on the map; double-clicking renames it. */
export function ClustersPage({
  regions,
  assets,
  litRegion,
  onAsk,
  onRename,
  ...tiles
}: TileHandlers & {
  regions: Array<{ id: string; name: string; count: number }>
  assets: Asset[]
  litRegion: string | null
  onAsk: (name: string) => void
  onRename: (id: string, name: string) => void
}) {
  const [editing, setEditing] = useState<string | null>(null)
  return (
    <section className="fld-page fld-page--clusters" aria-label="Clusters">
      <div className="fld-page-scroll">
        {regions.length ? (
          regions.map((region) => {
          const members = assets.filter((asset) => asset.region === region.id)
          return (
            <section
              key={region.id}
              className={`fld-cluster${litRegion === region.id ? ' is-lit' : ''}`}
              aria-label={region.name}
            >
              <header className="fld-cluster-head">
                {editing === region.id ? (
                  <input
                    className="fld-cluster-rename"
                    defaultValue={region.name}
                    aria-label={`Rename ${region.name}`}
                    autoFocus
                    onBlur={(event) => {
                      onRename(region.id, event.currentTarget.value)
                      setEditing(null)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur()
                      if (event.key === 'Escape') {
                        event.stopPropagation()
                        setEditing(null)
                      }
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="fld-cluster-name"
                    onClick={() => onAsk(region.name)}
                    onDoubleClick={() => setEditing(region.id)}
                    title="Show on the map · double-click to rename"
                  >
                    {region.name}
                  </button>
                )}
                <span className="fld-cluster-count">{region.count}</span>
              </header>
              <Mosaic assets={members} density="strip" {...tiles} />
            </section>
          )
          })
        ) : (
          <div className="fld-panel-empty">
            <p>No groups yet.</p>
            <span>Groups appear once the library has references to cluster.</span>
          </div>
        )}
      </div>
    </section>
  )
}

/** Audit: how healthy the field is. Clicking a weak link selects its source so
 *  the map shows where it sits. */
export function AuditPage({
  assets,
  edges,
  enrichment,
  onSelect,
}: {
  assets: Asset[]
  edges: Edge[]
  enrichment: EnrichmentStatus | null
  onSelect: (assetId: string) => void
}) {
  const weakAll = edges.filter((edge) => edge.a < 0.5)
  const weak = weakAll.slice(0, 40)
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  return (
    <section className="fld-page fld-page--audit" aria-label="Library audit">
      <div className="fld-page-scroll">
        {!assets.length ? (
          <p className="fld-audit-muted">The library is empty. There is nothing to audit yet.</p>
        ) : null}
        <dl className="fld-audit-stats">
          <div>
            <dt>Assets</dt>
            <dd>{assets.length}</dd>
          </div>
          <div>
            <dt>Edges</dt>
            <dd>{edges.length}</dd>
          </div>
          <div>
            <dt>Weak links</dt>
            <dd>{weakAll.length}</dd>
          </div>
          <div>
            <dt>Sourced</dt>
            <dd>{assets.filter((asset) => asset.sources.length > 0).length}</dd>
          </div>
        </dl>
        {weak.length ? (
          <ul className="fld-audit-edges">
            {weak.map((edge) => {
              const source = byId.get(edge.source)?.label ?? edge.source
              const target = byId.get(edge.target)?.label ?? edge.target
              return (
                <li key={edge.id}>
                  <button
                    type="button"
                    className="fld-audit-edge"
                    onClick={() => onSelect(edge.source)}
                    title={`${source} ↔ ${target}`}
                  >
                    <span className="fld-audit-edge-label">
                      {source} → {target}
                    </span>
                    <span className="fld-audit-edge-strength">{edge.a.toFixed(2)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : null}
        <EnrichmentSection status={enrichment} />
      </div>
    </section>
  )
}

function formatLease(seconds: number): string {
  if (seconds <= 0) return 'due now'
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return minutes ? `${minutes}m ${rest}s` : `${rest}s`
}

/** What the sidecar can actually observe. No progress bar, no estimate. */
function EnrichmentSection({ status }: { status: EnrichmentStatus | null }) {
  return (
    <section className="fld-audit-enrich" aria-label="Enrichment status">
      <header className="fld-audit-enrich-head">
        <h2>Enrichment</h2>
        <p>Agent-owned hypotheses · read-only</p>
      </header>
      {!status ? (
        <p className="fld-audit-muted">
          The sidecar is not reporting. Open the desktop app to run the loop.
        </p>
      ) : (
        <>
          <dl className="fld-audit-stats fld-audit-enrich-stats">
            <div>
              <dt>Pending</dt>
              <dd>{status.pending}</dd>
            </div>
            <div>
              <dt>Leased</dt>
              <dd>{status.leased}</dd>
            </div>
            <div>
              <dt>Done</dt>
              <dd>{status.completed}</dd>
            </div>
            <div>
              <dt>Failed</dt>
              <dd>{status.failed}</dd>
            </div>
            <div>
              <dt>Runs</dt>
              <dd>{status.runs}</dd>
            </div>
            <div>
              <dt>Enriched assets</dt>
              <dd>{status.enrichedAssets}</dd>
            </div>
          </dl>
          {status.lastBatch ? (
            <p className="fld-audit-batch">
              Last batch <span className="fld-audit-mono">{status.lastBatch.id}</span> ·{' '}
              {status.lastBatch.kind} · {status.lastBatch.size} references ·{' '}
              {status.lastBatch.status}
            </p>
          ) : (
            <p className="fld-audit-muted">No batch has been leased yet.</p>
          )}
          {status.leases.length ? (
            <ul className="fld-audit-leases">
              {status.leases.map((lease) => (
                <li key={lease.jobId}>
                  <span className="fld-audit-edge-label">{lease.label}</span>
                  <span className="fld-audit-edge-strength">
                    returns in {formatLease(lease.expiresInSeconds)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="fld-audit-muted">No leased references.</p>
          )}
          {status.lastError ? (
            <p className="fld-audit-muted">Last error: {status.lastError}</p>
          ) : null}
        </>
      )}
    </section>
  )
}
