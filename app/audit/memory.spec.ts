import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { CDPSession, Page } from '@playwright/test'
import {
  ARTIFACTS,
  ensureDir,
  environment,
  installObservers,
  orbit,
  runId,
  screenshot,
  startScenario,
  stopScenario,
  waitFrames,
  wheelZoom,
  writeJson,
} from './support'

const SIDECAR = process.env.FOVICA_AUDIT_SIDECAR ?? 'http://127.0.0.1:8765'
const TOKEN = process.env.FOVICA_AUDIT_TOKEN ?? 'dev'

/** Query text that returns an answer with evidence, rotated per lap. */
const QUERIES = [
  'didone',
  'sans',
  'serif display',
  'grotesque',
  'editorial page',
  'poster',
  'didone editorial',
  'humanist sans',
  'blackletter',
  'type specimen',
]

const LAPS = Number(process.env.FOVICA_AUDIT_P6_LAPS ?? 10)
const IDLE_MS = Number(process.env.FOVICA_AUDIT_P6_IDLE_MS ?? 45000)
const SAMPLE_MS = 2500

type Heap = { usedSize: number; totalSize: number; embedderHeapUsedSize: number; backingStorageSize: number }

type Reading = {
  label: string
  heapUsed: number
  heapTotal: number
  domNodes: number
  textures: number
  thumbReady: number
  sceneNodes: number
  edgeObjects: number
  p95: number
  p99: number
  dropped16: number
}

async function sidecarCount(): Promise<number | null> {
  const response = await fetch(`${SIDECAR}/api/v1/assets`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  })
  const body = (await response.json()) as { items: unknown[] }
  return body.items.length
}

/** Force a full GC, then read the heap the browser actually keeps. */
async function forcedHeap(client: CDPSession): Promise<Heap> {
  await client.send('HeapProfiler.collectGarbage')
  return (await client.send('Runtime.getHeapUsage')) as Heap
}

async function frameSample(page: Page): Promise<{ p95: number; p99: number; dropped16: number }> {
  await startScenario(page)
  await page.waitForTimeout(SAMPLE_MS)
  const sample = await stopScenario(page)
  return {
    p95: sample.frames.p95,
    p99: sample.frames.p99,
    dropped16: sample.frames.dropped16,
  }
}

async function read(
  page: Page,
  client: CDPSession,
  label: string,
): Promise<Reading> {
  const heap = await forcedHeap(client)
  const counts = await page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene?: {
        app?: { renderer?: { texture?: { managedTextures?: unknown[] } } }
        nodes?: Map<string, { thumbReady?: boolean }>
        edges?: unknown[]
      }
    }).__fieldScene
    const nodes = scene?.nodes ? Array.from(scene.nodes.values()) : []
    return {
      domNodes: document.getElementsByTagName('*').length,
      textures: scene?.app?.renderer?.texture?.managedTextures?.length ?? -1,
      thumbReady: nodes.filter((node) => node.thumbReady).length,
      sceneNodes: nodes.length,
      edgeObjects: scene?.edges?.length ?? -1,
    }
  })
  const frames = await frameSample(page)
  return {
    label,
    heapUsed: heap.usedSize,
    heapTotal: heap.totalSize,
    domNodes: counts.domNodes,
    textures: counts.textures,
    thumbReady: counts.thumbReady,
    sceneNodes: counts.sceneNodes,
    edgeObjects: counts.edgeObjects,
    ...frames,
  }
}

async function settleThumbnails(page: Page, timeout = 6000): Promise<void> {
  const deadline = Date.now() + timeout
  for (;;) {
    const pending = await page.evaluate(() => {
      const images = Array.from(document.querySelectorAll<HTMLImageElement>('.fld-tile img'))
      return images.filter((image) => {
        const rect = image.getBoundingClientRect()
        const onscreen =
          rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth
        return onscreen && !image.complete
      }).length
    })
    if (pending === 0 || Date.now() > deadline) return
    await page.waitForTimeout(120)
  }
}

/**
 * A page swap keeps pointer input on `<html>` while its view transition plays
 * (A-013), so a click may need a second attempt. Bounded, never a hang.
 */
async function clickTile(page: Page): Promise<boolean> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const target = await page.evaluate(() => {
      const preview = document.querySelector('.fld-main')?.getBoundingClientRect()
      const underPreview = (x: number, y: number) =>
        !!preview && x >= preview.left && x <= preview.right && y >= preview.top && y <= preview.bottom
      for (const tile of Array.from(document.querySelectorAll<HTMLElement>('.fld-tile'))) {
        const box = tile.getBoundingClientRect()
        const x = box.left + box.width / 2
        const y = box.top + box.height / 2
        if (x < 1 || y < 1 || x > window.innerWidth - 1 || y > window.innerHeight - 1) continue
        if (underPreview(x, y)) continue
        const hit = document.elementFromPoint(x, y)
        if (!hit || !(tile === hit || tile.contains(hit) || hit.contains(tile))) continue
        return { x, y }
      }
      return null
    })
    if (target) {
      await page.mouse.click(target.x, target.y)
      await page.waitForTimeout(320)
      if ((await page.locator('.asset-detail').count()) > 0) return true
    }
    await page.waitForTimeout(220)
  }
  return false
}

test('P6 memory and long session', async ({ page }) => {
  test.setTimeout(900000)
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)
  const shots = ensureDir(dir, 'screenshots', 'memory')
  const env = await environment(page)

  const expected = await sidecarCount()
  if (!expected) {
    test.skip(true, `No audit sidecar at ${SIDECAR}; run python audit/runtime.py first.`)
    return
  }

  const errors: { type: string; text: string }[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push({ type: 'console', text: message.text() })
  })
  page.on('pageerror', (error) => errors.push({ type: 'pageerror', text: error.message }))
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/')) {
      errors.push({ type: 'http', text: `${response.status()} ${response.url()}` })
    }
  })

  await installObservers(page)
  const client = await page.context().newCDPSession(page)
  await client.send('Performance.enable').catch(() => {})
  await page.goto('/?audit=1', { waitUntil: 'load' })
  await page.locator('.fld-status-name').waitFor({ state: 'visible', timeout: 15000 })
  await page
    .waitForFunction(
      (count) => {
        const scene = (window as unknown as { __fieldScene?: { nodes?: Map<string, unknown> } }).__fieldScene
        return !!scene?.nodes && scene.nodes.size >= count
      },
      expected,
      { timeout: 20000 },
    )
    .catch(() => {})
  await page.waitForTimeout(1200)
  await settleThumbnails(page)
  await waitFrames(page, 4)

  const readings: Reading[] = []
  readings.push(await read(page, client, 'baseline'))
  await screenshot(page, shots, 'baseline')

  const lapLog: { lap: number; query: string; detail: boolean; tileDetail: boolean }[] = []
  for (let lap = 0; lap < LAPS; lap += 1) {
    const query = QUERIES[lap % QUERIES.length]

    // Query, answer, evidence detail, clear.
    await page.getByRole('searchbox', { name: 'Search the library' }).fill(query)
    await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 15000 })
    await page.waitForTimeout(220)
    let detail = false
    const evidence = page.locator('.ans-evidence-row').first()
    if (await evidence.count()) {
      await evidence.click({ timeout: 8000 }).catch(() => {})
      detail = (await page.locator('.asset-detail').count()) > 0
      if (detail) {
        await page.waitForTimeout(180)
        await page.keyboard.press('Escape')
        await page.locator('.asset-detail').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
      }
    }
    const clear = page.locator('.fld-nav-search-clear')
    if (await clear.count()) await clear.click({ timeout: 8000 }).catch(() => {})
    else await page.getByRole('searchbox', { name: 'Search the library' }).fill('')
    await page.waitForTimeout(220)

    // Zoom in and out, then a page swap with a detail open and close.
    await orbit(page)
    await wheelZoom(page)
    await page.waitForTimeout(200)

    await page.getByRole('tab', { name: 'Library' }).click({ timeout: 8000 })
    await page.locator('.fld-page--library').waitFor({ state: 'visible', timeout: 12000 })
    await settleThumbnails(page)
    const tileDetail = await clickTile(page)
    if (tileDetail) {
      await page.waitForTimeout(180)
      await page.keyboard.press('Escape')
      await page.locator('.asset-detail').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
    }
    await page.getByRole('tab', { name: 'Search' }).click({ timeout: 8000 })
    await page.locator('.fld-answer-dock, .fld-panel-title').first().waitFor({ state: 'visible', timeout: 8000 })
    await page.waitForTimeout(180)

    lapLog.push({ lap, query, detail, tileDetail })
    if ((lap + 1) % 5 === 0) {
      readings.push(await read(page, client, `lap-${lap + 1}`))
    }
  }

  await screenshot(page, shots, 'after-laps')
  // Idle with the field live: a leak or a timer that never stops shows here.
  await page.waitForTimeout(IDLE_MS)
  readings.push(await read(page, client, `idle-${Math.round(IDLE_MS / 1000)}s`))
  await screenshot(page, shots, 'after-idle')

  const baseline = readings[0]
  const last = readings[readings.length - 1]
  // The first lap pays for surfaces that only exist after interaction (answer,
  // detail, Library). Judge leakage from the warmed reading, and keep the raw
  // start-to-end number alongside it.
  const warm = readings.find((row) => row.label === 'lap-5') ?? readings[Math.min(1, readings.length - 1)]
  const heapGrowth = Number((((last.heapUsed - baseline.heapUsed) / baseline.heapUsed) * 100).toFixed(1))
  const warmGrowth = Number((((last.heapUsed - warm.heapUsed) / warm.heapUsed) * 100).toFixed(1))
  const domDrift = last.domNodes - baseline.domNodes
  const domWarmDrift = last.domNodes - warm.domNodes
  const textureDrift = last.textures - baseline.textures
  const textureWarmDrift = last.textures - warm.textures
  const p95Drift = Number((last.p95 - baseline.p95).toFixed(2))

  const failures: string[] = []
  if (warmGrowth > 20) {
    failures.push(
      `heap grew ${warmGrowth}% from the warmed session (${warm.label} ${warm.heapUsed} → ${last.heapUsed} bytes)`,
    )
  }
  if (Math.abs(domWarmDrift) > 20) {
    failures.push(`DOM nodes drifted ${domWarmDrift} after warm-up (${warm.domNodes} → ${last.domNodes})`)
  }
  if (last.sceneNodes !== baseline.sceneNodes) {
    failures.push(`scene nodes ${baseline.sceneNodes} → ${last.sceneNodes}`)
  }
  // Previews load on demand when a tier asks for them, so the baseline at fit
  // can legitimately be 0. Once warm, readiness must not fall back.
  if (last.thumbReady < warm.thumbReady) {
    failures.push(`thumbnails ready fell from ${warm.thumbReady} to ${last.thumbReady}`)
  }
  if (textureWarmDrift > 8) {
    failures.push(
      `managed textures grew by ${textureWarmDrift} after warm-up (${warm.textures} → ${last.textures})`,
    )
  }
  if (p95Drift > 2) {
    failures.push(`p95 frame drifted ${p95Drift} ms (${baseline.p95} → ${last.p95})`)
  }
  const lostDetails = lapLog.filter((lap) => !lap.detail && !lap.tileDetail).length
  if (lostDetails > 0) {
    failures.push(`${lostDetails} of ${LAPS} laps opened no detail`)
  }

  const result = {
    runId: id,
    date: new Date().toISOString(),
    git: process.env.FOVICA_AUDIT_GIT ?? null,
    target: 'production preview',
    environment: env,
    sidecar: { base: SIDECAR, count: expected },
    session: { laps: LAPS, queriesPerLap: 1, zoomsPerLap: 10, idleMs: IDLE_MS, sampleMs: SAMPLE_MS },
    readings,
    delta: {
      heapGrowthPercent: heapGrowth,
      heapUsed: last.heapUsed - baseline.heapUsed,
      domNodes: domDrift,
      textures: textureDrift,
      p95: p95Drift,
      warmedFrom: warm.label,
      warmHeapGrowthPercent: warmGrowth,
      warmDomDrift: domWarmDrift,
      warmTextureDrift: textureWarmDrift,
    },
    lapLog,
    failures,
    errors,
  }
  writeJson(path.join(dir, 'memory-p6.json'), result)
  writeJson(path.join(dir, 'console.json'), errors)

  console.log(
    JSON.stringify(
      {
        run: path.relative(process.cwd(), dir),
        renderer: env.renderer,
        readings: readings.map((row) => ({
          ...row,
          heapUsed: Math.round(row.heapUsed / 1024),
          heapTotal: Math.round(row.heapTotal / 1024),
        })),
        delta: result.delta,
        lapLog,
        failures,
        errors,
      },
      null,
      2,
    ),
  )

  expect(errors, 'no console, page or HTTP errors').toHaveLength(0)
  expect(failures, 'no leak, unbounded growth or frame decay').toHaveLength(0)
})
