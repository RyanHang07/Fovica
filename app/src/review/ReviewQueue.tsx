import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Check, CheckCircle, PencilSimple, X } from '@phosphor-icons/react'
import type { ReviewItem } from '../types'
import './ReviewQueue.css'

export interface ReviewQueueProps {
  items: ReviewItem[]
  onAccept: (id: string) => void
  onReject: (id: string) => void
  onAcceptAllAbove: (threshold: number) => void
  onRejectAllBelow: (threshold: number) => void
  onOpen: (assetId: string) => void
}

const ACCEPT_THRESHOLD = 0.8
const REJECT_THRESHOLD = 0.4

function confidencePercent(value: number): string {
  return `${Math.round(value * 100)}%`
}

function levelFor(value: number): 'low' | 'mid' | 'high' {
  if (value >= ACCEPT_THRESHOLD) return 'high'
  if (value < REJECT_THRESHOLD) return 'low'
  return 'mid'
}

export function ReviewQueue({
  items,
  onAccept,
  onReject,
  onAcceptAllAbove,
  onRejectAllBelow,
  onOpen,
}: ReviewQueueProps) {
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(
    () => new Set(items.filter((item) => item.state !== 'pending').map((item) => item.id)),
  )
  const [activeId, setActiveId] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [batchActive, setBatchActive] = useState(false)
  const rowRefs = useRef(new Map<string, HTMLDivElement>())
  const emptyRef = useRef<HTMLDivElement>(null)
  const announceTimer = useRef<number | null>(null)
  const batchTimer = useRef<number | null>(null)

  const pending = items.filter((item) => item.state === 'pending')
  const visibleItems = items.filter((item) => !hiddenIds.has(item.id))
  const aboveCount = pending.filter((item) => item.confidence >= ACCEPT_THRESHOLD).length
  const belowCount = pending.filter((item) => item.confidence < REJECT_THRESHOLD).length
  const pendingKey = pending.map((item) => item.id).join('|')
  const effectiveActiveId =
    activeId && pending.some((item) => item.id === activeId)
      ? activeId
      : (pending[0]?.id ?? null)
  const resolvedCount = items.filter((item) => item.state !== 'pending').length

  useEffect(() => {
    if (!pending.length) {
      setActiveId(null)
      return
    }
    if (!activeId || !pending.some((item) => item.id === activeId)) {
      setActiveId(pending[0].id)
    }
  }, [pendingKey, activeId]) // eslint-disable-line react-hooks/exhaustive-deps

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
    const index = pending.findIndex((item) => item.id === id)
    const next = pending[index + 1] ?? pending[index - 1] ?? null
    if (next) {
      setActiveId(next.id)
      window.setTimeout(() => rowRefs.current.get(next.id)?.focus(), 0)
      return
    }
    window.setTimeout(() => emptyRef.current?.focus(), 240)
  }

  const resolveItem = (item: ReviewItem, action: 'accept' | 'reject') => {
    if (item.state !== 'pending') return
    if (batchTimer.current) window.clearTimeout(batchTimer.current)
    setBatchActive(false)
    if (action === 'accept') onAccept(item.id)
    else onReject(item.id)
    announce(`${action === 'accept' ? 'Accepted' : 'Rejected'} ${item.label}.`)
    focusAfterResolve(item.id)
  }

  const runBatch = (action: 'accept' | 'reject') => {
    const count = action === 'accept' ? aboveCount : belowCount
    if (!count) return
    if (batchTimer.current) window.clearTimeout(batchTimer.current)
    setBatchActive(true)
    batchTimer.current = window.setTimeout(() => setBatchActive(false), 900)
    if (action === 'accept') onAcceptAllAbove(ACCEPT_THRESHOLD)
    else onRejectAllBelow(REJECT_THRESHOLD)
    announce(
      action === 'accept'
        ? `Accepted ${count} ${count === 1 ? 'proposal' : 'proposals'} above 0.8.`
        : `Rejected ${count} ${count === 1 ? 'proposal' : 'proposals'} below 0.4.`,
    )
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return
    if (event.metaKey || event.ctrlKey || event.altKey) return

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!pending.length) return
      event.preventDefault()
      const focusedId = target.closest('[data-review-id]')?.getAttribute('data-review-id')
      const currentId = focusedId ?? activeId ?? pending[0].id
      const index = Math.max(0, pending.findIndex((item) => item.id === currentId))
      const offset = event.key === 'ArrowDown' ? 1 : -1
      const nextIndex = (index + offset + pending.length) % pending.length
      const next = pending[nextIndex]
      setActiveId(next.id)
      rowRefs.current.get(next.id)?.focus()
      return
    }

    const focusedId = target.closest('[data-review-id]')?.getAttribute('data-review-id')
    const id = focusedId ?? activeId ?? pending[0]?.id
    const item = pending.find((candidate) => candidate.id === id)
    if (!item) return

    if (event.key === 'Enter') {
      if (target.closest('button')) return
      event.preventDefault()
      onOpen(item.assetId)
      return
    }

    const key = event.key.toLowerCase()
    if (key === 'a') {
      event.preventDefault()
      resolveItem(item, 'accept')
    } else if (key === 'r') {
      event.preventDefault()
      resolveItem(item, 'reject')
    } else if (key === 'e') {
      event.preventDefault()
      onOpen(item.assetId)
    }
  }

  return (
    <div className="review-queue" onKeyDown={handleKeyDown}>
      <p className="fv-sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      {visibleItems.length ? (
        <div className="review-batch" role="region" aria-label="Batch review">
          <div className="review-batch-count">
            <strong>{pending.length}</strong>
            <span>pending</span>
          </div>

          <div className="review-batch-actions">
            <button
              type="button"
              className="review-batch-button review-batch-button--accept"
              disabled={aboveCount === 0}
              aria-disabled={aboveCount === 0}
              aria-label={`Accept all ${aboveCount} proposals above 0.8`}
              onClick={() => runBatch('accept')}
            >
              <Check size={13} weight="bold" aria-hidden="true" />
              <span>Accept all above 0.8</span>
              <span className="review-batch-n">{aboveCount}</span>
            </button>
            <button
              type="button"
              className="review-batch-button review-batch-button--reject"
              disabled={belowCount === 0}
              aria-disabled={belowCount === 0}
              aria-label={`Reject all ${belowCount} proposals below 0.4`}
              onClick={() => runBatch('reject')}
            >
              <X size={13} weight="bold" aria-hidden="true" />
              <span>Reject all below 0.4</span>
              <span className="review-batch-n">{belowCount}</span>
            </button>
          </div>

        </div>
      ) : null}

      {visibleItems.length ? (
        <div
          className="review-list"
          role="list"
          aria-label="Proposals waiting for review"
          aria-keyshortcuts="ArrowUp ArrowDown A R E Enter"
        >
          {visibleItems.map((item, index) => {
            const isLeaving = item.state !== 'pending'
            const stateLabel = item.state === 'accepted' ? 'Accepted' : 'Rejected'
            const style = { '--review-row-index': index } as CSSProperties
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
                data-batch={batchActive && isLeaving ? 'true' : undefined}
                tabIndex={item.state === 'pending' && effectiveActiveId === item.id ? 0 : -1}
                style={style}
                onFocus={() => setActiveId(item.id)}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest('button')) return
                  if (item.state === 'pending') onOpen(item.assetId)
                }}
                onAnimationEnd={(event) => {
                  if (event.target !== event.currentTarget) return
                  if (item.state === 'pending') return
                  hideRow(item.id)
                }}
              >
                <div className="review-thumb">
                  <img src={item.thumbnail} alt="" />
                </div>

                <div className="review-row-body">
                  <p className="review-row-label">{item.label}</p>
                  <p className="review-row-meta">
                    <span className="review-concept">
                      {item.concept && item.concept !== 'None' ? (
                        <span className="review-concept-name">{item.concept}</span>
                      ) : (
                        'No label proposed'
                      )}
                    </span>
                    <span className="review-meta-dot" aria-hidden="true">
                      ·
                    </span>
                    <span className="review-confidence" data-level={levelFor(item.confidence)}>
                      <span className="review-confidence-bar" aria-hidden="true">
                        <span
                          style={{ width: `${Math.max(4, Math.round(item.confidence * 100))}%` }}
                        />
                      </span>
                      <span>{confidencePercent(item.confidence)}</span>
                    </span>
                  </p>
                </div>

                {item.state === 'pending' ? (
                  <div className="review-actions">
                    <button
                      type="button"
                      className="review-action review-action--accept"
                      aria-label={`Accept the ${item.concept} proposal for ${item.label}`}
                      aria-keyshortcuts="A"
                      title="Accept (A)"
                      onClick={() => resolveItem(item, 'accept')}
                    >
                      <Check size={15} weight="bold" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="review-action review-action--reject"
                      aria-label={`Reject the ${item.concept} proposal for ${item.label}`}
                      aria-keyshortcuts="R"
                      title="Reject (R)"
                      onClick={() => resolveItem(item, 'reject')}
                    >
                      <X size={15} weight="bold" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="review-action review-action--edit"
                      aria-label={`Edit the ${item.label} reference`}
                      aria-keyshortcuts="E"
                      title="Edit (E)"
                      onClick={() => onOpen(item.assetId)}
                    >
                      <PencilSimple size={15} aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <span className="review-state-mark" data-state={item.state}>
                    {item.state === 'accepted' ? (
                      <Check size={13} weight="bold" aria-hidden="true" />
                    ) : (
                      <X size={13} weight="bold" aria-hidden="true" />
                    )}
                    {stateLabel}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      ) : null}

      {!visibleItems.length ? (
        <div className="review-empty" ref={emptyRef} tabIndex={-1} role="status">
          <CheckCircle size={26} weight="light" aria-hidden="true" />
          <h3>Nothing to review.</h3>
          <p>
            {resolvedCount
              ? `${resolvedCount} ${resolvedCount === 1 ? 'proposal' : 'proposals'} resolved. New ones will land here after an agent batch.`
              : 'New proposals will land here after an agent batch.'}
          </p>
        </div>
      ) : null}
    </div>
  )
}
