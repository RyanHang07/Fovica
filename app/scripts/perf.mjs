// Measures the map on this machine's real GPU and prints the numbers.
//
//   cd app
//   npm run dev            (in one terminal)
//   npm run perf           (in another; add -- --scale 8 for 960 references)
//
// It opens a visible Edge window, because headless browsers draw in software
// and their frame times say little about the app. It uses the synthetic
// fixture only, never your library. Target: frames under 20 ms.

import { chromium } from '@playwright/test'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const scale = Math.max(1, parseInt(flag('scale', '1'), 10) || 1)
const url = flag('url', 'http://localhost:5173/?audit=1')
const channel = flag('channel', 'msedge')

const pct = (values, p) => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
}

const browser = await chromium.launch({ channel, headless: false })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })

if (scale > 1) {
  // Multiplies the synthetic fixture so the map holds scale x 120 references.
  await page.route('**/synthetic-data.js*', async (route) => {
    const response = await route.fetch()
    let body = await response.text()
    body = body.replace(
      /count: \{\s*image: (\d+),\s*font: (\d+),\s*pdf: (\d+),\s*web: (\d+),?\s*\}/g,
      (_, a, b, c, d) =>
        `count: { image: ${a * scale}, font: ${b * scale}, pdf: ${c * scale}, web: ${d * scale} }`,
    )
    body = body.replace(/padStart\(3/g, 'padStart(5')
    await route.fulfill({ response, body })
  })
}

await page.addInitScript(() => {
  const w = window
  w.__frames = []
  w.__long = []
  w.__recording = false
  let last = 0
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (w.__recording) w.__long.push(entry.duration)
    }).observe({ type: 'longtask', buffered: false })
  } catch {
    // Long tasks are not reported by every browser.
  }
  const loop = (time) => {
    if (w.__recording && last) w.__frames.push(time - last)
    last = time
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
})

const started = Date.now()
await page.goto(url)
await page.waitForFunction(
  () => window.__fieldScene && window.__fieldScene.nodes.size > 0,
  null,
  { timeout: 120000 },
)
await page.waitForTimeout(1500)
const loadMs = Date.now() - started

const results = []
async function measure(name, action) {
  await page.evaluate(() => {
    window.__frames = []
    window.__long = []
    window.__recording = true
  })
  const t0 = Date.now()
  await action()
  const wall = Date.now() - t0
  const { frames, long } = await page.evaluate(() => {
    window.__recording = false
    return { frames: window.__frames, long: window.__long }
  })
  results.push({
    step: name,
    'frames': frames.length,
    'median ms': +pct(frames, 0.5).toFixed(1),
    'p95 ms': +pct(frames, 0.95).toFixed(1),
    'worst ms': +Math.max(0, ...frames).toFixed(1),
    'over 20 ms': `${Math.round((100 * frames.filter((f) => f > 20).length) / Math.max(1, frames.length))}%`,
    'longest task ms': Math.round(Math.max(0, ...long)),
    'wall ms': wall,
  })
}

const canvas = page.locator('.fld-main canvas').first()
const box = await canvas.boundingBox()
const cx = box.x + box.width * 0.35
const cy = box.y + box.height * 0.5

await measure('idle', () => page.waitForTimeout(2000))
await measure('orbit drag', async () => {
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  for (let i = 0; i < 60; i += 1) {
    await page.mouse.move(cx + Math.sin(i / 8) * 180, cy + Math.cos(i / 8) * 60)
    await page.waitForTimeout(16)
  }
  await page.mouse.up()
  await page.waitForTimeout(600)
})
await measure('zoom in and out', async () => {
  await page.mouse.move(cx, cy)
  for (let i = 0; i < 8; i += 1) {
    await page.mouse.wheel(0, -240)
    await page.waitForTimeout(120)
  }
  for (let i = 0; i < 8; i += 1) {
    await page.mouse.wheel(0, 240)
    await page.waitForTimeout(120)
  }
  await page.waitForTimeout(800)
})
const search = page.getByRole('searchbox', { name: 'Search the library' })
for (const query of ['didone', 'halftone']) {
  await measure(`search "${query}"`, async () => {
    await search.fill(query)
    await page.waitForTimeout(2200)
  })
}
await measure('clear search', async () => {
  await search.fill('')
  await page.waitForTimeout(2000)
})
await measure('switch to Library', async () => {
  await page.getByRole('tab', { name: 'Library' }).click()
  await page.waitForTimeout(1500)
})
await measure('back to Search', async () => {
  await page.getByRole('tab', { name: 'Search' }).click()
  await page.waitForTimeout(1500)
})

await browser.close()

console.log(`\nFovica map, ${120 * scale} references, load to map ready: ${loadMs} ms\n`)
console.table(results)
const worst = results.reduce((max, row) => Math.max(max, row['p95 ms']), 0)
console.log(
  worst <= 20
    ? 'Every step kept 95% of frames under 20 ms.'
    : `The slowest step's 95th percentile frame was ${worst} ms, over the 20 ms target.`,
)
