import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import {
  ARTIFACTS,
  ensureDir,
  environment,
  fieldSnapshot,
  frameStats,
  hoverSweep,
  installObservers,
  measureStartup,
  orbit,
  resetLongTasks,
  round,
  runId,
  screenshot,
  selectNode,
  startScenario,
  stopScenario,
  wheelZoom,
  writeJson,
  type InputSample,
  type LongTask,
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

function latency(inputs: InputSample[], type: string): { count: number; p50: number; p95: number; max: number } {
  const values = inputs.filter((input) => input.type === type).map((input) => input.latency).sort((a, b) => a - b)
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
  frames: ReturnType<typeof frameStats>
  input: { pointerdown: ReturnType<typeof latency>; wheel: ReturnType<typeof latency> }
  longTasks: LongTask[]
}

async function runScenario(
  page: import('@playwright/test').Page,
  action: () => Promise<void>,
): Promise<ScenarioResult> {
  await resetLongTasks(page)
  await startScenario(page)
  await action()
  const sample = await stopScenario(page)
  return {
    frames: sample.frames,
    input: {
      pointerdown: latency(sample.inputs, 'pointerdown'),
      wheel: latency(sample.inputs, 'wheel'),
    },
    longTasks: sample.longTasks,
  }
}

test('P0 baseline: real library, startup, map interaction, screenshots', async ({ page }, testInfo) => {
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)
  const shots = ensureDir(dir, 'screenshots', 'baseline')

  const sidecar = await sidecarAssets()
  if (!sidecar) {
    test.skip(true, `No audit sidecar at ${SIDECAR}; run python audit/runtime.py first.`)
    return
  }
  expect(sidecar.count, 'real library size').toBeGreaterThan(0)

  const errors: { type: string; text: string }[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push({ type: 'console', text: message.text() })
  })
  page.on('pageerror', (error) => errors.push({ type: 'pageerror', text: error.message }))
  page.on('requestfailed', (request) => {
    errors.push({ type: 'requestfailed', text: `${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}` })
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/')) {
      errors.push({ type: 'http', text: `${response.status()} ${response.url()}` })
    }
  })

  await installObservers(page)
  const startup = await measureStartup(page, sidecar.count)

  await expect(page.locator('.fv-fixture-banner'), 'production build shows no fixture').toHaveCount(0)
  await expect(page.locator('.fld-status-name')).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('')
  await page.waitForTimeout(600)

  const env = await environment(page)
  const startupLongTasks = await page.evaluate(
    () => (window as unknown as { __audit: { longTasks: LongTask[] } }).__audit.longTasks.slice(),
  )
  const home = await fieldSnapshot(page)
  const homeShot = await screenshot(page, shots, 'home-1440x900')

  const scenarios: Record<string, ScenarioResult> = {}

  scenarios.idle = await runScenario(page, async () => {
    await page.waitForTimeout(3000)
  })

  scenarios.orbit = await runScenario(page, async () => {
    await orbit(page)
    await page.waitForTimeout(250)
  })

  scenarios.zoom = await runScenario(page, async () => {
    await wheelZoom(page)
    await page.waitForTimeout(250)
  })

  scenarios.hover = await runScenario(page, async () => {
    await hoverSweep(page)
    await page.waitForTimeout(250)
  })

  scenarios.select = await runScenario(page, async () => {
    const clicked = await selectNode(page)
    if (!clicked) throw new Error('no node available to select')
    await page.locator('.fld-panel-detail .asset-detail').waitFor({ state: 'visible', timeout: 8000 })
    await page.waitForTimeout(300)
  })
  const detailShot = await screenshot(page, shots, 'detail-1440x900')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)

  scenarios.query = await runScenario(page, async () => {
    await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
    await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 10000 })
    await page.waitForTimeout(1200)
  })
  const querySnap = await fieldSnapshot(page)
  const queryShot = await screenshot(page, shots, 'query-didone-1440x900')
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('')
  await page.waitForTimeout(500)

  const runtimePath = path.resolve(process.cwd(), '..', 'audit', '.work', 'runtime.json')
  const runtime = fs.existsSync(runtimePath) ? JSON.parse(fs.readFileSync(runtimePath, 'utf8')) : null

  const result = {
    runId: id,
    date: new Date().toISOString(),
    git: process.env.FOVICA_AUDIT_GIT ?? null,
    target: 'production preview',
    sidecar: { ...sidecar, base: SIDECAR, runtime },
    environment: env,
    startup: { ...startup, longTasks: startupLongTasks },
    snapshots: { home, query: querySnap },
    scenarios,
    errors,
    screenshots: [homeShot, detailShot, queryShot].map((file) => path.relative(ARTIFACTS, file)),
  }

  writeJson(path.join(dir, 'run.json'), result)
  writeJson(path.join(dir, 'startup.json'), result.startup)
  writeJson(path.join(dir, 'interactions.json'), scenarios)
  writeJson(path.join(dir, 'console.json'), errors)
  await testInfo.attach('run.json', { body: JSON.stringify(result, null, 2), contentType: 'application/json' })

  console.log(
    JSON.stringify(
      {
        run: path.relative(process.cwd(), dir),
        renderer: env.renderer,
        nodes: home.info?.nodes,
        startup,
        idleFrames: scenarios.idle.frames,
        orbitFrames: scenarios.orbit.frames,
        zoomFrames: scenarios.zoom.frames,
        hoverFrames: scenarios.hover.frames,
        selectFrames: scenarios.select.frames,
        queryFrames: scenarios.query.frames,
        errors,
      },
      null,
      2,
    ),
  )

  expect(home.info?.nodes, 'field renders every real asset').toBe(sidecar.count)
  expect(scenarios.idle.frames.p95, 'idle p95 frame').toBeLessThan(16.7)
  expect(errors.filter((entry) => entry.type !== 'console'), 'no page or network errors').toHaveLength(0)
})
