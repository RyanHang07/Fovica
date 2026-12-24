import { useEffect, useState } from 'react'
import { ArrowRight, Check, Copy, MagnifyingGlass, UploadSimple } from '@phosphor-icons/react'
import { mcpCommand } from '../lib/sidecar'
import './FirstRun.css'

export interface FirstRunProps {
  variant?: 'panel' | 'page'
  onAdd: () => void
  onAsk: () => void
  /** Sidecar lifecycle, phrased honestly next to the steps. */
  engineStatus?: 'starting' | 'ready' | 'failed' | 'stopped' | 'external'
  engineError?: string | null
}

/** The exact command a first run needs. It is the current OpenCode V2 syntax
    for a local stdio server; the shim reads the app's runtime.json itself. */
const ENRICH_COMMAND = 'opencode mcp add fovica --global --'

const ENGINE_COPY: Record<NonNullable<FirstRunProps['engineStatus']>, string> = {
  starting: 'The local engine is starting.',
  ready: 'The local engine is ready.',
  external: 'Connected to a local engine you started.',
  stopped: 'The local engine is stopped.',
  failed: 'The local engine did not start.',
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command)
    } catch {
      // Clipboard permission can be denied. Select the text instead of lying.
      const area = document.createElement('textarea')
      area.value = command
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      document.execCommand('copy')
      document.body.removeChild(area)
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2200)
  }

  return (
    <div className="first-run-command">
      <code>{command}</code>
      <button
        type="button"
        className="first-run-copy"
        onClick={() => void copy()}
        aria-label={copied ? 'Command copied' : 'Copy the OpenCode command'}
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        <span>{copied ? 'Copied' : 'Copy'}</span>
      </button>
    </div>
  )
}

function ClusterAnatomy() {
  return (
    <figure className="first-run-anatomy" aria-labelledby="first-run-anatomy-title">
      <figcaption>
        <span className="first-run-kicker">Anatomy</span>
        <h3 id="first-run-anatomy-title">What an answer will look like</h3>
        <p>A schematic, not your data. The card and the map always name the same rows.</p>
      </figcaption>

      <div className="first-run-card" aria-hidden="true">
        <div className="first-run-card-head">
          <span className="first-run-marker">1</span>
          <span className="first-run-grade">emerging</span>
          <span className="first-run-grade-rule" />
        </div>
        <div className="first-run-card-title">
          <span className="first-run-marker">2</span>
          <div>
            <h4>Didone editorial</h4>
            <p>
              <strong>11</strong> references · <strong>4</strong> origins
            </p>
          </div>
        </div>
        <div className="first-run-card-evidence">
          <span className="first-run-marker">3</span>
          <ul>
            <li>
              <span>Editorial page 02</span>
              <em>Carries editorial page and didone.</em>
            </li>
            <li>
              <span>Hairline sheet 12</span>
              <em>Carries didone only.</em>
            </li>
          </ul>
        </div>
        <div className="first-run-card-chips">
          <span className="first-run-marker">4</span>
          <span>Didone</span>
          <span>Editorial page</span>
          <span>Hairline</span>
        </div>
        <div className="first-run-card-runner">
          <span className="first-run-marker">5</span>
          <span>Runner-up · Quiet books · 42%</span>
        </div>
      </div>

      <ol className="first-run-legend">
        <li>
          <strong>Grade</strong> — how much evidence clears every anchor. It never
          rounds up.
        </li>
        <li>
          <strong>Group and counts</strong> — the cluster that owns the answer,
          its references and the distinct origins behind them.
        </li>
        <li>
          <strong>Evidence</strong> — the rows the map lights. Each line says what
          the reference carries, or why it is only a near miss.
        </li>
        <li>
          <strong>Refine</strong> — facet chips append their value to the query.
        </li>
        <li>
          <strong>Runner-up</strong> — the nearest other group, named rather than
          hidden.
        </li>
      </ol>
    </figure>
  )
}

export function FirstRun({
  variant = 'panel',
  onAdd,
  onAsk,
  engineStatus,
  engineError,
}: FirstRunProps) {
  const [packed, setPacked] = useState<string | null>(null)
  useEffect(() => {
    void mcpCommand().then(setPacked)
  }, [])

  return (
    <section className={`first-run first-run--${variant}`} aria-labelledby="first-run-title">
      <header className="first-run-head">
        <p className="first-run-kicker">First run</p>
        <h2 id="first-run-title">Start with three steps</h2>
        <p className="first-run-lede">
          Fovica is a local library and a map. Nothing is uploaded, there is no
          account, and the agent runs only when you start a batch.
        </p>
        {engineStatus ? (
          <p className="first-run-engine" data-status={engineStatus} role="status">
            {ENGINE_COPY[engineStatus]}
            {engineStatus === 'failed' && engineError ? ` ${engineError}` : ''}
          </p>
        ) : null}
      </header>

      <ol className="first-run-steps">
        <li className="first-run-step">
          <span className="first-run-num" aria-hidden="true">
            01
          </span>
          <div className="first-run-step-body">
            <h3>Add references</h3>
            <p>
              Drop files anywhere in the window, paste a URL, or choose files.
              Images, fonts, PDFs and site captures stay in your local library.
            </p>
            <button type="button" className="first-run-button" onClick={onAdd}>
              <UploadSimple size={15} aria-hidden="true" />
              Choose files
            </button>
          </div>
        </li>

        <li className="first-run-step">
          <span className="first-run-num" aria-hidden="true">
            02
          </span>
          <div className="first-run-step-body">
            <h3>Enrich whenever you want</h3>
            <p>
              Connect the local OpenCode agent so it can propose facets. The map
              and the answer work without it, with thinner evidence and a lower
              grade.
            </p>
            <CopyCommand command={`${ENRICH_COMMAND} ${packed ?? 'fovica-mcp'}`} />
            <p className="first-run-note">
              Turn off local-only mode in Settings first. Previews then go to the
              model your agent uses.
            </p>
            <p className="first-run-note">
              Set <code>&quot;codemode&quot;: false</code> on the{' '}
              <code>fovica</code> server so its three tools are listed directly.
              The shim reads this app&apos;s <code>runtime.json</code>, so keep
              Fovica open.
              {!packed && (
                <>
                  {' '}
                  If <code>fovica-mcp</code> is not on your PATH, run the command
                  from the environment where this build installed it.
                </>
              )}
            </p>
          </div>
        </li>

        <li className="first-run-step">
          <span className="first-run-num" aria-hidden="true">
            03
          </span>
          <div className="first-run-step-body">
            <h3>Ask</h3>
            <p>
              Type a word or a combination: <em>didone editorial</em>,{' '}
              <em>red halftone</em>. The answer card grades the evidence, and the
              map lights the same references.
            </p>
            <button type="button" className="first-run-button" onClick={onAsk}>
              <MagnifyingGlass size={15} aria-hidden="true" />
              Go to search
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        </li>
      </ol>

      <ClusterAnatomy />
    </section>
  )
}
