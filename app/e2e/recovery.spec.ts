import { expect, test, type Page } from '@playwright/test'

/** The sidecar's answers are made up here, so nothing real is read or written. */
const FACETS = { hue: ['red'], format: ['website'] }
const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  asset_index: 1,
  region: 'web',
  region_name: 'Web captures',
  label: `Page ${id}`,
  kind: 'website_screenshot',
  facets: FACETS,
  summary: 'A red website',
  sources: [],
  // Only approved references are in the library.
  checked_at: '2026-01-01T00:00:00+00:00',
  ...extra,
})

async function serve(page: Page, items: () => unknown[], onPost?: (path: string) => void) {
  await page.route('http://127.0.0.1:8765/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST') onPost?.(path)
    if (path === '/api/v1/assets') {
      const list = items()
      return route.fulfill({ json: { items: list, total: list.length } })
    }
    if (path.endsWith('/approve-capture')) return route.fulfill({ json: { approved: true } })
    if (path === '/api/v1/settings') return route.fulfill({ json: { local_only: true } })
    return route.fulfill({ status: 503, json: { detail: 'not in this test' } })
  })
}

test('a damaged row is shown with defaults instead of a blank window', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await serve(page, () => [
    row('good'),
    { id: 'bad', checked_at: '2026-01-01', facets: null, label: null, region: null, kind: 'image', capture_meta: '{broken' },
  ])
  await page.goto('/')
  await expect(page.locator('.fld-status-name')).toHaveText('2 references')
  await page.getByRole('tab', { name: 'Library' }).click()
  await page.locator('[data-asset-id="bad"]').click()
  await expect(page.locator('.asset-detail')).toContainText('Untitled')
  await expect(page.locator('.fv-crash')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('a suspect capture is marked, left out of answers, and can be approved', async ({ page }) => {
  let approved = false
  const quality = () => ({ quality: { state: 'suspect', reason: 'checkpoint', approved } })
  await serve(
    page,
    () => [
      row('good'),
      row('odd', {
        capture_meta: JSON.stringify(quality()),
        facts: [{ name: 'capture_quality', value: 'suspect: checkpoint' }],
      }),
    ],
    (path) => {
      if (path === '/api/v1/assets/odd/approve-capture') approved = true
    },
  )
  await page.goto('/')
  await expect(page.locator('.fld-status-name')).toHaveText('2 references')
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('red')
  await expect(page.locator('.fld-status-count')).toHaveText('1')

  await page.getByRole('tab', { name: 'Library' }).click()
  const tile = page.locator('[data-asset-id="odd"]')
  await expect(tile.locator('.fld-tile-suspect')).toBeVisible()
  await tile.click()
  await page.getByRole('button', { name: 'Use it anyway' }).click()
  await expect(page.locator('.asset-capture')).toContainText('approved by you')
  await expect(page.locator('.fld-status-count')).toHaveText('2')
  await expect(page.locator('.fld-tile-suspect')).toHaveCount(0)
})

test('the map draws again after the graphics context is lost', async ({ page }) => {
  await page.route('http://127.0.0.1:8765/**', (route) => route.abort())
  await page.goto('/')
  await page.waitForFunction(() => (window as any).__fieldScene?.order?.[0]?.sx > -9000)
  await page.waitForTimeout(1200)
  const result = await page.evaluate(async () => {
    const field = (window as any).__fieldScene
    const renderer = field.app.renderer
    let draws = 0
    const render = field.app.render.bind(field.app)
    field.app.render = () => {
      draws += 1
      render()
    }
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const lost = renderer.gl.getExtension('WEBGL_lose_context')
    draws = 0
    await wait(300)
    const idle = draws
    lost.loseContext()
    await wait(300)
    if (renderer.gl.isContextLost()) lost.restoreContext()
    await wait(600)
    const after = draws
    render()
    const { pixels } = renderer.extract.pixels(field.app.stage)
    let lit = 0
    for (let index = 3; index < pixels.length; index += 4) if (pixels[index] > 0) lit += 1
    return { idle, after, lit, contextLost: renderer.gl.isContextLost() }
  })
  expect(result.idle).toBe(0)
  expect(result.after).toBeGreaterThan(0)
  expect(result.contextLost).toBe(false)
  expect(result.lit).toBeGreaterThan(500)
})
