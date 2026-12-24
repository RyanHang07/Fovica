import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  ARTIFACTS,
  canvasBox,
  ensureDir,
  environment,
  installObservers,
  runId,
  screenshot,
  waitFrames,
  writeJson,
} from './support'

const SIDECAR = process.env.FOVICA_AUDIT_SIDECAR ?? 'http://127.0.0.1:8765'
const TOKEN = process.env.FOVICA_AUDIT_TOKEN ?? 'dev'

// Mirrors of the constants in `src/field/scene.ts`. The camera is the contract
// here: a change to any of these should be a deliberate edit on both sides.
const DEFAULT_YAW = 0.62
const DEFAULT_PITCH = -0.34
const PITCH_LIMIT = 1.25

type Camera = {
  zoom: number
  yaw: number
  pitch: number
  panX: number
  panY: number
  selected: string | null
}

type Point = { x: number; y: number }
type NodePoint = Point & { id: string }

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

async function camera(page: Page): Promise<Camera> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        zoom: number
        yaw: number
        pitch: number
        panX: number
        panY: number
        selectedId: string | null
      }
    }).__fieldScene
    return {
      zoom: scene.zoom,
      yaw: scene.yaw,
      pitch: scene.pitch,
      panX: scene.panX,
      panY: scene.panY,
      selected: scene.selectedId,
    }
  })
}

async function fit(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __fieldScene: { fit: (animate?: boolean) => void } }).__fieldScene.fit(false)
  })
  await waitFrames(page, 4)
  await page.waitForTimeout(200)
}

/** Pointer parallax tilts the render away from the target angles. Zero it so a
    measurement compares the camera, not where the cursor happens to rest. */
async function stillParallax(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        parallaxX: number
        parallaxY: number
        targetParallaxX: number
        targetParallaxY: number
      }
    }).__fieldScene
    scene.parallaxX = 0
    scene.parallaxY = 0
    scene.targetParallaxX = 0
    scene.targetParallaxY = 0
  })
  await waitFrames(page, 3)
}

/** The node a pointer at this screen point would actually hit.

    Picking a node by its own coordinates is not enough: another node can sit
    in front of it, and every gesture resolves through `hitTest`. Return the
    hit, so a test measures the node that select and zoom really act on. */
async function hitNode(page: Page): Promise<NodePoint | null> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        order: { sx: number; sy: number; asset: { id: string } }[]
        hitTest: (x: number, y: number) => { sx: number; sy: number; asset: { id: string } } | null
      }
    }).__fieldScene
    for (const node of scene.order) {
      if (!Number.isFinite(node.sx)) continue
      if (node.sx < 90 || node.sx > window.innerWidth * 0.5) continue
      if (node.sy < 160 || node.sy > window.innerHeight - 120) continue
      const hit = scene.hitTest(node.sx, node.sy)
      if (hit && hit.asset.id === node.asset.id) {
        return { id: hit.asset.id, x: hit.sx, y: hit.sy }
      }
    }
    return null
  })
}

async function nodePosition(page: Page, id: string): Promise<Point | null> {
  return page.evaluate((assetId) => {
    const scene = (window as unknown as {
      __fieldScene: { order: { sx: number; sy: number; asset: { id: string } }[] }
    }).__fieldScene
    const node = scene.order.find((entry) => entry.asset.id === assetId)
    return node ? { x: node.sx, y: node.sy } : null
  }, id)
}

async function onScreenNodes(page: Page): Promise<number> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: { order: { sx: number; sy: number }[] }
    }).__fieldScene
    let visible = 0
    // Left half only: nodes behind the library window do not count as seen.
    for (const node of scene.order) {
      if (
        Number.isFinite(node.sx) &&
        node.sx > 0 &&
        node.sx < window.innerWidth * 0.5 &&
        node.sy > 0 &&
        node.sy < window.innerHeight
      ) {
        visible += 1
      }
    }
    return visible
  })
}

async function panLimits(page: Page): Promise<{ minX: number; maxX: number; minY: number; maxY: number }> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: { panLimits: () => { minX: number; maxX: number; minY: number; maxY: number } }
    }).__fieldScene
    return scene.panLimits()
  })
}

/** A canvas point with no node and no edge under it, so a drag cannot select. */
async function emptyPoint(page: Page): Promise<Point | null> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        hitTest: (x: number, y: number) => unknown
        hitEdge: (x: number, y: number) => unknown
      }
    }).__fieldScene
    for (let y = 160; y < window.innerHeight - 90; y += 36) {
      for (let x = 40; x < window.innerWidth * 0.5; x += 36) {
        if (!scene.hitTest(x, y) && !scene.hitEdge(x, y)) return { x, y }
      }
    }
    return null
  })
}

test('P5 camera: pan, anchored zoom, pitch range and pivot orbit', async ({ page }, testInfo) => {
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)
  const shots = ensureDir(dir, 'screenshots', 'camera')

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
  await page.goto('/?audit=1', { waitUntil: 'domcontentloaded' })
  await page.locator('.fld-main canvas').waitFor({ state: 'visible', timeout: 20000 })
  await page.waitForFunction(
    () => {
      const scene = (window as unknown as { __fieldScene?: { nodes: Map<string, unknown> } }).__fieldScene
      return !!scene && scene.nodes.size > 0
    },
    undefined,
    { timeout: 30000 },
  )
  await waitFrames(page, 10)
  await fit(page)

  const box = await canvasBox(page)
  const toPage = (point: Point): Point => ({ x: box.x + point.x, y: box.y + point.y })
  const findings: Record<string, unknown> = {}
  const files: string[] = []
  const shot = async (name: string) => {
    files.push(await screenshot(page, shots, name))
  }

  // 1. Fit is the reference state: default angles, no pan.
  const fitted = await camera(page)
  expect(fitted.zoom, 'fit has a zoom').toBeGreaterThan(0)
  expect(Math.abs(fitted.yaw - DEFAULT_YAW), 'fit restores the default yaw').toBeLessThan(0.02)
  expect(Math.abs(fitted.pitch - DEFAULT_PITCH), 'fit restores the default pitch').toBeLessThan(0.02)
  expect(Math.abs(fitted.panX), 'fit clears pan x').toBeLessThan(0.5)
  expect(Math.abs(fitted.panY), 'fit clears pan y').toBeLessThan(0.5)
  findings.fitted = fitted

  // 2. Middle drag pans: the camera moves sideways and the angles do not.
  const empty = await emptyPoint(page)
  expect(empty, 'an empty canvas point exists to drag from').not.toBeNull()
  const origin = toPage(empty as Point)
  await stillParallax(page)
  await page.mouse.move(origin.x, origin.y)
  await page.mouse.down({ button: 'middle' })
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(origin.x + step * 14, origin.y + step * 6, { steps: 2 })
  }
  await page.mouse.up({ button: 'middle' })
  await page.waitForTimeout(500)
  const panned = await camera(page)
  expect(Math.abs(panned.yaw - fitted.yaw), 'a pan does not orbit').toBeLessThan(0.005)
  expect(Math.abs(panned.pitch - fitted.pitch), 'a pan does not tilt').toBeLessThan(0.005)
  expect(Math.abs(panned.panX), 'a pan moves the camera sideways').toBeGreaterThan(10)
  findings.panned = panned

  // The clamp keeps the map reachable: push it further and the cloud stops at
  // its own extent instead of leaving the frame for good.
  const pull = { x: box.x + 60, y: box.y + box.height * 0.6 }
  for (let push = 0; push < 10; push += 1) {
    await page.mouse.move(pull.x, pull.y)
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(pull.x + 140, pull.y + 60, { steps: 6 })
    await page.mouse.up({ button: 'middle' })
    await page.waitForTimeout(120)
  }
  await page.waitForTimeout(400)
  const pushed = await camera(page)
  const limits = await panLimits(page)
  expect(pushed.panX, 'pan x stays inside its clamp').toBeGreaterThanOrEqual(limits.minX - 0.5)
  expect(pushed.panX, 'pan x stays inside its clamp').toBeLessThanOrEqual(limits.maxX + 0.5)
  expect(pushed.panY, 'pan y stays inside its clamp').toBeGreaterThanOrEqual(limits.minY - 0.5)
  expect(pushed.panY, 'pan y stays inside its clamp').toBeLessThanOrEqual(limits.maxY + 0.5)
  expect(await onScreenNodes(page), 'much of the cloud stays on screen').toBeGreaterThan(15)
  findings.pushed = { camera: pushed, limits, onScreen: await onScreenNodes(page) }
  await shot('panned-dark')

  // 3. Space + left drag pans too, and a pan release never selects.
  await fit(page)
  const emptySpace = await emptyPoint(page)
  expect(emptySpace, 'a second empty point exists').not.toBeNull()
  const spaceOrigin = toPage(emptySpace as Point)
  await page.mouse.move(spaceOrigin.x, spaceOrigin.y)
  await page.keyboard.down('Space')
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(spaceOrigin.x - step * 12, spaceOrigin.y - step * 5, { steps: 2 })
  }
  await page.mouse.up()
  await page.keyboard.up('Space')
  await page.waitForTimeout(500)
  const spaced = await camera(page)
  expect(Math.abs(spaced.panX), 'Space drag pans').toBeGreaterThan(5)
  expect(Math.abs(spaced.yaw - fitted.yaw), 'Space drag does not orbit').toBeLessThan(0.005)
  expect(spaced.selected, 'Space drag does not select').toBeNull()
  findings.spaced = spaced

  // 4. Wheel zoom holds the node under the pointer in place.
  await fit(page)
  const anchor = await hitNode(page)
  expect(anchor, 'a node is available to anchor on').not.toBeNull()
  const anchorPage = toPage(anchor as NodePoint)
  await page.mouse.move(anchorPage.x, anchorPage.y)
  await page.waitForTimeout(200)
  await stillParallax(page)
  // Re-resolve: hover can shift the screen point, but the hit is the contract.
  const anchorHit = await hitNode(page)
  expect(anchorHit, 'the anchor is still under the pointer').not.toBeNull()
  const anchorId = (anchorHit as NodePoint).id
  const zoomBefore = await camera(page)
  const anchorBefore = await nodePosition(page, anchorId)
  for (let step = 0; step < 3; step += 1) {
    await page.mouse.wheel(0, -220)
    await page.waitForTimeout(120)
  }
  await page.waitForTimeout(600)
  const zoomAfter = await camera(page)
  const anchorAfter = await nodePosition(page, anchorId)
  expect(anchorBefore, 'the anchor node has a position').not.toBeNull()
  expect(anchorAfter, 'the anchor node still has a position').not.toBeNull()
  const drift = Math.hypot(
    (anchorAfter as Point).x - (anchorBefore as Point).x,
    (anchorAfter as Point).y - (anchorBefore as Point).y,
  )
  expect(zoomAfter.zoom, 'the wheel zoomed in').toBeGreaterThan(zoomBefore.zoom * 1.15)
  expect(drift, 'the node under the pointer does not run away').toBeLessThan(6)
  findings.anchoredZoom = { before: zoomBefore, after: zoomAfter, drift }

  // 5. Pitch reaches past the old ±40° limit and stops at ±72°.
  await fit(page)
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5)
  await stillParallax(page)
  await page.keyboard.down('Shift')
  for (let step = 0; step < 6; step += 1) {
    await page.mouse.wheel(0, -400)
    await page.waitForTimeout(80)
  }
  await page.keyboard.up('Shift')
  await page.waitForTimeout(700)
  const steep = await camera(page)
  expect(steep.pitch, 'pitch passes the old 0.7 limit').toBeGreaterThan(0.7)
  expect(steep.pitch, 'pitch stops at the new limit').toBeLessThanOrEqual(PITCH_LIMIT + 0.01)
  await shot('pitch-max-dark')

  await page.keyboard.down('Shift')
  for (let step = 0; step < 12; step += 1) {
    await page.mouse.wheel(0, 400)
    await page.waitForTimeout(60)
  }
  await page.keyboard.up('Shift')
  await page.waitForTimeout(700)
  const under = await camera(page)
  expect(under.pitch, 'pitch reaches the lower limit').toBeLessThan(-0.7)
  expect(under.pitch, 'the lower limit holds').toBeGreaterThanOrEqual(-PITCH_LIMIT - 0.01)
  findings.pitch = { steep: steep.pitch, under: under.pitch }

  // 6. With a selection open, orbiting turns around that node: it keeps its
  //    screen point while the cloud rotates behind it.
  await fit(page)
  const pivot = await hitNode(page)
  expect(pivot, 'a node is available to orbit').not.toBeNull()
  const pivotId = (pivot as NodePoint).id
  const pivotPage = toPage(pivot as NodePoint)
  await page.mouse.click(pivotPage.x, pivotPage.y)
  await page.waitForTimeout(1400)
  await stillParallax(page)
  const orbitBefore = await camera(page)
  const pivotBefore = await nodePosition(page, pivotId)
  expect(orbitBefore.selected, 'the pivot node is selected').toBe(pivotId)
  await page.mouse.move(pivotPage.x, pivotPage.y)
  await page.mouse.down()
  for (let step = 1; step <= 12; step += 1) {
    await page.mouse.move(pivotPage.x + step * 10, pivotPage.y + Math.sin(step / 3) * 6, { steps: 2 })
  }
  await page.mouse.up()
  await page.waitForTimeout(800)
  const orbitAfter = await camera(page)
  const pivotAfter = await nodePosition(page, pivotId)
  const pivotDrift = Math.hypot(
    (pivotAfter as Point).x - (pivotBefore as Point).x,
    (pivotAfter as Point).y - (pivotBefore as Point).y,
  )
  expect(Math.abs(orbitAfter.yaw - orbitBefore.yaw), 'the orbit turned the view').toBeGreaterThan(0.15)
  expect(pivotDrift, 'the selected node stays put while orbiting').toBeLessThan(12)
  findings.pivotOrbit = { before: orbitBefore, after: orbitAfter, drift: pivotDrift }
  await shot('pivot-orbit-dark')

  // 7. Fit is the way home from a panned, tilted, orbited view.
  await page.getByRole('button', { name: 'Fit', exact: true }).click()
  await page.waitForTimeout(1200)
  const home = await camera(page)
  expect(Math.abs(home.yaw - DEFAULT_YAW), 'Fit restores yaw').toBeLessThan(0.02)
  expect(Math.abs(home.pitch - DEFAULT_PITCH), 'Fit restores pitch').toBeLessThan(0.02)
  expect(Math.abs(home.panX), 'Fit clears pan x').toBeLessThan(0.5)
  expect(Math.abs(home.panY), 'Fit clears pan y').toBeLessThan(0.5)
  findings.home = home

  writeJson(`${dir}/camera-p5.json`, {
    run: id,
    environment: await environment(page),
    viewport: { width: box.width, height: box.height },
    findings,
    files,
    errors,
  })
  expect(errors, 'no page errors').toHaveLength(0)
  testInfo.attach('camera-p5.json', { path: `${dir}/camera-p5.json` })
})
