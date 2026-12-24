import { useState } from 'react'
import { CaretDown } from '@phosphor-icons/react'
import type { ClusterResult } from '../types'
import { isTauri } from '../lib/platform'
import { restartSidecar, useSidecarInfo } from '../lib/sidecar'
import type { NavPage } from './Pages'

export interface ControllerProps {
  total: number
  groups: number
  result: ClusterResult | null
  menuOpen: boolean
  onMenuOpen: (open: boolean) => void
  navPage: NavPage
  onNavPage: (page: NavPage) => void
  inboxCount: number
  reviewCount: number
  onImport: () => void
  darkMode: boolean
  onTheme: () => void
}

const GRADE_WORD: Record<ClusterResult['grade'], string> = {
  strong: 'strong',
  emerging: 'emerging',
  thin: 'thin',
  'thin-conjunction': 'two anchors, no overlap',
  nothing: 'nothing exact',
}

const SIDECAR_WORD: Record<string, string> = {
  ready: 'ready',
  starting: 'starting',
  failed: 'failed',
  stopped: 'stopped',
  external: 'external',
}

/** Dev-only: the sidecar Tauri spawned for this launch. */
function DevSidecar() {
  const sidecar = useSidecarInfo()
  const [open, setOpen] = useState(false)
  if (!isTauri()) return null

  return (
    <div className="fld-dev-anchor">
      <button
        type="button"
        className="fld-dev-button"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`Sidecar ${SIDECAR_WORD[sidecar.status] ?? sidecar.status}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span
          className={`fld-dev-dot is-${sidecar.status}`}
          aria-hidden="true"
        />
        <span>sidecar</span>
      </button>
      {open ? (
        <>
          <div className="fld-menu-scrim" onClick={() => setOpen(false)} />
          <div className="fld-dev-menu" role="dialog" aria-label="Sidecar status">
            <div className="fld-dev-row">
              <span>Status</span>
              <span className={`fld-dev-value is-${sidecar.status}`}>
                {SIDECAR_WORD[sidecar.status] ?? sidecar.status}
              </span>
            </div>
            <div className="fld-dev-row">
              <span>Port</span>
              <span className="fld-dev-value">{sidecar.port ?? '—'}</span>
            </div>
            <div className="fld-dev-row">
              <span>Process</span>
              <span className="fld-dev-value">{sidecar.pid ? `pid ${sidecar.pid}` : '—'}</span>
            </div>
            <div className="fld-dev-row fld-dev-path">
              <span>Database</span>
              <code title={sidecar.db || undefined}>{sidecar.db || '—'}</code>
            </div>
            <div className="fld-dev-row fld-dev-path">
              <span>Library</span>
              <code title={sidecar.library || undefined}>{sidecar.library || '—'}</code>
            </div>
            {sidecar.error ? <p className="fld-dev-error">{sidecar.error}</p> : null}
            <button
              type="button"
              className="fld-menu-item"
              onClick={() => {
                void restartSidecar()
              }}
            >
              <span>Restart sidecar</span>
            </button>
          </div>
        </>
      ) : null}
    </div>
  )
}

export function Controller({
  total,
  groups,
  result,
  menuOpen,
  onMenuOpen,
  navPage,
  onNavPage,
  inboxCount,
  reviewCount,
  onImport,
  darkMode,
  onTheme,
}: ControllerProps) {
  const winner = result?.winner ?? null
  const answerName = winner?.name ?? result?.title ?? ''
  // The status number always names the same rows the map lights: partial
  // matches for a conjunction, nearest rows for nothing, references otherwise.
  const answerCount = result
    ? result.grade === 'thin-conjunction'
      ? (result.stats.partial ?? 0)
      : result.grade === 'nothing'
        ? (result.stats.nearest ?? 0)
        : result.stats.references
    : 0
  const countUnit =
    result?.grade === 'thin-conjunction' ? 'partial' : result?.grade === 'nothing' ? 'nearest' : ''

  return (
    <section className="fld-panel-header" aria-label="Library header">
      <div className="fld-panel-header-top">
        <h1 className="fld-wordmark">FOVICA</h1>
        <div className="fld-header-actions">
          <DevSidecar />
          <div className="fld-menu-anchor">
            <button
              type="button"
              className="fld-menu-button"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              onClick={() => onMenuOpen(!menuOpen)}
            >
              Menu
              <CaretDown size={11} aria-hidden="true" />
            </button>
            {menuOpen ? (
              <>
                <div className="fld-menu-scrim" onClick={() => onMenuOpen(false)} />
                <div className="fld-menu" role="menu">
                  {(
                    [
                      { id: 'upload', label: 'Inbox', count: inboxCount },
                      { id: 'approve', label: 'Approve', count: reviewCount },
                      { id: 'settings', label: 'Settings', count: 0 },
                    ] as Array<{ id: NavPage; label: string; count: number }>
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      className="fld-menu-item"
                      aria-current={navPage === item.id ? 'page' : undefined}
                      onClick={() => {
                        onMenuOpen(false)
                        onNavPage(item.id)
                      }}
                    >
                      <span>{item.label}</span>
                      {item.count ? <span className="fld-menu-count">{item.count}</span> : null}
                    </button>
                  ))}
                  <span className="fld-menu-rule" aria-hidden="true" />
                  <button
                    type="button"
                    role="menuitem"
                    className="fld-menu-item"
                    onClick={() => {
                      onMenuOpen(false)
                      onImport()
                    }}
                  >
                    <span>Import files</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="fld-menu-item"
                    onClick={() => {
                      onMenuOpen(false)
                      onTheme()
                    }}
                  >
                    <span>{darkMode ? 'Light mode' : 'Dark mode'}</span>
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>

      <p className="fld-status" aria-live="polite">
        <span className={`fld-status-dot${result ? ' is-lit' : ''}`} aria-hidden="true" />
        {result ? (
          <>
            <span className="fld-status-name">{answerName}</span>
            <span className="fld-status-count">{answerCount}</span>
            {countUnit ? <span className="fld-status-unit">{countUnit}</span> : null}
            <span className="fld-status-grade">{GRADE_WORD[result.grade]}</span>
          </>
        ) : (
          <>
            <span className="fld-status-name">{total} references</span>
            <span className="fld-status-grade">{groups} groups</span>
          </>
        )}
      </p>
    </section>
  )
}
