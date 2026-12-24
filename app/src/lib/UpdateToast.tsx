import { X } from '@phosphor-icons/react'
import { installUpdate, setUpdateAside, useUpdates } from './updates'

export function UpdateToast() {
  const { state, installing, error, later } = useUpdates()
  const version = state?.available
  if (!version || later === version) return null
  return (
    <div className="fv-update" role="status">
      <p>
        <strong>Update available</strong>
        <span>{installing ? 'Checking it, then restarting…' : (error ?? `Fovica ${version}`)}</span>
      </p>
      <button
        type="button"
        className="fv-toast-action"
        disabled={installing}
        onClick={() => void installUpdate()}
      >
        {error ? 'Try again' : 'Update'}
      </button>
      {installing ? null : (
        <button type="button" className="fv-update-later" aria-label="Later" title="Later" onClick={setUpdateAside}>
          <X size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
