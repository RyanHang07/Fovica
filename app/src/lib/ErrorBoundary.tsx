import { Component, type ErrorInfo, type ReactNode } from 'react'

/** One bad record must not leave a blank window with no way back. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Fovica stopped drawing', error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="fv-crash" role="alert">
        <h1>Something went wrong</h1>
        <p>Your library is still on this computer. Reload to carry on.</p>
        <button type="button" className="fv-toast-action" onClick={() => window.location.reload()}>
          Reload
        </button>
        <details>
          <summary>Details</summary>
          <code>{error.message}</code>
        </details>
      </div>
    )
  }
}
