import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  ARTIFACTS,
  ensureDir,
  environment,
  fieldSnapshot,
  installObservers,
  measureStartup,
  runId,
  screenshot,
  waitFrames,
  writeJson,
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

async function setZoom(page: Page, zoom: number): Promise<void> {
  await page.evaluate((value) => {
    const scene = (window as unknown as {
      __fieldScene: { zoom: number; targetZoom: number; focusMove: unknown }
    }).__fieldScene
    scene.focusMove = null
    scene.zoom = value
    scene.targetZoom = value
  }, zoom)
  await waitFrames(page, 20)
  await page.waitForTimeout(300)
}

async function focusNode(page: Page, zoom: number): Promise<void> {
  await page.evaluate((value) => {
    const scene = (window as unknown as {
      __fieldScene: {
        order: { homeX: number; homeY: number; sx: number; sy: number }[]
        focusOn: (x: number, y: number, zoom: number) => void
      }
    }).__fieldScene
    const placed = scene.order.filter(
      (node) =>
        Number.isFinite(node.sx) && node.sx > 40 && node.sx < window.innerWidth * 0.5 && node.sy > 80,
    )
    const node = placed[Math.floor(placed.length / 2)] ?? scene.order[0]
    scene.focusOn(node.homeX, node.homeY, value)
  }, zoom)
  await page.waitForTimeout(1000)
}

async function setEdgeBrightness(page: Page, value: number): Promise<void> {
  await page.evaluate((next) => {
    ;(window as unknown as { __fieldScene: { setEdgeBrightness: (v: number) => void } }).__fieldScene.setEdgeBrightness(
      next,
    )
  }, value)
  await waitFrames(page, 6)
}

test('P3 clarity: zoom tiers, themes, selection and query', async ({ page }, testInfo) => {
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)
  const shots = ensureDir(dir, 'screenshots', 'clarity')

  const count = await assetCount()
  if (!count) {
    test.skip(true, `No audit sidecar at ${SIDECAR}; run python audit/runtime.py first.`)
    return
  }

  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  await installObservers(page)
  await measureStartup(page, count, { query: false })
  await waitFrames(page, 40)
  const env = await environment(page)

  const snapshots: Record<string, unknown> = {}
  const files: string[] = []
  const shot = async (name: string) => {
    files.push(await screenshot(page, shots, name))
    snapshots[name] = await fieldSnapshot(page)
  }

  const forceDots = async (dots: boolean) => {
    await page.evaluate((enabled) => {
      const scene = (window as unknown as {
        __fieldScene: { order: { thumbReady: boolean }[] }
      }).__fieldScene
      for (const node of scene.order) node.thumbReady = !enabled
    }, dots)
    await waitFrames(page, 6)
    await page.waitForTimeout(200)
  }

  // The fitted overview is the region tier (zoom ~1.03): every node carries a
  // thumbnail. This is the state the user lands in.
  await shot('home-region-dark')

  // Diagnostic: force the dot fallback to show what the glossy preview path is
  // hiding. This is instrumentation, not a fix.
  await forceDots(true)
  await shot('home-dots-fallback-dark')
  await forceDots(false)

  // Edge brightness at its top setting: N10 shipped this slider to make the
  // base web legible over thumbnails.
  await setEdgeBrightness(page, 3)
  await shot('home-region-dark-edges-3x')
  await setEdgeBrightness(page, 1)

  await setZoom(page, 0.25)
  await shot('library-dots-dark')

  await setZoom(page, 0.9)
  await shot('region-thumbs-dark')

  await focusNode(page, 2.2)
  await shot('asset-tier-dark')

  // Selection at close range: halo, neighbourhood, label, detail panel.
  const point = await page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: { order: { sx: number; sy: number; homeX: number; homeY: number }[] }
    }).__fieldScene
    const placed = scene.order.filter(
      (node) => node.sx > 80 && node.sx < window.innerWidth * 0.5 && node.sy > 120 && node.sy < window.innerHeight - 120,
    )
    const node = placed[Math.floor(placed.length / 2)]
    return node ? { x: node.sx, y: node.sy } : null
  })
  if (point) {
    await page.mouse.click(point.x, point.y)
    await page.locator('.fld-panel-detail .asset-detail').waitFor({ state: 'visible', timeout: 8000 })
    await page.waitForTimeout(600)
    await shot('selection-asset-dark')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
  }

  // Clear the selection through the app's own path: click empty field.
  const empty = await page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        hitTest: (x: number, y: number) => unknown
        hitEdge: (x: number, y: number) => unknown
      }
    }).__fieldScene
    for (let y = 140; y < window.innerHeight - 140; y += 24) {
      for (let x = 60; x < window.innerWidth * 0.5; x += 24) {
        if (!scene.hitTest(x, y) && !scene.hitEdge(x, y)) return { x, y }
      }
    }
    return null
  })
  if (empty) {
    await page.mouse.click(empty.x, empty.y)
    await page.waitForTimeout(400)
  }

  // Query lens at the home tier: lit nodes, hull and dimmed remainder.
  await page.evaluate(() => {
    ;(window as unknown as { __fieldScene: { fit: (animate?: boolean) => void } }).__fieldScene.fit(false)
  })
  await page.waitForTimeout(500)
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
  await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 10000 })
  await page.waitForTimeout(1200)
  await shot('query-didone-dark')
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('')
  await page.waitForTimeout(600)

  // Light mode. The map re-tints; the field and the window must both hold up.
  const menu = page.getByRole('button', { name: 'Menu' })
  const closeMenu = async () => {
    const scrim = page.locator('.fld-menu-scrim')
    if (await scrim.isVisible()) await scrim.click({ position: { x: 4, y: 4 } })
  }
  await menu.click()
  await page.getByRole('menuitem', { name: 'Light mode' }).click()
  // The theme item does not close the menu (unlike the page items), so close it
  // through the scrim; the open menu's scrim covers the Menu button itself.
  await closeMenu()
  await page.waitForTimeout(700)
  await shot('home-region-light')
  await focusNode(page, 2.2)
  await shot('asset-tier-light')

  await menu.click()
  await page.getByRole('menuitem', { name: 'Dark mode' }).click()
  await closeMenu()
  await page.waitForTimeout(500)

  const luminanceScript = path.resolve(process.cwd(), '..', 'audit', 'luminance.py')
  let luminance: unknown = null
  if (fs.existsSync(luminanceScript)) {
    try {
      execFileSync(process.env.PYTHON ?? 'python', [luminanceScript, shots], { stdio: 'pipe' })
      luminance = JSON.parse(fs.readFileSync(path.join(shots, 'luminance.json'), 'utf8'))
    } catch (error) {
      luminance = { error: String(error) }
    }
  }

  const result = {
    runId: id,
    date: new Date().toISOString(),
    git: process.env.FOVICA_AUDIT_GIT ?? null,
    target: 'production preview',
    environment: env,
    snapshots,
    luminance,
    errors,
    screenshots: files.map((file) => path.relative(ARTIFACTS, file)),
  }
  writeJson(path.join(dir, 'clarity-p3.json'), result)
  await testInfo.attach('clarity-p3.json', {
    body: JSON.stringify(result, null, 2),
    contentType: 'application/json',
  })
  console.log(JSON.stringify({ run: path.relative(process.cwd(), dir), snapshots, luminance, errors }, null, 2))

  expect(errors, 'no page errors').toHaveLength(0)
  expect((snapshots['home-region-dark'] as { info?: { nodes?: number } }).info?.nodes).toBe(count)
})
