import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Check, Plus, X } from '@phosphor-icons/react'
import { FACET_DEFS, valueLabel } from '../data/mock'
import type { Asset, FacetName, ReviewItem } from '../types'
import { shownFacets, FACET_LIMITS, suggestTags, type TagSuggestion } from './tags'

export type TagChange = { add?: string; remove?: string }

export interface TagEditorProps {
  asset: Asset
  /** Tags the agent was not sure of, listed before the ones it has. */
  claims?: ReviewItem[]
  /** Add or leave out one of `claims`. Resolves like `onEditTags`. */
  onJudge?: (item: ReviewItem, verdict: 'accepted' | 'rejected') => Promise<string | null>
  /** Show which keys act on the first claim. */
  showKeys?: boolean
  /** Enter in the empty box. */
  onEnterEmpty?: () => void
  /** Resolves with null once saved, or with the reason nothing was saved. */
  onEditTags: (facet: FacetName, change: TagChange) => Promise<string | null>
  /** Bump to move focus into the add box (the T shortcut). */
  focusKey?: number
  onPrev?: () => void
  onNext?: () => void
  /** Reverse the last change; resolves with the reason it couldn't. */
  onUndo?: () => Promise<string | null>
}

type SaveState = { kind: 'idle' | 'saving' | 'saved' | 'undone' } | { kind: 'error'; message: string }

// Stepping to the next reference from the add box keeps the cursor there,
// even when the panel remounts for the new reference.
let keepFocusOnNextMount = false

const NO_CLAIMS: ReviewItem[] = []

function claimNote(claim: ReviewItem): string {
  const facet = FACET_DEFS.find((entry) => entry.name === claim.facet)?.label ?? claim.facet
  const replaced = claim.replaces.map((value) => valueLabel(claim.facet as FacetName, value))
  return [
    facet,
    `${Math.round(claim.confidence * 100)}%`,
    claim.factValueLabel ? `file measures ${claim.factValueLabel}` : '',
    replaced.length ? `replaces ${replaced.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

export function TagEditor({
  asset,
  claims = NO_CLAIMS,
  onJudge,
  showKeys = false,
  onEnterEmpty,
  onEditTags,
  focusKey,
  onPrev,
  onNext,
  onUndo,
}: TagEditorProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const pending = useRef(0)

  const suggestions = open ? suggestTags(asset, text) : []
  const showList = open && text.trim().length > 0
  const groups = shownFacets(asset).filter((facet) => (asset.facets[facet.name] ?? []).length > 0)
  const total = groups.reduce((sum, facet) => sum + new Set(asset.facets[facet.name]).size, 0)

  // A new reference starts with an empty box and no save message.
  const [shownId, setShownId] = useState(asset.id)
  if (shownId !== asset.id) {
    setShownId(asset.id)
    setText('')
    setActive(0)
    setSave({ kind: 'idle' })
  }

  useEffect(() => {
    if (keepFocusOnNextMount) {
      keepFocusOnNextMount = false
      inputRef.current?.focus()
    }
  }, [asset.id])

  useEffect(() => {
    if (focusKey) inputRef.current?.focus()
  }, [focusKey])

  const track = (saving: Promise<string | null>) => {
    pending.current += 1
    setSave({ kind: 'saving' })
    void saving.then((problem) => {
      pending.current -= 1
      if (problem) setSave({ kind: 'error', message: problem })
      else if (pending.current === 0) setSave({ kind: 'saved' })
    })
  }

  const run = (facet: FacetName, change: TagChange) => track(onEditTags(facet, change))

  const undo = () => {
    if (!onUndo) return
    setSave({ kind: 'saving' })
    void onUndo().then((problem) => setSave(problem ? { kind: 'error', message: problem } : { kind: 'undone' }))
    inputRef.current?.focus()
  }

  const pick = (suggestion: TagSuggestion) => {
    run(suggestion.facet, { add: suggestion.value })
    setText('')
    setActive(0)
    inputRef.current?.focus()
  }

  const step = (direction: -1 | 1) => {
    const go = direction > 0 ? onNext : onPrev
    if (!go) return
    keepFocusOnNextMount = true
    go()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      step(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!suggestions.length) return
      event.preventDefault()
      const offset = event.key === 'ArrowDown' ? 1 : -1
      setActive((index) => (index + offset + suggestions.length) % suggestions.length)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const choice = suggestions[active]
      if (choice) pick(choice)
      else if (!text.trim()) onEnterEmpty?.()
      return
    }
    if (event.key === 'Escape') {
      // Keep the panel open: Escape here only clears or leaves the box.
      event.stopPropagation()
      event.preventDefault()
      if (text) setText('')
      else inputRef.current?.blur()
    }
  }

  const activeId = showList && suggestions[active] ? `${listId}-${active}` : undefined

  return (
    <section className="asset-section asset-tags" aria-labelledby={`${listId}-title`}>
      <div className="asset-section-head">
        <h3 className="asset-section-title" id={`${listId}-title`}>
          Tags
        </h3>
        <span className="asset-section-count">{total}</span>
      </div>

      <div className="asset-tag-add">
        <Plus size={12} aria-hidden="true" />
        <input
          ref={inputRef}
          className="asset-tag-input"
          type="text"
          role="combobox"
          aria-label="Add a tag"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={activeId}
          placeholder="Add a tag"
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setActive(0)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        {onPrev || onNext ? (
          <kbd className="asset-tag-hint" aria-hidden="true">
            Alt ↓ next
          </kbd>
        ) : null}
      </div>

      <ul className="asset-tag-options" id={listId} role="listbox" aria-label="Matching tags" hidden={!showList}>
        {suggestions.map((suggestion, index) => (
          <li
            key={`${suggestion.facet}:${suggestion.value}`}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            className="asset-tag-option"
            data-active={index === active || undefined}
            onMouseDown={(event) => {
              event.preventDefault()
              pick(suggestion)
            }}
            onMouseEnter={() => setActive(index)}
          >
            <span className="asset-tag-option-label">{suggestion.label}</span>
            <span className="asset-tag-option-facet">
              {suggestion.facetLabel}
              {suggestion.replaces ? ` · replaces ${valueLabel(suggestion.facet, suggestion.replaces)}` : ''}
            </span>
          </li>
        ))}
        {showList && !suggestions.length ? <li className="asset-tag-empty">No matching tag</li> : null}
      </ul>

      <p
        className="asset-tag-status"
        data-kind={save.kind}
        role={save.kind === 'error' ? 'alert' : 'status'}
        aria-live="polite"
      >
        {save.kind === 'saving'
          ? 'Saving…'
          : save.kind === 'saved'
            ? 'Saved'
            : save.kind === 'undone'
              ? 'Undone'
              : save.kind === 'error'
                ? save.message
                : ''}
        {save.kind === 'saved' && onUndo ? (
          <button type="button" className="asset-tag-undo" onClick={undo} title="Ctrl+Z">
            Undo
          </button>
        ) : null}
      </p>

      {claims.length && onJudge ? (
        <ul className="asset-claims" aria-label="Unsure tags">
          {claims.map((claim, index) => (
            <li className="asset-claim" key={claim.id}>
              <div className="asset-claim-text">
                <p className="asset-claim-label">
                  {claim.valueLabel}
                  <span>?</span>
                </p>
                <p className="asset-claim-note">{claimNote(claim)}</p>
                {claim.evidence ? <p className="asset-claim-evidence">{claim.evidence}</p> : null}
              </div>
              <button
                type="button"
                className="asset-claim-action"
                aria-label={`Add ${claim.valueLabel}`}
                title={showKeys && index === 0 ? 'Add (A)' : 'Add'}
                onClick={() => track(onJudge(claim, 'accepted'))}
              >
                <Check size={13} weight="bold" aria-hidden="true" />
                {showKeys && index === 0 ? <kbd aria-hidden="true">A</kbd> : null}
              </button>
              <button
                type="button"
                className="asset-claim-action"
                aria-label={`Leave out ${claim.valueLabel}`}
                title={showKeys && index === 0 ? 'Leave out (R)' : 'Leave out'}
                onClick={() => track(onJudge(claim, 'rejected'))}
              >
                <X size={13} aria-hidden="true" />
                {showKeys && index === 0 ? <kbd aria-hidden="true">R</kbd> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {groups.length ? (
        <dl className="asset-tag-rows">
          {groups.map((facet) => {
            const values = [...new Set(asset.facets[facet.name])]
            const limit = FACET_LIMITS[facet.name]
            return (
              <div className="asset-tag-row" key={facet.name}>
                <dt>
                  {facet.label}
                  {limit > 1 ? <span className="asset-tag-limit">{`${values.length}/${limit}`}</span> : null}
                </dt>
                <dd>
                  {values.map((value) => {
                    const label = valueLabel(facet.name, value)
                    return (
                      <span className="asset-tag-chip" key={value}>
                        {label}
                        <button
                          type="button"
                          className="asset-tag-remove"
                          aria-label={`Remove ${label} from ${facet.label}`}
                          onClick={() => {
                            run(facet.name, { remove: value })
                            inputRef.current?.focus()
                          }}
                        >
                          <X size={10} aria-hidden="true" />
                        </button>
                      </span>
                    )
                  })}
                </dd>
              </div>
            )
          })}
        </dl>
      ) : (
        <p className="asset-helper">No tags yet. Type to add one.</p>
      )}
    </section>
  )
}
