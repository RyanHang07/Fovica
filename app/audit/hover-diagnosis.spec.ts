import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  ARTIFACTS,
  ensureDir,
  environment,
  hoverSweep,
  installObservers,
  measureStartup,
  runId,
  startScenario,
  stopScenario,
  waitFrames,
  writeJson,
  type ScenarioSample,
} from './support'

const SIDECAR = process.env.FOVICA_AUDIT_SIDECAR ?? 'http://127.0.0.1:8765'
const TOKEN = process.env.FOVICA_AUDIT_TOKEN ?? 'dev'

async function assetCount(): Promise<number | null> {
  try {
    const response = await fetch(`${SIDECAR}/api/v1/assets`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    })
    if (!response.ok) return null
    const body = (await response.json()) as { items: unknown[] }
    return body.items.length
  } catch {
    return null
  }
}

type Variant = 'baseline' | 'scene-only' | 'no-backdrop' | 'panel-hidden'

type Diagnostic = {
  frames: ScenarioSample['frames']
  longTasks: number
  loaf: { duration: number; scripts: number }[]
}

async function sweep(page: Page): Promise<Diagnostic> {
  await startScenario(page)
  await waitFrames(page, 2)
  await hoverSweep(page)
  await page.waitForTimeout(400)
  const sample = await stopScenario(page)
  return {
    frames: sample.frames,
    longTasks: sample.longTasks.length,
    loaf: sample.loafs.map((entry) => ({ duration: entry.duration, scripts: entry.scripts.length })),
  }
}

async function setVariant(page: Page, variant: Variant): Promise<void> {
  await page.evaluate((next) => {
    const win = window as unknown as {
      __hoverDiag?: { onHover: ((id: string | null) => void) | null }
      __fieldScene?: {
        callbacks: { onHover: (id: string | null) => void }
        setHighlight: (
          lit: Set<string>,
          selected: string | null,
          hovered: string | null,
          region: string | null,
        ) => void
        lit: Set<string>
        queryRegion: string | null
      }
    }
    const panel = document.querySelector<HTMLElement>('.fld-panel')
    const scene = win.__fieldScene
    // Reset every switch first, then apply one.
    if (win.__hoverDiag?.onHover && scene) scene.callbacks.onHover = win.__hoverDiag.onHover
    win.__hoverDiag = { onHover: null }
    if (panel) {
      panel.style.display = ''
      panel.style.backdropFilter = ''
    }
    if (next === 'scene-only' && scene) {
      win.__hoverDiag = { onHover: scene.callbacks.onHover }
      scene.callbacks.onHover = () => {}
    }
    if (next === 'no-backdrop' && panel) panel.style.backdropFilter = 'none'
    if (next === 'panel-hidden' && panel) panel.style.display = 'none'
    // Clear the hover highlight so each sweep starts from the same field.
    if (scene) scene.setHighlight(scene.lit, null, null, scene.queryRegion)
  }, variant)
  await waitFrames(page, 4)
}

test('P2 diagnosis: where the hover hitch comes from', async ({ page }, testInfo) => {
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)

  const count = await assetCount()
  if (!count) {
    test.skip(true, `No audit sidecar at ${SIDECAR}; run python audit/runtime.py first.`)
    return
  }

  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await installObservers(page)
  await measureStartup(page, count, { query: false })
  await waitFrames(page, 40)
  const env = await environment(page)

  const rows: { round: number; variant: Variant; result: Diagnostic }[] = []
  const variants: Variant[] = ['baseline', 'scene-only', 'no-backdrop', 'panel-hidden']
  for (let round = 0; round < 2; round += 1) {
    for (const variant of variants) {
      await setVariant(page, variant)
      rows.push({ round: round + 1, variant, result: await sweep(page) })
    }
  }
  await setVariant(page, 'baseline')

  const summary = variants.map((variant) => {
    const samples = rows.filter((row) => row.variant === variant).map((row) => row.result)
    const longest = Math.max(...samples.map((sample) => sample.frames.longest))
    const hitches = samples.flatMap((sample) =>
      sample.frames.longest > 50 ? [sample.frames.longest] : [],
    )
    return {
      variant,
      longest,
      hitches,
      hitchRuns: hitches.length,
      p95Worst: Math.max(...samples.map((sample) => sample.frames.p95)),
      loaf: samples.flatMap((sample) => sample.loaf),
    }
  })

  const result = {
    runId: id,
    environment: env,
    rows,
    summary,
    errors,
  }
  writeJson(path.join(dir, 'hover-diagnosis.json'), result)
  await testInfo.attach('hover-diagnosis.json', {
    body: JSON.stringify(result, null, 2),
    contentType: 'application/json',
  })
  console.log(JSON.stringify({ run: path.relative(process.cwd(), dir), summary }, null, 2))

  expect(errors, 'no page errors').toHaveLength(0)
})

async function nodePoint(page: Page): Promise<{ x: number; y: number } | null> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene?: { order: { sx: number; sy: number }[] }
    }).__fieldScene
    if (!scene) return null
    const placed = scene.order.filter(
      (node) =>
        Number.isFinite(node.sx) &&
        node.sx > 60 &&
        node.sx < window.innerWidth * 0.55 &&
        node.sy > 100 &&
        node.sy < window.innerHeight - 100,
    )
    const node = placed[Math.floor(placed.length / 2)]
    return node ? { x: node.sx, y: node.sy } : null
  })
}

test('P2 diagnosis: panel backdrop cost on query and selection', async ({ page }, testInfo) => {
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)

  const count = await assetCount()
  if (!count) {
    test.skip(true, `No audit sidecar at ${SIDECAR}; run python audit/runtime.py first.`)
    return
  }

  await installObservers(page)
  await measureStartup(page, count, { query: false })
  await waitFrames(page, 40)
  const env = await environment(page)

  const rows: { round: number; variant: 'baseline' | 'no-backdrop'; state: string; result: Diagnostic; probe?: Record<string, number> }[] = []
  for (let round = 0; round < 2; round += 1) {
    for (const variant of ['baseline', 'no-backdrop'] as const) {
      await setVariant(page, variant)

      await startScenario(page)
      await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
      await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 10000 })
      await page.waitForTimeout(600)
      rows.push({ round: round + 1, variant, state: 'query', result: await toDiagnostic(await stopScenario(page)) })

      await startScenario(page)
      await page.getByRole('searchbox', { name: 'Search the library' }).fill('')
      await page.waitForTimeout(600)
      rows.push({ round: round + 1, variant, state: 'query-clear', result: await toDiagnostic(await stopScenario(page)) })

      await page.evaluate(() => {
        const scene = (window as unknown as {
          __fieldScene: {
            lit: Set<string>
            queryRegion: string | null
            setHighlight: (
              lit: Set<string>,
              selected: string | null,
              hovered: string | null,
              region: string | null,
            ) => void
            fit: (animate?: boolean) => void
          }
        }).__fieldScene
        scene.setHighlight(scene.lit, null, null, scene.queryRegion)
        scene.fit(false)
      })
      await page.waitForTimeout(400)

      const point = await nodePoint(page)
      await startScenario(page)
      if (point) {
        await page.evaluate(() => {
          ;(window as unknown as { __audit: { probe: Record<string, number> } }).__audit.probe = {
            clickAt: Math.round(performance.now() * 100) / 100,
          }
        })
        await page.mouse.click(point.x, point.y)
        await page.locator('.fld-panel-detail .asset-detail').waitFor({ state: 'visible', timeout: 8000 })
        await page.evaluate(() => {
          const probe = (window as unknown as { __audit: { probe: Record<string, number> } }).__audit.probe
          probe.detailVisibleMs = Math.round((performance.now() - probe.clickAt) * 100) / 100
        })
      }
      await page.waitForTimeout(400)
      const selectSample = await stopScenario(page)
      rows.push({
        round: round + 1,
        variant,
        state: 'select',
        result: toDiagnostic(selectSample),
        probe: selectSample.probe,
      })
      await page.keyboard.press('Escape')
      await page.waitForTimeout(300)
    }
  }

  const states = ['query', 'query-clear', 'select']
  const summary = states.map((state) => ({
    state,
    baseline: rows.filter((row) => row.state === state && row.variant === 'baseline').map((row) => ({
      longest: row.result.frames.longest,
      p99: row.result.frames.p99,
      hitches: row.result.loaf.map((entry) => entry.duration),
      detailVisibleMs: row.probe?.detailVisibleMs ?? null,
    })),
    noBackdrop: rows
      .filter((row) => row.state === state && row.variant === 'no-backdrop')
      .map((row) => ({
        longest: row.result.frames.longest,
        p99: row.result.frames.p99,
        hitches: row.result.loaf.map((entry) => entry.duration),
        detailVisibleMs: row.probe?.detailVisibleMs ?? null,
      })),
  }))

  const result = { runId: id, environment: env, rows, summary }
  writeJson(path.join(dir, 'panel-diagnosis.json'), result)
  await testInfo.attach('panel-diagnosis.json', {
    body: JSON.stringify(result, null, 2),
    contentType: 'application/json',
  })
  console.log(JSON.stringify({ run: path.relative(process.cwd(), dir), summary }, null, 2))
})

function toDiagnostic(sample: ScenarioSample): Diagnostic {
  return {
    frames: sample.frames,
    longTasks: sample.longTasks.length,
    loaf: sample.loafs.map((entry) => ({ duration: entry.duration, scripts: entry.scripts.length })),
  }
}
