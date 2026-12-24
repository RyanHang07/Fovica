import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'
import {
  ARTIFACTS,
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

/** Shapes a desktop window can reasonably take, including tall and square. */
const VIEWPORTS = [
  { width: 900, height: 700 },
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1366, height: 600 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1080 },
  { width: 1080, height: 1920 },
  { width: 1200, height: 1200 },
]

type Mode = { id: 'dark' | 'light' | 'high'; darkMode: boolean; highContrast: boolean }

const MODES: Mode[] = [
  { id: 'dark', darkMode: true, highContrast: false },
  { id: 'light', darkMode: false, highContrast: false },
  // High contrast has state and tokens but no UI control yet (A-011). Seed the
  // stored setting so the real app applies the real token mode; no app change.
  { id: 'high', darkMode: true, highContrast: true },
]

/**
 * Subset the matrix while iterating, e.g.
 * `FOVICA_AUDIT_MATRIX_VIEWPORTS=1366x600,900x700 FOVICA_AUDIT_MATRIX_MODES=dark`.
 * An unset filter runs the full matrix.
 */
const viewportFilter = (process.env.FOVICA_AUDIT_MATRIX_VIEWPORTS ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
const modeFilter = (process.env.FOVICA_AUDIT_MATRIX_MODES ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

const VIEWPORTS_RUN = viewportFilter.length
  ? VIEWPORTS.filter((viewport) => viewportFilter.includes(`${viewport.width}x${viewport.height}`))
  : VIEWPORTS
const MODES_RUN = modeFilter.length ? MODES.filter((mode) => modeFilter.includes(mode.id)) : MODES

/** Every click is bounded: a covered control must fail fast, not eat the run. */
const CLICK_TIMEOUT = 8000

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

async function settleThumbnails(page: Page, timeout = 6000): Promise<void> {
  const deadline = Date.now() + timeout
  for (;;) {
    const pending = await page.evaluate(() => {
      const images = Array.from(document.querySelectorAll<HTMLImageElement>('.fld-tile img'))
      return images.filter((image) => {
        const rect = image.getBoundingClientRect()
        const onscreen =
          rect.bottom > 0 &&
          rect.right > 0 &&
          rect.top < window.innerHeight &&
          rect.left < window.innerWidth
        return onscreen && !image.complete
      }).length
    })
    if (pending === 0 || Date.now() > deadline) return
    await page.waitForTimeout(120)
  }
}

async function applyMode(page: Page, mode: Mode): Promise<void> {
  await page.evaluate(
    ({ darkMode, highContrast }) => {
      const key = 'fovica.settings.v1'
      let stored: Record<string, unknown> = {}
      try {
        stored = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>
      } catch {
        stored = {}
      }
      localStorage.setItem(key, JSON.stringify({ ...stored, darkMode, highContrast }))
    },
    { darkMode: mode.darkMode, highContrast: mode.highContrast },
  )
  await page.reload({ waitUntil: 'load' })
}

/**
 * A page swap runs inside a 480 ms view transition. While the transition is
 * pending or playing, Chromium retargets pointer clicks to `<html>`, so a tile
 * click right after the swap is silently lost. Wait it out before measuring a
 * settled surface, and report how long the gate lasted.
 */
async function settleTransition(page: Page, timeout = 5000): Promise<number> {
  const started = Date.now()
  let sawTransition = false
  for (;;) {
    const state = await page.evaluate(() => {
      const list = document
        .getAnimations()
        .filter((animation) =>
          ((animation.effect as { pseudoElement?: string | null } | null)?.pseudoElement ?? '').includes(
            'view-transition',
          ),
        )
      return { total: list.length, running: list.filter((animation) => animation.playState === 'running').length }
    })
    if (state.total > 0) sawTransition = true
    if (sawTransition && state.running === 0) break
    // No transition at all (reduced motion, or a swap that does not cross).
    if (!sawTransition && Date.now() - started > 900) break
    if (Date.now() - started > timeout) break
    await page.waitForTimeout(50)
  }
  await page.waitForTimeout(80)
  return Date.now() - started
}

/**
 * Time from the page appearing to the first pointer click that actually lands
 * on a tile. Each attempt picks the topmost tile clear of the corner preview,
 * clicks its centre and checks whether the detail opened. This measures the
 * input gate rather than hiding it: the first attempts are expected to be lost.
 */
async function firstLandedTileClick(
  page: Page,
  shownAt: number,
  timeout = 4000,
): Promise<{ ms: number; attempts: number; label: string | null; attemptsLog: string[] }> {
  const started = Date.now()
  const attemptsLog: string[] = []
  let attempts = 0
  for (;;) {
    attempts += 1
    const target = await page.evaluate(() => {
      const preview = document.querySelector('.fld-main')?.getBoundingClientRect()
      const underPreview = (x: number, y: number) =>
        !!preview && x >= preview.left && x <= preview.right && y >= preview.top && y <= preview.bottom
      for (const tile of Array.from(document.querySelectorAll<HTMLElement>('.fld-tile'))) {
        const box = tile.getBoundingClientRect()
        const x = box.left + box.width / 2
        const y = box.top + box.height / 2
        if (x < 1 || y < 1 || x > window.innerWidth - 1 || y > window.innerHeight - 1) continue
        if (underPreview(x, y)) continue
        const hit = document.elementFromPoint(x, y)
        if (!hit || !(tile === hit || tile.contains(hit) || hit.contains(tile))) continue
        return { x, y, label: tile.getAttribute('aria-label') ?? '' }
      }
      return null
    })
    if (!target) {
      attemptsLog.push('no-target')
    } else {
      await page.mouse.click(target.x, target.y)
      await page.waitForTimeout(120)
      const opened = (await page.locator('.asset-detail').count()) > 0
      attemptsLog.push(`${target.label.slice(0, 32)}:${opened ? 'open' : 'lost'}`)
      if (opened) {
        return { ms: Date.now() - shownAt, attempts, label: target.label, attemptsLog }
      }
    }
    if (Date.now() - started > timeout) {
      throw new Error(
        `no tile click landed within ${timeout} ms of the page appearing: ${attemptsLog.join(' | ')}`,
      )
    }
    await page.waitForTimeout(90)
  }
}

/**
 * The corner preview overlaps the takeover page by design; the page keeps
 * `padding-bottom: 210px` so every row can be scrolled clear. At the maximum
 * scroll no control may still be under the preview, or it is unreachable.
 */
async function previewReach(page: Page): Promise<{ maxScroll: number; coveredAtEnd: number; covered: string[] }> {
  return page.evaluate(() => {
    // The takeover page and the settings sidebar each own a vertical scroller;
    // scroll every real container to its end before judging what is reachable.
    const scrollers = Array.from(
      document.querySelectorAll<HTMLElement>('.fld-page-scroll, .settings-sidebar'),
    )
    const restore = scrollers.map((scroll) => scroll.scrollTop)
    for (const scroll of scrollers) scroll.scrollTop = scroll.scrollHeight
    const preview = document.querySelector('.fld-main')?.getBoundingClientRect()
    const covered: string[] = []
    if (preview) {
      const controls = document.querySelectorAll<HTMLElement>(
        '.fld-page button, .fld-page input, .fld-page a[href], .fld-page [role="tab"]',
      )
      for (const control of controls) {
        const box = control.getBoundingClientRect()
        if (box.width < 2 || box.height < 2) continue
        const x = box.left + box.width / 2
        const y = box.top + box.height / 2
        if (x >= preview.left && x <= preview.right && y >= preview.top && y <= preview.bottom) {
          covered.push(
            `${control.tagName.toLowerCase()}.${(control.getAttribute('class') ?? '').split(/\s+/)[0]}` +
              ` "${(control.getAttribute('aria-label') ?? control.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`,
          )
        }
        if (covered.length >= 8) break
      }
    }
    const maxScroll = scrollers.reduce((max, scroll) => Math.max(max, scroll.scrollTop), 0)
    scrollers.forEach((scroll, index) => {
      scroll.scrollTop = restore[index]
    })
    return { maxScroll, coveredAtEnd: covered.length, covered }
  })
}

async function waitForField(page: Page, expected: number | null): Promise<void> {
  await expect(page.locator('.fld-status-name')).toBeVisible({ timeout: 15000 })
  await page
    .waitForFunction(
      (count) => {
        const scene = (
          window as unknown as { __fieldScene?: { nodes?: Map<string, unknown> } }
        ).__fieldScene
        if (!scene || !scene.nodes) return false
        return count ? scene.nodes.size >= count : scene.nodes.size > 0
      },
      expected,
      { timeout: 20000 },
    )
    .catch(() => {})
  await settleThumbnails(page)
  await waitFrames(page, 6)
  await page.waitForTimeout(220)
}

type Structure = {
  viewport: { width: number; height: number }
  theme: string | null
  contrast: string | null
  ink3: string
  bodyScrolls: boolean
  documentOverflowX: number
  panel: { left: number; top: number; right: number; bottom: number; width: number; height: number } | null
  panelInside: boolean | null
  panelOverflowX: number | null
  mapWidth: number | null
  /** Expanded mode only: the corner map preview and what it covers at rest. */
  preview: { left: number; top: number; right: number; bottom: number } | null
  previewCovered: number
  /** Controls still under the preview at maximum page scroll: unreachable. */
  previewCoveredAtEnd: number
  /** Answer sheet taller than its dock: hidden receipts the panel cannot scroll. */
  answerClip: number
  answerCut: string[]
  clippedInteractive: { selector: string; label: string; edge: string; by: number }[]
  zeroSizeInteractive: { selector: string; label: string }[]
  clippedText: { selector: string; text: string; loss: number }[]
  titles: Record<string, string | null>
}

function structure(page: Page): Promise<Structure> {
  return page.evaluate(() => {
    const selectorOf = (element: Element): string => {
      const tag = element.tagName.toLowerCase()
      const classes = (element.getAttribute('class') ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .join('.')
      return classes ? `${tag}.${classes}` : tag
    }
    const labelOf = (element: Element): string =>
      (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
    const roundRect = (element: Element | null) => {
      if (!element) return null
      const box = element.getBoundingClientRect()
      return {
        left: Math.round(box.left),
        top: Math.round(box.top),
        right: Math.round(box.right),
        bottom: Math.round(box.bottom),
        width: Math.round(box.width),
        height: Math.round(box.height),
      }
    }
    /** Content inside a vertical scroller may sit below the fold; not a clip. */
    const inScroller = (element: Element): boolean => {
      let node: Element | null = element.parentElement
      while (node) {
        const style = getComputedStyle(node)
        if (
          (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
          node.scrollHeight > node.clientHeight + 2
        ) {
          return true
        }
        node = node.parentElement
      }
      return false
    }

    const panel = document.querySelector('.fld-panel')
    const panelRect = panel?.getBoundingClientRect() ?? null
    const map = document.querySelector('.fld-main')

    const controls = Array.from(
      document.querySelectorAll('button, input, select, textarea, a[href], [role="tab"], [role="menuitem"]'),
    ).filter((element): element is HTMLElement => {
      if (!(element instanceof HTMLElement)) return false
      const style = getComputedStyle(element)
      const box = element.getBoundingClientRect()
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        Number(style.opacity || '1') > 0.02 &&
        box.width > 0 &&
        box.height > 0
      )
    })

    const clippedInteractive: Structure['clippedInteractive'] = []
    const zeroSizeInteractive: Structure['zeroSizeInteractive'] = []
    // The skip link is a focus-only affordance that leaves the viewport until it
    // is focused; its reachability is checked separately by Tab.
    const skipLink = document.querySelector('.fv-skip-link')
    for (const element of controls) {
      if (element === skipLink) continue
      // Answer-sheet overflow has its own metric; the clipped controls inside it
      // are the same defect counted twice.
      if (element.closest('.ans-card')) continue
      const box = element.getBoundingClientRect()
      if (inScroller(element)) continue
      const edges: Array<[string, number]> = [
        ['left', -box.left],
        ['top', -box.top],
        ['right', box.right - window.innerWidth],
        ['bottom', box.bottom - window.innerHeight],
      ]
      const worst = edges.reduce((a, b) => (b[1] > a[1] ? b : a))
      if (worst[1] > 1) {
        clippedInteractive.push({
          selector: selectorOf(element),
          label: labelOf(element),
          edge: worst[0],
          by: Math.round(worst[1]),
        })
      }
      const style = getComputedStyle(element)
      const invisibleSize =
        box.width <= 1 || box.height <= 1 || style.clipPath === 'inset(50%)'
      if (invisibleSize) {
        zeroSizeInteractive.push({ selector: selectorOf(element), label: labelOf(element) })
      }
      if (clippedInteractive.length >= 12) break
    }

    const clippedText: Structure['clippedText'] = []
    if (panel) {
      for (const element of Array.from(panel.querySelectorAll('*'))) {
        if (!(element instanceof HTMLElement)) continue
        if (element.closest('[aria-hidden="true"]')) continue
        if (element.getAttribute('title')) continue
        const style = getComputedStyle(element)
        if (style.display === 'none' || style.visibility === 'hidden') continue
        const hides =
          style.overflowX === 'hidden' ||
          style.overflowY === 'hidden' ||
          style.textOverflow === 'ellipsis' ||
          ((style as CSSStyleDeclaration & { webkitLineClamp?: string }).webkitLineClamp ?? 'none') !== 'none'
        if (!hides) continue
        const loss = element.scrollWidth - element.clientWidth
        if (loss <= 2) continue
        clippedText.push({
          selector: selectorOf(element),
          text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 70),
          loss,
        })
        if (clippedText.length >= 12) break
      }
    }

    const title = (selector: string) =>
      (document.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim() || null

    // The corner preview only exists in expanded mode; on Search the map is the
    // full-bleed background and "covers" nothing.
    const expanded = !!document.querySelector('.fv-app--field.is-expanded')
    const previewRect = expanded && map ? map.getBoundingClientRect() : null
    const preview =
      previewRect && previewRect.width > 2 && previewRect.height > 2
        ? {
            left: Math.round(previewRect.left),
            top: Math.round(previewRect.top),
            right: Math.round(previewRect.right),
            bottom: Math.round(previewRect.bottom),
          }
        : null
    let previewCovered = 0
    let previewCoveredAtEnd = 0
    const previewUnder = () => {
      const names: string[] = []
      if (!preview) return names
      for (const control of controls) {
        if (map?.contains(control)) continue
        const box = control.getBoundingClientRect()
        if (box.width < 2 || box.height < 2) continue
        const x = box.left + box.width / 2
        const y = box.top + box.height / 2
        if (x >= preview.left && x <= preview.right && y >= preview.top && y <= preview.bottom) {
          names.push(`${control.tagName.toLowerCase()}.${(control.getAttribute('class') ?? '').split(/\s+/)[0]}`)
        }
      }
      return names
    }
    if (preview) {
      previewCovered = previewUnder().length
      const scrollers = Array.from(
        document.querySelectorAll<HTMLElement>('.fld-page-scroll, .settings-sidebar'),
      )
      const scrollable = scrollers.some((scroll) => scroll.scrollHeight > scroll.clientHeight + 2)
      if (scrollable) {
        const restore = scrollers.map((scroll) => scroll.scrollTop)
        for (const scroll of scrollers) scroll.scrollTop = scroll.scrollHeight
        previewCoveredAtEnd = previewUnder().length
        scrollers.forEach((scroll, index) => {
          scroll.scrollTop = restore[index]
        })
      } else {
        // Nothing to scroll: anything under the preview is unreachable.
        previewCoveredAtEnd = previewCovered
      }
    }

    // The card is content-sized inside a shorter dock. `.ans-body` is the
    // card's own scroller, so scroll it to the end before measuring; anything
    // still below the dock is genuinely unreachable rather than scrollable.
    const dock = document.querySelector('.fld-answer-dock')
    const dockBottom = dock?.getBoundingClientRect().bottom ?? null
    let answerClip = 0
    const answerCut: string[] = []
    if (dockBottom !== null) {
      const body = document.querySelector<HTMLElement>('.ans-card .ans-body')
      const restore = body ? body.scrollTop : 0
      if (body) body.scrollTop = body.scrollHeight
      for (const element of document.querySelectorAll(
        '.ans-card .ans-evidence-row, .ans-card .ans-chip, .ans-card .ans-runner, .ans-card .ans-near',
      )) {
        const box = element.getBoundingClientRect()
        if (box.height <= 0) continue
        const over = Math.round(box.bottom - dockBottom)
        if (over <= 2) continue
        answerClip = Math.max(answerClip, over)
        const name = (element.getAttribute('class') ?? '').split(/\s+/)[0] ?? element.tagName.toLowerCase()
        answerCut.push(`${name}+${over}px`)
      }
      if (body) body.scrollTop = restore
    }

    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      theme: document.documentElement.dataset.theme ?? null,
      contrast: document.documentElement.dataset.contrast ?? null,
      ink3: getComputedStyle(document.documentElement).getPropertyValue('--ink-3').trim(),
      bodyScrolls:
        document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
      documentOverflowX: Math.max(
        0,
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      panel: roundRect(panel),
      panelInside: panelRect
        ? panelRect.left >= -0.5 &&
          panelRect.top >= -0.5 &&
          panelRect.right <= window.innerWidth + 0.5 &&
          panelRect.bottom <= window.innerHeight + 0.5
        : null,
      panelOverflowX: panel ? Math.max(0, panel.scrollWidth - panel.clientWidth) : null,
      mapWidth: map ? Math.round(map.getBoundingClientRect().width) : null,
      preview,
      previewCovered,
      previewCoveredAtEnd,
      answerClip,
      answerCut,
      clippedInteractive,
      zeroSizeInteractive,
      clippedText,
      titles: {
        panel: title('.fld-panel-title'),
        count: title('.fld-page-count'),
        answerGrade: title('.ans-grade-word'),
        answerCounts: title('.ans-counts'),
        settings: title('.settings-section h2, .settings-section-head h2'),
      },
    }
  })
}

type Capture = {
  screenshot: string
  state: string
  structure: Structure
  failures: string[]
}

async function capture(
  page: Page,
  dir: string,
  viewport: string,
  mode: Mode,
  state: string,
): Promise<Capture> {
  const shotsDir = ensureDir(dir, viewport, mode.id)
  const file = await screenshot(page, shotsDir, state)
  const metrics = await structure(page)
  const failures: string[] = []
  const where = `${viewport} ${mode.id} ${state}`
  if (metrics.theme !== (mode.darkMode ? 'dark' : 'light')) {
    failures.push(`${where}: theme is ${metrics.theme}, expected ${mode.darkMode ? 'dark' : 'light'}`)
  }
  if (metrics.contrast !== (mode.highContrast ? 'high' : 'normal')) {
    failures.push(`${where}: contrast is ${metrics.contrast}, expected ${mode.highContrast ? 'high' : 'normal'}`)
  }
  if (metrics.bodyScrolls) failures.push(`${where}: document body scrolls`)
  if (metrics.documentOverflowX > 0) {
    failures.push(`${where}: document overflows horizontally by ${metrics.documentOverflowX}px`)
  }
  if (metrics.panelInside === false) failures.push(`${where}: panel leaves the viewport`)
  if ((metrics.panelOverflowX ?? 0) > 0) {
    failures.push(`${where}: panel overflows horizontally by ${metrics.panelOverflowX}px`)
  }
  if (metrics.previewCoveredAtEnd > 0) {
    failures.push(
      `${where}: ${metrics.previewCoveredAtEnd} control(s) stay under the corner preview at max scroll`,
    )
  }
  if (metrics.answerClip > 2) {
    failures.push(
      `${where}: answer sheet runs ${metrics.answerClip}px past its dock; hidden: ${metrics.answerCut.join(', ')}`,
    )
  }
  if (metrics.clippedInteractive.length) {
    failures.push(
      `${where}: ${metrics.clippedInteractive.length} interactive control(s) clipped: ` +
        metrics.clippedInteractive
          .map((row) => `${row.selector} ${row.edge} ${row.by}px`)
          .join(', '),
    )
  }
  if (metrics.zeroSizeInteractive.length) {
    failures.push(
      `${where}: ${metrics.zeroSizeInteractive.length} visible control(s) have no size: ` +
        metrics.zeroSizeInteractive.map((row) => row.selector).join(', '),
    )
  }
  return { screenshot: path.relative(ARTIFACTS, file), state, structure: metrics, failures }
}

test('P5 viewport and mode matrix', async ({ page }) => {
  test.setTimeout(600000)
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)
  const shots = ensureDir(dir, 'screenshots', 'matrix')

  const expected = await sidecarCount()
  if (!expected) {
    test.skip(true, `No audit sidecar at ${SIDECAR}; run python audit/runtime.py first.`)
    return
  }

  const errors: { type: string; text: string }[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push({ type: 'console', text: message.text() })
  })
  page.on('pageerror', (error) => errors.push({ type: 'pageerror', text: error.message }))
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/')) {
      errors.push({ type: 'http', text: `${response.status()} ${response.url()}` })
    }
  })

  await installObservers(page)
  await page.goto('/?audit=1', { waitUntil: 'load' })
  await waitForField(page, expected)
  const env = await environment(page)

  const results: Record<string, Record<string, Capture[]>> = {}
  const failures: string[] = []
  const interactions: {
    previewReach: Record<string, unknown>
    firstClick: Record<string, unknown>
    settleTransition: Record<string, number>
  } = { previewReach: {}, firstClick: {}, settleTransition: {} }

  for (const viewport of VIEWPORTS_RUN) {
    const key = `${viewport.width}x${viewport.height}`
    results[key] = {}
    await page.setViewportSize({ width: viewport.width, height: viewport.height })

    for (const mode of MODES_RUN) {
      await applyMode(page, mode)
      await waitForField(page, expected)
      await expect(page.locator('.fv-fixture-banner')).toHaveCount(0)
      const captures: Capture[] = []

      captures.push(await capture(page, shots, key, mode, 'home'))

      // A strong query: answer sheet, counts, evidence and chips.
      await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
      await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 12000 })
      await page.waitForTimeout(650)
      captures.push(await capture(page, shots, key, mode, 'query'))

      const clear = page.locator('.fld-nav-search-clear')
      if (await clear.count()) await clear.click({ timeout: CLICK_TIMEOUT })
      else await page.getByRole('searchbox', { name: 'Search the library' }).fill('')
      await expect(page.locator('.ans-card')).toHaveCount(0, { timeout: 6000 })
      await page.waitForTimeout(350)

      await page.getByRole('tab', { name: 'Library' }).click({ timeout: CLICK_TIMEOUT })
      const shownAt = Date.now()
      await page.locator('.fld-page--library').waitFor({ state: 'visible', timeout: 12000 })

      let detailCapture: Capture | null = null
      if (mode.id === 'dark') {
        // Measure the input gate first, before anything else settles the page.
        const firstClick = await firstLandedTileClick(page, shownAt)
        interactions.firstClick[key] = firstClick
        await page.locator('.asset-detail').waitFor({ state: 'visible', timeout: 12000 })
        await page.waitForTimeout(350)
        detailCapture = await capture(page, shots, key, mode, 'detail')
        await page.keyboard.press('Escape')
        await page
          .locator('.asset-detail')
          .waitFor({ state: 'detached', timeout: 6000 })
          .catch(() => {})
        await page.waitForTimeout(450)
      }

      await settleThumbnails(page)
      await waitFrames(page, 4)
      const transitionWait = await settleTransition(page)
      interactions.settleTransition[key] = Math.round(transitionWait)
      captures.push(await capture(page, shots, key, mode, 'library'))

      if (mode.id === 'dark') {
        // The corner preview overlaps the page; confirm every row can still be
        // scrolled clear of it.
        const reach = await previewReach(page)
        interactions.previewReach[key] = reach
        if (reach.coveredAtEnd > 0) {
          failures.push(
            `${key}: ${reach.coveredAtEnd} control(s) stay under the corner preview at max scroll: ` +
              reach.covered.join(', '),
          )
        }
        if (detailCapture) captures.push(detailCapture)

        await page.getByRole('button', { name: 'Menu' }).click({ timeout: CLICK_TIMEOUT })
        await page.getByRole('menuitem', { name: 'Settings' }).click({ timeout: CLICK_TIMEOUT })
        await page.locator('.settings-shell').waitFor({ state: 'visible', timeout: 12000 })
        await page.waitForTimeout(250)
        await settleTransition(page)
        captures.push(await capture(page, shots, key, mode, 'settings'))
      }

      results[key][mode.id] = captures
      for (const item of captures) failures.push(...item.failures)
    }
  }

  // ---- reduced motion at the reference viewport -----------------------------
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // Start from storage that has never seen a settings save, so the OS
  // preference is the default rather than a stored choice.
  await page.evaluate(() => localStorage.clear())
  await applyMode(page, MODES[0])
  await waitForField(page, expected)
  await page.waitForTimeout(400)
  const reducedHome = await capture(page, shots, '1440x900', MODES[0], 'reduced-motion-home')
  const reduced = await page.evaluate(() => {
    const scene = (window as unknown as { __fieldScene?: { reducedMotion?: boolean } }).__fieldScene
    return {
      media: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      dataset: document.documentElement.dataset.reducedMotion ?? null,
      sceneReduced: scene?.reducedMotion ?? null,
      longAnimations: document
        .getAnimations()
        .map((animation) => animation.effect?.getTiming().duration)
        .filter((duration): duration is number => typeof duration === 'number' && duration > 50).length,
    }
  })
  await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
  await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 12000 })
  await page.waitForTimeout(450)
  const reducedAnswer = await page.evaluate(() => {
    const card = document.querySelector('.ans-card')
    return {
      answerDuration: card ? getComputedStyle(card).animationDuration : null,
      longAnimations: document
        .getAnimations()
        .map((animation) => animation.effect?.getTiming().duration)
        .filter((duration): duration is number => typeof duration === 'number' && duration > 50).length,
    }
  })

  // The app saves its whole settings object as soon as it mounts, including
  // `reducedMotion: false`. A later OS preference must still win; today the
  // stored value overrides it.
  await page.evaluate(() => {
    const key = 'fovica.settings.v1'
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>
    localStorage.setItem(key, JSON.stringify({ ...saved, reducedMotion: false }))
  })
  await page.reload({ waitUntil: 'load' })
  await waitForField(page, expected)
  await page.waitForTimeout(400)
  const persisted = await page.evaluate(() => {
    const scene = (window as unknown as { __fieldScene?: { reducedMotion?: boolean } }).__fieldScene
    return {
      dataset: document.documentElement.dataset.reducedMotion ?? null,
      sceneReduced: scene?.reducedMotion ?? null,
      stored: JSON.parse(localStorage.getItem('fovica.settings.v1') ?? '{}'),
    }
  })

  failures.push(...reducedHome.failures)
  if (reduced.media !== true) failures.push('reduced motion: media query is not true')
  if (reduced.dataset !== 'true') failures.push('reduced motion: dataset flag is not set on a fresh install')
  if (reduced.sceneReduced !== true) failures.push('reduced motion: the map scene still animates on a fresh install')
  if (reduced.longAnimations > 0) failures.push(`reduced motion: ${reduced.longAnimations} animation(s) over 50 ms run`)
  if (reducedAnswer.answerDuration && parseFloat(reducedAnswer.answerDuration) > 0.05) {
    failures.push(`reduced motion: answer rise still runs ${reducedAnswer.answerDuration}`)
  }
  if (persisted.dataset !== 'true' || persisted.sceneReduced !== true) {
    failures.push(
      'reduced motion: the OS preference is ignored once the app has saved its defaults ' +
        `(dataset ${persisted.dataset ?? 'unset'}, scene ${persisted.sceneReduced})`,
    )
  }

  // ---- skip link becomes visible on focus -----------------------------------
  await page.evaluate(() => localStorage.clear())
  await applyMode(page, MODES[0])
  await waitForField(page, expected)
  await page.keyboard.press('Tab')
  await page.waitForTimeout(250)
  const skipLink = await page.evaluate(() => {
    const link = document.querySelector('.fv-skip-link')
    const box = link?.getBoundingClientRect()
    return {
      focused: document.activeElement === link,
      top: box ? Math.round(box.top) : null,
      label: (link?.textContent ?? '').trim() || null,
    }
  })
  interactions.skipLink = skipLink
  if (!skipLink.focused || (skipLink.top ?? -1) < 0) {
    failures.push('skip link does not become visible on focus')
  }

  // ---- first run with an empty library (production, sidecar reachable) ------
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const emptyJson = (route: Route, body: unknown) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(/\/api\/v1\/assets(\?.*)?$/, (route) =>
    emptyJson(route, { items: [], total: 0 }),
  )
  await page.route(/\/api\/v1\/layout(\?.*)?$/, (route) =>
    emptyJson(route, { rows: [], layoutVersion: 0 }),
  )
  await page.route(/\/api\/v1\/edges(\?.*)?$/, (route) => emptyJson(route, { items: [] }))
  await applyMode(page, MODES[0])
  await page.locator('.fld-panel').waitFor({ state: 'visible', timeout: 15000 })
  await page.waitForTimeout(900)
  await expect(page.locator('.fv-fixture-banner')).toHaveCount(0)
  const firstRunSearch = await capture(page, shots, '1440x900', MODES[0], 'first-run-search')
  await expect(page.locator('.first-run')).toHaveCount(1, { timeout: 8000 })
  await page.getByRole('tab', { name: 'Library' }).click()
  await page.locator('.fld-page--firstrun .first-run').waitFor({ state: 'visible', timeout: 8000 })
  await settleTransition(page)
  await page.waitForTimeout(400)
  const firstRunLibrary = await capture(page, shots, '1440x900', MODES[0], 'first-run-library')
  failures.push(...firstRunSearch.failures, ...firstRunLibrary.failures)

  const result = {
    runId: id,
    date: new Date().toISOString(),
    git: process.env.FOVICA_AUDIT_GIT ?? null,
    target: 'production preview',
    environment: env,
    sidecar: { base: SIDECAR, count: expected },
    viewports: VIEWPORTS_RUN,
    modes: MODES_RUN.map((mode) => mode.id),
    results,
    interactions,
    reducedMotion: { home: reducedHome.structure, fresh: reduced, answer: reducedAnswer, persisted },
    firstRun: {
      search: firstRunSearch.structure,
      library: firstRunLibrary.structure,
    },
    failures,
    errors,
  }

  writeJson(path.join(dir, 'matrix-p5.json'), result)
  writeJson(path.join(dir, 'console.json'), errors)
  console.log(
    JSON.stringify(
      {
        run: path.relative(process.cwd(), dir),
        renderer: env.renderer,
        viewports: VIEWPORTS_RUN.length,
        modes: MODES_RUN.length,
        captures: Object.values(results).reduce(
          (total, modes) =>
            total + Object.values(modes).reduce((sum, captures) => sum + captures.length, 0),
          0,
        ),
        interactions,
        firstRun: result.firstRun,
        reducedMotion: result.reducedMotion,
        failures,
        errors,
      },
      null,
      2,
    ),
  )

  // P5 is a discovery harness. Layout findings are recorded in matrix-p5.json
  // and ranked in docs/audit/issues.md; they must not fail the run, or a known
  // defect would mask a new one. Console, page and HTTP errors are invariants.
  expect(errors, 'no console, page or HTTP errors').toHaveLength(0)
})
