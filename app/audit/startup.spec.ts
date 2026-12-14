import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { expect, test } from '@playwright/test'
import {
  ARTIFACTS,
  ensureDir,
  environment,
  installObservers,
  measureStartup,
  runId,
  screenshot,
  writeJson,
  type LongTask,
} from './support'

const SIDECAR = process.env.FOVICA_AUDIT_SIDECAR ?? 'http://127.0.0.1:8765'
const TOKEN = process.env.FOVICA_AUDIT_TOKEN ?? 'dev'

type ProfileNode = {
  id: number
  callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number }
  hitCount: number
}

type CpuProfile = {
  nodes: ProfileNode[]
  samples: number[]
  timeDeltas: number[]
  startTime: number
  endTime: number
}

type FunctionCost = { function: string; url: string; ms: number; samples: number }

function cleanUrl(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/, '').replace(/^.*\/assets\//, 'assets/')
}

function topCosts(
  profile: CpuProfile,
  samples: { t: number; nodeId: number; ms: number }[],
  from = -Infinity,
  to = Infinity,
  limit = 20,
): FunctionCost[] {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]))
  const totals = new Map<string, FunctionCost>()
  for (const sample of samples) {
    if (sample.t < from || sample.t >= to) continue
    const node = byId.get(sample.nodeId)
    if (!node) continue
    const url = cleanUrl(node.callFrame.url)
    const key = `${url}#${node.callFrame.functionName || '(anonymous)'}`
    const current = totals.get(key) ?? {
      function: node.callFrame.functionName || '(anonymous)',
      url,
      ms: 0,
      samples: 0,
    }
    current.ms += sample.ms
    current.samples += 1
    totals.set(key, current)
  }
  return [...totals.values()]
    .map((entry) => ({ ...entry, ms: Math.round(entry.ms * 100) / 100 }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, limit)
}

function analyzeProfile(profile: CpuProfile, endPerf: number, longTasks: LongTask[]) {
  const startPerf = endPerf - (profile.endTime - profile.startTime) / 1000
  let elapsed = 0
  const samples: { t: number; nodeId: number; ms: number }[] = []
  for (let index = 0; index < profile.samples.length; index += 1) {
    const ms = Math.max(0, profile.timeDeltas[index] ?? 0) / 1000
    elapsed += ms
    samples.push({ t: startPerf + elapsed, nodeId: profile.samples[index], ms })
  }
  return {
    startPerf: Math.round(startPerf * 10) / 10,
    endPerf: Math.round(endPerf * 10) / 10,
    samples: samples.length,
    top: topCosts(profile, samples),
    longTasks: longTasks.map((task) => ({
      ...task,
      top: topCosts(profile, samples, task.start, task.start + task.duration, 8),
    })),
  }
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

function bundleSizes() {
  const dist = path.resolve(process.cwd(), 'dist')
  const files = walk(dist)
  const rows = files
    .filter((file) => file.endsWith('.js') || file.endsWith('.css') || file.endsWith('.html'))
    .map((file) => {
      const raw = fs.readFileSync(file)
      return {
        file: path.relative(dist, file).replace(/\\/g, '/'),
        raw: raw.length,
        gzip: zlib.gzipSync(raw, { level: 9 }).length,
      }
    })
    .sort((a, b) => b.raw - a.raw)
  const fonts = files
    .filter((file) => file.endsWith('.woff2') || file.endsWith('.woff'))
    .map((file) => fs.statSync(file).size)
  return {
    files: rows,
    js: {
      raw: rows.filter((row) => row.file.endsWith('.js')).reduce((sum, row) => sum + row.raw, 0),
      gzip: rows.filter((row) => row.file.endsWith('.js')).reduce((sum, row) => sum + row.gzip, 0),
    },
    css: {
      raw: rows.filter((row) => row.file.endsWith('.css')).reduce((sum, row) => sum + row.raw, 0),
      gzip: rows.filter((row) => row.file.endsWith('.css')).reduce((sum, row) => sum + row.gzip, 0),
    },
    fonts: { count: fonts.length, raw: fonts.reduce((sum, size) => sum + size, 0) },
  }
}

test('P1 startup: cold load, warm reload, long-task attribution, bundle cost', async ({ page }, testInfo) => {
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)

  let count = 0
  try {
    const response = await fetch(`${SIDECAR}/api/v1/assets`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    })
    if (response.ok) {
      const body = (await response.json()) as { items: unknown[] }
      count = body.items.length
    }
  } catch {
    count = 0
  }
  if (!count) {
    test.skip(true, `No audit sidecar at ${SIDECAR}; run python audit/runtime.py first.`)
    return
  }

  const errors: { type: string; text: string }[] = []
  page.on('pageerror', (error) => errors.push({ type: 'pageerror', text: error.message }))
  page.on('requestfailed', (request) => {
    errors.push({ type: 'requestfailed', text: `${request.method()} ${request.url()}` })
  })

  await installObservers(page)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
  await cdp.send('Profiler.start')

  const cold = await measureStartup(page, count, { query: false })
  const coldEnd = await page.evaluate(() => performance.now())
  const coldLongTasks = await page.evaluate(
    () => (window as unknown as { __audit: { longTasks: LongTask[] } }).__audit.longTasks.slice(),
  )
  const stopped = (await cdp.send('Profiler.stop')) as unknown as { profile: CpuProfile }
  const profile = analyzeProfile(stopped.profile, coldEnd, coldLongTasks)
  await cdp.send('Profiler.disable')
  writeJson(path.join(dir, 'profile.cpuprofile'), stopped.profile)

  const coldShot = await screenshot(page, path.join(dir, 'screenshots'), 'startup-cold')

  const warm = await measureStartup(page, count, { query: false })
  const warmLongTasks = await page.evaluate(
    () => (window as unknown as { __audit: { longTasks: LongTask[] } }).__audit.longTasks.slice(),
  )

  const inputStart = Date.now()
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
  await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 15000 })
  const inputToAnswer = Date.now() - inputStart

  const resources = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((entry) => /\.(js|css)(\?|$)/.test(entry.name))
      .map((entry) => ({
        name: entry.name.replace(/^https?:\/\/[^/]+/, ''),
        initiator: (entry as PerformanceResourceTiming).initiatorType,
        transfer: (entry as PerformanceResourceTiming).transferSize,
        decoded: (entry as PerformanceResourceTiming).decodedBodySize,
        duration: Math.round(entry.duration * 10) / 10,
      }))
      .sort((a, b) => b.decoded - a.decoded),
  )
  const fonts = await page.evaluate(() => ({
    status: document.fonts.status,
    faces: document.fonts.size,
  }))

  const result = {
    runId: id,
    date: new Date().toISOString(),
    sidecar: { base: SIDECAR, assets: count },
    environment: await environment(page),
    cold,
    coldLongTasks,
    warm,
    warmLongTasks,
    inputToAnswer,
    bundle: bundleSizes(),
    resources,
    fonts,
    profile,
    errors,
    screenshots: [path.relative(ARTIFACTS, coldShot)],
  }

  writeJson(path.join(dir, 'startup-p1.json'), result)
  await testInfo.attach('startup-p1.json', {
    body: JSON.stringify(result, null, 2),
    contentType: 'application/json',
  })

  console.log(
    JSON.stringify(
      {
        run: path.relative(process.cwd(), dir),
        cold,
        warm,
        inputToAnswer,
        coldLongTasks,
        attribution: profile.longTasks,
        bundle: { js: result.bundle.js, css: result.bundle.css, fonts: result.bundle.fonts },
        top: profile.top.slice(0, 10),
        errors,
      },
      null,
      2,
    ),
  )

  expect(cold.nodeCount).toBe(count)
  expect(warm.nodeCount).toBe(count)
  expect(errors, 'no page errors').toHaveLength(0)
})
