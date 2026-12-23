import { expect, test, type Page } from '@playwright/test'

// These tests are about the sample library. A sidecar left running on this
// computer must not answer them, and they must never write to it.
test.beforeEach(({ page }) => page.route('http://127.0.0.1:8765/**', (route) => route.abort()))

/** The scene lives on the dev build (`window.__fieldScene`). */
async function scene(page: Page) {
  return page.evaluate(() => (window as unknown as { __fieldScene: any }).__fieldScene)
}

/** Live camera/edge/thumbnail numbers from the running scene. */
async function sceneInfo(page: Page): Promise<Record<string, number>> {
  return page.evaluate(
    () =>
      (window as unknown as { __fieldScene: { snapshot: () => { info: Record<string, number> } } })
        .__fieldScene.snapshot().info,
  )
}

/** The map is ready when the controller shows the default status and all 120 nodes exist. */
async function waitForMap(page: Page) {
  await expect(page.locator('.fld-status-name')).toHaveText('120 references', { timeout: 20000 })
  await page.waitForFunction(
    () => {
      const field = (window as unknown as { __fieldScene?: { nodes: Map<string, unknown> } })
        .__fieldScene
      return field ? field.nodes.size === 120 : false
    },
    null,
    { timeout: 20000 },
  )
}

test('map shell: status, fit, type filters, field nodes, navbar', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await expect(page.getByRole('searchbox', { name: 'Search the library' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Fit' })).toBeVisible()
  for (const label of ['Images', 'Fonts', 'PDFs', 'Links']) {
    await expect(page.getByRole('button', { name: label })).toBeVisible()
  }
  await expect(page.locator('.fld-panel-header')).toBeVisible()
  await expect(page.locator('.fld-nav-tab.is-active')).toHaveText('Search')
  await expect(page.locator('.fld-tile')).toHaveCount(120)
  await expect(page.locator('.fld-controller')).toHaveCount(0)
  expect(
    await page.locator('.fld-panel').evaluate((el) => el.getBoundingClientRect().width),
  ).toBeGreaterThanOrEqual(560)

  const sceneOf = await scene(page)
  expect(sceneOf.edges.length).toBeGreaterThan(0)
})

test('navbar: search is the default page', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await expect(page.locator('.fld-nav-tab')).toHaveText([
    'Search',
    'Library',
    'Clusters',
    'Upload',
    'Approve',
    'Audit',
  ])
  await expect(page.locator('.fld-nav-tab.is-active')).toHaveText('Search')
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(0)
  await expect(page.locator('.fld-tile')).toHaveCount(120)
})

/** Width of an element's box. */
async function widthOf(page: Page, selector: string) {
  return page.locator(selector).evaluate((el) => el.getBoundingClientRect().width)
}

for (const tab of ['Library', 'Clusters', 'Upload', 'Audit']) {
  test(`takeover: ${tab} expands the window and shrinks the map to the corner`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    await waitForMap(page)
    const home = await widthOf(page, '.fld-panel')

    await page.getByRole('tab', { name: tab }).click()
    await expect(page.locator('.fv-app.is-expanded')).toHaveCount(1)
    await expect(page.locator('.fld-nav-tab.is-active')).toHaveText(tab)
    // The window spans the screen less its gutters; the map is the preview.
    await expect.poll(() => widthOf(page, '.fld-panel')).toBeGreaterThan(1380)
    expect(home).toBeLessThan(800)
    const map = await page.locator('.fld-main').evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { w: r.width, h: r.height, left: r.left, bottom: window.innerHeight - r.bottom }
    })
    expect(Math.abs(map.w - 280)).toBeLessThan(4)
    expect(Math.abs(map.h - 180)).toBeLessThan(4)
    expect(map.left).toBeLessThan(40)
    expect(map.bottom).toBeLessThan(40)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth === document.documentElement.clientWidth,
      ),
    ).toBe(true)
  })
}

test('takeover: Back, Escape and the corner preview each return to the map', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(1)
  await page.locator('.fld-back').click()
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(0)
  await expect(page.locator('.fld-nav-tab.is-active')).toHaveText('Search')

  await page.getByRole('tab', { name: 'Audit' }).click()
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(0)

  await page.getByRole('tab', { name: 'Clusters' }).click()
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(1)
  await page.locator('.fld-preview-return').click()
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(0)
})

test('takeover: an open reference hides the corner map, closing it brings the map back', async ({
  page,
}) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.locator('.fld-main')).toBeVisible()
  await page.locator('.fld-grid--wide .fld-tile').first().click()
  await expect(page.locator('.asset-close')).toBeVisible()
  await expect(page.locator('.fld-main')).toBeHidden()

  await page.locator('.asset-close').click()
  await expect(page.locator('.fld-main')).toBeVisible()
})

test('takeover: the contents clear, the empty window moves over a still map, then the new ones arrive', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await waitForMap(page)
  // Stop the slide halfway and read it.
  const halfway = (tab: string) =>
    page.evaluate(async (name) => {
      const original = document.startViewTransition.bind(document)
      let running: ViewTransition | undefined
      document.startViewTransition = ((run: () => void) => (running = original(run))) as never
      const button = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
        (el) => el.textContent?.trim() === name,
      )
      button?.click()
      document.startViewTransition = original
      await running!.ready
      const seek = (ms: number) => {
        for (const animation of document.getAnimations()) {
          animation.pause()
          animation.currentTime = ms
        }
      }
      const shown = () =>
        [...document.querySelectorAll('.fld-panel .fld-tile, .fld-panel .fld-nav-tab')]
          .filter((el) => el.getBoundingClientRect().top < window.innerHeight)
          .map((el) => Number(getComputedStyle(el).opacity))
      const part = (pseudo: string) => getComputedStyle(document.documentElement, pseudo)
      seek(100)
      const cleared = {
        width: parseFloat(part('::view-transition-group(fld-panel)').width),
        old: Number(part('::view-transition-old(fld-panel)').opacity),
      }
      seek(500)
      const staggered = shown()
      seek(170)
      const read = {
        cleared,
        staggered,
        empty: shown(),
        width: parseFloat(part('::view-transition-group(fld-panel)').width),
        contents: parseFloat(part('::view-transition-new(fld-panel)').width),
        backing: part('::view-transition-group(fld-panel)').backgroundColor,
        map: parseFloat(part('::view-transition-group(fld-map)').width),
        screen: window.innerWidth,
      }
      running!.skipTransition()
      await running!.finished
      for (const animation of document.getAnimations()) animation.play()
      return read
    }, tab)
  const wide = 1440 - 40
  await page.setViewportSize({ width: 1440, height: 900 })
  const home = await widthOf(page, '.fld-panel')
  for (const tab of ['Library', 'Search']) {
    const read = await halfway(tab)
    // Cleared before it moves, empty while it moves, then one after another.
    expect(read.cleared.old).toBeLessThan(0.1)
    expect(Math.abs(read.cleared.width - (tab === 'Library' ? home : wide))).toBeLessThan(2)
    expect(read.empty.length).toBeGreaterThan(10)
    expect(Math.max(...read.empty)).toBe(0)
    expect(Math.max(...read.staggered)).toBeGreaterThan(0.3)
    expect(Math.min(...read.staggered)).toBe(0)
    expect(read.width).toBeGreaterThan(home + 20)
    expect(read.width).toBeLessThan(read.screen - 60)
    expect(read.map).toBe(read.screen)
    expect(Math.abs(read.contents - (tab === 'Library' ? wide : home))).toBeLessThan(2)
    expect(read.backing).not.toBe('rgba(0, 0, 0, 0)')
    await expect
      .poll(() =>
        page
          .locator('.fld-panel .fld-tile, .fld-panel .fld-nav-tab')
          .evaluateAll((all) => all.every((el) => getComputedStyle(el).opacity === '1')),
      )
      .toBe(true)
  }
})

test('settings: the corner map and the ambient background switch on and off, and are remembered', async ({
  page,
}) => {
  await page.goto('/')
  await waitForMap(page)
  await expect(page.locator('.fld-ambient')).toHaveCount(0)
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Map appearance' }).click()
  await expect(page.locator('.fld-main')).toBeVisible()

  const corner = page.getByRole('switch', { name: 'Corner map' })
  await expect(corner).toHaveAttribute('aria-checked', 'true')
  await corner.click()
  await expect(page.locator('.fld-main')).toBeHidden()
  await page.getByRole('switch', { name: 'Ambient background' }).click()

  // Still so on the other pages and after a restart; the map itself is back at home.
  await page.reload()
  await waitForMap(page)
  await expect(page.locator('.fld-ambient')).toBeVisible()
  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(1)
  await expect(page.locator('.fld-main')).toBeHidden()
  await page.locator('.fld-back').click()
  await expect(page.locator('.fld-main')).toBeVisible()
  await expect(page.locator('.fld-canvas')).toBeVisible()
})

test('takeover: reduced motion switches pages without a view transition', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await waitForMap(page)
  await page.evaluate(() => {
    const w = window as unknown as { __vt: number }
    w.__vt = 0
    const original = document.startViewTransition?.bind(document)
    if (original) {
      document.startViewTransition = ((cb: () => void) => {
        w.__vt += 1
        return original(cb)
      }) as typeof document.startViewTransition
    }
  })
  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(1)
  expect(await page.evaluate(() => (window as unknown as { __vt: number }).__vt)).toBe(0)
})

test('takeover: with motion on, the switch runs inside a view transition', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await waitForMap(page)
  const supported = await page.evaluate(() => typeof document.startViewTransition === 'function')
  test.skip(!supported, 'View Transitions API unavailable in this browser')
  await page.evaluate(() => {
    const w = window as unknown as { __vt: number }
    w.__vt = 0
    const original = document.startViewTransition.bind(document)
    document.startViewTransition = ((cb: () => void) => {
      w.__vt += 1
      return original(cb)
    }) as typeof document.startViewTransition
  })
  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(1)
  // Library -> Clusters stays expanded: no second transition.
  await page.getByRole('tab', { name: 'Clusters' }).click()
  expect(await page.evaluate(() => (window as unknown as { __vt: number }).__vt)).toBe(1)
})

test('library: sort and type filters re-order and narrow the wide mosaic', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('tab', { name: 'Library' }).click()
  const tiles = page.locator('.fld-grid--wide .fld-tile')
  await expect(tiles).toHaveCount(120)
  // Latest first until another order is picked, which then survives a restart.
  const sort = (name: string) => page.locator('.fld-sort').getByRole('button', { name })
  await expect(sort('Latest')).toHaveAttribute('aria-pressed', 'true')
  const latest = await tiles.first().getAttribute('aria-label')
  await sort('Relevant').click()
  await expect(sort('Relevant')).toHaveAttribute('aria-pressed', 'true')
  expect(await tiles.first().getAttribute('aria-label')).not.toBe(latest)
  await page.reload()
  await waitForMap(page)
  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(sort('Relevant')).toHaveAttribute('aria-pressed', 'true')
  await sort('Latest').click()
  await expect(tiles.first()).toHaveAttribute('aria-label', latest ?? '')
  await page.locator('.fld-page-bar').getByRole('button', { name: 'Fonts' }).click()
  const fonts = await tiles.count()
  expect(fonts).toBeGreaterThan(0)
  expect(fonts).toBeLessThan(120)
  // Typing filters the library in place: the page stays expanded.
  await page.locator('.fld-page-bar').getByRole('button', { name: 'All' }).click()
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
  await expect(page.locator('.fld-page-count')).toContainText('didone')
  await expect(page.locator('.fld-nav-tab.is-active')).toHaveText('Library')
})

test('library: status filter narrows by import status', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('tab', { name: 'Library' }).click()
  const tiles = page.locator('.fld-grid--wide .fld-tile')
  await expect(tiles).toHaveCount(120)
  const status = page.getByRole('group', { name: 'Filter references by status' })

  // The fixture seeds every reference as enriched.
  await status.getByRole('button', { name: 'Enriched' }).click()
  await expect(tiles).toHaveCount(120)
  await status.getByRole('button', { name: 'New' }).click()
  await expect(tiles).toHaveCount(0)
  await status.getByRole('button', { name: 'All status' }).click()
  await expect(tiles).toHaveCount(120)
})

test('clusters: clicking a group answers it, and its title renames it for good', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('tab', { name: 'Clusters' }).click()
  // The page switch can still be running, so wait for the sections to render.
  await expect.poll(() => page.locator('.fld-cluster').count()).toBeGreaterThan(3)
  const name = page.locator('.fld-cluster-name').first()
  const original = (await name.textContent())?.trim() ?? ''
  await name.click()
  await expect(page.locator('.fld-status-name')).toHaveText(original, { timeout: 10000 })

  // Escape leaves the name alone; Enter keeps the new one.
  const title = page.locator('.ans-title-button')
  await expect(title).toHaveText(original)
  const count = await page.locator('.fld-status-count').textContent()
  await title.click()
  const input = page.locator('.fld-cluster-rename')
  await input.fill('Not this')
  await input.press('Escape')
  await expect(title).toHaveText(original)
  await title.click()
  await input.fill('Renamed group')
  await input.press('Enter')
  await expect(title).toHaveText('Renamed group')
  await expect(page.locator('.fld-status-name')).toHaveText('Renamed group')

  // Asking for the new name finds the same group.
  await page.getByRole('tab', { name: 'Clusters' }).click()
  const renamed = page.locator('.fld-cluster-name', { hasText: 'Renamed group' })
  await expect(renamed).toHaveCount(1)
  await expect(page.locator('.fld-cluster.is-lit')).toHaveCount(1)
  await renamed.click()
  await expect(title).toHaveText('Renamed group')
  await expect(page.locator('.fld-status-count')).toHaveText(count ?? '')
  await page.reload()
  await waitForMap(page)
  await page.getByRole('tab', { name: 'Clusters' }).click()
  await expect(page.locator('.fld-cluster-name', { hasText: 'Renamed group' })).toHaveCount(1)
  await page.evaluate(() => localStorage.removeItem('fovica.cluster-names.v1'))
})

async function openApprove(page: Page) {
  await page.goto('/')
  await waitForMap(page)
  await page.getByRole('tab', { name: 'Approve' }).click()
  const title = page.getByRole('textbox', { name: 'Title' })
  await expect(title).toBeVisible()
  // The picture needs the room, so the corner map steps aside.
  await expect(page.locator('.fld-main')).toBeHidden()
  return title
}

test('approve: Enter checks a reference, and every step can be undone', async ({ page }) => {
  const title = await openApprove(page)
  const count = page.locator('.review-count')
  const claims = page.locator('.asset-claim')
  await expect(count).toHaveText('0 of 120 checked')
  await page.getByRole('button', { name: /^Unsure tags/ }).click()
  await page.locator('.review-count').click()
  const first = await title.inputValue()

  // A adds the unsure tag, and the reference stays until Enter.
  await expect(claims).toHaveCount(1)
  const tag = (await page.locator('.asset-claim-label').innerText()).replace('?', '').trim()
  const chip = page.locator('.asset-tag-chip', { hasText: new RegExp(`^${tag}$`) })
  await expect(chip).toHaveCount(0)
  await page.keyboard.press('a')
  await expect(claims).toHaveCount(0)
  await expect(chip).toHaveCount(1)
  await expect(title).toHaveValue(first)

  await page.keyboard.press('Enter')
  await expect(count).toHaveText('1 of 120 checked')
  await expect(title).not.toHaveValue(first)
  await expect(title).toHaveCount(1)

  // Checking settles what was left open on the next one.
  await expect(claims).toHaveCount(1)
  const second = await title.inputValue()
  await page.keyboard.press('Enter')
  await expect(count).toHaveText('2 of 120 checked')

  await page.keyboard.press('Control+z')
  await expect(count).toHaveText('1 of 120 checked')
  await expect(title).toHaveValue(second)
  await expect(claims).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await expect(title).toHaveValue(first)
  await page.keyboard.press('Control+z')
  await expect(count).toHaveText('0 of 120 checked')
  await expect(claims).toHaveCount(1)
  await expect(chip).toHaveCount(0)
})

test('approve: Enter checks after a mouse click, and a button reached with Tab keeps it', async ({ page }) => {
  const title = await openApprove(page)
  const count = page.locator('.review-count')
  const skip = page.getByRole('button', { name: 'Skip to the next reference' })

  // Straight after the click on the Approve tab.
  await page.keyboard.press('Enter')
  await expect(count).toHaveText('1 of 120 checked')

  // After the mouse skips one, and after it picks a list.
  await skip.click()
  await page.keyboard.press('Enter')
  await expect(count).toHaveText('2 of 120 checked')
  await page.getByRole('button', { name: /^Unsure tags/ }).click()
  await page.keyboard.press('Enter')
  await expect(count).toHaveText('3 of 120 checked')
  await page.getByRole('button', { name: 'All', exact: true }).click()

  // The button's own Enter checks once, not twice.
  await page.getByRole('button', { name: /Looks right/ }).click()
  await expect(count).toHaveText('4 of 120 checked')
  await page.keyboard.press('Enter')
  await expect(count).toHaveText('5 of 120 checked')

  // After a look at the details.
  await page.getByRole('button', { name: 'Details' }).click()
  await expect(count).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(page.locator('.review-stage')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(count).toHaveText('6 of 120 checked')

  // Reached with Tab, Skip skips.
  await page.getByRole('button', { name: 'Previous reference' }).focus()
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  const name = await title.inputValue()
  await page.keyboard.press('Enter')
  await expect(title).not.toHaveValue(name)
  await expect(count).toHaveText('6 of 120 checked')
})

test('approve: references slide past, and quick steps never wait', async ({ page }) => {
  const title = await openApprove(page)
  await page.locator('.review-count').click()
  const first = await title.inputValue()
  /** Press a key and read the start of the new picture's slide in the same task. */
  const slide = (key: string) =>
    page.evaluate(async (pressed) => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: pressed, bubbles: true, cancelable: true }))
      await new Promise((done) => setTimeout(done))
      const [animation] = document.querySelector('.review-picture img')!.getAnimations()
      const frames = (animation?.effect as KeyframeEffect | undefined)?.getKeyframes()
      return { from: frames?.[0].transform, leaving: document.querySelectorAll('.review-leaving').length }
    }, key)

  expect(await slide('ArrowRight')).toEqual({ from: 'translateX(40px)', leaving: 1 })
  expect(await slide('ArrowLeft')).toEqual({ from: 'translateX(-40px)', leaving: 1 })
  await expect(title).toHaveValue(first)
  await expect(page.locator('.review-leaving')).toHaveCount(0)

  // Five quick steps land on the fifth, with one picture left.
  for (let step = 0; step < 5; step += 1) await page.keyboard.press('ArrowRight')
  await expect(title).not.toHaveValue(first)
  for (let step = 0; step < 5; step += 1) await page.keyboard.press('ArrowLeft')
  await expect(title).toHaveValue(first)
  await expect(page.locator('.review-picture img')).toHaveCount(1)

  // Reduced motion keeps the fade and drops the movement.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await waitForMap(page)
  await page.getByRole('tab', { name: 'Approve' }).click()
  await expect(title).toBeVisible()
  expect((await slide('ArrowRight')).from).toBe('none')
})

test('approve: a full facet names the tag it swaps, and R leaves a tag out', async ({ page }) => {
  const title = await openApprove(page)
  await page.getByRole('button', { name: /^Unsure tags/ }).click()
  await page.locator('.review-count').click()
  const swap = page.locator('.asset-claim-note', { hasText: 'replaces' })
  for (let step = 0; step < 7 && !(await swap.count()); step += 1) await page.keyboard.press('ArrowRight')
  await expect(swap).toHaveCount(1)
  const old = (await swap.innerText()).split('replaces ')[1]
  await expect(page.locator('.asset-tag-chip', { hasText: old })).toHaveCount(1)
  await page.keyboard.press('a')
  await expect(page.locator('.asset-tag-chip', { hasText: old })).toHaveCount(0)

  const name = await title.inputValue()
  await page.keyboard.press('ArrowRight')
  await expect(title).not.toHaveValue(name)
  const tags = await page.locator('.asset-tag-chip').allInnerTexts()
  await page.keyboard.press('r')
  await expect(page.locator('.asset-claim')).toHaveCount(0)
  expect(await page.locator('.asset-tag-chip').allInnerTexts()).toEqual(tags)
})

test('approve: the title and note are saved, and the imported title can come back', async ({ page }) => {
  const title = await openApprove(page)
  const imported = await title.inputValue()
  await title.fill('My own title')
  await title.press('Enter')
  await expect(page.locator('.asset-title-was')).toContainText(imported)
  await page.getByRole('textbox', { name: 'Note' }).fill('Look at the edge')
  // Leaving by the button saves the note and checks the reference.
  await page.getByRole('button', { name: /Looks right/ }).click()
  await expect(title).not.toHaveValue('My own title')

  await page.getByRole('button', { name: 'Previous reference' }).click()
  await expect(title).toHaveValue('My own title')
  await expect(page.getByRole('textbox', { name: 'Note' })).toHaveValue('Look at the edge')
  await page.getByRole('button', { name: 'Put back' }).click()
  await expect(title).toHaveValue(imported)

  // Typing never triggers a shortcut.
  await title.fill('a r j')
  await expect(page.locator('.review-count')).toHaveText('1 of 120 checked')
  await title.press('Escape')
  await expect(title).toHaveValue(imported)
  await expect(page.locator('.review')).toBeVisible()
})

test('audit: library stats on the expanded page', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('tab', { name: 'Audit' }).click()
  await expect(page.locator('.fld-audit-stats')).toBeVisible()
  await expect(page.locator('.fld-audit-stats dd').first()).toHaveText('120')
  await expect(page.locator('.fld-audit-stats').getByText('Weak links')).toBeVisible()
})

test('menu: switching the theme closes the menu, and Menu opens it again', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  const menu = page.getByRole('button', { name: 'Menu' })
  const before = await page.evaluate(() => document.documentElement.dataset.theme)
  await menu.click()
  await page.getByRole('menuitem', { name: /Light mode|Dark mode/ }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(before)

  await menu.click()
  await expect(page.getByRole('menu')).toBeVisible()
})

test('menu: Settings opens as a takeover page', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(1)
  await expect(page.locator('.fld-page-title', { hasText: 'Settings' })).toBeVisible()
})

test('settings: high contrast switches the tokens and persists', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)
  const state = () =>
    page.evaluate(() => ({
      contrast: document.documentElement.dataset.contrast,
      ink3: getComputedStyle(document.documentElement).getPropertyValue('--ink-3').trim(),
    }))
  const normal = await state()
  expect(normal.contrast).toBe('normal')

  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Map appearance' }).click()
  const toggle = page.getByRole('switch', { name: 'High contrast' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await state()).contrast).toBe('high')
  expect((await state()).ink3).not.toBe(normal.ink3)

  await page.reload()
  await waitForMap(page)
  await expect.poll(async () => (await state()).contrast).toBe('high')
})

test('settings: motion follows the system until a choice is made, then keeps it', async ({ page }) => {
  const reduced = () =>
    page.evaluate(() => ({
      dataset: document.documentElement.dataset.reducedMotion === 'true',
      scene: Boolean((window as unknown as { __fieldScene?: { reducedMotion: boolean } }).__fieldScene?.reducedMotion),
    }))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  // A value stored by an earlier build was only ever the OS setting; it is ignored.
  await page.evaluate(() => localStorage.setItem('fovica.settings.v1', JSON.stringify({ reducedMotion: false })))
  await page.reload()
  await waitForMap(page)
  await expect.poll(reduced).toEqual({ dataset: true, scene: true })

  // Match system tracks the OS while the app is open.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect.poll(reduced).toEqual({ dataset: false, scene: false })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(reduced).toEqual({ dataset: true, scene: true })

  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Map appearance' }).click()
  await expect(page.getByRole('radio', { name: /Match system/ })).toBeChecked()

  // An explicit Full outranks the OS and survives a reload.
  await page.getByRole('radio', { name: /^Full/ }).check()
  await expect.poll(reduced).toEqual({ dataset: false, scene: false })
  await page.reload()
  await waitForMap(page)
  await expect.poll(reduced).toEqual({ dataset: false, scene: false })
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('fovica.settings.v1') ?? '{}'))
  expect(stored.motion).toBe('full')
  expect(stored).not.toHaveProperty('reducedMotion')

  // An explicit Reduce outranks an OS that allows motion.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => {
    const value = JSON.parse(localStorage.getItem('fovica.settings.v1') ?? '{}')
    localStorage.setItem('fovica.settings.v1', JSON.stringify({ ...value, motion: 'reduce' }))
  })
  await page.reload()
  await waitForMap(page)
  await expect.poll(reduced).toEqual({ dataset: true, scene: true })
})

test('settings: edge brightness reaches the scene and persists', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Map appearance' }).click()

  const slider = page.getByLabel('Base edge brightness')
  await expect(slider).toBeVisible()
  await expect(page.locator('.settings-slider-value')).toHaveText('100%')

  // Range inputs use keyboard steps: End is 3x, six left steps land on 2.4x.
  await slider.focus()
  await slider.press('End')
  for (let step = 0; step < 6; step += 1) await slider.press('ArrowLeft')

  await expect(page.locator('.settings-slider-value')).toHaveText('240%')
  await expect
    .poll(async () => (await sceneInfo(page)).edgeBrightness)
    .toBeCloseTo(2.4, 5)

  // Settings are written after React commits, so wait for the stored value
  // instead of reading it once straight after the last key press.
  await expect
    .poll(async () => {
      const stored = await page.evaluate(() => localStorage.getItem('fovica.settings.v1'))
      return JSON.parse(stored ?? '{}').edgeBrightness
    })
    .toBeCloseTo(2.4, 5)

  await page.getByRole('button', { name: 'Reset to 100%' }).click()
  await expect(page.locator('.settings-slider-value')).toHaveText('100%')
  await expect
    .poll(async () => (await sceneInfo(page)).edgeBrightness)
    .toBeCloseTo(1, 5)
})

test('first run: an empty library teaches the three steps and the command', async ({ page }) => {
  await page.goto('/?empty=1')
  await expect(page.locator('.fld-status-name')).toHaveText('0 references', { timeout: 20000 })

  const panel = page.locator('.first-run--panel')
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('heading', { name: 'Start with three steps' })).toBeVisible()
  await expect(panel.locator('.first-run-command code')).toHaveText(
    'opencode mcp add fovica --global -- fovica-mcp',
  )
  // The anatomy is a labelled schematic, so no fixture row leaks in.
  await expect(panel.locator('.first-run-anatomy')).toBeVisible()
  await expect(page.locator('.fv-fixture-banner')).toHaveCount(0)
  await expect(page.locator('.fld-grid')).toHaveCount(0)

  // The same path replaces the body of a takeover page.
  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.locator('.first-run--page')).toBeVisible()
  await expect(page.locator('.fld-page-title')).toHaveCount(0)
})

test('fixture: synthetic rows are labelled, never passed off as a real library', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  const banner = page.locator('.fv-fixture-banner')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('Synthetic demo data')
})

test('navbar: search in the right UI changes the mosaic', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.locator('.fld-nav-search input').fill('didone')
  await expect(page.locator('.fld-status-name')).toHaveText('Didone editorial')
  await expect(page.locator('.fld-panel-sub')).toContainText('for didone')
})

test('navbar: search stays available on every page', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('tab', { name: 'Upload' }).click()
  await expect(page.getByRole('searchbox', { name: 'Search the library' })).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
  await expect(page.locator('.fld-nav-tab.is-active')).toHaveText('Search')
  await expect(page.locator('.fld-panel-sub')).toContainText('for didone')
})

test('search: status, panel, and lit field', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
  await expect(page.locator('.fld-status-name')).toHaveText('Didone editorial')
  await expect(page.locator('.fld-status-count')).toHaveText('18')
  await expect(page.locator('.fld-status-grade')).toHaveText('strong')
  await expect(page.locator('.fld-panel-sub')).toContainText('for didone · 21 of 120')
  await page.waitForFunction(
    () => (window as unknown as { __fieldScene: { lit: Set<string> } }).__fieldScene?.lit?.size === 18,
    null,
    { timeout: 5000 },
  )
})

/** The answer sheet is the one surface a query produces: grade, counts,
 *  evidence, source popover, a pinned runner-up and a disclosure for misses. */
test('answer: the sheet shows one coherent answer, then hides and reopens', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
  const card = page.locator('.ans-card')
  await expect(card).toBeVisible()
  await expect(card.locator('.ans-title')).toHaveText('Didone editorial')
  await expect(card.locator('.ans-grade-word')).toHaveText('strong')

  const counts = card.locator('.ans-count')
  await expect(counts.nth(0)).toContainText('references')
  await expect(counts.nth(0).locator('.ans-count-value')).toHaveText('18')
  await expect(counts.nth(1)).toContainText('origins')

  // Every source number opens the real origins it counts.
  const sourceButton = card.locator('.ans-source-button')
  await expect(sourceButton).toBeVisible()
  await sourceButton.click()
  await expect(card.locator('.ans-source-pop')).toBeVisible()
  expect(await card.locator('.ans-source-row').count()).toBeGreaterThan(0)
  await card.locator('.ans-source-scrim').click({ position: { x: 3, y: 3 } })
  await expect(card.locator('.ans-source-pop')).toHaveCount(0)

  // The runner-up stays pinned while the evidence body scrolls.
  await card.locator('.ans-body').evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await expect(card.locator('.ans-runner')).toBeVisible()
  await expect(card.locator('.ans-runner')).toContainText('Runner-up')

  // An evidence row opens the reference and selects its node.
  await card.locator('.ans-evidence-row').first().click()
  await expect(page.locator('.fld-panel-detail .asset-detail')).toBeVisible()
  await expect(page.locator('.fld-panel-detail .asset-detail')).toContainText('Didone')
  await page.keyboard.press('Escape')
  await expect(card).toBeVisible()

  // Hiding leaves the query in place and a reopen control on the mosaic.
  await card.locator('.ans-hide').click()
  await expect(card).toHaveCount(0)
  const reopen = page.locator('.fld-answer-reopen')
  await expect(reopen).toHaveText('Show answer')
  // With the sheet hidden the mosaic gets its normal bottom gap back.
  const padding = await page.locator('.fld-panel-scroll').evaluate((element) => getComputedStyle(element).paddingBottom)
  expect(parseFloat(padding)).toBeLessThan(30)
  await reopen.click()
  await expect(card).toBeVisible()

  // A facet chip appends to the typed query and re-runs the answer.
  const chip = card.locator('.ans-chip').first()
  const chipLabel = (await chip.innerText()).replace(/\s*\d+\s*$/, '').trim()
  await chip.click()
  await expect(page.locator('.fld-nav-search input')).toHaveValue(new RegExp(chipLabel, 'i'))
})

test('answer: a conjunction names zero full matches and lights its partials', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('searchbox', { name: 'Search the library' }).fill('blackletter website')
  const card = page.locator('.ans-card')
  await expect(card.locator('.ans-grade-word')).toHaveText('two anchors, no overlap')

  const counts = card.locator('.ans-count')
  await expect(counts.nth(0)).toContainText('full matches')
  await expect(counts.nth(0).locator('.ans-count-value')).toHaveText('0')
  await expect(counts.nth(1)).toContainText('partial')
  const partial = Number(await counts.nth(1).locator('.ans-count-value').innerText())
  expect(partial).toBeGreaterThan(0)

  // The map lights exactly the partial set the card counts.
  await page.waitForFunction(
    (size) => (window as unknown as { __fieldScene: { lit: Set<string> } }).__fieldScene?.lit?.size === size,
    partial,
    { timeout: 5000 },
  )
  await expect(page.locator('.fld-status-count')).toHaveText(String(partial))
  await expect(page.locator('.fld-status-unit')).toHaveText('partial')
  await expect(card.locator('.ans-runner')).toBeVisible()

  // A partial row says which single anchor it carries.
  await expect(card.locator('.ans-evidence-reason').first()).toContainText('only')
})

test('answer: nothing still lights and names its nearest three', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('searchbox', { name: 'Search the library' }).fill('diagonal gradient mesh')
  const card = page.locator('.ans-card')
  await expect(card.locator('.ans-grade-word')).toHaveText('nothing exact')

  const counts = card.locator('.ans-count')
  await expect(counts.nth(0)).toContainText('matches')
  await expect(counts.nth(0).locator('.ans-count-value')).toHaveText('0')
  await expect(counts.nth(1)).toContainText('nearest')
  await expect(counts.nth(1).locator('.ans-count-value')).toHaveText('3')

  await page.waitForFunction(
    () => (window as unknown as { __fieldScene: { lit: Set<string> } }).__fieldScene?.lit?.size === 3,
    null,
    { timeout: 5000 },
  )
  await expect(page.locator('.fld-status-count')).toHaveText('3')
  await expect(page.locator('.fld-status-unit')).toHaveText('nearest')
  await expect(card.locator('.ans-chip-caption')).toHaveText('Nearest values')
  await expect(card.locator('.ans-evidence-reason').first()).toContainText('Nearest reference')
})

test('answer: near misses are one line that expands to real rows', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone editorial')
  const card = page.locator('.ans-card')
  const toggle = card.locator('.ans-near-toggle')
  await expect(toggle).toContainText('looked close but miss an anchor')
  await expect(card.locator('.ans-near-list')).toHaveCount(0)

  await toggle.click()
  await expect(card.locator('.ans-near-list')).toBeVisible()
  expect(await card.locator('.ans-near-row').count()).toBeGreaterThan(0)
  await card.locator('.ans-near-row').first().click()
  await expect(page.locator('.fld-panel-detail .asset-detail')).toBeVisible()
})

test('detail: closing returns focus to the tile or row that opened it', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  // A mosaic tile opened from the keyboard.
  const tile = page.locator('.fld-tile').first()
  const tileId = await tile.getAttribute('data-asset-id')
  await tile.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.fld-panel-detail .asset-detail')).toBeVisible()
  await expect(page.locator('.asset-close')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.fld-panel-detail')).toHaveCount(0)
  await expect(page.locator(`.fld-tile[data-asset-id="${tileId}"]`)).toBeFocused()

  // An answer evidence row, which unmounts while the detail is open.
  const search = page.locator('.fld-nav-search input')
  await search.fill('didone')
  await search.press('Enter')
  const row = page.locator('.ans-evidence-row').first()
  await expect(row).toBeVisible()
  const rowId = await row.getAttribute('data-asset-id')
  await row.click()
  await expect(page.locator('.fld-panel-detail .asset-detail')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator(`.ans-evidence-row[data-asset-id="${rowId}"]`)).toBeFocused()
})

test('tile click: selects the tile and opens the asset detail', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  const first = page.locator('.fld-tile').first()
  const label = await first.getAttribute('title')
  expect(label).toBeTruthy()

  // The detail replaces the mosaic inside the one right-hand window.
  await first.click()
  await expect(page.locator('.fld-panel-detail .asset-detail')).toBeVisible()
  await expect(page.locator('.fld-main')).toBeVisible()
  await expect(page.locator('.fld-panel')).toBeVisible()
  await expect(page.locator('.fld-nav-search')).toBeVisible()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0)

  // Back returns to the mosaic: the tile stays selected.
  await page.keyboard.press('Escape')
  await expect(page.locator('.fld-panel-detail')).toHaveCount(0)
  const selectedTitle = await page.locator('.fld-tile.is-selected').first().getAttribute('title')
  expect(selectedTitle).toBe(label)
})

test('search stays in the window: typing from detail returns to the mosaic', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  const hit = await page.evaluate(() => {
    const field = (window as unknown as { __fieldScene: any }).__fieldScene
    const rect = field.host.getBoundingClientRect()
    const ok = (node: { sx: number; sy: number }) =>
      node.sx > 60 && node.sx < 560 && node.sy > 60 && node.sy < rect.height - 40
    const candidate = field.order.find(ok)
    return candidate ? { x: candidate.sx + rect.left, y: candidate.sy + rect.top } : null
  })
  expect(hit).not.toBeNull()
  await page.mouse.click(hit!.x, hit!.y)
  await expect(page.locator('.fld-panel-detail .asset-detail')).toBeVisible()

  await page.locator('.fld-nav-search input').fill('didone')
  await expect(page.locator('.fld-panel-detail')).toHaveCount(0)
  await expect(page.locator('.fld-status-name')).toHaveText('Didone editorial')
  await expect(page.locator('.fld-panel-sub')).toContainText('for didone')
})

test('node click: opens the asset detail in the right window', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  // Find a node clear of the right-hand window before the detail opens.
  const panelLeft = await page.locator('.fld-panel').evaluate((el) => el.getBoundingClientRect().left)
  const hit = await page.evaluate((panelX) => {
    const field = (window as unknown as { __fieldScene: any }).__fieldScene
    const rect = field.host.getBoundingClientRect()
    const ok = (node: { sx: number; sy: number }) =>
      node.sx > 60 && node.sx < panelX - 30 && node.sy > 60 && node.sy < rect.height - 40
    const candidate = field.order.find(ok) ?? field.order[0]
    return candidate
      ? { x: candidate.sx + rect.left, y: candidate.sy + rect.top }
      : null
  }, panelLeft)
  expect(hit).not.toBeNull()
  await page.mouse.click(hit!.x, hit!.y)
  await expect(page.locator('.fld-panel-detail .asset-detail')).toBeVisible()
  await expect(page.locator('.fld-main')).toBeVisible()
  await expect(page.locator('.fld-nav-search')).toBeVisible()
})

test('field: nodes stay separated and only the selected node glows', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)
  await page.waitForFunction(
    () => (window as unknown as { __fieldScene: any }).__fieldScene?.order?.[0]?.sx > -9000,
    null,
    { timeout: 5000 },
  )

  const initial = await page.evaluate(() => {
    const field = (window as unknown as { __fieldScene: any }).__fieldScene
    let minimum = Infinity
    for (let a = 0; a < field.order.length; a += 1) {
      for (let b = a + 1; b < field.order.length; b += 1) {
        const first = field.order[a]
        const second = field.order[b]
        minimum = Math.min(minimum, Math.hypot(first.sx - second.sx, first.sy - second.sy))
      }
    }
    return {
      minimum,
      glows: field.order.filter((node: { glow: { alpha: number } }) => node.glow.alpha > 0).length,
    }
  })
  expect(initial.minimum).toBeGreaterThan(12)
  expect(initial.glows).toBe(0)

  const panelLeft = await page.locator('.fld-panel').evaluate((el) => el.getBoundingClientRect().left)
  const hit = await page.evaluate((panelX) => {
    const field = (window as unknown as { __fieldScene: any }).__fieldScene
    const rect = field.host.getBoundingClientRect()
    const node = field.order.find(
      (item: { sx: number; sy: number }) =>
        item.sx > 80 && item.sx < panelX - 40 && item.sy > 80 && item.sy < rect.height - 60,
    )
    return node ? { x: node.sx + rect.left, y: node.sy + rect.top } : null
  }, panelLeft)
  expect(hit).not.toBeNull()

  await page.mouse.click(hit!.x, hit!.y)
  await expect(page.locator('.fld-panel-detail .asset-detail')).toBeVisible()
  await page.waitForFunction(
    () =>
      (window as unknown as { __fieldScene: any }).__fieldScene?.order?.filter(
        (node: { glow: { alpha: number } }) => node.glow.alpha > 0,
      ).length === 1,
    null,
    { timeout: 5000 },
  )
})

test('fit: returns the camera to the fitted view', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  const fit = await page.evaluate(() => (window as unknown as { __fieldScene: any }).__fieldScene.fitZoom())
  await page.getByRole('button', { name: 'Fit' }).click()
  const target = await page.evaluate(() => (window as unknown as { __fieldScene: any }).__fieldScene.targetZoom)
  expect(Math.abs(target - fit)).toBeLessThan(0.05)
})

test('type filters: narrow the mosaic to the type', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('button', { name: 'PDFs' }).click()
  await expect(page.locator('.fld-panel-sub')).toBeVisible()
  const count = await page.locator('.fld-tile[data-kind="pdf"]').count()
  const sub = (await page.locator('.fld-panel-sub').textContent()) ?? ''
  expect(sub).toContain(`${count} of 120`)

  await page.getByRole('button', { name: 'All' }).click()
  await expect(page.locator('.fld-tile')).toHaveCount(120)
})

test('empty state: closest result stays, empty panel says so', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  await page.getByRole('searchbox', { name: 'Search the library' }).fill('this-matches-nothing-at-all')
  await expect(page.locator('.fld-status-grade')).toHaveText('nothing exact')
  await expect(page.getByText('Nothing in this type matches that word')).toBeVisible()
  // The panel's empty line is honest, and the answer sheet still names the
  // nearest references rather than leaving the window blank.
  const card = page.locator('.ans-card')
  await expect(card.locator('.ans-grade-word')).toHaveText('nothing exact')
  await expect(card.locator('.ans-count').nth(1)).toContainText('nearest')
  await page.waitForFunction(
    () => (window as unknown as { __fieldScene: { lit: Set<string> } }).__fieldScene?.lit?.size > 0,
    null,
    { timeout: 5000 },
  )
})

test('map tiers: dots at the overview, previews from 1.5x the fit, detail edges from 2.5x', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  // Tiers are relative to the fitted overview, so the test scales by it.
  const setRelative = (value: number) =>
    page.evaluate((relative) => {
      const field = (window as unknown as { __fieldScene: any }).__fieldScene
      field.focusMove = null
      field.targetZoom = field.fitRef * relative
      field.zoom = field.fitRef * relative
    }, value)

  await setRelative(1)
  await expect
    .poll(async () => (await sceneInfo(page)).thumbs, { timeout: 10000 })
    .toBe(0)

  await setRelative(1.8)
  await expect
    .poll(async () => (await sceneInfo(page)).thumbs, { timeout: 10000 })
    .toBeGreaterThan(10)

  await setRelative(3)
  await expect
    .poll(async () => (await sceneInfo(page)).thumbs, { timeout: 10000 })
    .toBeGreaterThan(5)
  await expect.poll(async () => (await sceneInfo(page)).edges).toBe(6)
})

test('edge budgets: 120 at the library, 24 in a region, 6 at detail and incident to the selection', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)

  const setZoom = (value: number) =>
    page.evaluate((zoom) => {
      const field = (window as unknown as { __fieldScene: any }).__fieldScene
      field.targetZoom = zoom
      field.zoom = zoom
    }, value)

  await expect(await scene(page)).toBeTruthy()
  expect((await sceneInfo(page)).edges).toBe(120)
  // Budgets follow the same fit-relative tiers as the previews.
  const fitRef = await page.evaluate(
    () => (window as unknown as { __fieldScene: any }).__fieldScene.fitRef as number,
  )
  await setZoom(fitRef * 1.8)
  await expect.poll(async () => (await sceneInfo(page)).edges).toBe(24)
  await setZoom(fitRef * 3)
  await expect.poll(async () => (await sceneInfo(page)).edges).toBe(6)

  const check = await page.evaluate(() => {
    const field = (window as unknown as { __fieldScene: any }).__fieldScene
    const id = field.order[0].asset.id
    field.focusMove = null
    field.setHighlight(new Set(), id, null, null)
    field.focusMove = null
    field.targetZoom = field.fitRef * 3
    field.zoom = field.fitRef * 3
    return id
  })
  await expect
    .poll(async () =>
      page.evaluate((selected) => {
        const field = (window as unknown as { __fieldScene: any }).__fieldScene
        return (
          field.zoom >= field.fitRef * 2.99 &&
          field.edges.length === 6 &&
          field.edges.every(
            (edge: { source: string; target: string }) =>
              edge.source === selected || edge.target === selected,
          )
        )
      }, check),
    )
    .toBe(true)
})

test('edge tooltip: canvas hover, live region, click to pin and release', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)
  await page.waitForFunction(
    () => (window as unknown as { __fieldScene: any }).__fieldScene?.order?.[0]?.sx > -9000,
  )

  const pick = await page.evaluate(() => {
    const field = (window as unknown as { __fieldScene: any }).__fieldScene
    let best: { mx: number; my: number; length: number } | null = null
    for (const edge of field.edges) {
      const a = field.nodes.get(edge.source)
      const b = field.nodes.get(edge.target)
      if (!a || !b || a.sx < -9000 || b.sx < -9000) continue
      // Edges are drawn as arcs: take the middle of the curve.
      const bend = field.edgeControl(a, b)
      const mx = (a.sx + 2 * bend.x + b.sx) / 4
      const my = (a.sy + 2 * bend.y + b.sy) / 4
      // The cloud drifts a little with the pointer, so the point must belong to
      // this edge from a few pixels away too, not sit between two of them.
      const clear = [-2, 0, 2].every((dx) =>
        [-2, 0, 2].every(
          (dy) =>
            !field.hitTest(mx + dx, my + dy) && field.hitEdge(mx + dx, my + dy)?.id === edge.id,
        ),
      )
      if (!clear || document.elementFromPoint(mx, my) !== field.app.canvas) continue
      const length = Math.hypot(b.sx - a.sx, b.sy - a.sy)
      if (!best || length > best.length) best = { mx, my, length }
    }
    return best
  })
  expect(pick).not.toBeNull()
  if (!pick) return

  const live = page.locator('.fld-main .fv-sr-only[aria-live]')
  await page.mouse.move(pick.mx, pick.my)
  await expect(live).not.toHaveText('')
  await expect.poll(async () => (await sceneInfo(page)).edgeHover).toBe(1)

  await page.mouse.down()
  await page.mouse.up()
  await page.mouse.move(pick.mx - 220, pick.my - 120)
  await expect(live).not.toHaveText('')
  await expect.poll(async () => (await sceneInfo(page)).edgeHover).toBe(1)

  await page.mouse.move(pick.mx, pick.my)
  await page.mouse.down()
  await page.mouse.up()
  await expect(live).toHaveText('')
  await expect.poll(async () => (await sceneInfo(page)).edgeHover).toBe(0)
})

test('query lens: gathers matches, hull follows the winner, home restores exactly', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)
  const search = page.getByRole('searchbox', { name: 'Search the library' })

  await search.fill('didone')
  await page.waitForFunction(
    () => {
      const field = (window as unknown as { __fieldScene: any }).__fieldScene
      return field?.lit?.size > 0 && field?.queryRegion && !field?.lensRunning
    },
    null,
    { timeout: 15000 },
  )

  const during = await page.evaluate(() => {
    const field = (window as unknown as { __fieldScene: any }).__fieldScene
    let moved = 0
    for (const node of field.order) {
      if (Math.hypot(node.x - node.homeX, node.y - node.homeY) > 1) moved += 1
    }
    const other = field.order.find(
      (node: { asset: { region: string } }) => node.asset.region !== field.queryRegion,
    )
    const winner = field.queryRegion
    field.setHighlight(field.lit, other.asset.id, null, winner)
    return { moved, winner, other: other.asset.region, otherId: other.asset.id }
  })
  expect(during.moved).toBeGreaterThan(0)
  expect(during.winner).not.toBe(during.other)
  // The query winner owns the hull even while another asset is selected.
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __fieldScene: { hullRegion: string | null } }).__fieldScene.hullRegion,
      ),
    )
    .toBe(during.winner)

  await search.fill('')
  await page.waitForFunction(
    () => {
      const field = (window as unknown as { __fieldScene: any }).__fieldScene
      return field?.lit?.size === 0 && !field?.lensRunning
    },
    null,
    { timeout: 15000 },
  )
  const after = await page.evaluate(() => {
    const field = (window as unknown as { __fieldScene: any }).__fieldScene
    let max = 0
    for (const node of field.order) {
      max = Math.max(max, Math.hypot(node.x - node.homeX, node.y - node.homeY, node.z - node.homeZ))
    }
    return { max }
  })
  expect(after.max).toBeLessThan(0.001)

  // With no query, the hull falls back to the selected asset's region.
  await page.evaluate((id) => {
    const field = (window as unknown as { __fieldScene: any }).__fieldScene
    field.setHighlight(new Set(), id, null, null)
  }, during.otherId)
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __fieldScene: { hullRegion: string | null } }).__fieldScene.hullRegion,
      ),
    )
    .toBe(during.other)
})

test('query lens: other clusters step aside whole, in staged order', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)
  const search = page.getByRole('searchbox', { name: 'Search the library' })
  await search.fill('didone')
  await page.waitForFunction(
    () => {
      const field = (window as unknown as { __fieldScene: any }).__fieldScene
      return field?.lit?.size > 0 && field?.lensPlan && !field?.lensRunning
    },
    null,
    { timeout: 15000 },
  )
  const moved = await page.evaluate(() => {
    const field = (window as unknown as { __fieldScene: any }).__fieldScene
    // Every unlit node in a cluster shares one displacement, so a cluster
    // moves as one piece or not at all.
    const byRegion = new Map<string, Array<[number, number]>>()
    for (const node of field.order) {
      if (field.lit.has(node.asset.id)) continue
      const list = byRegion.get(node.asset.region) ?? []
      list.push([node.x - node.homeX, node.y - node.homeY])
      byRegion.set(node.asset.region, list)
    }
    let spread = 0
    let moving = 0
    for (const list of byRegion.values()) {
      const [x0, y0] = list[0]
      for (const [x, y] of list) spread = Math.max(spread, Math.hypot(x - x0, y - y0))
      if (Math.hypot(x0, y0) > 1) moving += 1
    }
    return { spread, moving, plan: field.lensPlan }
  })
  expect(moved.spread).toBeLessThan(0.001)
  expect(moved.plan.mode).toBe('move')
  expect(moved.moving).toBeLessThanOrEqual(4)
  // Exit leads, the move starts before exit ends, and enter overlaps the move.
  expect(moved.plan.moveStart).toBeLessThan(moved.plan.exit + moved.plan.camera)
  expect(moved.plan.move).toBeGreaterThanOrEqual(700)
  expect(moved.plan.move).toBeLessThanOrEqual(1000)
  expect(moved.plan.enterStart).toBe(moved.plan.moveStart + moved.plan.move - 200)

})

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })
  test('query lens: a reduced motion regroup dissolves in place of moving', async ({ page }) => {
    await page.goto('/')
    await waitForMap(page)
    await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
    await page.waitForFunction(
      () => {
        const field = (window as unknown as { __fieldScene: any }).__fieldScene
        return field?.lit?.size > 0 && field?.lensPlan
      },
      null,
      { timeout: 15000 },
    )
    const plan = await page.evaluate(() => (window as unknown as { __fieldScene: any }).__fieldScene.lensPlan)
    expect(plan.mode).toBe('dissolve')
    expect(plan.move).toBe(0)
  })
})

test('tags: add from known values, remove, and step to the next reference without leaving the box', async ({
  page,
}) => {
  await page.goto('/')
  await waitForMap(page)
  await page.locator('.fld-tile').first().click()
  await expect(page.locator('.asset-detail')).toBeVisible()
  const position = page.locator('.asset-step-position')
  await expect(position).toHaveText('1 of 120')

  // T puts the cursor in the tag box.
  await page.locator('.asset-source-line').click()
  await page.keyboard.press('t')
  const box = page.getByRole('combobox', { name: 'Add a tag' })
  await expect(box).toBeFocused()

  // Unknown text never becomes a tag.
  await box.fill('zzzz')
  await expect(page.locator('.asset-tag-empty')).toHaveText('No matching tag')
  await page.keyboard.press('Enter')
  await expect(box).toHaveValue('zzzz')

  // A known value is picked from the list and saved.
  const chips = page.locator('.asset-tag-chip')
  const before = await chips.count()
  await box.fill('bl')
  const option = page.getByRole('option').first()
  await expect(option).toBeVisible()
  const label = (await option.locator('.asset-tag-option-label').textContent())!.trim()
  const replaces = (await option.locator('.asset-tag-option-facet').textContent())!.includes('replaces')
  await page.keyboard.press('Enter')
  await expect(page.locator('.asset-tag-status')).toHaveText(/^Saved/)
  await expect(box).toHaveValue('')
  await expect(page.locator('.asset-tag-chip', { hasText: label })).toHaveCount(1)
  await expect(chips).toHaveCount(replaces ? before : before + 1)

  // Escape in the box clears it but keeps the reference open.
  await box.fill('po')
  await page.keyboard.press('Escape')
  await expect(box).toHaveValue('')
  await expect(page.locator('.asset-detail')).toBeVisible()

  // Remove a tag with its own button.
  const count = await chips.count()
  await page.locator('.asset-tag-remove').first().click()
  await expect(chips).toHaveCount(count - 1)

  // Alt+Down steps to the next reference and keeps the cursor in the box.
  await box.focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(position).toHaveText('2 of 120')
  await expect(box).toBeFocused()

  // J and K step from anywhere outside a text field.
  await page.locator('.asset-source-line').click()
  await page.keyboard.press('j')
  await expect(position).toHaveText('3 of 120')
  await page.keyboard.press('k')
  await expect(position).toHaveText('2 of 120')

  // The edit stayed on the first reference.
  await page.getByRole('button', { name: 'Previous reference' }).click()
  await expect(position).toHaveText('1 of 120')
  await expect(page.locator('.asset-tag-chip', { hasText: label })).toHaveCount(1)
})

test('tags: Undo after a save and Ctrl+Z each reverse the last change', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)
  await page.locator('.fld-tile').first().click()
  await expect(page.locator('.asset-detail')).toBeVisible()

  const chips = page.locator('.asset-tag-chip')
  const before = await chips.allTextContents()
  const status = page.locator('.asset-tag-status')

  // Undo beside Saved puts the removed tag back.
  await page.locator('.asset-tag-remove').first().click()
  await expect(chips).toHaveCount(before.length - 1)
  await status.getByRole('button', { name: 'Undo' }).click()
  await expect(status).toHaveText('Undone')
  await expect(chips).toHaveCount(before.length)

  // Ctrl+Z does the same from the empty tag box.
  await page.locator('.asset-tag-remove').first().click()
  await expect(chips).toHaveCount(before.length - 1)
  await page.getByRole('combobox', { name: 'Add a tag' }).focus()
  await page.keyboard.press('Control+z')
  await expect(chips).toHaveCount(before.length)
  expect((await chips.allTextContents()).sort()).toEqual([...before].sort())
})

test('batch tags: pick references, add a tag to all, remove it, and undo', async ({ page }) => {
  await page.goto('/')
  await waitForMap(page)
  await page.getByRole('tab', { name: 'Library' }).click()

  // The counts below belong to the first three in this order.
  await page.locator('.fld-sort').getByRole('button', { name: 'Relevant' }).click()

  // Ctrl-click picks a reference without opening it and starts picking.
  const tiles = page.locator('.fld-grid--wide .fld-tile')
  await tiles.nth(0).click({ modifiers: ['Control'] })
  await expect(page.locator('.asset-detail')).toHaveCount(0)
  await expect(page.locator('.fld-batch-count')).toHaveText('1 selected')
  await tiles.nth(1).click()
  await tiles.nth(2).click()
  await expect(page.locator('.fld-batch-count')).toHaveText('3 selected')
  await expect(tiles.nth(1)).toHaveAttribute('aria-pressed', 'true')

  // Add a known tag to all three. One already has it, and one already holds two
  // colour treatments, so it is skipped and counted, not swapped out unseen.
  const box = page.getByRole('combobox', { name: 'Add a tag to all selected' })
  await box.fill('monoch')
  await expect(page.getByRole('option', { name: /Monochrome/ })).toBeVisible()
  await page.keyboard.press('Enter')
  const toast = page.locator('.fv-toast')
  await expect(toast).toContainText(
    'Added Monochrome to 1 reference. Skipped 1 reference whose colour treatment is full.',
  )
  const chip = page.locator('.fld-batch-tag', { hasText: 'Monochrome' })
  await expect(chip.locator('.fld-batch-tag-count')).toHaveText('2 of 3')

  // Remove it from the ones that have it with the chip's button.
  await chip.getByRole('button').click()
  await expect(toast).toContainText('Removed Monochrome from 2 references.')
  await expect(chip).toHaveCount(0)

  // Undo in the toast puts it back.
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(toast).toContainText('Undone: removed Monochrome from 2 references')
  await expect(chip.locator('.fld-batch-tag-count')).toHaveText('2 of 3')

  // Shift-click picks the whole run between two references, in reading order.
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(page.locator('.fld-batch-count')).toHaveText('Pick references to tag them together')
  await tiles.nth(0).click()
  await tiles.nth(1).click({ modifiers: ['Shift'] })
  const picked = Number((await page.locator('.fld-batch-count').textContent())!.split(' ')[0])
  expect(picked).toBeGreaterThan(2)
  await expect(page.locator('.fld-tile.is-checked')).toHaveCount(picked)

  // Escape leaves picking before it leaves the page.
  await page.keyboard.press('Escape')
  await expect(page.locator('.fld-batch')).toHaveCount(0)
  await expect(page.locator('.fv-app.is-expanded')).toHaveCount(1)
})
