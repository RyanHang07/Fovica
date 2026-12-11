import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import {
  ArrowClockwise,
  CheckCircle,
  CircleNotch,
  Clock,
  FilePdf,
  GlobeSimple,
  ImageSquare,
  LinkSimple,
  TextAa,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react'
import type { AssetKind, CaptureItem, CaptureStatus } from '../types'
import './CaptureInbox.css'

export interface CaptureInboxProps {
  captures: CaptureItem[]
  onRetry: (id: string) => void
  onCaptureUrl: (url: string) => void
  onBrowse: () => void
}

const KIND_META = {
  image: { label: 'Image', Icon: ImageSquare },
  font: { label: 'Font', Icon: TextAa },
  pdf: { label: 'PDF', Icon: FilePdf },
  web: { label: 'Web', Icon: GlobeSimple },
  font_specimen: { label: 'Font', Icon: TextAa },
  pdf_page: { label: 'PDF page', Icon: FilePdf },
  website_screenshot: { label: 'Website', Icon: GlobeSimple },
} satisfies Record<AssetKind, { label: string; Icon: typeof ImageSquare }>

const STATUS_META = {
  queued: { label: 'Queued', Icon: Clock },
  analyzing: { label: 'Analyzing', Icon: CircleNotch },
  ready: { label: 'Ready', Icon: CheckCircle },
  'needs-review': { label: 'Needs review', Icon: WarningCircle },
  failed: { label: 'Failed', Icon: XCircle },
} satisfies Record<CaptureStatus, { label: string; Icon: typeof Clock }>

function validateUrl(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return 'Paste a URL to capture.'
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return 'Use a full address starting with http:// or https://.'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'Only http and https addresses can be captured.'
  }
  if (!parsed.hostname) return 'That address has no host.'
  return null
}

export function CaptureInbox({ captures, onRetry, onCaptureUrl, onBrowse }: CaptureInboxProps) {
  const [dragDepth, setDragDepth] = useState(0)
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const previousCount = useRef(captures.length)

  const dragActive = dragDepth > 0

  useEffect(() => {
    const previous = previousCount.current
    if (captures.length > previous) {
      const added = captures.length - previous
      setAnnouncement(
        `${added} new ${added === 1 ? 'capture' : 'captures'} added. ${captures.length} in the inbox.`,
      )
    }
    previousCount.current = captures.length
  }, [captures.length])

  const openPicker = (message = 'Opening the desktop file picker.') => {
    setAnnouncement(message)
    onBrowse()
  }

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragDepth((depth) => depth + 1)
  }

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragDepth((depth) => Math.max(0, depth - 1))
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragDepth(0)
    const files = event.dataTransfer?.files
    if (files && files.length) {
      openPicker(
        `Dropped ${files.length} ${files.length === 1 ? 'file' : 'files'}. Opening the desktop picker.`,
      )
      return
    }
    const droppedText =
      event.dataTransfer?.getData('text/uri-list') || event.dataTransfer?.getData('text/plain')
    if (droppedText) {
      const firstLine = droppedText.split(/\r?\n/).find((line) => line.trim()) ?? ''
      if (firstLine) {
        setUrl(firstLine.trim())
        setError(null)
        setAnnouncement('Dropped address ready to capture.')
      }
    }
  }

  const handleUrlSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const message = validateUrl(url)
    if (message) {
      setError(message)
      return
    }
    setError(null)
    onCaptureUrl(url.trim())
    setUrl('')
  }

  const handleRetry = (capture: CaptureItem) => {
    onRetry(capture.id)
    setAnnouncement(`Retry queued for ${capture.name}.`)
  }

  return (
    <div className="capture-inbox">
      <p className="fv-sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      <div className="capture-top">
        <div
          className="capture-drop"
          role="button"
          tabIndex={0}
          data-active={dragActive ? 'true' : undefined}
          aria-describedby="capture-supported"
          onClick={() => openPicker()}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            openPicker()
          }}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <span className="capture-drop-icon" aria-hidden="true">
            <ImageSquare size={24} weight="light" />
          </span>
          <span className="capture-drop-title">
            Drop images, fonts, PDFs, or paste a URL or path
          </span>
          <span className="capture-drop-supported" id="capture-supported">
            PNG, JPG, SVG, WOFF2, TTF, OTF, PDF, a public URL, or a copied file path
          </span>
        </div>

        <section className="capture-url-card" aria-labelledby="capture-url-title">
          <div className="capture-url-head">
            <span className="capture-url-icon" aria-hidden="true">
              <LinkSimple size={17} />
            </span>
            <h2 className="capture-url-title" id="capture-url-title">
              From the web
            </h2>
          </div>

          <form className="capture-url-form" onSubmit={handleUrlSubmit} noValidate>
            <label className="capture-url-label" htmlFor="capture-url-input">
              Page URL
            </label>
            <div className="capture-url-row">
              <input
                id="capture-url-input"
                className="capture-url-input"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://example.com/editorial"
                value={url}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'capture-url-error' : undefined}
                onChange={(event) => {
                  setUrl(event.target.value)
                  if (error) setError(null)
                }}
              />
              <button type="submit" className="capture-url-submit">
                Capture
              </button>
            </div>
            {error ? (
              <p className="capture-url-error" id="capture-url-error" role="alert">
                <WarningCircle size={13} aria-hidden="true" />
                {error}
              </p>
            ) : null}
          </form>
        </section>
      </div>

      <section className="capture-recent" aria-labelledby="capture-recent-title">
        <div className="capture-recent-head">
          <div>
            <h2 className="capture-recent-title" id="capture-recent-title">
              Recent captures
            </h2>
          </div>
          <span className="capture-recent-count">
            {captures.length} {captures.length === 1 ? 'item' : 'items'}
          </span>
        </div>

        {captures.length ? (
          <ul className="capture-grid" role="list">
            {captures.map((capture, index) => {
              const kind = KIND_META[capture.kind]
              const status = STATUS_META[capture.status]
              const KindIcon = kind.Icon
              const StatusIcon = status.Icon
              return (
                <li
                  key={capture.id}
                  className="capture-card"
                  data-status={capture.status}
                  style={{ animationDelay: `${Math.min(index, 10) * 50}ms` }}
                >
                  <div className="capture-thumb">
                    {capture.thumbnail ? (
                      <img src={capture.thumbnail} alt="" />
                    ) : (
                      <span className="capture-thumb-missing" aria-hidden="true">
                        <KindIcon size={30} weight="light" />
                      </span>
                    )}
                    <span className="capture-kind">{kind.label}</span>
                  </div>

                  <div className="capture-card-body">
                    <h3 className="capture-name" title={capture.name}>
                      {capture.name}
                    </h3>

                    <div className="capture-card-meta">
                      <span className="capture-status" data-status={capture.status}>
                        <StatusIcon
                          size={12}
                          className={capture.status === 'analyzing' ? 'capture-spin' : undefined}
                          aria-hidden="true"
                        />
                        {status.label}
                      </span>
                      <span className="capture-added">{capture.addedAt}</span>
                    </div>

                    {capture.sourceUrl ? (
                      <p className="capture-source" title={capture.sourceUrl}>
                        {capture.sourceUrl}
                      </p>
                    ) : null}

                    {capture.error ? (
                      <p className="capture-error">{capture.error}</p>
                    ) : null}

                    {capture.status === 'failed' ? (
                      <button
                        type="button"
                        className="capture-retry"
                        onClick={() => handleRetry(capture)}
                      >
                        <ArrowClockwise size={13} aria-hidden="true" />
                        Retry
                      </button>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        ) : (
          <div className="capture-empty">
            <p>No captures yet.</p>
            <span>Drop a file or add a URL and it will show up here.</span>
          </div>
        )}
      </section>
    </div>
  )
}
