import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowCounterClockwise, CaretLeft, CaretRight } from '@phosphor-icons/react'
import { isSuspect, type AssetDetails } from '../data/client'
import { KIND_LABEL } from '../asset/kinds'
import { NoteField, TitleField } from '../asset/OwnFields'
import { TagEditor, type TagChange } from '../asset/TagEditor'
import type { Asset, FacetName, ReviewItem } from '../types'
import { useSlide } from './useSlide'
import './Reviewer.css'

export interface ReviewerProps {
  /** The reference on screen, or null when every one is checked. */
  asset: Asset | null
  /** Its tags that wait for a decision. */
  claims: ReviewItem[]
  /** Shown next, so its picture is ready. */
  upcoming: Asset | null
  checked: number
  total: number
  /** Only references with an open tag, instead of every unchecked one. */
  unsureOnly: boolean
  unsureCount: number
  onUnsureOnly: (on: boolean) => void
  failed: ReviewItem[]
  onRetry: (items: ReviewItem[]) => void
  onChecked: () => void
  onStep: (direction: -1 | 1) => void
  onUndo: () => void
  /** What Undo would reverse. */
  undoLabel: string | null
  onSave: (assetId: string, details: AssetDetails) => Promise<string | null>
  onEditTags: (facet: FacetName, change: TagChange) => Promise<string | null>
  onJudge: (item: ReviewItem, verdict: 'accepted' | 'rejected') => Promise<string | null>
  onApproveCapture: () => void
  onOpen: () => void
  /** Take this reference out of the library. */
  onDelete: () => void
  reducedMotion: boolean
}

const TYPING = 'input, textarea, select, [contenteditable="true"]'
const CONTROL = 'button, a[href], summary, [role="tab"]'

/** Where it came from: the site for a page, the source's name for a file. */
function originOf(asset: Asset): string {
  if (asset.kind !== 'web' && asset.kind !== 'website_screenshot') return asset.sources[0]?.name ?? ''
  const url = asset.capture?.canonical_url ?? asset.sources[0]?.uri
  try {
    if (url) return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    // Not a web address; the recorded host serves.
  }
  return asset.sources[0]?.host ?? ''
}

/** Reference by reference: look, fix what is wrong, press Enter. */
export function Reviewer(props: ReviewerProps) {
  const { asset, claims, upcoming, checked, total, unsureOnly, unsureCount, failed } = props
  const { onJudge } = props
  const { picture, side, heading } = useSlide(asset?.id, asset?.index ?? 0, props.reducedMotion)
  const { onChecked: check, onStep: step } = props
  const onChecked = useCallback(() => {
    heading(1)
    check()
  }, [heading, check])
  const onStep = useCallback(
    (direction: -1 | 1) => {
      heading(direction)
      step(direction)
    },
    [heading, step],
  )
  const [tagFocus, setTagFocus] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [shownId, setShownId] = useState(asset?.id)
  if (shownId !== asset?.id) {
    setShownId(asset?.id)
    setProblem(null)
  }
  const first = claims[0]
  /** The button last clicked with the mouse. It keeps focus, but Enter still checks. */
  const clicked = useRef<Element | null>(null)

  useEffect(() => {
    if (upcoming?.picture) new Image().src = upcoming.picture
  }, [upcoming?.picture])

  useEffect(() => {
    if (!asset) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest(TYPING)) return
      const key = event.key.toLowerCase()
      if (key === 'tab') {
        clicked.current = null
        return
      }
      if (key === 'enter') {
        // A control reached with Tab keeps its own Enter. One clicked with the
        // mouse does not, nor does the open page's tab, where Enter does nothing.
        const control = target?.closest(CONTROL)
        if (control && control !== clicked.current && !control.matches('[role="tab"][aria-selected="true"]')) return
        onChecked()
      } else if (key === 'a' && first) void onJudge(first, 'accepted').then(setProblem)
      else if (key === 'r' && first) void onJudge(first, 'rejected').then(setProblem)
      else if (key === 'j' || key === 'arrowright') onStep(1)
      else if (key === 'k' || key === 'arrowleft') onStep(-1)
      else if (key === 't') setTagFocus((value) => value + 1)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [asset, first, onChecked, onJudge, onStep])

  return (
    <div
      className="review"
      onClickCapture={(event) => {
        // A click made by a key press has no click count.
        clicked.current = event.detail > 0 ? (event.target as Element).closest(CONTROL) : null
      }}
    >
      <div className="review-bar">
        <p className="review-count" role="status">
          <strong>{checked}</strong> of {total} checked
        </p>
        <progress className="review-progress" value={checked} max={total || 1} aria-label="Checked" />
        <div className="review-scope" role="group" aria-label="Which references">
          <button type="button" aria-pressed={!unsureOnly} onClick={() => props.onUnsureOnly(false)}>
            All
          </button>
          <button type="button" aria-pressed={unsureOnly} onClick={() => props.onUnsureOnly(true)}>
            Unsure tags <span>{unsureCount}</span>
          </button>
        </div>
        {failed.length ? (
          <p className="review-failed" title={failed.map((item) => `${item.label}: ${item.error ?? ''}`).join('\n')}>
            {failed.length} could not be read{' '}
            <button type="button" className="asset-inline-action" onClick={() => props.onRetry(failed)}>
              Retry
            </button>
          </p>
        ) : null}
      </div>

      {asset ? (
        // Closing Details puts focus back here, where Enter checks.
        <div className="review-stage" data-asset-id={asset.id} tabIndex={-1}>
          <figure className="review-picture" ref={picture}>
            <img
              key={asset.id}
              src={asset.picture ?? asset.thumbnail}
              alt={asset.summary || asset.label}
              style={{ backgroundImage: `url("${asset.thumbnail}")` }}
              onError={(event) => {
                // The full picture can be gone while its thumbnail is not.
                if (event.currentTarget.src !== asset.thumbnail) event.currentTarget.src = asset.thumbnail
              }}
            />
          </figure>

          <section className="review-side" aria-label="Review">
            <div className="review-scroll" ref={side}>
              <TitleField key={`title-${asset.id}`} asset={asset} onSave={props.onSave} />
              <p className="review-kind">
                {[KIND_LABEL[asset.kind], originOf(asset)].filter(Boolean).join(' · ')}
                <button type="button" className="asset-inline-action" onClick={props.onOpen}>
                  Details
                </button>
                <button
                  type="button"
                  className="asset-inline-action"
                  onClick={() => {
                    // What slides in after a delete is the next one.
                    heading(1)
                    props.onDelete()
                  }}
                >
                  Delete
                </button>
              </p>
              {isSuspect(asset) ? (
                <p className="review-suspect">
                  This capture looks broken, so answers skip it.{' '}
                  <button type="button" className="asset-inline-action" onClick={props.onApproveCapture}>
                    Use it anyway
                  </button>
                </p>
              ) : null}
              {problem ? (
                <p className="asset-own-problem" role="alert">
                  {problem}
                </p>
              ) : null}
              <TagEditor
                asset={asset}
                claims={claims}
                onJudge={onJudge}
                showKeys
                onEditTags={props.onEditTags}
                focusKey={tagFocus}
                onEnterEmpty={onChecked}
                onPrev={() => onStep(-1)}
                onNext={() => onStep(1)}
              />
              <NoteField key={`note-${asset.id}`} asset={asset} onSave={props.onSave} />
            </div>

            <div className="review-actions">
              <button
                type="button"
                className="review-step"
                aria-label="Previous reference"
                title="Previous (←)"
                onClick={() => onStep(-1)}
              >
                <CaretLeft size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="review-step"
                aria-label="Skip to the next reference"
                title="Skip (→)"
                onClick={() => onStep(1)}
              >
                <CaretRight size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="review-step"
                aria-label={props.undoLabel ? `Undo: ${props.undoLabel}` : 'Undo'}
                title={props.undoLabel ? `Undo: ${props.undoLabel} (Ctrl+Z)` : 'Nothing to undo'}
                disabled={!props.undoLabel}
                onClick={props.onUndo}
              >
                <ArrowCounterClockwise size={14} aria-hidden="true" />
              </button>
              <button type="button" className="review-done" onClick={onChecked}>
                Looks right <kbd aria-hidden="true">Enter</kbd>
              </button>
            </div>
            <p className="review-hint">{claims.length ? 'Unsure tags you don’t add are left out.' : ''}</p>
          </section>
        </div>
      ) : (
        <div className="review-empty">
          <p>{unsureOnly && checked < total ? 'No unsure tags left.' : `All ${total} checked.`}</p>
          {unsureOnly && checked < total ? (
            <button type="button" className="asset-inline-action" onClick={() => props.onUnsureOnly(false)}>
              Go on with the rest
            </button>
          ) : null}
          {props.undoLabel ? (
            <button type="button" className="asset-inline-action" onClick={props.onUndo}>
              Undo: {props.undoLabel}
            </button>
          ) : null}
        </div>
      )}
    </div>
  )
}
