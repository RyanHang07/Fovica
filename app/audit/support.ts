import fs from 'node:fs'
import path from 'node:path'
import type { CDPSession, Page } from '@playwright/test'

export const ARTIFACTS = path.resolve(process.cwd(), '..', 'audit', 'artifacts')

export function runId(): string {
  return (
    process.env.FOVICA_AUDIT_RUN ??
    new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)
  )
}

export function ensureDir(...parts: string[]): string {
  const dir = path.join(...parts)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8')
}

export type FrameStats = {
  count: number
  p50: number
  p95: number
  p99: number
  mean: number
  fps: number
  dropped16: number
  dropped50: number
  longest: number
}

export function frameStats(frames: number[]): FrameStats {
  const sorted = [...frames].sort((a, b) => a - b)
  const at = (q: number) => {
    if (!sorted.length) return 0
    const index = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))
    return round(sorted[index])
  }
  const mean = sorted.length ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : 0
  return {
    count: sorted.length,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    mean: round(mean),
    fps: mean ? round(1000 / mean) : 0,
    dropped16: sorted.filter((value) => value > 16.7).length,
    dropped50: sorted.filter((value) => value > 50).length,
    longest: sorted.length ? round(sorted[sorted.length - 1]) : 0,
  }
}

export function round(value: number, places = 2): number {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

export type LongTask = { start: number; duration: number; name: string }
export type InputSample = { type: string; latency: number }

/**
 * A Long Animation Frame entry. LoAF names the render, style/layout and script
 * cost inside a frame, which is exactly what a plain `longtask` entry cannot do.
 */
export type LoafScript = {
  invoker: string
  sourceURL: string
  sourceFunctionName: string
  duration: number
  forcedStyleAndLayoutDuration: number
}

export type LoafSample = {
  start: number
  duration: number
  blockingDuration: number
  renderStart: number
  styleAndLayoutStart: number
  firstUIEventTimestamp: number
  scripts: LoafScript[]
}

/** An Event Timing entry over the 16 ms threshold. */
export type EventTiming = {
  name: string
  start: number
  duration: number
  processingStart: number
  processingEnd: number
  interactionId: number
}

/** Observers installed before the app boots: paints, assets response, long tasks. */
export async function installObservers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const audit = {
      paints: [] as { name: string; start: number }[],
      longTasks: [] as { start: number; duration: number; name: string }[],
      loafs: [] as {
        start: number
        duration: number
        blockingDuration: number
        renderStart: number
        styleAndLayoutStart: number
        firstUIEventTimestamp: number
        scripts: {
          invoker: string
          sourceURL: string
          sourceFunctionName: string
          duration: number
          forcedStyleAndLayoutDuration: number
        }[]
      }[],
      events: [] as {
        name: string
        start: number
        duration: number
        processingStart: number
        processingEnd: number
        interactionId: number
      }[],
      assets: null as null | { start: number; end: number; duration: number },
      inputs: [] as { type: string; latency: number }[],
      frames: [] as number[],
      frameTimes: [] as number[],
      probe: {} as Record<string, number>,
      running: false,
      generation: 0,
      last: 0,
    }
    ;(window as unknown as { __audit: typeof audit }).__audit = audit

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          audit.paints.push({ name: entry.name, start: entry.startTime })
        }
      }).observe({ entryTypes: ['paint'], buffered: true })
    } catch {
      /* paint timing is not available */
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          audit.longTasks.push({
            start: Math.round(entry.startTime * 10) / 10,
            duration: Math.round(entry.duration * 10) / 10,
            name: entry.name,
          })
        }
      }).observe({ entryTypes: ['longtask'], buffered: true })
    } catch {
      /* long tasks are not available */
    }

    try {
      // Chromium only; Edge is Chromium. Absence is recorded as an empty list.
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const frame = entry as PerformanceEntry & {
            blockingDuration?: number
            renderStart?: number
            styleAndLayoutStart?: number
            firstUIEventTimestamp?: number
            scripts?: {
              invoker?: string
              sourceURL?: string
              sourceFunctionName?: string
              duration?: number
              forcedStyleAndLayoutDuration?: number
            }[]
          }
          audit.loafs.push({
            start: Math.round(frame.startTime * 10) / 10,
            duration: Math.round(frame.duration * 10) / 10,
            blockingDuration: Math.round((frame.blockingDuration ?? 0) * 10) / 10,
            renderStart: Math.round((frame.renderStart ?? 0) * 10) / 10,
            styleAndLayoutStart: Math.round((frame.styleAndLayoutStart ?? 0) * 10) / 10,
            firstUIEventTimestamp: Math.round((frame.firstUIEventTimestamp ?? 0) * 10) / 10,
            scripts: (frame.scripts ?? []).map((script) => ({
              invoker: script.invoker ?? '',
              sourceURL: script.sourceURL ?? '',
              sourceFunctionName: script.sourceFunctionName ?? '',
              duration: Math.round((script.duration ?? 0) * 10) / 10,
              forcedStyleAndLayoutDuration:
                Math.round((script.forcedStyleAndLayoutDuration ?? 0) * 10) / 10,
            })),
          })
        }
      }).observe({ type: 'long-animation-frame', buffered: true })
    } catch {
      /* long animation frames are not available */
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const event = entry as PerformanceEntry & {
            processingStart?: number
            processingEnd?: number
            interactionId?: number
          }
          audit.events.push({
            name: event.name,
            start: Math.round(event.startTime * 10) / 10,
            duration: Math.round(event.duration * 10) / 10,
            processingStart: Math.round((event.processingStart ?? 0) * 10) / 10,
            processingEnd: Math.round((event.processingEnd ?? 0) * 10) / 10,
            interactionId: event.interactionId ?? 0,
          })
        }
      }).observe({ type: 'event', buffered: true, durationThreshold: 16 })
    } catch {
      /* event timing is not available */
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name.includes('/api/v1/assets') && !audit.assets) {
            audit.assets = {
              start: Math.round(entry.startTime * 10) / 10,
              end: Math.round(entry.responseEnd * 10) / 10,
              duration: Math.round(entry.duration * 10) / 10,
            }
          }
        }
      }).observe({ entryTypes: ['resource'], buffered: true })
    } catch {
      /* resource timing is not available */
    }

    for (const type of ['pointerdown', 'pointerup', 'click', 'wheel']) {
      window.addEventListener(
        type,
        () => {
          const dispatch = performance.now()
          requestAnimationFrame(() => {
            audit.inputs.push({
              type,
              latency: Math.round((performance.now() - dispatch) * 100) / 100,
            })
          })
        },
        { capture: true, passive: true },
      )
    }
  })
}

export async function startScenario(page: Page): Promise<void> {
  await page.evaluate(() => {
    const audit = (window as unknown as {
      __audit: {
        frames: number[]
        frameTimes: number[]
        inputs: unknown[]
        events: unknown[]
        loafs: unknown[]
        longTasks: unknown[]
        probe: Record<string, number>
        running: boolean
        generation: number
        last: number
      }
    }).__audit
    audit.frames = []
    audit.frameTimes = []
    audit.inputs = []
    audit.events = []
    audit.loafs = []
    audit.longTasks = []
    audit.probe = {}
    audit.running = true
    audit.last = 0
    audit.generation += 1
    const generation = audit.generation
    const tick = (time: number) => {
      if (!audit.running || audit.generation !== generation) return
      if (audit.last) {
        audit.frames.push(Math.round((time - audit.last) * 100) / 100)
        audit.frameTimes.push(Math.round(time * 10) / 10)
      }
      audit.last = time
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

export type ScenarioSample = {
  frames: FrameStats
  frameTimes: number[]
  inputs: InputSample[]
  longTasks: LongTask[]
  loafs: LoafSample[]
  events: EventTiming[]
  probe: Record<string, number>
}

export async function stopScenario(page: Page): Promise<ScenarioSample> {
  return page.evaluate(() => {
    const audit = (window as unknown as {
      __audit: {
        frames: number[]
        frameTimes: number[]
        inputs: { type: string; latency: number }[]
        running: boolean
        longTasks: { start: number; duration: number; name: string }[]
        loafs: unknown[]
        events: unknown[]
        probe: Record<string, number>
      }
    }).__audit
    audit.running = false
    return {
      frames: audit.frames,
      frameTimes: audit.frameTimes,
      inputs: audit.inputs,
      longTasks: audit.longTasks.slice(),
      loafs: audit.loafs.slice(),
      events: audit.events.slice(),
      probe: audit.probe,
    }
  }).then((sample) => ({
    frames: frameStats(sample.frames),
    frameTimes: sample.frameTimes,
    inputs: sample.inputs,
    longTasks: sample.longTasks,
    loafs: sample.loafs as LoafSample[],
    events: sample.events as EventTiming[],
    probe: sample.probe,
  }))
}

export async function resetLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __audit: { longTasks: unknown[] } }).__audit.longTasks = []
  })
}

export async function environment(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    const gl2 = canvas.getContext('webgl2')
    const gl = (gl2 ?? canvas.getContext('webgl')) as WebGLRenderingContext | null
    let renderer = 'unavailable'
    let vendor = 'unavailable'
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info')
      renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER))
      vendor = info ? String(gl.getParameter(info.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR))
    }
    return {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      hardwareConcurrency: navigator.hardwareConcurrency,
      devicePixelRatio: window.devicePixelRatio,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      renderer,
      vendor,
      webgl2: !!gl2,
    }
  })
}

export type Startup = {
  navigation: Record<string, number>
  fcp: number | null
  canvasVisible: number
  assetsResponse: { start: number; end: number; duration: number } | null
  nodesAt: number
  nodeCount: number
  inputToAnswer: number
}

export async function measureStartup(
  page: Page,
  expectedNodes: number,
  options: { query?: boolean } = {},
): Promise<Startup> {
  await page.goto('/?audit=1', { waitUntil: 'domcontentloaded' })
  await page.locator('.fld-main canvas').waitFor({ state: 'visible', timeout: 20000 })
  const canvasVisible = await page.evaluate(() => performance.now())
  await page.waitForFunction(
    (count) => {
      const scene = (window as unknown as { __fieldScene?: { nodes: Map<string, unknown> } }).__fieldScene
      return !!scene && scene.nodes.size >= count
    },
    expectedNodes,
    { timeout: 30000 },
  )
  const nodesAt = await page.evaluate(() => performance.now())
  const nodeCount = await page.evaluate(
    () => (window as unknown as { __fieldScene: { nodes: Map<string, unknown> } }).__fieldScene.nodes.size,
  )

  const timings = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    const audit = (window as unknown as {
      __audit: {
        paints: { name: string; start: number }[]
        assets: { start: number; end: number; duration: number } | null
      }
    }).__audit
    const paints = performance.getEntriesByType('paint').map((entry) => ({
      name: entry.name,
      start: entry.startTime,
    }))
    const paintEntries = [...audit.paints, ...paints].sort((a, b) => a.start - b.start)
    const fcp = paintEntries.find((entry) => entry.name === 'first-contentful-paint')
    const resource = performance
      .getEntriesByType('resource')
      .find((entry) => entry.name.includes('/api/v1/assets')) as PerformanceResourceTiming | undefined
    const assets =
      audit.assets ??
      (resource
        ? {
            start: Math.round(resource.startTime * 10) / 10,
            end: Math.round(resource.responseEnd * 10) / 10,
            duration: Math.round(resource.duration * 10) / 10,
          }
        : null)
    return {
      navigation: nav
        ? {
            responseStart: Math.round(nav.responseStart * 10) / 10,
            responseEnd: Math.round(nav.responseEnd * 10) / 10,
            domContentLoaded: Math.round(nav.domContentLoadedEventEnd * 10) / 10,
            load: Math.round(nav.loadEventEnd * 10) / 10,
          }
        : {},
      fcp: fcp ? Math.round(fcp.start * 10) / 10 : null,
      assets,
    }
  })

  // First input handled: type a query and wait for its answer card.
  let inputToAnswer = 0
  if (options.query !== false) {
    const inputStart = Date.now()
    await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
    await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 15000 })
    inputToAnswer = Date.now() - inputStart
  }

  return {
    navigation: timings.navigation,
    fcp: timings.fcp,
    canvasVisible: round(canvasVisible),
    assetsResponse: timings.assets,
    nodesAt: round(nodesAt),
    nodeCount,
    inputToAnswer,
  }
}

export type FieldSnapshot = {
  info: {
    width?: number
    height?: number
    nodes?: number
    edges?: number
    lit?: number
    zoom?: number
    insetRight?: number
    thumbs?: number
    edgeHover?: number
    edgeBrightness?: number
  }
  placed: number
  lit: number
  edgeObjects: number
}

export async function fieldSnapshot(page: Page): Promise<FieldSnapshot> {
  return page.evaluate(() => {
    const scene = (window as unknown as {
      __fieldScene: { snapshot: () => { info: Record<string, number> }; order: { sx: number; sy: number; asset: { id: string } }[]; lit: Set<string>; edges: unknown[] }
    }).__fieldScene
    const shot = scene.snapshot()
    return {
      info: shot.info,
      placed: scene.order.filter((node) => node.sx > -9000).length,
      lit: scene.lit.size,
      edgeObjects: scene.edges.length,
    }
  }) as Promise<FieldSnapshot>
}

export async function canvasBox(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const canvas = page.locator('.fld-main canvas').first()
  const box = await canvas.boundingBox()
  if (!box) throw new Error('field canvas has no box')
  return box
}

/** Drag a safe arc inside the left side of the field. */
export async function orbit(page: Page): Promise<void> {
  const box = await canvasBox(page)
  const cx = box.x + box.width * 0.28
  const cy = box.y + box.height * 0.5
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  for (let step = 1; step <= 12; step += 1) {
    await page.mouse.move(cx + step * 9, cy + Math.sin(step / 2) * 12, { steps: 2 })
  }
  await page.mouse.up()
}

export async function wheelZoom(page: Page): Promise<void> {
  const box = await canvasBox(page)
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5)
  for (let index = 0; index < 5; index += 1) {
    await page.mouse.wheel(0, -260)
    await page.waitForTimeout(80)
  }
  for (let index = 0; index < 5; index += 1) {
    await page.mouse.wheel(0, 260)
    await page.waitForTimeout(80)
  }
}

export async function hoverSweep(page: Page): Promise<void> {
  const box = await canvasBox(page)
  const left = box.x + box.width * 0.1
  const top = box.y + box.height * 0.2
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 10; column += 1) {
      await page.mouse.move(left + column * (box.width * 0.06), top + row * (box.height * 0.18))
      // Humans do not emit forty pointer moves in the same millisecond. Pace the
      // sweep just under one move per frame so the sample measures rendering,
      // not an artificial event flood.
      await page.waitForTimeout(24)
    }
  }
}

/** Click a placed node, preferring the middle band so chrome cannot cover it. */
export async function selectNode(page: Page): Promise<boolean> {
  const point = await page.evaluate(() => {
    const scene = (window as unknown as { __fieldScene?: { order: { sx: number; sy: number }[] } }).__fieldScene
    if (!scene) return null
    const placed = scene.order.filter(
      (node) =>
        Number.isFinite(node.sx) &&
        node.sx > 40 &&
        node.sx < window.innerWidth * 0.55 &&
        node.sy > 80 &&
        node.sy < window.innerHeight - 80,
    )
    const node = placed[Math.floor(placed.length / 2)]
    return node ? { x: node.sx, y: node.sy } : null
  })
  if (!point) return false
  await page.mouse.click(point.x, point.y)
  return true
}

export async function screenshot(page: Page, dir: string, name: string): Promise<string> {
  const file = path.join(dir, `${name}.png`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  await page.screenshot({ path: file, fullPage: false })
  return file
}

/** Wait for a fixed number of presentation frames, measured in the page. */
export async function waitFrames(page: Page, count = 3): Promise<void> {
  await page.evaluate(
    (frames) =>
      new Promise<void>((resolve) => {
        let left = frames
        const tick = () => {
          left -= 1
          if (left <= 0) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    count,
  )
}

export type CpuProfileSummary = {
  samples: number
  spanMs: number
  top: { function: string; url: string; selfMs: number; hits: number }[]
}

type RawProfile = {
  startTime: number
  endTime: number
  nodes: { id: number; callFrame: { functionName: string; url: string }; hitCount: number }[]
  samples: number[]
  timeDeltas: number[]
}

export async function startCpuProfile(page: Page): Promise<CDPSession> {
  const client = await page.context().newCDPSession(page)
  await client.send('Profiler.enable')
  await client.send('Profiler.setSamplingInterval', { interval: 200 })
  await client.send('Profiler.start')
  return client
}

export async function stopCpuProfile(
  client: CDPSession,
): Promise<{ profile: RawProfile; summary: CpuProfileSummary }> {
  const { profile } = (await client.send('Profiler.stop')) as { profile: RawProfile }
  await client.detach()
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]))
  const selfMicros = new Map<number, number>()
  for (let index = 0; index < profile.samples.length; index += 1) {
    const id = profile.samples[index]
    selfMicros.set(id, (selfMicros.get(id) ?? 0) + (profile.timeDeltas[index] ?? 0))
  }
  const byFrame = new Map<string, { function: string; url: string; selfMs: number; hits: number }>()
  for (const [id, micros] of selfMicros) {
    const node = nodes.get(id)
    if (!node) continue
    const name = node.callFrame.functionName || '(anonymous)'
    const url = node.callFrame.url || '(native)'
    const key = `${name}@${url}`
    const entry = byFrame.get(key) ?? { function: name, url, selfMs: 0, hits: 0 }
    entry.selfMs += micros / 1000
    entry.hits += node.hitCount
    byFrame.set(key, entry)
  }
  const top = [...byFrame.values()]
    .sort((a, b) => b.selfMs - a.selfMs)
    .slice(0, 20)
    .map((entry) => ({ ...entry, selfMs: round(entry.selfMs) }))
  return {
    profile,
    summary: {
      samples: profile.samples.length,
      spanMs: round((profile.endTime - profile.startTime) / 1000),
      top,
    },
  }
}

