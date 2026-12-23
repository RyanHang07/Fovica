import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowsClockwise,
  Brain,
  Check,
  CheckCircle,
  CloudSlash,
  DownloadSimple,
  HardDrives,
  Info,
  LockSimple,
  MagnifyingGlass,
  PaintBrush,
  ShieldCheck,
  SlidersHorizontal,
  TreeStructure,
  Wallet,
  X,
} from '@phosphor-icons/react'
import type { AppSettings, FacetDef, MotionPreference } from '../types'
import { isTauri } from '../lib/platform'
import { checkForUpdate, chooseUpdateFolder, installUpdate, useUpdates } from '../lib/updates'
import './Settings.css'

export interface SettingsProps {
  settings: AppSettings
  facets: FacetDef[]
  onChange: (next: Partial<AppSettings>) => void
  /** Resolves to what was saved, or null when the reader cancelled. */
  onExport: () => Promise<string | null>
  /** Why the last local-only change was not saved. */
  localOnlyError?: string | null
}

type SectionId =
  | 'model'
  | 'budget'
  | 'privacy'
  | 'appearance'
  | 'depth'
  | 'taxonomy'
  | 'backup'
  | 'local'
  | 'updates'

const SECTIONS: { id: SectionId; label: string; Icon: typeof SlidersHorizontal }[] = [
  { id: 'model', label: 'Model and provider', Icon: SlidersHorizontal },
  { id: 'budget', label: 'Budget', Icon: Wallet },
  { id: 'privacy', label: 'Privacy', Icon: ShieldCheck },
  { id: 'appearance', label: 'Map appearance', Icon: PaintBrush },
  { id: 'depth', label: 'Analysis depth', Icon: Brain },
  { id: 'taxonomy', label: 'Taxonomy', Icon: TreeStructure },
  { id: 'backup', label: 'Export and backup', Icon: DownloadSimple },
  { id: 'local', label: 'Local-only mode', Icon: LockSimple },
  { id: 'updates', label: 'Version and updates', Icon: ArrowsClockwise },
]

const SECTION_COPY: Record<SectionId, { kicker: string; title: string; lede: string }> = {
  model: {
    kicker: 'Settings / 01',
    title: 'Model and provider',
    lede: 'Choose the local runtime that receives a batch. Nothing connects from this page.',
  },
  budget: {
    kicker: 'Settings / 02',
    title: 'Budget',
    lede: 'A soft cap on agent work. The record of spend stays on this device.',
  },
  privacy: {
    kicker: 'Settings / 03',
    title: 'Privacy',
    lede: 'A library with no account and no cloud workspace. The local copy is the library.',
  },
  appearance: {
    kicker: 'Settings / 04',
    title: 'Map appearance',
    lede: 'Lines, background, corner map, contrast and motion.',
  },
  depth: {
    kicker: 'Settings / 05',
    title: 'Analysis depth',
    lede: 'Decide how much the agent reads per asset. Depth never changes the original file.',
  },
  taxonomy: {
    kicker: 'Settings / 06',
    title: 'Taxonomy',
    lede: 'The vocabulary behind every filter and cluster. Values are read only in this fixture.',
  },
  backup: {
    kicker: 'Settings / 07',
    title: 'Export and backup',
    lede: 'A plain JSON file for your records. No cloud copy is made.',
  },
  local: {
    kicker: 'Settings / 08',
    title: 'Local-only mode',
    lede: 'The switch that stops every agent call. Enrichment waits until you turn it off.',
  },
  updates: {
    kicker: 'Settings / 09',
    title: 'Version and updates',
    lede: 'Fovica looks for new versions in a folder on this computer. Nothing is downloaded.',
  },
}

const PROVIDERS = [
  { value: 'OpenCode', label: 'OpenCode', hint: 'Local agent runner for image reading.' },
  { value: 'Ollama', label: 'Ollama', hint: 'Local model server on this machine.' },
  { value: 'LM Studio', label: 'LM Studio', hint: 'Local desktop model server.' },
]

const MODELS: Record<string, { value: string; label: string }[]> = {
  OpenCode: [
    { value: 'vision-agent', label: 'vision-agent' },
    { value: 'vision-agent-mini', label: 'vision-agent mini' },
  ],
  Ollama: [
    { value: 'qwen2.5-vl', label: 'Qwen 2.5 VL' },
    { value: 'llava', label: 'LLaVA' },
  ],
  'LM Studio': [
    { value: 'local-vision-7b', label: 'Local vision 7B' },
    { value: 'local-vision-32b', label: 'Local vision 32B' },
  ],
}

const MOTION_OPTIONS: { id: MotionPreference; label: string; description: string }[] = [
  {
    id: 'system',
    label: 'Match system',
    description: 'Follows the reduce motion setting on this computer, and changes when it does.',
  },
  {
    id: 'reduce',
    label: 'Reduce',
    description: 'Groups dissolve in place, pages switch without animating, and nothing pulses.',
  },
  {
    id: 'full',
    label: 'Full',
    description: 'Every transition plays, whatever this computer is set to.',
  },
]

const DEPTH_OPTIONS: Array<{
  id: AppSettings['analysisDepth']
  label: string
  tag: string
  description: string
}> = [
  {
    id: 'facts',
    label: 'Facts',
    tag: 'Fastest',
    description: 'Read the facets and palette. No prose.',
  },
  {
    id: 'standard',
    label: 'Standard',
    tag: 'Balanced',
    description: 'Read facets, palette, and a short description.',
  },
  {
    id: 'deep',
    label: 'Deep',
    tag: 'Slowest',
    description: 'Read facets, crops, palette, and up to 12 concepts.',
  },
]

function modelOptionsFor(provider: string, currentModel: string) {
  const options = MODELS[provider] ?? []
  if (options.some((option) => option.value === currentModel)) return options
  return currentModel ? [{ value: currentModel, label: currentModel }, ...options] : options
}

/** Space kept between the sidebar and the corner map preview. */
const SIDEBAR_PREVIEW_GAP = 12
/** Below this the sidebar stops shrinking; a very short window scrolls the page. */
const SIDEBAR_MIN_HEIGHT = 160

function UpdatesSection() {
  const { state, installing, error } = useUpdates()
  const status = !state
    ? 'Updates work in the installed app.'
    : !state.folder
      ? 'Choose the folder where new installers are saved.'
      : state.missing
        ? 'This folder can’t be opened. Choose it again.'
        : state.available
          ? `Fovica ${state.available} is ready. The app closes, updates and opens again.`
          : 'You have the newest version in this folder.'
  return (
    <>
      <dl className="settings-privacy-list">
        <div>
          <dt>Version</dt>
          <dd>{state?.version ?? 'Development'}</dd>
        </div>
        <div>
          <dt>Update folder</dt>
          <dd>{state?.folder ?? 'None'}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd role="status">{installing ? 'Checking the installer, then restarting…' : (error ?? status)}</dd>
        </div>
      </dl>
      {state ? (
        <div className="settings-update-actions">
          {state.available ? (
            <button
              type="button"
              className="settings-button"
              disabled={installing}
              onClick={() => void installUpdate()}
            >
              Update to {state.available}
            </button>
          ) : null}
          {state.folder ? (
            <button type="button" className="settings-button" onClick={() => void checkForUpdate()}>
              Check now
            </button>
          ) : null}
          <button type="button" className="settings-button" onClick={() => void chooseUpdateFolder()}>
            {state.folder ? 'Change folder' : 'Choose folder'}
          </button>
        </div>
      ) : null}
    </>
  )
}

function SwitchRow(props: {
  id: string
  label: string
  description: string
  on: boolean
  onToggle: (on: boolean) => void
}) {
  const { id, on } = props
  return (
    <div className="settings-switch-row">
      <div className="settings-switch-copy">
        <h3 id={`${id}-label`}>{props.label}</h3>
        <p id={`${id}-description`}>{props.description}</p>
      </div>
      <div className="settings-switch-control">
        <button
          type="button"
          className="settings-switch"
          role="switch"
          aria-checked={on}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-description`}
          onClick={() => props.onToggle(!on)}
        >
          <span className="settings-switch-track" aria-hidden="true">
            <span className="settings-switch-thumb" />
          </span>
        </button>
        <span className="settings-switch-state" aria-hidden="true">
          {on ? 'On' : 'Off'}
        </span>
      </div>
    </div>
  )
}

export function Settings({ settings, facets, onChange, onExport, localOnlyError }: SettingsProps) {
  const [active, setActive] = useState<SectionId>('model')
  const [saveNote, setSaveNote] = useState('')
  const [budgetDraft, setBudgetDraft] = useState(String(settings.budget))
  const [budgetError, setBudgetError] = useState<string | null>(null)
  const [taxonomyQuery, setTaxonomyQuery] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  const saveTimer = useRef<number | null>(null)
  const firstSaveEffect = useRef(true)
  const firstFocusEffect = useRef(true)

  const copy = SECTION_COPY[active]
  const modelOptions = modelOptionsFor(settings.provider, settings.model)
  const providerHelper =
    PROVIDERS.find((provider) => provider.value === settings.provider)?.hint ??
    'A local runtime on this machine.'
  const remaining = Math.max(0, settings.budget - settings.spent)
  const budgetPercent =
    settings.budget > 0 ? Math.min(100, (settings.spent / settings.budget) * 100) : 0
  const totalTaxonomyValues = useMemo(
    () => facets.reduce((total, facet) => total + facet.values.length, 0),
    [facets],
  )

  const filteredTaxonomy = useMemo(() => {
    const query = taxonomyQuery.trim().toLowerCase()
    let matchedValues = 0
    const groups = facets
      .map((facet) => {
        const facetHit =
          !query ||
          facet.label.toLowerCase().includes(query) ||
          facet.name.toLowerCase().includes(query) ||
          facet.badge.toLowerCase().includes(query)
        const values =
          !query || facetHit
            ? facet.values
            : facet.values.filter((value) =>
                `${value.label} ${value.value}`.toLowerCase().includes(query),
              )
        matchedValues += values.length
        return { facet, values }
      })
      .filter((group) => group.values.length > 0)
    return { groups, matchedValues }
  }, [facets, taxonomyQuery])

  const flashSave = (message: string) => {
    setSaveNote(message)
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => setSaveNote(''), 2600)
  }

  useEffect(() => {
    if (firstSaveEffect.current) {
      firstSaveEffect.current = false
      return
    }
    flashSave('Saved on this device.')
  }, [settings])

  useEffect(
    () => () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
    },
    [],
  )

  useEffect(() => {
    if (firstFocusEffect.current) {
      firstFocusEffect.current = false
      return
    }
    headingRef.current?.focus()
  }, [active])

  useEffect(() => {
    setBudgetDraft(String(settings.budget))
  }, [settings.budget])

  const [backup, setBackup] = useState<{ busy: boolean; text: string | null; failed?: boolean }>({
    busy: false,
    text: null,
  })

  const commitBudget = () => {
    const raw = budgetDraft.trim()
    if (!raw) {
      setBudgetError('Enter a monthly budget.')
      return
    }
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
      setBudgetError('Use a whole number of dollars, 0 or more.')
      return
    }
    setBudgetError(null)
    if (value !== settings.budget) onChange({ budget: value })
  }

  const changeProvider = (provider: string) => {
    const options = MODELS[provider] ?? []
    const nextModel = options.some((option) => option.value === settings.model)
      ? settings.model
      : (options[0]?.value ?? settings.model)
    onChange({ provider, model: nextModel })
  }

  const handleExport = async () => {
    setBackup({ busy: true, text: 'Copying the library…' })
    try {
      setBackup({ busy: false, text: await onExport() })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      setBackup({ busy: false, text: `Backup failed: ${reason}`, failed: true })
    }
  }

  const openLocalSettings = () => setActive('local')

  const renderSection = () => {
    if (active === 'model') {
      return (
        <>
          <div className="settings-form-grid">
            <div className="settings-field">
              <label className="settings-label" htmlFor="settings-provider">
                Provider
              </label>
              <select
                id="settings-provider"
                className="settings-select"
                value={settings.provider}
                onChange={(event) => changeProvider(event.target.value)}
              >
                {PROVIDERS.map((provider) => (
                  <option key={provider.value} value={provider.value}>
                    {provider.label}
                  </option>
                ))}
              </select>
              <p className="settings-helper">{providerHelper}</p>
            </div>

            <div className="settings-field">
              <label className="settings-label" htmlFor="settings-model">
                Model
              </label>
              <select
                id="settings-model"
                className="settings-select"
                value={settings.model}
                onChange={(event) => onChange({ model: event.target.value })}
              >
                {modelOptions.map((model) => (
                  <option key={model.value} value={model.value}>
                    {model.label}
                  </option>
                ))}
              </select>
              <p className="settings-helper">Used for image reading and concept proposals.</p>
            </div>
          </div>

          <div className="settings-callout" data-tone={settings.localOnly ? 'calm' : 'attention'}>
            {settings.localOnly ? (
              <LockSimple size={17} aria-hidden="true" />
            ) : (
              <CloudSlash size={17} aria-hidden="true" />
            )}
            <div>
              <p className="settings-callout-title">
                {settings.localOnly ? 'Agents get nothing' : 'Agents can receive previews'}
              </p>
              <p>
                {settings.localOnly
                  ? 'Local-only mode is on. Changing the provider does not start anything.'
                  : 'An agent you connect can ask for preview images to label.'}
              </p>
            </div>
            <button type="button" className="settings-link" onClick={openLocalSettings}>
              Review
            </button>
          </div>

        </>
      )
    }

    if (active === 'budget') {
      return (
        <>
          <div className="settings-field settings-field--narrow">
            <label className="settings-label" htmlFor="settings-budget">
              Monthly budget
            </label>
            <div className="settings-input-prefix">
              <span aria-hidden="true">$</span>
              <input
                id="settings-budget"
                className="settings-input"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={budgetDraft}
                aria-invalid={Boolean(budgetError)}
                aria-describedby={
                  budgetError ? 'settings-budget-help settings-budget-error' : 'settings-budget-help'
                }
                onChange={(event) => {
                  setBudgetDraft(event.target.value)
                  if (budgetError) setBudgetError(null)
                }}
                onBlur={commitBudget}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    event.currentTarget.blur()
                  } else if (event.key === 'Escape') {
                    setBudgetDraft(String(settings.budget))
                    setBudgetError(null)
                    event.currentTarget.blur()
                  }
                }}
              />
            </div>
            <p className="settings-helper" id="settings-budget-help">
              A soft cap for agent batches. Set 0 to pause paid work. Saved when you leave the
              field.
            </p>
            {budgetError ? (
              <p className="settings-error" id="settings-budget-error" role="alert">
                {budgetError}
              </p>
            ) : null}
          </div>

          <div className="settings-budget-summary">
            <div className="settings-budget-top">
              <span>This month</span>
              <span className="settings-mono">
                ${settings.spent} of ${settings.budget}
              </span>
            </div>
            <div
              className="settings-meter"
              role="progressbar"
              aria-label="Monthly budget used"
              aria-valuemin={0}
              aria-valuemax={Math.max(settings.budget, 1)}
              aria-valuenow={settings.spent}
            >
              <span style={{ width: `${budgetPercent}%` }} />
            </div>
            <div className="settings-budget-legend">
              <span>{settings.budget === 0 ? 'Agent batches paused.' : `$${remaining} remaining`}</span>
              <span>Resets on the first of the month.</span>
            </div>
          </div>

          <p className="settings-fineprint">
            <Info size={12} aria-hidden="true" />
            Spend is fixture data. The budget persists on this device.
          </p>
        </>
      )
    }

    if (active === 'privacy') {
      return (
        <>
          <dl className="settings-privacy-list">
            <div>
              <dt>Library</dt>
              <dd>Index, previews, and review decisions stay on this device.</dd>
            </div>
            <div>
              <dt>Account</dt>
              <dd>None. There is no sign in and no cloud workspace.</dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>No network request starts from this screen.</dd>
            </div>
            <div>
              <dt>Agent input</dt>
              <dd>
                With local-only on, no previews are handed out. With it off, previews and titles
                go to whichever model your agent uses, which may be hosted.
              </dd>
            </div>
          </dl>

          <div className="settings-callout" data-tone="calm">
            <LockSimple size={17} aria-hidden="true" />
            <div>
              <p className="settings-callout-title">
                {settings.localOnly ? 'Local-only mode is on' : 'Local-only mode is off'}
              </p>
              <p>
                {settings.localOnly
                  ? 'Every request for previews is refused until you turn it off.'
                  : 'An agent you connect can ask for preview images to label.'}
              </p>
            </div>
            <button type="button" className="settings-link" onClick={openLocalSettings}>
              {settings.localOnly ? 'Review' : 'Change'}
            </button>
          </div>

          <p className="settings-fineprint">
            <Info size={12} aria-hidden="true" />
            This is a local fixture. No provider is connected in this build.
          </p>
        </>
      )
    }

    if (active === 'appearance') {
      const percent = Math.round(settings.edgeBrightness * 100)
      return (
        <>
          <div className="settings-field settings-field--narrow">
            <label className="settings-label" htmlFor="settings-edge-brightness">
              Base edge brightness
            </label>
            <div className="settings-slider-row">
              <input
                id="settings-edge-brightness"
                className="settings-slider"
                type="range"
                min={0.5}
                max={3}
                step={0.1}
                value={settings.edgeBrightness}
                aria-valuetext={`${percent}%`}
                aria-describedby="settings-edge-brightness-help"
                onChange={(event) => onChange({ edgeBrightness: Number(event.target.value) })}
              />
              <output className="settings-slider-value" htmlFor="settings-edge-brightness">
                {percent}%
              </output>
            </div>
            <div className="settings-slider-scale" aria-hidden="true">
              <span>0.5×</span>
              <span>3×</span>
            </div>
            <p className="settings-helper" id="settings-edge-brightness-help">
              Raises the faint lines that draw the cluster shape, so the map stays legible
              when you zoom in on thumbnails. The bluish signal on a selection, hover or
              query does not change. 100% is the designed value.
            </p>
            <button
              type="button"
              className="settings-link"
              onClick={() => onChange({ edgeBrightness: 1 })}
              disabled={settings.edgeBrightness === 1}
            >
              Reset to 100%
            </button>
          </div>

          <div className="settings-edge-preview" aria-hidden="true">
            {[0.9, 0.55, 0.72, 0.4, 0.83].map((weight, index) => (
              <span
                key={index}
                style={{
                  opacity: Math.min(1, (0.06 + weight * 0.14) * settings.edgeBrightness),
                }}
              />
            ))}
          </div>

          <SwitchRow
            id="settings-ambient"
            label="Ambient background"
            description="A faint white and purple glow that drifts slowly behind the map. It holds still when motion is reduced."
            on={settings.ambient}
            onToggle={(ambient) => onChange({ ambient })}
          />
          <SwitchRow
            id="settings-corner-map"
            label="Corner map"
            description="A small live map at the bottom left while a page fills the window."
            on={settings.cornerMap}
            onToggle={(cornerMap) => onChange({ cornerMap })}
          />
          <SwitchRow
            id="settings-contrast"
            label="High contrast"
            description="Stronger secondary text and dividers across the app, in both themes."
            on={settings.highContrast}
            onToggle={(highContrast) => onChange({ highContrast })}
          />

          <fieldset className="settings-fieldset">
            <legend className="settings-label">Motion</legend>
            <div className="settings-radio-list">
              {MOTION_OPTIONS.map((option) => {
                const checked = settings.motion === option.id
                return (
                  <label
                    key={option.id}
                    className="settings-radio-card"
                    data-checked={checked ? 'true' : undefined}
                  >
                    <input
                      className="settings-radio-input"
                      type="radio"
                      name="settings-motion"
                      value={option.id}
                      checked={checked}
                      onChange={() => onChange({ motion: option.id })}
                    />
                    <span className="settings-radio-copy">
                      <span className="settings-radio-top">
                        <span className="settings-radio-title">{option.label}</span>
                      </span>
                      <span className="settings-radio-description">{option.description}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>

          <p className="settings-fineprint">
            <Info size={12} aria-hidden="true" />
            Saved on this device with your other settings. The preview is illustrative.
          </p>
        </>
      )
    }

    if (active === 'updates') return <UpdatesSection />

    if (active === 'depth') {
      return (
        <>
          <fieldset className="settings-fieldset">
            <legend className="settings-label">Depth per asset</legend>
            <div className="settings-radio-list">
              {DEPTH_OPTIONS.map((option) => {
                const checked = settings.analysisDepth === option.id
                return (
                  <label
                    key={option.id}
                    className="settings-radio-card"
                    data-checked={checked ? 'true' : undefined}
                  >
                    <input
                      className="settings-radio-input"
                      type="radio"
                      name="settings-analysis-depth"
                      value={option.id}
                      checked={checked}
                      onChange={() => onChange({ analysisDepth: option.id })}
                    />
                    <span className="settings-radio-copy">
                      <span className="settings-radio-top">
                        <span className="settings-radio-title">{option.label}</span>
                        <span className="settings-radio-tag">{option.tag}</span>
                      </span>
                      <span className="settings-radio-description">{option.description}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>
          <p className="settings-helper">
            Standard is the best default for a mixed library. Deep costs more per asset and
            takes longer. The original file is never altered.
          </p>
        </>
      )
    }

    if (active === 'taxonomy') {
      return (
        <>
          <div className="settings-taxonomy-toolbar">
            <div className="settings-search-field">
              <label className="settings-label" htmlFor="settings-taxonomy-search">
                Find a value
              </label>
              <div className="settings-search-control">
                <MagnifyingGlass size={14} aria-hidden="true" />
                <input
                  id="settings-taxonomy-search"
                  className="settings-search-input"
                  type="search"
                  value={taxonomyQuery}
                  placeholder="Facet, value, or slug"
                  onChange={(event) => setTaxonomyQuery(event.target.value)}
                />
                {taxonomyQuery ? (
                  <button
                    type="button"
                    className="settings-search-clear"
                    aria-label="Clear taxonomy search"
                    onClick={() => setTaxonomyQuery('')}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              <p className="settings-helper">
                {taxonomyQuery
                  ? `${filteredTaxonomy.matchedValues} of ${totalTaxonomyValues} values match.`
                  : `${facets.length} facets and ${totalTaxonomyValues} values.`}
              </p>
            </div>
            <span className="settings-readonly">Read only</span>
          </div>

          <div className="settings-taxonomy-list">
            {filteredTaxonomy.groups.map(({ facet, values }) => (
              <section className="settings-facet" key={facet.name} aria-labelledby={`facet-${facet.name}`}>
                <header className="settings-facet-head">
                  <div className="settings-facet-title">
                    <span
                      className="settings-facet-swatch"
                      style={{ background: facet.hue }}
                      aria-hidden="true"
                    />
                    <span className="settings-facet-badge">{facet.badge}</span>
                    <h3 id={`facet-${facet.name}`}>{facet.label}</h3>
                  </div>
                  <span className="settings-facet-count">
                    {values.length} {values.length === 1 ? 'value' : 'values'}
                  </span>
                </header>
                <ul className="settings-value-list">
                  {values.map((value) => (
                    <li className="settings-value" key={value.value}>
                      <span className="settings-value-label">{value.label}</span>
                      <code className="settings-value-slug">{value.value}</code>
                      <span className="settings-value-count">
                        {value.count ?? 0}
                        <span className="fv-sr-only"> references</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          {!filteredTaxonomy.groups.length ? (
            <div className="settings-taxonomy-empty">
              <p>No values match “{taxonomyQuery}”.</p>
              <button type="button" className="settings-link" onClick={() => setTaxonomyQuery('')}>
                Clear search
              </button>
            </div>
          ) : null}

          <p className="settings-fineprint">
            <Info size={12} aria-hidden="true" />
            Values come from the fixture vocabulary. The production editor rejects duplicate
            slugs.
          </p>
        </>
      )
    }

    if (active === 'backup') {
      return (
        <>
          <div className="settings-backup-card">
            <div className="settings-backup-head">
              <span className="settings-backup-icon" aria-hidden="true">
                <HardDrives size={22} weight="light" />
              </span>
              <div>
                <h3>Fovica backup</h3>
                <p>A full copy of your library, in a folder you choose.</p>
              </div>
            </div>

            <ul className="settings-backup-list">
              <li>
                <Check size={12} weight="bold" aria-hidden="true" />
                Every reference, tag and correction
              </li>
              <li>
                <Check size={12} weight="bold" aria-hidden="true" />
                Original files and preview images
              </li>
              <li>
                <Check size={12} weight="bold" aria-hidden="true" />
                A record of your settings and group names
              </li>
            </ul>

            <button
              type="button"
              className="settings-button settings-button--primary"
              onClick={() => void handleExport()}
              disabled={backup.busy || !isTauri()}
            >
              <DownloadSimple size={14} aria-hidden="true" />
              Export backup
            </button>
            <p className="settings-helper" role={backup.failed ? 'alert' : 'status'}>
              {backup.text ??
                (isTauri()
                  ? 'The folder includes steps to restore it. Nothing is uploaded.'
                  : 'Open the desktop app to choose a folder.')}
            </p>
          </div>

          <p className="settings-fineprint">
            <Info size={12} aria-hidden="true" />
            Fovica also copies the database, without files, before an update changes it, and keeps
            the last five copies.
          </p>
        </>
      )
    }

    return (
      <>
        <div className="settings-switch-row">
          <div className="settings-switch-copy">
            <h3 id="settings-local-toggle-label">Local-only mode</h3>
            <p id="settings-local-description">
              {settings.localOnly
                ? 'No previews are handed to agents. New work waits until you turn this off.'
                : 'Previews and titles go to whichever model your agent uses, which may be hosted.'}
            </p>
          </div>
          <div className="settings-switch-control">
            <button
              type="button"
              className="settings-switch"
              role="switch"
              aria-checked={settings.localOnly}
              aria-labelledby="settings-local-toggle-label"
              aria-describedby="settings-local-description"
              onClick={() => onChange({ localOnly: !settings.localOnly })}
            >
              <span className="settings-switch-track" aria-hidden="true">
                <span className="settings-switch-thumb" />
              </span>
            </button>
            <span className="settings-switch-state" aria-hidden="true">
              {settings.localOnly ? 'On' : 'Off'}
            </span>
          </div>
        </div>

        {localOnlyError ? (
          <p className="settings-helper" role="alert">
            {localOnlyError}
          </p>
        ) : null}

        <dl className="settings-local-effects">
          <div>
            <dt>
              <LockSimple size={14} aria-hidden="true" />
              Agent calls
            </dt>
            <dd>{settings.localOnly ? 'Refused' : 'Allowed'}</dd>
          </div>
          <div>
            <dt>
              <CloudSlash size={14} aria-hidden="true" />
              Preview images
            </dt>
            <dd>{settings.localOnly ? 'Stay on this device' : 'Sent to your agent’s model'}</dd>
          </div>
        </dl>

        <p className="settings-body-copy">
          Turning local-only off does not start anything. It lets an agent you run ask for work.
          Adding a website still loads that site, whichever way this is set.
        </p>

        <p className="settings-fineprint">
          <Info size={12} aria-hidden="true" />
          This build records the preference only. It does not contact a provider.
        </p>
      </>
    )
  }

  // On a full-window page the map preview sits in the bottom-left corner,
  // over the sticky sidebar. Cap the sidebar so it ends above the preview and
  // scrolls on its own when the window is short.
  useLayoutEffect(() => {
    const shell = shellRef.current
    const sidebar = sidebarRef.current
    if (!shell || !sidebar) return
    const fit = () => {
      const preview = document.querySelector<HTMLElement>('.fv-app--field.is-expanded .fld-main')
      const previewBox = preview?.getBoundingClientRect()
      if (!preview || !previewBox?.height || getComputedStyle(preview).visibility === 'hidden') {
        sidebar.style.removeProperty('--settings-sidebar-max')
        return
      }
      const scroller = shell.closest<HTMLElement>('.fld-panel-page')
      // Where the sidebar sits before any scroll: the most it can need.
      const restingTop = shell.getBoundingClientRect().top + (scroller?.scrollTop ?? 0)
      const room = Math.floor(previewBox.top - SIDEBAR_PREVIEW_GAP - restingTop)
      sidebar.style.setProperty('--settings-sidebar-max', `${Math.max(SIDEBAR_MIN_HEIGHT, room)}px`)
    }
    fit()
    // Anything that moves the sidebar or the preview changes one of these sizes.
    const observer = new ResizeObserver(fit)
    observer.observe(document.documentElement)
    observer.observe(shell)
    const scroller = shell.closest<HTMLElement>('.fld-panel-page')
    if (scroller) observer.observe(scroller)
    const preview = document.querySelector<HTMLElement>('.fld-main')
    if (preview) observer.observe(preview)
    return () => observer.disconnect()
  }, [settings.cornerMap])

  return (
    <div className="settings-shell" ref={shellRef}>
      <aside className="settings-sidebar" ref={sidebarRef}>
        <nav aria-label="Settings sections">
          <ul className="settings-nav-list">
            {SECTIONS.map((section) => {
              const Icon = section.Icon
              return (
                <li key={section.id}>
                  <button
                    type="button"
                    className="settings-nav-button"
                    aria-current={active === section.id ? 'true' : undefined}
                    onClick={() => setActive(section.id)}
                  >
                    <Icon
                      size={15}
                      weight={active === section.id ? 'fill' : 'regular'}
                      aria-hidden="true"
                    />
                    <span>{section.label}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </nav>

        <button type="button" className="settings-side-status" onClick={openLocalSettings}>
          {settings.localOnly ? (
            <LockSimple size={15} aria-hidden="true" />
          ) : (
            <CloudSlash size={15} aria-hidden="true" />
          )}
          <span>
            <span className="settings-side-status-label">Agent calls</span>
            <strong>{settings.localOnly ? 'Off' : 'Allowed'}</strong>
          </span>
        </button>
      </aside>

      <div className="settings-panel">
        <section className="settings-section" key={active} aria-labelledby="settings-section-title">
          <div className="settings-section-head">
            <div className="settings-section-heading">
              <h2 className="settings-title" id="settings-section-title" ref={headingRef} tabIndex={-1}>
                {copy.title}
              </h2>
              <p className="settings-lede">{copy.lede}</p>
            </div>
            <p className="settings-save" role="status" aria-live="polite">
              {saveNote ? (
                <>
                  <CheckCircle size={13} weight="fill" aria-hidden="true" />
                  {saveNote}
                </>
              ) : null}
            </p>
          </div>

          <div className="settings-section-body">{renderSection()}</div>
        </section>
      </div>
    </div>
  )
}
