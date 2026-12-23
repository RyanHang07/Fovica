// R1 GPU trace probe on the real-250 library.
// Headed Edge on the RTX 2060; CDP categories gpu/viz/cc + devtools.timeline
// while hovering the field and running query/clear cycles. Correlates long rAF
// frames with overlapping trace spans. Run from repo root: node audit/real250_gpu.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '../app/node_modules/playwright/index.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const ARTIFACTS = path.join(ROOT, 'audit', 'artifacts', '2026-12-18_real250')
const OUT = path.join(ARTIFACTS, 'real-250')
fs.mkdirSync(OUT, { recursive: true })

const BASE = process.env.FOVICA_AUDIT_BASE ?? 'http://localhost:4173'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const browser = await chromium.launch({
  channel: 'msedge',
  headless: false,
  args: ['--enable-unsafe-swiftshader'],
})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
page.setDefaultTimeout(15000)

const errors = []
page.on('console', (message) => {
  if (message.type() === 'error') errors.push({ type: 'console', text: message.text() })
})
page.on('pageerror', (error) => errors.push({ type: 'pageerror', text: error.message }))

const result = {
  runId: '2026-12-18_real250',
  date: new Date().toISOString(),
  probe: 'R1 GPU trace: hover + query/clear on real 250',
  categories: [
    'devtools.timeline',
    'blink.user_timing',
    'gpu',
    'viz',
    'cc',
    'toplevel',
    'disabled-by-default-devtools.timeline.frame',
  ],
  environment: null,
  marks: {},
  frames: null,
  longFrames: [],
  trace: null,
  longFrameSpans: [],
  errors,
}

try {
  await page.goto(BASE + '/?audit=1', { waitUntil: 'domcontentloaded' })
  await page.locator('.fld-main canvas').waitFor({ state: 'visible', timeout: 20000 })
  await page
    .waitForFunction(
      () => !!window.__fieldScene && window.__fieldScene.nodes && window.__fieldScene.nodes.size >= 250,
      { timeout: 30000 },
    )
    .catch(() => {})
  await wait(1200)

  result.environment = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    const gl2 = canvas.getContext('webgl2')
    const gl = gl2 || canvas.getContext('webgl')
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
      viewport: { width: window.innerWidth, height: window.innerHeight },
      renderer,
      vendor,
      webgl2: !!gl2,
      nodes: window.__fieldScene && window.__fieldScene.nodes ? window.__fieldScene.nodes.size : null,
    }
  })

  await page.evaluate(() => {
    const r1 = {
      frames: [],
      loafs: [],
      running: true,
    }
    window.__r1 = r1
    let last = performance.now()
    const loop = (t) => {
      const dt = t - last
      last = t
      if (r1.running) r1.frames.push({ t: Math.round(t * 100) / 100, dt: Math.round(dt * 100) / 100 })
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const frame = entry
          r1.loafs.push({
            start: Math.round(frame.startTime * 10) / 10,
            duration: Math.round(frame.duration * 10) / 10,
            renderStart: Math.round((frame.renderStart || 0) * 10) / 10,
            styleAndLayoutStart: Math.round((frame.styleAndLayoutStart || 0) * 10) / 10,
            blockingDuration: Math.round((frame.blockingDuration || 0) * 10) / 10,
            scripts: (frame.scripts || []).map((script) => ({
              invoker: script.invoker || '',
              sourceFunctionName: script.sourceFunctionName || '',
              duration: Math.round((script.duration || 0) * 10) / 10,
            })),
          })
        }
      }).observe({ type: 'long-animation-frame', buffered: true })
    } catch {
      /* LoAF unavailable */
    }
  })

  const mark = async (name) => {
    result.marks[name] = await page.evaluate((n) => {
      const t = performance.now()
      performance.mark(`r1:${n}`)
      return Math.round(t * 100) / 100
    }, name)
  }

  const cdp = await context.newCDPSession(page)
  let streamResolve
  const streamPromise = new Promise((resolve) => {
    streamResolve = resolve
  })
  cdp.once('Tracing.tracingComplete', (event) => streamResolve(event.stream))
  await cdp.send('Tracing.start', {
    categories: result.categories.join(','),
    transferMode: 'ReturnAsStream',
  })
  await mark('start')

  // 1. Idle settle.
  await wait(1600)
  await mark('idle_end')

  // 2. Hover sweep across the exposed left map area (the side panel covers the right).
  await mark('hover_start')
  const rows = [120, 260, 400, 540, 680, 800]
  for (let pass = 0; pass < 3; pass += 1) {
    for (let row = 0; row < rows.length; row += 1) {
      const y = rows[row] + (pass % 2) * 12
      const xs = []
      if (row % 2 === 0) for (let x = 60; x <= 760; x += 70) xs.push(x)
      else for (let x = 760; x >= 60; x -= 70) xs.push(x)
      for (const x of xs) {
        await page.mouse.move(x, y, { steps: 3 })
        await wait(18)
      }
    }
  }
  await mark('hover_end')

  // 3. Query + clear cycles.
  const search = page.getByRole('searchbox', { name: 'Search the library' })
  const terms = ['didone', 'sans', 'website', 'dark', 'portfolio']
  for (const term of terms) {
    await mark(`query_${term}_start`)
    const responsePromise = page
      .waitForResponse(
        (response) =>
          response.url().endsWith('/api/v1/query') &&
          response.request().method() === 'POST' &&
          (response.request().postData() || '').includes(`"${term}"`),
        { timeout: 20000 },
      )
      .catch(() => null)
    await search.fill(term)
    await responsePromise
    await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
    await wait(700)
    await mark(`query_${term}_end`)
    await mark(`clear_${term}_start`)
    await search.fill('')
    await wait(700)
    await mark(`clear_${term}_end`)
  }

  // 4. Idle tail.
  await mark('tail_start')
  await wait(1400)
  await mark('tail_end')

  const collected = await page.evaluate(() => {
    window.__r1.running = false
    return {
      frames: window.__r1.frames,
      loafs: window.__r1.loafs,
    }
  })
  result.frames = collected.frames
  result.marks = {
    ...Object.fromEntries(
      Object.entries(result.marks).map(([key, value]) => [key, value]),
    ),
    _loafs: collected.loafs,
  }

  await cdp.send('Tracing.end')
  const stream = await streamPromise
  const chunks = []
  if (stream) {
    for (;;) {
      const chunk = await cdp.send('IO.read', { handle: stream })
      chunks.push(chunk.data)
      if (chunk.eof) break
    }
    await cdp.send('IO.close', { handle: stream }).catch(() => {})
  }
  const raw = chunks.join('')
  let trace = null
  try {
    trace = JSON.parse(raw)
  } catch (error) {
    result.trace = { error: `could not parse trace: ${error.message}`, bytes: raw.length }
  }

  const frames = collected.frames
  const deltas = frames.slice(1).map((frame, index) => ({
    t: frame.t,
    dt: frame.dt,
    prevT: frames[index].t,
  }))
  const sorted = [...deltas].map((frame) => frame.dt).sort((a, b) => a - b)
  const quant = (q) => {
    if (!sorted.length) return 0
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]
  }
  const markList = Object.entries(result.marks)
    .filter(([key]) => !key.startsWith('_'))
    .map(([name, t]) => ({ name, t }))
    .sort((a, b) => a.t - b.t)
  const phaseOf = (t) => {
    let current = markList[0]?.name ?? 'unknown'
    for (const mark of markList) {
      if (mark.t <= t) current = mark.name
      else break
    }
    return current
  }
  const longFrames = deltas
    .filter((frame) => frame.dt > 16.7)
    .map((frame) => ({ ...frame, phase: phaseOf(frame.t) }))
    .sort((a, b) => b.dt - a.dt)
  result.frames = {
    count: frames.length,
    durationMs: Math.round((frames[frames.length - 1]?.t ?? 0) - (frames[0]?.t ?? 0)),
    p50: quant(0.5),
    p95: quant(0.95),
    p99: quant(0.99),
    max: sorted[sorted.length - 1] ?? 0,
    over16: deltas.filter((frame) => frame.dt > 16.7).length,
    over25: deltas.filter((frame) => frame.dt > 25).length,
    over50: deltas.filter((frame) => frame.dt > 50).length,
  }
  result.longFrames = longFrames.slice(0, 30)

  if (trace && Array.isArray(trace.traceEvents)) {
    const events = trace.traceEvents
    const startMark = events.find(
      (event) => event.name === 'r1:start' && event.ph !== 'M' && typeof event.ts === 'number',
    )
    const offsetMs =
      startMark && typeof result.marks.start === 'number'
        ? startMark.ts / 1000 - result.marks.start
        : null
    const nameStats = new Map()
    for (const event of events) {
      if (event.ph !== 'X' || typeof event.dur !== 'number') continue
      const entry = nameStats.get(event.name) || { count: 0, totalUs: 0, maxUs: 0, cat: event.cat || '' }
      entry.count += 1
      entry.totalUs += event.dur
      entry.maxUs = Math.max(entry.maxUs, event.dur)
      nameStats.set(event.name, entry)
    }
    const topNames = [...nameStats.entries()]
      .sort((a, b) => b[1].totalUs - a[1].totalUs)
      .slice(0, 40)
      .map(([name, entry]) => ({
        name,
        cat: entry.cat,
        count: entry.count,
        totalMs: Math.round(entry.totalUs / 100) / 10,
        maxMs: Math.round(entry.maxUs / 100) / 10,
      }))
    const interesting = /gpu|viz|cc::|Composite|DrawFrame|BeginFrame|ActivateLayerTree|Raster|SwapBuffer|Paint|Layout|UpdateLayoutTree|FireAnimationFrame|FunctionCall|EventDispatch|Pointer|HitTest|WebGL|Canvas|GLES|DrawAndSwap|Decode/i
    const complete = events.filter(
      (event) =>
        event.ph === 'X' &&
        typeof event.dur === 'number' &&
        typeof event.ts === 'number' &&
        (interesting.test(event.name || '') || /gpu|viz|cc/.test(event.cat || '')),
    )

    result.trace = {
      bytes: raw.length,
      events: events.length,
      startMark,
      offsetMs: offsetMs === null ? null : Math.round(offsetMs * 100) / 100,
      topNames,
      processes: [...new Set(events.map((event) => event.pid))].slice(0, 12),
    }

    if (offsetMs !== null) {
      for (const frame of longFrames.slice(0, 20)) {
        const startUs = (frame.t + offsetMs) * 1000
        const endUs = startUs + frame.dt * 1000 + 15000
        const overlapping = complete
          .filter((event) => event.ts < endUs && event.ts + event.dur > startUs)
          .map((event) => ({
            name: event.name,
            cat: (event.cat || '').split(',')[0],
            durMs: Math.round(event.dur / 10) / 100,
            offsetMs: Math.round((event.ts - startUs) / 10) / 100,
          }))
          .sort((a, b) => b.durMs - a.durMs)
          .slice(0, 14)
        result.longFrameSpans.push({
          t: frame.t,
          dt: frame.dt,
          phase: frame.phase,
          spans: overlapping,
        })
      }
    }

    // Keep the raw trace only if it is a reasonable artifact size; otherwise the
    // summary above is the artifact and the raw trace is recorded as omitted.
    if (raw.length <= 60_000_000) {
      fs.writeFileSync(path.join(OUT, 'r1-trace.json'), raw)
      result.trace.file = 'real-250/r1-trace.json'
    } else {
      result.trace.omitted = `raw trace ${raw.length} bytes exceeds 60 MB artifact cap`
    }
  } else if (!result.trace) {
    result.trace = { bytes: raw.length }
  }
} catch (error) {
  result.probeErrors = [error.stack || error.message]
} finally {
  try {
    await browser.close()
  } catch {
    /* ignore */
  }
}

fs.writeFileSync(path.join(OUT, 'r1-gpu-trace.json'), JSON.stringify(result, null, 2), 'utf8')
console.log(
  JSON.stringify(
    {
      out: path.join(OUT, 'r1-gpu-trace.json'),
      frames: result.frames,
      longFrames: result.longFrames.length,
      topLong: result.longFrames.slice(0, 5),
      trace: result.trace
        ? {
            bytes: result.trace.bytes,
            events: result.trace.events,
            offsetMs: result.trace.offsetMs,
            file: result.trace.file,
            omitted: result.trace.omitted,
            error: result.trace.error,
            topNames: (result.trace.topNames || []).slice(0, 12),
          }
        : null,
      probeErrors: result.probeErrors,
      errors: result.errors,
    },
    null,
    2,
  ),
)
