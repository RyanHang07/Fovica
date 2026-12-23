import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Asset } from '../types'
import type { AssetDetails } from '../data/client'

/** Both boxes belong to one reference: give them its id as `key`. */
export interface OwnFieldProps {
  asset: Asset
  /** Resolves with null once saved, or with the reason it was not. */
  onSave: (assetId: string, details: AssetDetails) => Promise<string | null>
}

/** A text the reader types, saved when they leave the box, press Enter or step
    to another reference. Only unsaved words are held here; without any the box
    shows `value`, so an Undo elsewhere shows at once. */
function useDraft(value: string, save: (text: string) => Promise<string | null>) {
  const [draft, setDraft] = useState<string | null>(null)
  const latest = useRef({ value, draft, save })
  useEffect(() => {
    latest.current = { value, draft, save }
  })
  const commit = useCallback(() => {
    const { value: saved, draft: text, save: write } = latest.current
    if (text === null) return
    latest.current = { ...latest.current, draft: null }
    setDraft(null)
    if (text.trim() === saved.trim()) return
    void write(text).then((problem) => {
      // Refused: keep what was typed, so it can be saved again.
      if (problem) setDraft((current) => current ?? text)
    })
  }, [])
  // Unmounting does not blur, so leaving saves too.
  useEffect(() => commit, [commit])
  return { draft: draft ?? value, setDraft, commit, reset: () => setDraft(null) }
}

/** The title, editable in place. Clearing it brings the imported one back. */
export function TitleField({ asset, onSave }: OwnFieldProps) {
  const [problem, setProblem] = useState<string | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  const { draft, setDraft, commit, reset } = useDraft(asset.label, async (label) => {
    const refused = await onSave(asset.id, { label })
    setProblem(refused)
    return refused
  })
  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      ref.current?.blur()
    } else if (event.key === 'Escape') {
      // Keep the page open: Escape here only puts the title back.
      event.stopPropagation()
      event.preventDefault()
      reset()
    }
  }
  return (
    <div className="asset-title-field">
      <h2 className="fv-sr-only">{asset.label}</h2>
      <textarea
        ref={ref}
        className="asset-title"
        aria-label="Title"
        rows={1}
        maxLength={200}
        spellCheck={false}
        value={draft}
        onChange={(event) => setDraft(event.target.value.replace(/\n/g, ' '))}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
      {problem ? (
        <p className="asset-own-problem" role="alert">
          {problem}
        </p>
      ) : asset.originalLabel ? (
        <p className="asset-title-was">
          Was “{asset.originalLabel}”{' '}
          <button
            type="button"
            className="asset-inline-action"
            onClick={() => void onSave(asset.id, { label: '' }).then(setProblem)}
          >
            Put back
          </button>
        </p>
      ) : null}
    </div>
  )
}

export function NoteField({ asset, onSave }: OwnFieldProps) {
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const { draft, setDraft, commit } = useDraft(asset.note ?? '', async (note) => {
    const refused = await onSave(asset.id, { note })
    setMessage({ text: refused ?? 'Saved', bad: Boolean(refused) })
    return refused
  })
  return (
    <div className="asset-note-field">
      <div className="asset-note-head">
        <label className="asset-label" htmlFor="asset-note">
          Note
        </label>
        {message ? (
          <span className={message.bad ? 'asset-own-problem' : 'asset-note-kept'} role="status">
            {message.text}
          </span>
        ) : null}
      </div>
      <textarea
        id="asset-note"
        className="asset-note-input"
        value={draft}
        rows={2}
        maxLength={5000}
        placeholder="What is worth keeping here?"
        onChange={(event) => {
          setDraft(event.target.value)
          setMessage(null)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          event.preventDefault()
          event.currentTarget.blur()
        }}
      />
    </div>
  )
}
