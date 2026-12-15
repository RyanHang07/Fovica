import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Check, CheckCircle, PencilSimple, X, ArrowClockwise } from '@phosphor-icons/react'
import type { ReviewCategory, ReviewItem } from '../types'
import { FACET_DEFS } from '../data/mock'
import './ReviewQueue.css'

export interface ReviewQueueProps {
  items: ReviewItem[]
  onAccept: (item: ReviewItem) => void
  onReject: (item: ReviewItem) => void
  onAcceptAll: (items: ReviewItem[]) => void
  onRejectAll: (items: ReviewItem[]) => void
  onEdit: (item: ReviewItem, nextValue: string) => void
  onRetry: (item: ReviewItem) => void
  onRetryAll: (items: ReviewItem[]) => void
  onOpen: (assetId: string) => void
}

type Filter = 'all' | ReviewCategory

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'uncertain', label: 'Uncertain' },
  { id: 'conflict', label: 'Conflicts' },
  { id: 'not_merged', label: 'Not merged' },
  { id: 'failed', label: 'Failed' },
]

const CATEGORY_LABEL: Record<ReviewCategory, string> = {
  uncertain: 'Uncertain',
  conflict: 'Conflict',
  not_merged: 'Not merged',
  failed: 'Failed',
}

function confidencePercent(value: number): string {
  return `${Math.round(value * 100)}%`
}

function levelFor(value: number): 'low' | 'mid' | 'high' {
  if (value >= 0.8) return 'high'
  if (value < 0.4) return 'low'
  return 'mid'
}

function facetDefinition(facet: string) {
  return FACET_DEFS.find((definition) => definition.name === facet)
}

/** Accept either a raw value or a human label typed into the free-text field. */
function resolveDraft(facet: string, draft: string): string {
  const trimmed = draft.trim()
  if (!trimmed) return ''
  const definition = facetDefinition(facet)
  const match = definition?.values.find(
    (value) =>
      value.value === trimmed || value.label.toLowerCase() === trimmed.toLowerCase(),
  )
  return match?.value ?? trimmed
}

export function ReviewQueue({
  items,
  onAccept,
  onReject,
  onAcceptAll,
  onRejectAll,
  onEdit,
  onRetry,
  onRetryAll,
  onOpen,
}: ReviewQueueProps) {
  const [filter, setFilter] = useState<Filter>('all')
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set())
  const [activeId, setActiveId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const [batchActive, setBatchActive] = useState(false)
  const rowRefs = useRef(new Map<string, HTMLDivElement>())
  const emptyRef = useRef<HTMLDivElement>(null)
  const announceTimer = useRef<number | null>(null)
  const batchTimer = useRef<number | null>(null)

  const categoryItems = items.filter((item) => filter === 'all' || item.category === filter)
  const visibleItems = categoryItems.filter((item) => !hiddenIds.has(item.id))
  const actionable = visibleItems.filter((item) => item.state === 'pending' && item.facet)
  const failedItems = visibleItems.filter((item) => item.category === 'failed')
  const uncertainPending = visibleItems.filter(
    (item) => item.category === 'uncertain' && item.state === 'pending' && item.facet,
  )
  const pendingKey = actionable.map((item) => item.id).join('|')
  const effectiveActiveId =
    activeId && visibleItems.some((item) => item.id === activeId)
      ? activeId
      : (visibleItems[0]?.id ?? null)
  const resolvedCount = items.filter(
    (item) => item.state === 'accepted' || item.state === 'rejected',
  ).length

  // Section counts include informational not-merged rows. The navbar badge in
  // App counts only actionable rows (pending claims plus failed jobs).
  const counts = {
    all: items.length,
    uncertain: items.filter((item) => item.category === 'uncertain').length,
    conflict: items.filter((item) => item.category === 'conflict').length,
    not_merged: items.filter((item) => item.category === 'not_merged').length,
    failed: items.filter((item) => item.category === 'failed').length,
  }

  useEffect(() => {
    if (!visibleItems.length) {
      setActiveId(null)
      return
    }
    if (!activeId || !visibleItems.some((item) => item.id === activeId)) {
      setActiveId(visibleItems[0].id)
    }
  }, [pendingKey, activeId, filter, visibleItems.length]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      if (announceTimer.current) window.clearTimeout(announceTimer.current)
      if (batchTimer.current) window.clearTimeout(batchTimer.current)
    },
    [],
  )

  const announce = (message: string) => {
    setAnnouncement('')
    if (announceTimer.current) window.clearTimeout(announceTimer.current)
    announceTimer.current = window.setTimeout(() => setAnnouncement(message), 40)
  }

  const hideRow = (id: string) => {
    setHiddenIds((current) => {
      if (current.has(id)) return current
      const next = new Set(current)
      next.add(id)
      return next
    })
  }

  const focusAfterResolve = (id: string) => {
    const index = actionable.findIndex((item) => item.id === id)
    const next = actionable[index + 1] ?? actionable[index - 1] ?? null
    if (next) {
      setActiveId(next.id)
      window.setTimeout(() => rowRefs.current.get(next.id)?.focus(), 0)
      return
    }
    window.setTimeout(() => emptyRef.current?.focus(), 240)
  }

  const resolveItem = (item: ReviewItem, action: 'accept' | 'reject') => {
    if (item.state !== 'pending' || !item.facet) return
    if (batchTimer.current) window.clearTimeout(batchTimer.current)
    setBatchActive(false)
    if (action === 'accept') onAccept(item)
    else onReject(item)
    announce(
      `${action === 'accept' ? 'Accepted' : 'Rejected'} ${item.valueLabel || item.value} on ${item.label}.`,
    )
    focusAfterResolve(item.id)
  }

  const runBatch = (action: 'accept' | 'reject' | 'retry') => {
    const targets =
      action === 'retry'
        ? failedItems
        : action === 'accept'
          ? uncertainPending
          : uncertainPending
    if (!targets.length) return
    if (batchTimer.current) window.clearTimeout(batchTimer.current)
    setBatchActive(true)
    batchTimer.current = window.setTimeout(() => setBatchActive(false), 900)
    if (action === 'retry') onRetryAll(targets)
    else if (action === 'accept') onAcceptAll(targets)
    else onRejectAll(targets)
    announce(
      action === 'retry'
        ? `Requeued ${targets.length} failed ${targets.length === 1 ? 'reference' : 'references'}.`
        : `${action === 'accept' ? 'Accepted' : 'Rejected'} ${targets.length} uncertain ${
            targets.length === 1 ? 'claim' : 'claims'
          }.`,
    )
  }

  const startEdit = (item: ReviewItem) => {
    if (!item.facet) return
    setEditingId(item.id)
    setEditDraft(item.value ?? '')
    announce(`Editing ${item.label}.`)
  }

  const saveEdit = (item: ReviewItem) => {
    if (!item.facet) return
    const next = resolveDraft(item.facet, editDraft)
    onEdit(item, next)
    setEditingId(null)
    announce(
      next
        ? `${item.label}: ${next} saved.`
        : `${item.valueLabel || item.value} removed from ${item.label}.`,
    )
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return
    if (event.metaKey || event.ctrlKey || event.altKey) return

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!visibleItems.length) return
      event.preventDefault()
      const focusedId = target.closest('[data-review-id]')?.getAttribute('data-review-id')
      const currentId = focusedId ?? activeId ?? visibleItems[0].id
      const index = Math.max(0, visibleItems.findIndex((item) => item.id === currentId))
      const offset = event.key === 'ArrowDown' ? 1 : -1
      const nextIndex = (index + offset + visibleItems.length) % visibleItems.length
      const next = visibleItems[nextIndex]
      setActiveId(next.id)
      rowRefs.current.get(next.id)?.focus()
      return
    }

    const focusedId = target.closest('[data-review-id]')?.getAttribute('data-review-id')
    const id = focusedId ?? activeId ?? visibleItems[0]?.id
    const item = visibleItems.find((candidate) => candidate.id === id)
    if (!item) return

    if (event.key === 'Enter') {
      if (target.closest('button')) return
      event.preventDefault()
      onOpen(item.assetId)
      return
    }

    const key = event.key.toLowerCase()
    if (item.category === 'failed') {
      if (key === 't') {
        event.preventDefault()
        onRetry(item)
        announce(`Requeued ${item.label}.`)
      } else if (key === 'e') {
        event.preventDefault()
        onOpen(item.assetId)
      }
      return
    }

    if (key === 'a' && item.state === 'pending') {
      event.preventDefault()
      resolveItem(item, 'accept')
    } else if (key === 'r' && item.state === 'pending') {
      event.preventDefault()
      resolveItem(item, 'reject')
    } else if (key === 'e') {
      event.preventDefault()
      if (item.state === 'pending') startEdit(item)
      else onOpen(item.assetId)
    }
  }

  const batchLabel = filter === 'failed' ? 'Retry all' : 'Accept all'
  const showBatch = filter === 'all' || filter === 'uncertain' || filter === 'failed'
  const batchCount = filter === 'failed' ? failedItems.length : uncertainPending.length

  return (
    <div className="review-queue" onKeyDown={handleKeyDown}>
      <p className="fv-sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      <div className="review-filters" role="tablist" aria-label="Review sections">
        {FILTERS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={filter === entry.id}
            className={`review-filter${filter === entry.id ? ' is-active' : ''}`}
            onClick={() => {
              setFilter(entry.id)
              setEditingId(null)
            }}
          >
            <span>{entry.label}</span>
            <span className="review-filter-count">{counts[entry.id]}</span>
          </button>
        ))}
      </div>

      {showBatch && batchCount > 0 ? (
        <div className="review-batch" role="region" aria-label="Batch review">
          <div className="review-batch-count">
            <strong>{batchCount}</strong>
            <span>{filter === 'failed' ? 'failed' : 'uncertain'}</span>
          </div>
          <div className="review-batch-actions">
            {filter === 'failed' ? (
              <button
                type="button"
                className="review-batch-button review-batch-button--accept"
                aria-label={`Retry all ${failedItems.length} failed references`}
                onClick={() => runBatch('retry')}
              >
                <ArrowClockwise size={13} weight="bold" aria-hidden="true" />
                <span>Retry all</span>
                <span className="review-batch-n">{failedItems.length}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="review-batch-button review-batch-button--accept"
                  aria-label={`Accept all ${uncertainPending.length} uncertain claims`}
                  onClick={() => runBatch('accept')}
                >
                  <Check size={13} weight="bold" aria-hidden="true" />
                  <span>Accept all</span>
                  <span className="review-batch-n">{uncertainPending.length}</span>
                </button>
                <button
                  type="button"
                  className="review-batch-button review-batch-button--reject"
                  aria-label={`Reject all ${uncertainPending.length} uncertain claims`}
                  onClick={() => runBatch('reject')}
                >
                  <X size={13} weight="bold" aria-hidden="true" />
                  <span>Reject all</span>
                  <span className="review-batch-n">{uncertainPending.length}</span>
                </button>
              </>
            )}
          </div>
          <span className="fv-sr-only">{batchLabel} is available for this section.</span>
        </div>
      ) : null}

      {visibleItems.length ? (
        <div
          className="review-list"
          role="list"
          aria-label="Claims waiting for review"
          aria-keyshortcuts="ArrowUp ArrowDown A R E T Enter"
        >
          {visibleItems.map((item, index) => {
            const isLeaving = item.state === 'accepted' || item.state === 'rejected'
            const isEditing = editingId === item.id
            const stateLabel = item.state === 'accepted' ? 'Accepted' : 'Rejected'
            const style = { '--review-row-index': index } as CSSProperties
            const facetLabel = facetDefinition(item.facet)?.label ?? item.facet
            const definition = facetDefinition(item.facet)
            return (
              <div
                key={item.id}
                ref={(node) => {
                  if (node) rowRefs.current.set(item.id, node)
                  else rowRefs.current.delete(item.id)
                }}
                role="listitem"
                className={`review-row${isLeaving ? ` review-row--${item.state}` : ''}`}
                data-review-id={item.id}
                data-state={item.state}
                data-category={item.category}
                data-batch={batchActive && isLeaving ? 'true' : undefined}
                tabIndex={effectiveActiveId === item.id ? 0 : -1}
                style={style}
                onFocus={() => setActiveId(item.id)}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest('button, input')) return
                  if (item.state === 'pending') onOpen(item.assetId)
                }}
                onAnimationEnd={(event) => {
                  if (event.target !== event.currentTarget) return
                  if (!isLeaving) return
                  hideRow(item.id)
                }}
              >
                <div className="review-thumb">
                  <img src={item.thumbnail} alt="" />
                  {item.category === 'failed' ? (
                    <span className="review-thumb-failed" aria-hidden="true">
                      !
                    </span>
                  ) : null}
                </div>

                <div className="review-row-body">
                  <div className="review-row-top">
                    <p className="review-row-label">{item.label}</p>
                    <span className="review-category" data-category={item.category}>
                      {CATEGORY_LABEL[item.category]}
                    </span>
                  </div>

                  {item.category === 'failed' ? (
                    <>
                      <p className="review-row-meta">
                        <span className="review-concept">No proposal after {item.attempts ?? 0} attempts</span>
                      </p>
                      {item.error ? <p className="review-row-error">{item.error}</p> : null}
                    </>
                  ) : (
                    <>
                      <p className="review-row-meta">
                        <span className="review-concept">
                          {item.valueLabel || item.value}
                        </span>
                        <span className="review-meta-dot" aria-hidden="true">
                          ·
                        </span>
                        <span className="review-facet-label">{facetLabel}</span>
                        <span className="review-meta-dot" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className="review-confidence"
                          data-level={levelFor(item.confidence)}
                        >
                          <span className="review-confidence-bar" aria-hidden="true">
                            <span
                              style={{
                                width: `${Math.max(4, Math.round(item.confidence * 100))}%`,
                              }}
                            />
                          </span>
                          <span>{confidencePercent(item.confidence)}</span>
                        </span>
                      </p>
                      {item.evidence ? (
                        <p className="review-row-evidence">{item.evidence}</p>
                      ) : null}
                      {item.category === 'conflict' ? (
                        <p className="review-row-fact">
                          Measured {item.factName?.replace('_', ' ') ?? 'fact'}{' '}
                          <span className="review-fact-value">{item.factValue}</span>
                          {item.factValueLabel ? ` → ${item.factValueLabel}` : ''}
                        </p>
                      ) : null}
                      {item.category === 'not_merged' ? (
                        <p className="review-row-fact">
                          Accepted, but the {facetLabel.toLowerCase()} slot is full.
                        </p>
                      ) : null}
                    </>
                  )}

                  {isEditing ? (
                    <div className="review-edit">
                      <label className="fv-sr-only" htmlFor={`review-edit-${item.id}`}>
                        {facetLabel} value for {item.label}
                      </label>
                      <input
                        id={`review-edit-${item.id}`}
                        className="review-edit-input"
                        list={`review-values-${item.facet}`}
                        value={editDraft}
                        autoFocus
                        placeholder="Choose a value or type your own"
                        onChange={(event) => setEditDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            saveEdit(item)
                          } else if (event.key === 'Escape') {
                            event.preventDefault()
                            setEditingId(null)
                          }
                        }}
                      />
                      <datalist id={`review-values-${item.facet}`}>
                        {(definition?.values ?? [])
                          .filter((value) => value.value !== item.value)
                          .map((value) => (
                            <option key={value.value} value={value.value}>
                              {value.label}
                            </option>
                          ))}
                      </datalist>
                      <button
                        type="button"
                        className="review-action review-action--accept"
                        aria-label="Save value"
                        onClick={() => saveEdit(item)}
                      >
                        <Check size={15} weight="bold" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="review-action"
                        aria-label="Remove value"
                        onClick={() => {
                          onEdit(item, '')
                          setEditingId(null)
                          announce(`${item.valueLabel || item.value} removed from ${item.label}.`)
                        }}
                      >
                        <X size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="review-action"
                        aria-label="Cancel edit"
                        onClick={() => setEditingId(null)}
                      >
                        <span aria-hidden="true">Esc</span>
                      </button>
                    </div>
                  ) : item.category === 'failed' ? (
                    <div className="review-actions">
                      <button
                        type="button"
                        className="review-action review-action--accept"
                        aria-label={`Retry ${item.label}`}
                        aria-keyshortcuts="T"
                        title="Retry (T)"
                        onClick={() => onRetry(item)}
                      >
                        <ArrowClockwise size={15} weight="bold" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="review-action review-action--edit"
                        data-asset-id={item.assetId}
                        aria-label={`Open ${item.label}`}
                        title="Open (Enter)"
                        onClick={() => onOpen(item.assetId)}
                      >
                        <PencilSimple size={15} aria-hidden="true" />
                      </button>
                    </div>
                  ) : isLeaving ? (
                    <span className="review-state-mark" data-state={item.state}>
                      {item.state === 'accepted' ? (
                        <Check size={13} weight="bold" aria-hidden="true" />
                      ) : (
                        <X size={13} weight="bold" aria-hidden="true" />
                      )}
                      {stateLabel}
                    </span>
                  ) : (
                    <div className="review-actions">
                      <button
                        type="button"
                        className="review-action review-action--accept"
                        aria-label={
                          item.category === 'conflict'
                            ? `Override the measured fact for ${item.label}`
                            : `Accept the ${item.valueLabel} proposal for ${item.label}`
                        }
                        aria-keyshortcuts="A"
                        title={item.category === 'conflict' ? 'Override fact (A)' : 'Accept (A)'}
                        onClick={() => resolveItem(item, 'accept')}
                      >
                        <Check size={15} weight="bold" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="review-action review-action--reject"
                        aria-label={
                          item.category === 'conflict'
                            ? `Keep the measured fact and reject ${item.valueLabel}`
                            : `Reject the ${item.valueLabel} proposal for ${item.label}`
                        }
                        aria-keyshortcuts="R"
                        title={item.category === 'conflict' ? 'Keep fact (R)' : 'Reject (R)'}
                        onClick={() => resolveItem(item, 'reject')}
                      >
                        <X size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="review-action review-action--edit"
                        aria-label={`Edit the ${facetLabel} value for ${item.label}`}
                        aria-keyshortcuts="E"
                        title="Edit (E)"
                        onClick={() => startEdit(item)}
                      >
                        <PencilSimple size={15} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      {!visibleItems.length ? (
        <div className="review-empty" ref={emptyRef} tabIndex={-1} role="status">
          <CheckCircle size={26} weight="light" aria-hidden="true" />
          <h3>Nothing in {filter === 'all' ? 'the queue' : FILTERS.find((entry) => entry.id === filter)?.label.toLowerCase()}.</h3>
          <p>
            {resolvedCount
              ? `${resolvedCount} ${resolvedCount === 1 ? 'claim' : 'claims'} resolved. New ones will land here after an agent batch.`
              : 'New claims will land here after an agent batch.'}
          </p>
        </div>
      ) : null}
    </div>
  )
}
