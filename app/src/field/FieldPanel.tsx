import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowsClockwise, MagnifyingGlass, X } from '@phosphor-icons/react'
import type { Asset } from '../types'
import { KIND_FILTERS, type KindFilter } from './kind'
import { Mosaic } from './Mosaic'
import { NAV_TABS, PAGE_TITLE, type NavPage } from './Pages'

export interface FieldPanelProps {
  /** Brand, status and overflow menu. */
  header: ReactNode
  navPage: NavPage
  onNavPage: (page: NavPage) => void
  /** True on every page except Search: the panel takes over the screen. */
  expanded: boolean
  onBack: () => void
  searchValue: string
  onSearch: (value: string) => void
  onClearSearch: () => void
  /** An open reference replaces the body; the navbar and search stay put. */
  detail?: ReactNode
  /** Body for an expanded page (Library, Clusters, Upload, ...). */
  page?: ReactNode
  /** The answer sheet, rendered over the bottom of the side window. */
  answer?: ReactNode
  answerVisible?: boolean
  onAnswerReopen?: () => void
  // Search page (the side-window mosaic).
  assets: Asset[]
  total: number
  kind: KindFilter
  counts: Record<KindFilter, number>
  onKind: (kind: KindFilter) => void
  onShuffle: () => void
  searchText: string
  selectedId: string | null
  onSelect: (assetId: string) => void
  onHover: (assetId: string | null) => void
  /** Replaces the mosaic when the library has no references yet. */
  firstRun?: ReactNode
  /** True while the first library response is still in flight. */
  loading?: boolean
}

/**
 * The one window beside the map. On Search it is a side panel with a
 * reference mosaic; every other page expands it across the screen (the takeover
 * is animated by a view transition in App). The navbar and search stay in the
 * same place in both states, so the window reads as one object.
 */
export function FieldPanel({
  header,
  navPage,
  onNavPage,
  expanded,
  onBack,
  searchValue,
  onSearch,
  onClearSearch,
  detail,
  page,
  answer,
  answerVisible,
  onAnswerReopen,
  assets,
  total,
  kind,
  counts,
  onKind,
  onShuffle,
  searchText,
  selectedId,
  onSelect,
  onHover,
  firstRun,
  loading,
}: FieldPanelProps) {
  const dockRef = useRef<HTMLDivElement>(null)
  const [dockHeight, setDockHeight] = useState(0)
  const answerShown = Boolean(answer && answerVisible)

  // The sheet floats over the mosaic. Measuring it lets the scroll area keep a
  // matching bottom gap, so the last row can always clear the card.
  useLayoutEffect(() => {
    const node = dockRef.current
    if (!node) {
      setDockHeight(0)
      return
    }
    const measure = () => setDockHeight(node.getBoundingClientRect().height)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [answerShown, assets.length, searchValue])

  return (
    <aside className={`fld-panel${expanded ? ' is-expanded' : ''}`} aria-label="Library">
      {header}

      <nav className="fld-nav" aria-label="Library pages">
        {expanded ? (
          <button type="button" className="fld-back" onClick={onBack} aria-label="Back to the map">
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Map</span>
          </button>
        ) : null}
        <div className="fld-nav-tabs" role="tablist">
          {NAV_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              className={`fld-nav-tab${navPage === tab.id ? ' is-active' : ''}`}
              aria-selected={navPage === tab.id}
              onClick={() => onNavPage(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="fld-nav-search" role="search">
          <MagnifyingGlass size={15} aria-hidden="true" />
          <input
            type="search"
            className="fld-nav-search-input"
            value={searchValue}
            placeholder="Search the library"
            aria-label="Search the library"
            onChange={(event) => onSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                onClearSearch()
                event.currentTarget.blur()
              }
            }}
            spellCheck={false}
            autoComplete="off"
          />
          {searchValue ? (
            <button
              type="button"
              className="fld-nav-search-clear"
              aria-label="Clear search"
              title="Clear search"
              onClick={onClearSearch}
            >
              <X size={12} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </nav>

      {detail ? (
        <div className="fld-panel-detail">{detail}</div>
      ) : expanded ? (
        <div className="fld-panel-page">
          {navPage !== 'library' && navPage !== 'clusters' ? (
            <h2 className="fld-page-title">{PAGE_TITLE[navPage]}</h2>
          ) : null}
          {page}
        </div>
      ) : firstRun ? (
        <div className="fld-panel-scroll">{firstRun}</div>
      ) : loading ? (
        <div className="fld-panel-scroll">
          <p className="fld-panel-loading" role="status">
            Reading the local library…
          </p>
        </div>
      ) : (
        <>
          <div className="fld-panel-head">
            <div className="fld-panel-heading">
              <h2 className="fld-panel-title">References</h2>
              <p className="fld-panel-sub">
                {searchText ? (
                  <>
                    for <span className="fld-panel-word">{searchText}</span>
                    {' · '}
                  </>
                ) : null}
                {assets.length} of {total}
              </p>
            </div>
            <button
              type="button"
              className="fld-shuffle"
              onClick={onShuffle}
              title="Shuffle the grid"
              aria-label="Shuffle the grid"
            >
              <ArrowsClockwise size={15} aria-hidden="true" />
            </button>
          </div>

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

          <div
            className="fld-panel-scroll"
            style={answerShown ? { paddingBottom: dockHeight + 18 } : undefined}
          >
            {assets.length ? (
              <Mosaic
                assets={assets}
                selectedId={selectedId}
                onSelect={onSelect}
                onHover={onHover}
              />
            ) : (
              <div className="fld-panel-empty">
                <p>Nothing in this type matches that word.</p>
                <button type="button" onClick={onClearSearch}>
                  Clear search
                </button>
              </div>
            )}
          </div>

          {answerShown ? (
            <div className="fld-answer-dock" ref={dockRef}>
              {answer}
            </div>
          ) : answer && onAnswerReopen ? (
            <button type="button" className="fld-answer-reopen" onClick={onAnswerReopen}>
              Show answer
            </button>
          ) : null}
        </>
      )}
    </aside>
  )
}
