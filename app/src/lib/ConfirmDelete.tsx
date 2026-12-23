import { useEffect, useId, useRef } from 'react'
import './ConfirmDelete.css'

export interface ConfirmDeleteProps {
  /** What is about to go: a title in quotes, or a count. */
  what: string
  many: boolean
  onConfirm: () => void
  onClose: () => void
}

/** Asks once before references leave the library. Mount it to open it. */
export function ConfirmDelete({ what, many, onConfirm, onClose }: ConfirmDeleteProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const textId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  return (
    <dialog
      ref={ref}
      className="fv-confirm"
      aria-labelledby={titleId}
      aria-describedby={textId}
      // The page's own keys (Enter checks, Escape goes back) must not hear these.
      onKeyDown={(event) => event.stopPropagation()}
      onClose={(event) => {
        // Escape closes without a value, which counts as Cancel.
        const confirmed = event.currentTarget.returnValue === 'delete'
        onClose()
        if (confirmed) onConfirm()
      }}
    >
      <h1 id={titleId}>Delete {what}?</h1>
      <p id={textId}>
        {many ? 'They leave' : 'It leaves'} your library, the map and search. You can undo this until you close
        Fovica.
      </p>
      <form method="dialog">
        <button value="cancel" className="fv-confirm-button" autoFocus>
          Cancel
        </button>
        <button value="delete" className="fv-confirm-button fv-confirm-button--delete">
          Delete
        </button>
      </form>
    </dialog>
  )
}
