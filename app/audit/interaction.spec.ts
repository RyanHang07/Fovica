import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  ARTIFACTS,
  canvasBox,
  ensureDir,
  environment,
  fieldSnapshot,
  hoverSweep,
  installObservers,
  measureStartup,
  orbit,
  round,
  runId,
  screenshot,
  startCpuProfile,
  startScenario,
  stopCpuProfile,
  stopScenario,
  waitFrames,
  wheelZoom,
  writeJson,
  type EventTiming,
  type FrameStats,
  type InputSample,
  type LoafSample,
  type LongTask,
  type ScenarioSample,
} from './support'

const SIDECAR = process.env.FOVICA_AUDIT_SIDECAR ?? 'http://127.0.0.1:8765'
const TOKEN = process.env.FOVICA_AUDIT_TOKEN ?? 'dev'

type SidecarSummary = { count: number; total: number; images: number }

async function sidecarAssets(): Promise<SidecarSummary | null> {
  try {
    const response = await fetch(`${SIDECAR}/api/v1/assets`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    })
    if (!response.ok) return null
    const body = (await response.json()) as { items: { kind: string }[]; total: number }
    return {
      count: body.items.length,
      total: body.total,
      images: body.items.filter((item) => item.kind === 'image').length,
    }
  } catch {
    return null
  }
}

function latency(
  inputs: InputSample[],
  type: string,
): { count: number; p50: number; p95: number; max: number } {
  const values = inputs
    .filter((input) => input.type === type)
    .map((input) => input.latency)
    .sort((a, b) => a - b)
  if (!values.length) return { count: 0, p50: 0, p95: 0, max: 0 }
  const at = (q: number) => values[Math.min(values.length - 1, Math.round(q * (values.length - 1)))]
  return {
    count: values.length,
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(values[values.length - 1]),
  }
}

type ScenarioResult = {
  frames: FrameStats
  inputs: {
    pointerdown: ReturnType<typeof latency>
    pointerup: ReturnType<typeof latency>
    wheel: ReturnType<typeof latency>
  }
  longTasks: LongTask[]
  loafs: LoafSample[]
  events: EventTiming[]
  probe: Record<string, number>
  worstFrame: { index: number; duration: number; start: number; end: number } | null
  budget: { p95Under16_7: boolean; anyFrameOver50: boolean }
}

function worstFrame(sample: ScenarioSample): ScenarioResult['worstFrame'] {
  if (!sample.frameTimes.length) return null
  const deltas = sample.frameTimes.map((time, cursor) =>
    cursor === 0 ? 0 : Math.round((time - sample.frameTimes[cursor - 1]) * 100) / 100,
  )
  let index = 0
  for (let cursor = 1; cursor < deltas.length; cursor += 1) {
    if (deltas[cursor] > deltas[index]) index = cursor
  }
  const duration = deltas[index]
  const end = sample.frameTimes[index]
  return { index, duration, start: round(end - duration), end: round(end) }
}

async function runScenario(page: Page, action: () => Promise<void>): Promise<ScenarioResult> {
  await startScenario(page)
  await waitFrames(page, 2)
  await action()
  const sample = await stopScenario(page)
  return {
    frames: sample.frames,
    inputs: {
      pointerdown: latency(sample.inputs, 'pointerdown'),
      pointerup: latency(sample.inputs, 'pointerup'),
      wheel: latency(sample.inputs, 'wheel'),
    },
    longTasks: sample.longTasks,
    loafs: sample.loafs,
    events: sample.events,
    probe: sample.probe,
    worstFrame: worstFrame(sample),
    budget: {
      p95Under16_7: sample.frames.p95 < 16.7,
      anyFrameOver50: sample.frames.longest > 50,
    },
  }
}

/** LoAF and Event Timing entries overlapping one frame interval. */
function overlap(
  result: ScenarioResult,
): { loafs: LoafSample[]; events: EventTiming[] } {
  if (!result.worstFrame) return { loafs: [], events: [] }
  const { start, end } = result.worstFrame
  return {
    loafs: result.loafs.filter((entry) => entry.start < end && entry.start + entry.duration > start),
    events: result.events.filter(
      (entry) => entry.start < end && entry.start + entry.duration > start,
    ),
  }
}

async function nodePoint(page: Page): Promise<{ x: number; y: number; id: string } | null> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene?: { order: { sx: number; sy: number; asset: { id: string } }[] }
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
    return node ? { x: node.sx, y: node.sy, id: node.asset.id } : null
  })
}

/** A point that the scene's own hit test resolves to an edge, not a node.
 *
 * Edge explanations are a zoom-in affordance: at the fitted overview the node
 * hit discs (16–43 px) cover almost the whole web, so a line is only reachable
 * after stepping in. Start at fit, then zoom toward the field centre until a
 * point appears. See docs/audit/2026-12-15-revalidation/README.md (R2).
 */
async function edgePoint(page: Page): Promise<{ x: number; y: number } | null> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const point = await scanEdgePoint(page)
    if (point) return point
    const box = await canvasBox(page)
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5)
    await page.mouse.wheel(0, -260)
    await page.waitForTimeout(240)
  }
  return null
}

function scanEdgePoint(page: Page): Promise<{ x: number; y: number } | null> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene?: {
        hitTest: (x: number, y: number) => unknown
        hitEdge: (x: number, y: number) => unknown
      }
    }).__fieldScene
    if (!scene) return null
    const right = Math.min(window.innerWidth * 0.54, window.innerWidth - 380)
    const candidates: { x: number; y: number }[] = []
    for (let y = 110; y < window.innerHeight - 80; y += 10) {
      for (let x = 40; x < right; x += 10) {
        if (!scene.hitEdge(x, y)) continue
        if (scene.hitTest(x, y)) continue
        candidates.push({ x, y })
      }
    }
    if (!candidates.length) return null
    // Prefer the middle of the field so the tooltip has room on every side.
    const cx = right / 2
    const cy = window.innerHeight / 2
    candidates.sort(
      (a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy),
    )
    return candidates[0]
  })
}

test('P2 interaction: frame budget, hover trace, selection attribution', async ({ page }, testInfo) => {
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)
  const shots = ensureDir(dir, 'screenshots', 'interaction')
  const cpuDir = ensureDir(dir, 'cpu')

  const sidecar = await sidecarAssets()
  if (!sidecar) {
    test.skip(true, `No audit sidecar at ${SIDECAR}; run python audit/runtime.py first.`)
    return
  }

  const errors: { type: string; text: string }[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push({ type: 'console', text: message.text() })
  })
  page.on('pageerror', (error) => errors.push({ type: 'pageerror', text: error.message }))
  page.on('requestfailed', (request) => {
    errors.push({
      type: 'requestfailed',
      text: `${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`,
    })
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/')) {
      errors.push({ type: 'http', text: `${response.status()} ${response.url()}` })
    }
  })

  await installObservers(page)
  const startup = await measureStartup(page, sidecar.count, { query: false })
  await expect(page.locator('.fv-fixture-banner'), 'production build shows no fixture').toHaveCount(0)
  await expect(page.locator('.fld-status-name')).toBeVisible()
  await waitFrames(page, 30)

  const env = await environment(page)
  const home = await fieldSnapshot(page)
  const homeShot = await screenshot(page, shots, 'home-1440x900')

  const scenarios: Record<string, ScenarioResult> = {}

  scenarios.idle = await runScenario(page, async () => {
    await page.waitForTimeout(3000)
  })

  scenarios.orbit = await runScenario(page, async () => {
    await orbit(page)
    await page.waitForTimeout(300)
  })

  scenarios.zoom = await runScenario(page, async () => {
    await wheelZoom(page)
    await page.waitForTimeout(300)
  })

  // Hover: profile the sweep so the single long frame can be attributed.
  const hoverProfile = await startCpuProfile(page)
  scenarios.hover = await runScenario(page, async () => {
    await hoverSweep(page)
    await page.waitForTimeout(300)
  })
  const hoverCpu = await stopCpuProfile(hoverProfile)
  writeJson(path.join(cpuDir, 'hover.cpuprofile'), hoverCpu.profile)

  // Selection, map only: drive the scene directly so React and the detail panel
  // are not in the measurement. This separates map paint from UI paint.
  scenarios.selectMap = await runScenario(page, async () => {
    const point = await nodePoint(page)
    if (!point) throw new Error('no node available to select')
    await page.evaluate((assetId) => {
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
        }
        __audit: { probe: Record<string, number> }
      }).__fieldScene
      const started = performance.now()
      scene.setHighlight(scene.lit, assetId, null, scene.queryRegion)
      requestAnimationFrame(() => {
        ;(window as unknown as { __audit: { probe: Record<string, number> } }).__audit.probe.mapMs =
          Math.round((performance.now() - started) * 100) / 100
      })
    }, point.id)
    await page.waitForTimeout(900)
  })
  const mapShot = await screenshot(page, shots, 'select-map-1440x900')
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

  // Selection through the real path: pointer click, React state, detail panel.
  const selectProfile = await startCpuProfile(page)
  scenarios.selectUi = await runScenario(page, async () => {
    const point = await nodePoint(page)
    if (!point) throw new Error('no node available to select')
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
    await page.waitForTimeout(400)
  })
  const selectCpu = await stopCpuProfile(selectProfile)
  writeJson(path.join(cpuDir, 'select-ui.cpuprofile'), selectCpu.profile)
  const detailShot = await screenshot(page, shots, 'select-ui-1440x900')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)

  // Double-click focus: the eased camera move, with selection as a side effect.
  scenarios.focus = await runScenario(page, async () => {
    const point = await nodePoint(page)
    if (!point) throw new Error('no node available to focus')
    await page.mouse.dblclick(point.x, point.y)
    await page.waitForTimeout(900)
  })
  const focusShot = await screenshot(page, shots, 'focus-1440x900')
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    ;(window as unknown as { __fieldScene: { fit: (animate?: boolean) => void } }).__fieldScene.fit(false)
  })
  await page.waitForTimeout(400)

  // Fit: the explicit way home from a zoomed or panned view.
  scenarios.fit = await runScenario(page, async () => {
    await page.getByRole('button', { name: 'Fit', exact: true }).click()
    await page.waitForTimeout(900)
  })

  // Edge hover and pin. The edge tooltip is the read path for connections.
  const edge = await edgePoint(page)
  scenarios.edgeHover = await runScenario(page, async () => {
    if (!edge) throw new Error('no edge available to hover')
    await page.mouse.move(edge.x, edge.y)
    await page.waitForTimeout(500)
  })
  const edgeHoverShot = await screenshot(page, shots, 'edge-hover-1440x900')
  const edgeSnapshot = await fieldSnapshot(page)

  scenarios.edgePin = await runScenario(page, async () => {
    if (!edge) throw new Error('no edge available to pin')
    await page.mouse.click(edge.x, edge.y)
    await page.waitForTimeout(500)
  })
  const edgePinShot = await screenshot(page, shots, 'edge-pin-1440x900')

  // Clear the pin without selecting anything: click an empty corner, then
  // return to the fitted overview so the query scenarios run at the designed
  // view rather than the zoom tier the edge hover needed.
  {
    const box = await canvasBox(page)
    await page.mouse.click(box.x + 24, box.y + 24)
    await page.waitForTimeout(300)
    await page.evaluate(() => {
      ;(window as unknown as { __fieldScene: { fit: (animate?: boolean) => void } }).__fieldScene.fit(false)
    })
    await page.waitForTimeout(400)
  }

  // Query lens: empty → lit. Clearing returns the field to rest.
  scenarios.query = await runScenario(page, async () => {
    await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
    await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 10000 })
    await page.waitForTimeout(1200)
  })
  const querySnap = await fieldSnapshot(page)
  const queryShot = await screenshot(page, shots, 'query-didone-1440x900')

  scenarios.queryClear = await runScenario(page, async () => {
    await page.getByRole('searchbox', { name: 'Search the library' }).fill('')
    await page.waitForTimeout(900)
  })
  const clearSnap = await fieldSnapshot(page)

  const attribution = Object.fromEntries(
    Object.entries(scenarios).map(([name, result]) => [name, overlap(result)]),
  )

  const runtimePath = path.resolve(process.cwd(), '..', 'audit', '.work', 'runtime.json')
  const runtime = fs.existsSync(runtimePath)
    ? JSON.parse(fs.readFileSync(runtimePath, 'utf8'))
    : null

  const result = {
    runId: id,
    date: new Date().toISOString(),
    git: process.env.FOVICA_AUDIT_GIT ?? null,
    target: 'production preview',
    sidecar: { ...sidecar, base: SIDECAR, runtime },
    environment: env,
    startup,
    snapshots: { home, edgeHover: edgeSnapshot, query: querySnap, cleared: clearSnap },
    scenarios,
    attribution,
    cpu: { hover: hoverCpu.summary, selectUi: selectCpu.summary },
    errors,
    screenshots: [homeShot, mapShot, detailShot, focusShot, edgeHoverShot, edgePinShot, queryShot].map(
      (file) => path.relative(ARTIFACTS, file),
    ),
  }

  writeJson(path.join(dir, 'interaction-p2.json'), result)
  writeJson(path.join(dir, 'interactions.json'), scenarios)
  writeJson(path.join(dir, 'console.json'), errors)
  await testInfo.attach('interaction-p2.json', {
    body: JSON.stringify(result, null, 2),
    contentType: 'application/json',
  })

  const summary = Object.fromEntries(
    Object.entries(scenarios).map(([name, scenario]) => [
      name,
      {
        frames: scenario.frames,
        pointerdown: scenario.inputs.pointerdown,
        pointerup: scenario.inputs.pointerup,
        wheel: scenario.inputs.wheel,
        worstFrame: scenario.worstFrame,
        probe: scenario.probe,
        loafs: scenario.loafs.map((entry) => ({
          duration: entry.duration,
          blocking: entry.blockingDuration,
          scripts: entry.scripts.map((script) => `${script.sourceFunctionName || script.invoker} ${script.duration}ms`),
        })),
        budget: scenario.budget,
      },
    ]),
  )

  console.log(
    JSON.stringify(
      {
        run: path.relative(process.cwd(), dir),
        renderer: env.renderer,
        nodes: home.info?.nodes,
        hoverWorst: {
          frame: scenarios.hover.worstFrame,
          ...attribution.hover,
        },
        selectUiWorst: {
          frame: scenarios.selectUi.worstFrame,
          ...attribution.selectUi,
        },
        summary,
        errors,
      },
      null,
      2,
    ),
  )

  expect(home.info?.nodes, 'field renders every real asset').toBe(sidecar.count)
  expect(home.info?.edges, 'field renders the real edge set').toBeGreaterThan(0)
  expect(scenarios.idle.frames.p95, 'idle p95 frame').toBeLessThan(16.7)
  expect(errors.filter((entry) => entry.type !== 'console'), 'no page or network errors').toHaveLength(0)
  expect(edgeSnapshot.info?.edgeHover, 'edge hover is visible').toBe(1)
  expect(querySnap.lit, 'query lights references').toBeGreaterThan(0)
})
