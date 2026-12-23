import { expect, test, type Page } from '@playwright/test'

/** The service's answers are made up here, so nothing real is read or written. */
async function serve(page: Page, approved: string[]) {
  const gone = new Set<string>()
  const checked = new Set(approved)
  const posts: { ids: string[]; deleted: boolean }[] = []
  let refuse = false
  const list = () =>
    ['one', 'two', 'three', 'four']
      .filter((id) => !gone.has(id))
      .map((id, index) => ({
        id,
        asset_index: index,
        region: index % 2 ? 'web' : 'print',
        region_name: index % 2 ? 'Web' : 'Print',
        label: `Page ${id}`,
        kind: 'image',
        facets: { hue: ['red'], format: ['poster'] },
        summary: 'A red poster',
        sources: [],
        checked_at: checked.has(id) ? '2026-01-01T00:00:00+00:00' : null,
      }))
  await page.route('http://127.0.0.1:8765/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/v1/assets/delete') {
      if (refuse) return route.fulfill({ status: 500, json: {} })
      const body = request.postDataJSON()
      posts.push(body)
      for (const id of body.ids) {
        if (body.deleted) gone.add(id)
        else gone.delete(id)
      }
      return route.fulfill({ json: { ids: body.ids } })
    }
    if (request.method() === 'PATCH') {
      const id = path.split('/').pop()!
      if (request.postDataJSON().checked) checked.add(id)
      else checked.delete(id)
      return route.fulfill({ json: list().find((item) => item.id === id) })
    }
    if (path === '/api/v1/assets') return route.fulfill({ json: { items: list(), total: list().length } })
    if (path === '/api/v1/layout') {
      const rows = list().map((item, index) => ({
        assetId: item.id,
        x: index % 2,
        y: Math.floor(index / 2),
        z: 0,
        revision: 1,
        layoutVersion: 1,
      }))
      return route.fulfill({ json: { rows, layoutVersion: 1 } })
    }
    if (path === '/api/v1/settings') return route.fulfill({ json: { local_only: true } })
    return route.fulfill({ status: 503, json: { detail: 'not in this test' } })
  })
  return { posts, refuse: () => (refuse = true) }
}

const onMap = (page: Page) =>
  page.evaluate(() =>
    [
      ...((window as unknown as { __fieldScene?: { nodes: Map<string, unknown> } }).__fieldScene?.nodes.keys() ?? []),
    ].sort(),
  )

test('delete: asks first, then deletes from details, and Undo brings it back', async ({ page }) => {
  const { posts } = await serve(page, ['one', 'two', 'three', 'four'])
  await page.goto('/')
  await page.getByRole('tab', { name: 'Library' }).click()
  await page.locator('[data-asset-id="two"]').click()
  const detail = page.locator('.asset-detail')
  await detail.getByRole('button', { name: 'Delete' }).click()

  // Cancel has the focus. Escape closes only the question.
  const ask = page.getByRole('dialog', { name: 'Delete “Page two”?' })
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(detail).toBeVisible()
  await expect(detail.getByRole('button', { name: 'Delete' })).toBeFocused()
  expect(posts).toEqual([])

  await detail.getByRole('button', { name: 'Delete' }).click()
  await ask.getByRole('button', { name: 'Delete' }).click()
  await expect(detail).toHaveCount(0)
  await expect(page.locator('[data-asset-id="two"]')).toHaveCount(0)
  const toast = page.locator('.fv-toast')
  await expect(toast).toContainText('Deleted Page two')
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('[data-asset-id="two"]')).toHaveCount(1)
  expect(posts).toEqual([
    { ids: ['two'], deleted: true },
    { ids: ['two'], deleted: false },
  ])
})

test('delete: from Approve it moves on, and Enter still approves', async ({ page }) => {
  await serve(page, [])
  await page.goto('/')
  await page.getByRole('tab', { name: 'Approve' }).click()
  const stage = page.locator('.review-stage')
  await expect(stage).toHaveAttribute('data-asset-id', 'one')

  // Enter on Cancel must not approve what is behind the question.
  await stage.getByRole('button', { name: 'Delete' }).click()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.review-count')).toHaveText('0 of 4 approved')

  await stage.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(stage).toHaveAttribute('data-asset-id', 'two')
  await expect(page.locator('.review-count')).toHaveText('0 of 3 approved')
  await page.keyboard.press('Enter')
  await expect(page.locator('.review-count')).toHaveText('1 of 3 approved')

  // The same through Details.
  await expect(stage).toHaveAttribute('data-asset-id', 'three')
  await stage.getByRole('button', { name: 'Details' }).click()
  await page.locator('.asset-detail').getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(stage).toHaveAttribute('data-asset-id', 'four')
  await expect(stage).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.review-count')).toHaveText('2 of 2 approved')
})

test('delete: a selection goes at once, and a refusal puts it back', async ({ page }) => {
  const service = await serve(page, ['one', 'two', 'three', 'four'])
  await page.goto('/')
  await page.getByRole('tab', { name: 'Library' }).click()
  await page.locator('[data-asset-id="one"]').click({ modifiers: ['Control'] })
  await page.locator('[data-asset-id="two"]').click()
  await page.getByRole('button', { name: 'Delete 2' }).click()
  await page.getByRole('dialog', { name: 'Delete 2 references?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(page.locator('.fv-toast')).toContainText('Deleted 2 references')
  await expect(page.locator('.fld-grid--wide .fld-tile')).toHaveCount(2)

  service.refuse()
  await page.locator('[data-asset-id="three"]').click()
  await page.getByRole('button', { name: 'Delete 1' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.locator('.fv-toast')).toContainText('Nothing was saved')
  await expect(page.locator('[data-asset-id="three"]')).toHaveCount(1)
})

test('only approved references are in the library, search, clusters and map', async ({ page }) => {
  await serve(page, [])
  const asked: unknown[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/v1/query')) asked.push(request.postDataJSON())
  })
  await page.goto('/')
  await expect(page.locator('.fld-status-name')).toHaveText('0 references')
  const waiting = page.locator('.fld-waiting')
  await expect(waiting).toContainText('4 references are waiting')
  await expect(page.locator('.fld-tile')).toHaveCount(0)
  expect(await onMap(page)).toEqual([])
  for (const name of ['Library', 'Clusters']) {
    await page.getByRole('tab', { name }).click()
    await expect(waiting).toBeVisible()
  }

  await waiting.getByRole('button', { name: 'Approve' }).click()
  await expect(page.locator('.review-stage')).toHaveAttribute('data-asset-id', 'one')
  await page.keyboard.press('Enter')
  await expect(page.locator('.review-stage')).toHaveAttribute('data-asset-id', 'two')
  await expect(page.locator('.review-count')).toHaveText('1 of 4 approved')
  await page.keyboard.press('Enter')
  await expect(page.locator('.review-count')).toHaveText('2 of 4 approved')

  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.locator('.fld-grid--wide .fld-tile')).toHaveCount(2)
  await expect(page.locator('.fld-page-count')).toHaveText('2 of 2')
  await page.getByRole('tab', { name: 'Search' }).click()
  await expect.poll(() => onMap(page)).toEqual(['one', 'two'])
  await expect(page.locator('.fld-status-name')).toHaveText('2 references')
  await expect(page.locator('.fld-tile')).toHaveCount(2)

  // Every reference is red, but only the approved ones are found.
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('red')
  await expect(page.locator('.fld-status-count')).toHaveText('2')
  await expect(page.locator('.fld-tile')).toHaveCount(2)
  await expect.poll(() => asked.at(-1)).toMatchObject({ approved_only: true })
})

test('title: the focus outline is drawn whole on Approve and in details', async ({ page }) => {
  await serve(page, [])
  await page.goto('/')
  await page.getByRole('tab', { name: 'Approve' }).click()
  const whole = () =>
    page.locator('textarea.asset-title').evaluate((field) => {
      field.focus()
      const style = getComputedStyle(field)
      const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
      const box = field.getBoundingClientRect()
      for (let at = field.parentElement; at; at = at.parentElement) {
        if (getComputedStyle(at).overflowX === 'visible') continue
        const pane = at.getBoundingClientRect()
        if (box.left - reach < pane.left || box.top - reach < pane.top) return false
        if (box.right + reach > pane.left + at.clientLeft + at.clientWidth) return false
      }
      return true
    })
  expect(await whole()).toBe(true)
  await page.getByRole('button', { name: 'Details' }).click()
  await expect(page.locator('.asset-detail')).toBeVisible()
  expect(await whole()).toBe(true)
})
