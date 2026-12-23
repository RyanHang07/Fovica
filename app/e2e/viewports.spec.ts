import { expect, test, type Page } from '@playwright/test'

// These tests are about the sample library. A sidecar left running on this
// computer must not answer them, and they must never write to it.
test.beforeEach(({ page }) => page.route('http://127.0.0.1:8765/**', (route) => route.abort()))

/**
 * Layout checks across window shapes. Fovica is desktop-only, but a desktop
 * window can be resized narrow, short, tall or ultrawide. For each shape the
 * home view and every takeover page must:
 * - never scroll horizontally;
 * - keep the window, navbar tabs and search inside the viewport, unclipped and
 *   not overlapping each other;
 * - show a mosaic of at least two columns with usable tiles;
 * - keep the cloud in the space beside the window (home) or the corner
 *   preview inside the viewport (takeover).
 * A screenshot of every state is attached to the report.
 */

const VIEWPORTS = [
  { name: 'compact', width: 900, height: 700 },
  { name: 'narrow', width: 1024, height: 768 },
  { name: 'laptop', width: 1280, height: 720 },
  { name: 'short', width: 1366, height: 600 },
  { name: 'standard', width: 1440, height: 900 },
  { name: 'desktop', width: 1920, height: 1080 },
  { name: 'ultrawide', width: 2560, height: 1080 },
  { name: 'tall', width: 1080, height: 1920 },
  { name: 'square', width: 1200, height: 1200 },
] as const

const PAGES = ['Library', 'Clusters', 'Upload', 'Approve', 'Audit'] as const

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number }

async function waitForMap(page: Page) {
  await page.waitForFunction(
    () => {
      const field = (window as unknown as { __fieldScene?: { nodes: Map<string, unknown> } })
        .__fieldScene
      return field ? field.nodes.size > 0 : false
    },
    null,
    { timeout: 20000 },
  )
  await expect(page.locator('.fld-status-name')).toBeVisible()
}

async function rect(page: Page, selector: string): Promise<Rect> {
  return page.locator(selector).first().evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
  })
}

function inside(inner: Rect, outer: Rect, slack = 1) {
  return (
    inner.left >= outer.left - slack &&
    inner.top >= outer.top - slack &&
    inner.right <= outer.right + slack &&
    inner.bottom <= outer.bottom + slack
  )
}

function overlaps(a: Rect, b: Rect) {
  return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
}

/** Checks shared by every state at every size. */
async function checkChrome(page: Page, vw: number, vh: number) {
  const viewport: Rect = { left: 0, top: 0, right: vw, bottom: vh, width: vw, height: vh }

  // No horizontal scroll, at the document or the window.
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    panel: (() => {
      const el = document.querySelector('.fld-panel') as HTMLElement | null
      return el ? el.scrollWidth - el.clientWidth : 0
    })(),
  }))
  expect(overflow.doc, 'document scrolls horizontally').toBe(0)
  expect(overflow.panel, 'library window scrolls horizontally').toBeLessThanOrEqual(1)

  const panel = await rect(page, '.fld-panel')
  expect(inside(panel, viewport), 'window inside the viewport').toBe(true)
  expect(panel.width, 'window wide enough to use').toBeGreaterThanOrEqual(360)

  // Every tab and the search field are visible, inside the window, and never
  // overlap one another (wrapping is fine).
  const controls = await page.locator('.fld-nav-tab, .fld-nav-search, .fld-back').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }),
  )
  expect(controls.length).toBeGreaterThanOrEqual(7)
  for (const [index, control] of controls.entries()) {
    expect(control.width, 'control has width').toBeGreaterThan(20)
    expect(inside(control, panel, 2), `nav control ${index} inside the window`).toBe(true)
    for (const other of controls.slice(index + 1)) {
      expect(overlaps(control, other), 'nav controls overlap').toBe(false)
    }
  }
}

/** A visible mosaic has at least two columns and tiles big enough to read. */
async function checkMosaic(page: Page, scope: string) {
  const grid = page.locator(`${scope} .fld-grid`).first()
  await expect(grid).toBeVisible()
  const columns = await grid.locator(':scope > .fld-grid-col').count()
  expect(columns, 'mosaic columns').toBeGreaterThanOrEqual(2)
  const tile = await grid.locator('.fld-tile').first().evaluate((el) => el.getBoundingClientRect().width)
  expect(tile, 'tile width').toBeGreaterThan(60)
}

for (const size of VIEWPORTS) {
  test.describe(`${size.name} ${size.width}x${size.height}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } })

    test('home: window beside the field, mosaic usable', async ({ page }, testInfo) => {
      await page.goto('/')
      await waitForMap(page)
      await checkChrome(page, size.width, size.height)
      await checkMosaic(page, '.fld-panel-scroll')

      // The starting view frames the whole cloud in the space left of the window.
      const panel = await rect(page, '.fld-panel')
      const share = await page.evaluate((panelLeft) => {
        const field = (window as unknown as { __fieldScene: any }).__fieldScene
        const nodes = field.order as Array<{ sx: number; sy: number }>
        const placed = nodes.filter((node) => node.sx > -9000)
        const free = placed.filter(
          (node) => node.sx >= 0 && node.sx <= panelLeft && node.sy >= 0 && node.sy <= window.innerHeight,
        )
        return placed.length ? free.length / placed.length : 0
      }, panel.left)
      expect(share, 'share of the cloud visible beside the window').toBeGreaterThanOrEqual(0.98)

      await testInfo.attach(`${size.name}-home`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('takeover pages: full window, corner preview, no overflow', async ({ page }, testInfo) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/')
      await waitForMap(page)

      for (const name of PAGES) {
        await page.getByRole('tab', { name }).click()
        await expect(page.locator('.fv-app.is-expanded')).toHaveCount(1)
        await checkChrome(page, size.width, size.height)

        const panel = await rect(page, '.fld-panel')
        expect(panel.width, `${name}: window takes the screen`).toBeGreaterThan(size.width - 60)

        if (name === 'Approve') {
          // The picture has the room the corner preview takes elsewhere.
          await expect(page.locator('.fld-main')).toBeHidden()
          const picture = await rect(page, '.review-picture')
          const side = await rect(page, '.review-side')
          const done = await rect(page, '.review-done')
          expect(overlaps(picture, side), 'picture and side stay apart').toBe(false)
          expect(inside(done, panel), 'the main button is always in view').toBe(true)
          expect(picture.width * picture.height, 'the picture stays large').toBeGreaterThan(90_000)
          expect(side.bottom - side.top, 'the side has room for tags').toBeGreaterThan(260)
          await testInfo.attach(`${size.name}-approve`, {
            body: await page.screenshot(),
            contentType: 'image/png',
          })
          continue
        }

        const preview = await rect(page, '.fld-main')
        const viewport: Rect = {
          left: 0,
          top: 0,
          right: size.width,
          bottom: size.height,
          width: size.width,
          height: size.height,
        }
        expect(inside(preview, viewport), `${name}: preview inside the viewport`).toBe(true)
        expect(Math.round(preview.width), `${name}: preview width`).toBe(280)
        const nav = await rect(page, '.fld-nav')
        expect(overlaps(preview, nav), `${name}: preview covers the navbar`).toBe(false)

        if (name === 'Library' || name === 'Clusters') await checkMosaic(page, '.fld-panel-page')

        await testInfo.attach(`${size.name}-${name.toLowerCase()}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }
    })

    test('detail: opening a reference never overflows', async ({ page }) => {
      await page.goto('/')
      await waitForMap(page)
      await page.locator('.fld-tile').first().click()
      await expect(page.locator('.fld-panel-detail .asset-detail')).toBeVisible()
      await checkChrome(page, size.width, size.height)

      await page.keyboard.press('Escape')
      await page.getByRole('tab', { name: 'Library' }).click()
      // The corner map can cover the middle of a tall tile on a short window.
      await page.locator('.fld-panel-page .fld-tile').first().click({ position: { x: 40, y: 40 } })
      await expect(page.locator('.fld-panel-detail .asset-detail')).toBeVisible()
      await checkChrome(page, size.width, size.height)
    })
  })
}
