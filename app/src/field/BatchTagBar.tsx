import { useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Plus, X } from '@phosphor-icons/react'
import type { Asset, FacetName } from '../types'
import { selectionTags, suggestBatchTags, type TagSuggestion } from '../asset/tags'

/** How many of the selection's tags show as removable chips. */
const SHOWN_TAGS = 12

export interface BatchTagBarProps {
  /** The picked references, with any unsaved tag edits laid over them. */
  assets: Asset[]
  /** How many references the page lists, for Select all. */
  total: number
  onSelectAll: () => void
  onClear: () => void
  onDone: () => void
  onDelete: () => void
  onAdd: (facet: FacetName, value: string) => void
  onRemove: (facet: FacetName, value: string) => void
}

/**
 * The Library's batch bar: add a known tag to every picked reference, or take
 * one of their tags off all of them. Shown while picking references.
 */
export function BatchTagBar({ assets, total, onSelectAll, onClear, onDone, onDelete, onAdd, onRemove }: BatchTagBarProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)

  const count = assets.length
  const suggestions: TagSuggestion[] = open && count ? suggestBatchTags(assets, text) : []
  const showList = open && text.trim().length > 0 && count > 0
  const tags = count ? selectionTags(assets).slice(0, SHOWN_TAGS) : []

  const pick = (suggestion: TagSuggestion) => {
    onAdd(suggestion.facet, suggestion.value)
    setText('')
    setActive(0)
    inputRef.current?.focus()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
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
      return
    }
    if (event.key === 'Escape' && text) {
      event.stopPropagation()
      event.preventDefault()
      setText('')
    }
  }

  const activeId = showList && suggestions[active] ? `${listId}-${active}` : undefined

  return (
    <div className="fld-batch" role="region" aria-label="Tag the selected references">
      <div className="fld-batch-row">
        <p className="fld-batch-count" aria-live="polite">
          {count ? `${count} selected` : 'Pick references to tag them together'}
        </p>

        <div className="fld-batch-add">
          <Plus size={12} aria-hidden="true" />
          <input
            ref={inputRef}
            className="fld-batch-input"
            type="text"
            role="combobox"
            aria-label="Add a tag to all selected"
            aria-autocomplete="list"
            aria-expanded={showList}
            aria-controls={listId}
            aria-activedescendant={activeId}
            placeholder={count ? 'Add a tag to all' : 'Add a tag'}
            disabled={!count}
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
          <ul className="fld-batch-options" id={listId} role="listbox" aria-label="Matching tags" hidden={!showList}>
            {suggestions.map((suggestion, index) => (
              <li
                key={`${suggestion.facet}:${suggestion.value}`}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                className="fld-batch-option"
                data-active={index === active || undefined}
                onMouseDown={(event) => {
                  event.preventDefault()
                  pick(suggestion)
                }}
                onMouseEnter={() => setActive(index)}
              >
                <span>{suggestion.label}</span>
                <span className="fld-batch-option-facet">{suggestion.facetLabel}</span>
              </li>
            ))}
            {showList && !suggestions.length ? <li className="fld-batch-empty">No matching tag</li> : null}
          </ul>
        </div>

        <div className="fld-batch-actions">
          {count < total ? (
            <button type="button" className="fld-filter" onClick={onSelectAll}>
              Select all {total}
            </button>
          ) : null}
          {count ? (
            <>
              <button type="button" className="fld-filter" onClick={onClear}>
                Clear
              </button>
              <button type="button" className="fld-filter" onClick={onDelete}>
                Delete {count}
              </button>
            </>
          ) : null}
          <button type="button" className="fld-filter" aria-pressed="true" onClick={onDone}>
            Done
          </button>
        </div>
      </div>

      {tags.length ? (
        <ul className="fld-batch-tags" aria-label="Tags on the selection">
          {tags.map((tag) => (
            <li className="fld-batch-tag" key={`${tag.facet}:${tag.value}`} title={tag.facetLabel}>
              {tag.label}
              <span className="fld-batch-tag-count">
                {tag.count === count ? 'all' : `${tag.count} of ${count}`}
              </span>
              <button
                type="button"
                className="fld-batch-tag-remove"
                aria-label={`Remove ${tag.label} from ${tag.count === count ? 'all' : tag.count} selected`}
                onClick={() => onRemove(tag.facet, tag.value)}
              >
                <X size={10} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
