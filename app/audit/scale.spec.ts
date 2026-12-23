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

/**
 * Phase 1 gate: the map at 500 nodes (decision 6).
 *
 * Run against the throwaway synthetic 500-node library from `audit/synthetic.py`
 * and the real sidecar/library:
 *
 *   python audit/runtime.py --db audit/.work/synthetic-500.db \
 *     --library "%APPDATA%/com.fovica.app/library" --work audit/.work/runtime-500
 *   cd app; npm run build; npx vite preview --port 4173 --strictPort
 *   $env:FOVICA_AUDIT_NO_SERVER='1'
 *   npx playwright test -c playwright.audit.config.ts scale.spec.ts
 *
 * It measures the things that only break above 120 nodes: node packing and
 * group separation, edge selection under the fixed budget, focus-label
 * collisions and the thumbnail tiers at scale.
 */

const SIDECAR = process.env.FOVICA_AUDIT_SIDECAR ?? 'http://127.0.0.1:8765'
const TOKEN = process.env.FOVICA_AUDIT_TOKEN ?? 'dev'

type Packing = {
  count: number
  placed: number
  exposedWidth: number
  mapHeight: number
  span: { w: number; h: number }
  occupiedFraction: number
  nearestPair: number
  pairsUnder8: number
  pairsUnder10: number
  minGap3D: number
  pairs3DUnder30: number
  distinctMarks: number
  sameRegionNearest: number
  nearestPurity: number
  centroidAccuracy: number
  regions: Record<string, { count: number; cx: number; cy: number; spread: number }>
}

type EdgeReport = {
  budget: number
  visible: number
  regionsTouched: string[]
  regionsWithEdges: string[]
  nodesTouched: number
  coveragePerEdge: number
  maxDegree: number
  sameRegionShare: number
}

type LabelReport = {
  text: string
  sub: string
  labelBox: { x: number; y: number; w: number; h: number }
  subBox: { x: number; y: number; w: number; h: number }
  boxesOverlap: boolean
  boxOverlapsSub: boolean
  insideExposedMap: boolean
  nodeDotsUnder: number
  hitDiscsUnder: number
}

async function sidecarCount(): Promise<number | null> {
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

async function measurePacking(page: Page): Promise<Packing> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        order: {
          x: number
          y: number
          z: number
          sx: number
          sy: number
          asset: { id: string; region: string }
        }[]
        width: number
        height: number
        insetRight: number
        insetTop: number
        insetBottom: number
      }
    }).__fieldScene
    const nodes = scene.order
    const placed = nodes.filter((node) => node.sx > -9000)
    const exposedWidth = scene.width - scene.insetRight
    const mapHeight = scene.height - scene.insetTop - scene.insetBottom
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const node of placed) {
      minX = Math.min(minX, node.sx)
      maxX = Math.max(maxX, node.sx)
      minY = Math.min(minY, node.sy)
      maxY = Math.max(maxY, node.sy)
    }
    let nearestPair = Infinity
    let pairsUnder8 = 0
    let pairsUnder10 = 0
    let minGap3D = Infinity
    let pairs3DUnder30 = 0
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        const distance = Math.hypot(placed[i].sx - placed[j].sx, placed[i].sy - placed[j].sy)
        if (distance < nearestPair) nearestPair = distance
        if (distance < 8) pairsUnder8 += 1
        if (distance < 10) pairsUnder10 += 1
        const gap3D = Math.hypot(
          placed[i].x - placed[j].x,
          placed[i].y - placed[j].y,
          placed[i].z - placed[j].z,
        )
        if (gap3D < minGap3D) minGap3D = gap3D
        if (gap3D < 30) pairs3DUnder30 += 1
      }
    }
    // Distinct marks: points at least 8 px apart count separately.
    let distinctMarks = 0
    const seen: Array<[number, number]> = []
    for (const node of placed) {
      if (!seen.some(([x, y]) => Math.hypot(node.sx - x, node.sy - y) < 8)) {
        seen.push([node.sx, node.sy])
        distinctMarks += 1
      }
    }
    const regionPoints = new Map<string, { x: number; y: number }[]>()
    for (const node of placed) {
      const list = regionPoints.get(node.asset.region)
      if (list) list.push({ x: node.sx, y: node.sy })
      else regionPoints.set(node.asset.region, [{ x: node.sx, y: node.sy }])
    }
    const centroids = new Map<string, { x: number; y: number }>()
    const regions: Record<string, { count: number; cx: number; cy: number; spread: number }> = {}
    for (const [name, points] of regionPoints) {
      const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length
      const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length
      centroids.set(name, { x: cx, y: cy })
      let spread = 0
      for (const point of points) spread = Math.max(spread, Math.hypot(point.x - cx, point.y - cy))
      regions[name] = { count: points.length, cx, cy, spread }
    }
    let sameRegionNearest = 0
    let centroidCorrect = 0
    for (let i = 0; i < placed.length; i += 1) {
      const node = placed[i]
      let best = Infinity
      let bestRegion = ''
      for (let j = 0; j < placed.length; j += 1) {
        if (i === j) continue
        const other = placed[j]
        const distance = Math.hypot(node.sx - other.sx, node.sy - other.sy)
        if (distance < best) {
          best = distance
          bestRegion = other.asset.region
        }
      }
      if (bestRegion === node.asset.region) sameRegionNearest += 1
      let bestCentroid = Infinity
      let nearestCentroid = ''
      for (const [name, centroid] of centroids) {
        const distance = Math.hypot(node.sx - centroid.x, node.sy - centroid.y)
        if (distance < bestCentroid) {
          bestCentroid = distance
          nearestCentroid = name
        }
      }
      if (nearestCentroid === node.asset.region) centroidCorrect += 1
    }
    return {
      count: nodes.length,
      placed: placed.length,
      exposedWidth,
      mapHeight,
      span: {
        w: Math.round((maxX - minX) * 10) / 10,
        h: Math.round((maxY - minY) * 10) / 10,
      },
      occupiedFraction:
        Math.round(((maxX - minX) * (maxY - minY) * 100) / (exposedWidth * mapHeight)) / 100,
      nearestPair: Math.round(nearestPair * 100) / 100,
      pairsUnder8,
      pairsUnder10,
      minGap3D: Math.round(minGap3D * 100) / 100,
      pairs3DUnder30,
      distinctMarks,
      sameRegionNearest,
      nearestPurity: Math.round((sameRegionNearest / placed.length) * 1000) / 1000,
      centroidAccuracy: Math.round((centroidCorrect / placed.length) * 1000) / 1000,
      regions,
    }
  })
}

async function measureEdges(page: Page): Promise<EdgeReport> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        edges: { source: string; target: string }[]
        allEdges: { source: string; target: string }[]
        edgeTierBudget: number
        nodes: Map<string, { asset: { region: string } }>
      }
    }).__fieldScene
    const visible = scene.edges
    const regionOf = (id: string) => scene.nodes.get(id)?.asset.region ?? 'unknown'
    const touched = new Set<string>()
    const degree = new Map<string, number>()
    const regionsTouched = new Set<string>()
    let sameRegion = 0
    for (const edge of visible) {
      touched.add(edge.source)
      touched.add(edge.target)
      degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1)
      degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1)
      regionsTouched.add(regionOf(edge.source))
      regionsTouched.add(regionOf(edge.target))
      if (regionOf(edge.source) === regionOf(edge.target)) sameRegion += 1
    }
    const regionsWithEdges = new Set<string>()
    for (const edge of scene.allEdges) {
      regionsWithEdges.add(regionOf(edge.source))
      regionsWithEdges.add(regionOf(edge.target))
    }
    return {
      budget: scene.edgeTierBudget,
      visible: visible.length,
      regionsTouched: [...regionsTouched].sort(),
      regionsWithEdges: [...regionsWithEdges].sort(),
      nodesTouched: touched.size,
      coveragePerEdge: visible.length
        ? Math.round((touched.size / visible.length) * 100) / 100
        : 0,
      maxDegree: Math.max(0, ...degree.values()),
      sameRegionShare: visible.length
        ? Math.round((sameRegion / visible.length) * 1000) / 1000
        : 1,
    }
  })
}

async function measureLabel(page: Page): Promise<LabelReport> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        order: {
          sx: number
          sy: number
          markR: number
          hitRadius: number
          asset: { id: string }
        }[]
        selectedId: string | null
        hoveredId: string | null
        label: {
          text: string
          position: { x: number; y: number }
          width: number
          height: number
          visible: boolean
        }
        labelSub: {
          text: string
          position: { x: number; y: number }
          width: number
          height: number
          visible: boolean
        }
        width: number
        height: number
        insetRight: number
      }
    }).__fieldScene
    const label = scene.label
    const sub = scene.labelSub
    // Both texts anchor at (0, 0.5), so position.y is the box centre.
    const labelBox = {
      x: label.position.x,
      y: label.position.y - label.height / 2,
      w: label.width,
      h: label.height,
    }
    const subBox = {
      x: sub.position.x,
      y: sub.position.y - (sub.visible ? sub.height / 2 : 0),
      w: sub.visible ? sub.width : 0,
      h: sub.visible ? sub.height : 0,
    }
    const overlap = (
      a: { x: number; y: number; w: number; h: number },
      b: { x: number; y: number; w: number; h: number },
    ) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
    const rectCircle = (
      rect: { x: number; y: number; w: number; h: number },
      cx: number,
      cy: number,
      radius: number,
    ) => {
      const nx = Math.max(rect.x, Math.min(cx, rect.x + rect.w))
      const ny = Math.max(rect.y, Math.min(cy, rect.y + rect.h))
      return Math.hypot(cx - nx, cy - ny) <= radius
    }
    const focus = scene.selectedId ?? scene.hoveredId
    let nodeDotsUnder = 0
    let hitDiscsUnder = 0
    if (focus) {
      for (const node of scene.order) {
        if (node.asset.id === focus || node.sx < -9000) continue
        if (rectCircle(labelBox, node.sx, node.sy, Math.max(3, node.markR))) nodeDotsUnder += 1
        if (rectCircle(labelBox, node.sx, node.sy, node.hitRadius)) hitDiscsUnder += 1
        if (sub.visible) {
          if (rectCircle(subBox, node.sx, node.sy, Math.max(3, node.markR))) nodeDotsUnder += 1
          if (rectCircle(subBox, node.sx, node.sy, node.hitRadius)) hitDiscsUnder += 1
        }
      }
    }
    const right = scene.width - scene.insetRight
    const insideExposedMap =
      labelBox.x >= 0 &&
      labelBox.y >= 0 &&
      labelBox.x + labelBox.w <= right &&
      labelBox.y + labelBox.h <= scene.height &&
      (!sub.visible || (subBox.x >= 0 && subBox.x + subBox.w <= right && subBox.y + subBox.h <= scene.height))
    return {
      text: label.text,
      sub: sub.text,
      labelBox: {
        x: Math.round(labelBox.x),
        y: Math.round(labelBox.y),
        w: Math.round(labelBox.w),
        h: Math.round(labelBox.h),
      },
      subBox: {
        x: Math.round(subBox.x),
        y: Math.round(subBox.y),
        w: Math.round(subBox.w),
        h: Math.round(subBox.h),
      },
      boxesOverlap: overlap(labelBox, subBox),
      boxOverlapsSub: sub.visible && overlap(labelBox, subBox),
      insideExposedMap,
      nodeDotsUnder,
      hitDiscsUnder,
    }
  })
}

async function focusDenseNode(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        order: { sx: number; sy: number; asset: { id: string } }[]
        width: number
        height: number
        insetRight: number
        hitTest: (x: number, y: number) => { asset: { id: string } } | null
        setHighlight: (
          lit: Set<string>,
          selectedId: string | null,
          hoveredId: string | null,
          queryRegion?: string | null,
        ) => void
      }
    }).__fieldScene
    // Pick a node in the densest part of the exposed map: a node with the most
    // neighbours within 120 px, which is where a label is most likely to land
    // on another mark.
    let best: { id: string; score: number } | null = null
    for (const node of scene.order) {
      if (node.sx < 60 || node.sx > scene.width - scene.insetRight - 60) continue
      if (node.sy < 140 || node.sy > scene.height - 60) continue
      const hit = scene.hitTest(node.sx, node.sy)
      if (!hit || hit.asset.id !== node.asset.id) continue
      let score = 0
      for (const other of scene.order) {
        if (Math.hypot(other.sx - node.sx, other.sy - node.sy) < 120) score += 1
      }
      if (!best || score > best.score) best = { id: node.asset.id, score }
    }
    if (best) scene.setHighlight(new Set(), best.id, null)
    return best?.id ?? null
  })
}

/** Return node/asset layout metrics after an orbit, without changing the camera. */
async function orbitTo(page: Page, yaw: number, pitch: number): Promise<Packing> {
  await page.evaluate(
    ({ nextYaw, nextPitch }) => {
      const scene = (window as unknown as {
        __fieldScene: {
          targetYaw: number
          targetPitch: number
          yaw: number
          pitch: number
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
      scene.yaw = nextYaw
      scene.pitch = nextPitch
      scene.targetYaw = nextYaw
      scene.targetPitch = nextPitch
    },
    { nextYaw: yaw, nextPitch: pitch },
  )
  await waitFrames(page, 6)
  await page.waitForTimeout(200)
  return measurePacking(page)
}

test('Phase 1 scale gate: map packing, edges, labels and tiers', async ({ page }, testInfo) => {
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)
  const shots = ensureDir(dir, 'screenshots', 'scale')
  const shot = (name: string) => screenshot(page, shots, name)

  const count = await sidecarCount()
  if (!count) {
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
  const startup = await measureStartup(page, count, { query: false })
  await waitFrames(page, 30)
  await page.waitForTimeout(600)

  const env = await environment(page)
  const home = await fieldSnapshot(page)
  const packing = await measurePacking(page)
  const edges = await measureEdges(page)
  const homeShot = await screenshot(page, shots, 'home')

  // Label collision at the densest point of the fitted overview.
  const denseId = await focusDenseNode(page)
  await page.waitForTimeout(500)
  const label = await measureLabel(page)
  const labelShot = await screenshot(page, shots, 'label-dense')
  if (denseId) {
    await page.evaluate(() => {
      const scene = (window as unknown as {
        __fieldScene: {
          setHighlight: (
            lit: Set<string>,
            selectedId: string | null,
            hoveredId: string | null,
          ) => void
        }
      }).__fieldScene
      scene.setHighlight(new Set(), null, null)
    })
  }
  await page.waitForTimeout(300)

  // Orbit to a few angles and recheck packing: 3D separation should hold up
  // when the cloud turns, not only at the default camera.
  const orbits: Record<string, Packing> = {}
  for (const [name, yaw, pitch] of [
    ['back', 0.62 + Math.PI / 2, -0.34],
    ['side', 0.62 + Math.PI, -0.1],
    ['top', 0.62, 0.55],
  ] as const) {
    orbits[name] = await orbitTo(page, yaw, pitch)
  }
  await shot(page, shots, 'orbit-top')
  await page.evaluate(() => {
    ;(window as unknown as { __fieldScene: { fit: (animate?: boolean) => void } }).__fieldScene.fit(false)
  })
  await waitFrames(page, 8)
  await page.waitForTimeout(300)

  // Region tier: thumbnails cross in above 1.5x fit zoom.
  await page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: { fitRef: number; zoom: number; targetZoom: number; focusMove: unknown }
    }).__fieldScene
    scene.focusMove = null
    scene.zoom = scene.fitRef * 1.7
    scene.targetZoom = scene.fitRef * 1.7
  })
  await page.waitForTimeout(800)
  const thumbnailWait = await page
    .waitForFunction(
      () => {
        const scene = (window as unknown as {
          __fieldScene: {
            order: { sx: number; sy: number; thumbReady: boolean; thumbRequested: boolean }[]
            width: number
            height: number
            insetRight: number
            imageMix: number
          }
        }).__fieldScene
        if (scene.imageMix < 0.8) return false
        const onScreen = scene.order.filter(
          (node) =>
            node.sx > 0 &&
            node.sy > 0 &&
            node.sx < scene.width - scene.insetRight &&
            node.sy < scene.height,
        )
        return onScreen.length > 0 && onScreen.every((node) => node.thumbReady)
      },
      undefined,
      { timeout: 20000 },
    )
    .then(() => true)
    .catch(() => false)
  const region = await fieldSnapshot(page)
  const regionThumbState = await page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        order: { sx: number; sy: number; thumbReady: boolean; id: string }[]
        width: number
        height: number
        insetRight: number
        zoom: number
        fitRef: number
        imageMix: number
        relativeZoom: () => number
      }
    }).__fieldScene
    const onScreen = scene.order.filter(
      (node) =>
        node.sx > 0 &&
        node.sy > 0 &&
        node.sx < scene.width - scene.insetRight &&
        node.sy < scene.height,
    )
    return {
      relativeZoom: Math.round(scene.relativeZoom() * 100) / 100,
      imageMix: Math.round(scene.imageMix * 100) / 100,
      onScreen: onScreen.length,
      ready: onScreen.filter((node) => node.thumbReady).length,
    }
  })
  const regionShot = await screenshot(page, shots, 'region-tier')

  // Detail tier: close inspection.
  await page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: { fitRef: number; zoom: number; targetZoom: number; focusMove: unknown }
    }).__fieldScene
    scene.focusMove = null
    scene.zoom = scene.fitRef * 2.8
    scene.targetZoom = scene.fitRef * 2.8
  })
  await page.waitForTimeout(700)
  const detail = await fieldSnapshot(page)
  const detailShot = await screenshot(page, shots, 'detail-tier')

  // Query at scale: the answer must still light the matching group.
  await page.evaluate(() => {
    ;(window as unknown as { __fieldScene: { fit: (animate?: boolean) => void } }).__fieldScene.fit(false)
  })
  await waitFrames(page, 6)
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
  await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 10000 })
  await page.waitForTimeout(1500)
  const query = await fieldSnapshot(page)
  const queryShot = await screenshot(page, shots, 'query-didone')
  // The query focus label sits on the lit group: check it too.
  const queryLabel = await page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: {
        label: { position: { x: number; y: number }; width: number; height: number; visible: boolean; alpha: number }
        labelSub: { position: { x: number; y: number }; width: number; height: number; visible: boolean; alpha: number }
      }
    }).__fieldScene
    return {
      label: {
        x: scene.label.position.x,
        y: scene.label.position.y - scene.label.height / 2,
        w: scene.label.width,
        h: scene.label.height,
        visible: scene.label.visible,
        alpha: Math.round(scene.label.alpha * 100) / 100,
      },
      sub: {
        x: scene.labelSub.position.x,
        y: scene.labelSub.position.y - scene.labelSub.height / 2,
        w: scene.labelSub.width,
        h: scene.labelSub.height,
        visible: scene.labelSub.visible,
      },
    }
  })

  const result = {
    runId: id,
    date: new Date().toISOString(),
    target: 'production preview',
    scale: count,
    environment: env,
    startup,
    snapshots: { home, region, detail, query },
    packing,
    orbits,
    edges,
    label,
    denseId,
    queryLabel,
    thumbnailWait,
    regionThumbState,
    errors,
    screenshots: [homeShot, labelShot, regionShot, detailShot, queryShot].map((file) =>
      file.split(/[\\/]/).pop(),
    ),
  }
  const artifactName = `scale-${count}.json`
  writeJson(`${dir}/${artifactName}`, result)
  await testInfo.attach(artifactName, {
    body: JSON.stringify(result, null, 2),
    contentType: 'application/json',
  })
  console.log(
    JSON.stringify(
      {
        run: id,
        scale: count,
        startup,
        packing,
        orbits: Object.fromEntries(
          Object.entries(orbits).map(([name, value]) => [
            name,
            {
              nearestPair: value.nearestPair,
              pairsUnder8: value.pairsUnder8,
              nearestPurity: value.nearestPurity,
              centroidAccuracy: value.centroidAccuracy,
            },
          ]),
        ),
        edges,
        label,
        thumbnailWait,
        regionThumbState,
        errors,
      },
      null,
      2,
    ),
  )

  expect(home.info?.nodes, 'field renders every synthetic node').toBe(count)
  expect(errors, 'no console, page, network or HTTP errors').toHaveLength(0)

  // Fit overview: every mark distinct, groups compact and centred on their own
  // group, and the cloud fits inside the exposed map.
  expect(packing.placed, 'every node is placed').toBe(count)
  expect(packing.distinctMarks, 'every node has a distinct screen mark').toBe(count)
  expect(packing.pairsUnder8, 'no two marks collapse into one at fit').toBe(0)
  expect(packing.pairsUnder10, 'marks stay clear of each other at fit').toBe(0)
  expect(packing.nearestPair, 'nearest pair at fit').toBeGreaterThanOrEqual(10)
  expect(packing.minGap3D, '3D gap survives the renderer packing passes').toBeGreaterThanOrEqual(30)
  expect(packing.nearestPurity, 'groups stay coherent at fit').toBeGreaterThanOrEqual(0.95)
  expect(packing.centroidAccuracy, 'nodes sit nearest their own group centre').toBeGreaterThanOrEqual(0.95)
  expect(packing.occupiedFraction, 'cloud fills the exposed map without spilling').toBeLessThanOrEqual(0.7)

  // Edges: full budget, every group represented, wide node coverage, degree
  // capped so hubs cannot swallow the budget, and local links dominate.
  expect(edges.budget, 'library edge budget').toBe(120)
  expect(edges.visible, 'edges fill the library budget').toBe(120)
  expect(edges.regionsWithEdges.length, 'every group present on the field with links').toBe(
    Object.keys(packing.regions).length,
  )
  expect(edges.regionsTouched, 'edges touch every group that has links').toEqual(edges.regionsWithEdges)
  expect(edges.nodesTouched, 'edges cover a wide share of nodes').toBeGreaterThanOrEqual(
    Math.min(200, Math.round(count * 0.6)),
  )
  expect(edges.coveragePerEdge, 'each edge brings new nodes').toBeGreaterThanOrEqual(1.5)
  expect(edges.maxDegree, 'no node becomes an edge hub').toBeLessThanOrEqual(3)
  expect(edges.sameRegionShare, 'overview edges stay inside groups').toBeGreaterThanOrEqual(0.9)

  // Dense-point focus label: no overlap, inside the exposed map, no node dot
  // under the text, and few hit targets under it.
  expect(label.text.length, 'focused node is labelled').toBeGreaterThan(0)
  expect(label.boxesOverlap, 'label and subtitle boxes do not overlap').toBe(false)
  expect(label.insideExposedMap, 'label stays inside the exposed map').toBe(true)
  expect(label.nodeDotsUnder, 'label does not sit on a node dot').toBe(0)
  expect(label.hitDiscsUnder, 'label avoids node hit targets').toBeLessThanOrEqual(4)

  // Orbits: 3D separation is invariant, groups stay coherent and positioned
  // near their own centroid, while unavoidable projection collapses stay rare.
  for (const [name, orbit] of Object.entries(orbits)) {
    expect(orbit.placed, `${name}: every node is placed`).toBe(count)
    expect(orbit.pairs3DUnder30, `${name}: 3D separation holds`).toBe(0)
    expect(orbit.nearestPurity, `${name}: groups stay coherent`).toBeGreaterThanOrEqual(0.75)
    expect(orbit.centroidAccuracy, `${name}: groups keep their place`).toBeGreaterThanOrEqual(0.75)
    expect(orbit.pairsUnder8, `${name}: projected collapse stays rare`).toBeLessThanOrEqual(120)
  }

  // Tiers: thumbnails load at region zoom and edges re-budget per tier.
  expect(thumbnailWait, 'every visible preview loads at region tier').toBe(true)
  expect(regionThumbState.relativeZoom, 'region tier sits above image threshold').toBeGreaterThanOrEqual(1.5)
  expect(regionThumbState.onScreen, 'region tier has visible nodes').toBeGreaterThan(0)
  expect(regionThumbState.ready, 'all visible region-tier previews are ready').toBe(regionThumbState.onScreen)
  expect(region.info?.edges, 'region edge budget').toBe(24)
  expect(region.info?.thumbs, 'region previews are drawn').toBeGreaterThan(0)
  expect(detail.info?.edges, 'detail edge budget').toBe(6)
  expect(query.info?.lit, 'query lights the matching group at scale').toBeGreaterThan(0)
})
