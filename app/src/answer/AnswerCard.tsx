import { useMemo, useState } from 'react'
import { CaretDown, CaretRight, X } from '@phosphor-icons/react'
import type { Asset, ClusterResult } from '../types'
import './answer.css'

export interface AnswerCardProps {
  result: ClusterResult
  /** Every loaded reference, for thumbnails and the source list. */
  assets: Asset[]
  /** Open the reference and select its node. */
  onOpen: (assetId: string) => void
  /** Append a facet value to the query and re-run the answer. */
  onRefine: (text: string) => void
  /** Rename the group this answer belongs to. An empty name restores its own. */
  onRename: (id: string, name: string) => void
  /** Hide the sheet; the mosaic keeps its space until the query clears. */
  onHide: () => void
}

const GRADE_WORD: Record<ClusterResult['grade'], string> = {
  strong: 'strong',
  emerging: 'emerging',
  thin: 'thin evidence',
  'thin-conjunction': 'two anchors, no overlap',
  nothing: 'nothing exact',
}

/** Hairline length: stronger evidence draws a longer rule, never a filled slab. */
const GRADE_RULE: Record<ClusterResult['grade'], number> = {
  strong: 100,
  emerging: 72,
  thin: 44,
  'thin-conjunction': 58,
  nothing: 18,
}

function initial(label: string): string {
  return label.trim().charAt(0).toUpperCase() || '·'
}

function joinQuery(query: string, text: string): string {
  const base = query.trim()
  if (!base) return text
  if (base.toLowerCase().includes(text.toLowerCase())) return base
  return `${base} ${text}`
}

export function AnswerCard({ result, assets, onOpen, onRefine, onRename, onHide }: AnswerCardProps) {
  const [nearOpen, setNearOpen] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)

  const byId = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets])
  const members = useMemo(
    () => (result.memberIds ?? []).map((id) => byId.get(id)).filter((asset): asset is Asset => Boolean(asset)),
    [result.memberIds, byId],
  )

  /** Origins are read from the member rows themselves, so the count and the
   *  list always name the same real records. */
  const origins = useMemo(() => {
    const grouped = new Map<string, { key: string; name: string; host: string; collection: string; count: number }>()
    members.forEach((asset) => {
      asset.sources.forEach((source) => {
        const key = `${source.host}/${source.collection}`
        const current = grouped.get(key)
        if (current) current.count += 1
        else grouped.set(key, { key, name: source.name, host: source.host, collection: source.collection, count: 1 })
      })
    })
    return Array.from(grouped.values()).sort((a, b) => b.count - a.count)
  }, [members])

  const chips = (result.facetChips.length ? result.facetChips : (result.nearestValues ?? [])).slice(0, 6)
  const chipsAreNearest = result.facetChips.length === 0

  const counts =
    result.grade === 'thin-conjunction'
      ? [
          { value: result.stats.references, label: 'full matches' },
          { value: result.stats.partial ?? members.length, label: 'partial' },
        ]
      : result.grade === 'nothing'
        ? [
            { value: result.stats.references, label: 'matches' },
            { value: result.stats.nearest ?? members.length, label: 'nearest' },
          ]
        : [
            { value: result.stats.references, label: 'references' },
            { value: result.stats.origins, label: 'origins' },
          ]

  const winner = result.winner ?? null
  const answerTitle = winner?.name ?? result.title ?? 'Answer'

  const embeddingState = result.meta?.embedding ?? 'local'
  const similarity = (value: number) => `${Math.round(value * 100)}%`
  const embeddingStatus =
    embeddingState === 'ready'
      ? result.meta?.avg_similarity !== undefined
        ? `Similarity ready · avg ${similarity(result.meta.avg_similarity)} · max ${similarity(result.meta.max_similarity ?? result.meta.avg_similarity)}`
        : 'Similarity ready'
      : embeddingState === 'loading' || embeddingState === 'idle'
        ? 'Similarity warming · lexical results complete'
        : embeddingState === 'failed'
          ? 'Similarity unavailable · lexical results only'
          : embeddingState === 'off'
            ? 'Similarity off · lexical results only'
            : 'Local lexical match · similarity not used'

  return (
    <section className="ans-card" aria-label="Answer">
      <header className="ans-head">
        <div className="ans-grade">
          <span className="ans-grade-word">{GRADE_WORD[result.grade]}</span>
          <span
            className="ans-grade-rule"
            data-grade={result.grade}
            aria-hidden="true"
            style={{ width: `${GRADE_RULE[result.grade]}%` }}
          />
        </div>
        <button type="button" className="ans-hide" onClick={onHide} aria-label="Hide answer" title="Hide answer">
          <X size={13} aria-hidden="true" />
        </button>
      </header>

      <div className="ans-body">
        <div className="ans-title-row">
          {winner && renaming ? (
            <input
              className="fld-cluster-rename"
              defaultValue={winner.name}
              aria-label={`Rename ${winner.name}`}
              maxLength={80}
              autoFocus
              onFocus={(event) => event.currentTarget.select()}
              onBlur={(event) => {
                if (event.currentTarget.value.trim() !== winner.name) {
                  onRename(winner.id, event.currentTarget.value)
                }
                setRenaming(false)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  event.currentTarget.value = winner.name
                  setRenaming(false)
                }
              }}
            />
          ) : (
            <h2 className="ans-title">
              {winner ? (
                <button
                  type="button"
                  className="ans-title-button"
                  title="Rename this group"
                  onClick={() => setRenaming(true)}
                >
                  {answerTitle}
                </button>
              ) : (
                answerTitle
              )}
            </h2>
          )}
          <div className="ans-counts">
            {counts.map((count) => (
              <span className="ans-count" key={count.label}>
                <span className="ans-count-value">{count.value}</span>
                {count.label}
              </span>
            ))}
            {origins.length ? (
              <span className="ans-source-anchor">
                <button
                  type="button"
                  className="ans-source-button"
                  aria-expanded={sourcesOpen}
                  onClick={() => setSourcesOpen((value) => !value)}
                >
                  {origins.length} {origins.length === 1 ? 'source' : 'sources'}
                </button>
                {sourcesOpen ? (
                  <>
                    <span className="ans-source-scrim" aria-hidden="true" onClick={() => setSourcesOpen(false)} />
                    <span className="ans-source-pop" role="list" aria-label="Sources">
                      {origins.map((origin) => (
                        <span className="ans-source-row" role="listitem" key={origin.key}>
                          <span className="ans-source-name">{origin.name}</span>
                          <span className="ans-source-meta">
                            {origin.host} · {origin.collection} · {origin.count}
                          </span>
                        </span>
                      ))}
                    </span>
                  </>
                ) : null}
              </span>
            ) : null}
          </div>
        </div>

        <p className="ans-confidence">{result.confidence}</p>

        <p className="ans-embedding" data-state={embeddingState}>
          <span className="ans-embedding-dot" aria-hidden="true" />
          {embeddingStatus}
        </p>

        {result.evidence.length ? (
          <ul className="ans-evidence" role="list">
            {result.evidence.map((item) => {
              const asset = byId.get(item.assetId)
              const label = asset?.label ?? item.assetId
              return (
                <li key={item.assetId}>
                  <button
                    type="button"
                    className="ans-evidence-row"
                    data-asset-id={item.assetId}
                    onClick={() => onOpen(item.assetId)}
                    title={`Open ${label}`}
                  >
                    <span className="ans-thumb" aria-hidden="true">
                      {asset?.thumbnail ? <img src={asset.thumbnail} alt="" loading="lazy" /> : initial(label)}
                    </span>
                    <span className="ans-evidence-copy">
                      <span className="ans-evidence-label">{label}</span>
                      <span className="ans-evidence-reason">{item.reason}</span>
                    </span>
                    <CaretRight size={12} aria-hidden="true" className="ans-evidence-open" />
                  </button>
                </li>
              )
            })}
          </ul>
        ) : null}

        {chips.length ? (
          <div className="ans-chips" role="group" aria-label={chipsAreNearest ? 'Nearest values' : 'Refine by facet'}>
            <span className="ans-chip-caption">{chipsAreNearest ? 'Nearest values' : 'Refine'}</span>
            {chips.map((chip) => (
              <button
                type="button"
                className="ans-chip"
                key={`${chip.facet}:${chip.value}`}
                onClick={() => onRefine(joinQuery(result.query, chip.label))}
                title={`Add ${chip.label} to the query`}
              >
                {chip.label}
                <span className="ans-chip-count">{chip.count}</span>
              </button>
            ))}
          </div>
        ) : null}

        {result.nearMisses.length ? (
          <div className="ans-near">
            <button
              type="button"
              className="ans-near-toggle"
              aria-expanded={nearOpen}
              onClick={() => setNearOpen((value) => !value)}
            >
              <CaretDown size={11} aria-hidden="true" className={nearOpen ? 'is-open' : undefined} />
              {result.nearMisses.length} looked close but miss an anchor
            </button>
            {nearOpen ? (
              <ul className="ans-near-list" role="list">
                {result.nearMisses.map((miss) => (
                  <li key={miss.assetId}>
                    <button
                      type="button"
                      className="ans-near-row"
                      data-asset-id={miss.assetId}
                      onClick={() => onOpen(miss.assetId)}
                    >
                      <span className="ans-near-label">{miss.label}</span>
                      <span className="ans-near-reason">{miss.reason}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      <footer className="ans-runner">
        {result.runnerUp ? (
          <>
            <span className="ans-runner-label">Runner-up</span>
            <span className="ans-runner-name">{result.runnerUp.name}</span>
            <span className="ans-runner-score">{Math.round(result.runnerUp.score * 100)}%</span>
            <span className="ans-runner-reason">{result.runnerUp.reason}</span>
          </>
        ) : (
          <>
            <span className="ans-runner-label">Runner-up</span>
            <span className="ans-runner-reason">No runner-up: no other group carries these anchors.</span>
          </>
        )}
      </footer>
    </section>
  )
}
