import fs from 'node:fs'
import path from 'node:path'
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
  startScenario,
  stopScenario,
  waitFrames,
  writeJson,
  type ScenarioSample,
} from './support'

const SIDECAR = process.env.FOVICA_AUDIT_SIDECAR ?? 'http://127.0.0.1:8765'
const TOKEN = process.env.FOVICA_AUDIT_TOKEN ?? 'dev'

type Sidecar = { count: number; labels: string[]; kinds: Record<string, number> }

async function sidecar(): Promise<Sidecar | null> {
  try {
    const response = await fetch(`${SIDECAR}/api/v1/assets`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    })
    if (!response.ok) return null
    const body = (await response.json()) as { items: { label: string; kind: string }[] }
    const kinds: Record<string, number> = {}
    for (const item of body.items) kinds[item.kind] = (kinds[item.kind] ?? 0) + 1
    return { count: body.items.length, labels: body.items.map((item) => item.label), kinds }
  } catch {
    return null
  }
}

/** One visible text run that fails or barely passes WCAG AA. */
type ContrastRow = {
  selector: string
  text: string
  ratio: number
  fontSize: number
  bold: boolean
  large: boolean
  color: string
  background: string
}

type ContrastReport = {
  measured: number
  failing: number
  worst: ContrastRow[]
  smallTextFailing: number
}

const CONTRAST_SCRIPT = (rootSelector: string): ContrastReport => {
  type Rgba = { r: number; g: number; b: number; a: number }
  const parse = (input: string): Rgba => {
    if (!input || input === 'transparent' || input === 'none') return { r: 0, g: 0, b: 0, a: 0 }
    let match = input.match(/^rgba?\(([^)]+)\)$/)
    if (match) {
      const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number)
      return {
        r: parts[0],
        g: parts[1],
        b: parts[2],
        a: parts.length > 3 ? parts[3] : 1,
      }
    }
    match = input.match(/^color\(srgb\s+([^)]+)\)$/)
    if (match) {
      const parts = match[1].split(/[\s/]+/).filter(Boolean).map(Number)
      return {
        r: parts[0] * 255,
        g: parts[1] * 255,
        b: parts[2] * 255,
        a: parts.length > 3 ? parts[3] : 1,
      }
    }
    return { r: 0, g: 0, b: 0, a: 0 }
  }
  const over = (top: Rgba, bottom: Rgba): Rgba => {
    const a = top.a + bottom.a * (1 - top.a)
    if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 }
    return {
      r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / a,
      g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / a,
      b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / a,
      a,
    }
  }
  const luminance = (color: Rgba): number => {
    const channel = (value: number) => {
      const unit = value / 255
      return unit <= 0.04045 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
  }
  const ratioOf = (a: Rgba, b: Rgba): number => {
    const la = luminance(a)
    const lb = luminance(b)
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
  }
  const selectorOf = (element: Element): string => {
    const tag = element.tagName.toLowerCase()
    const classes = (element.getAttribute('class') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .join('.')
    return classes ? `${tag}.${classes}` : tag
  }
  const background = (element: Element): Rgba => {
    const chain: Element[] = []
    let node: Element | null = element
    while (node) {
      chain.push(node)
      node = node.parentElement
    }
    chain.reverse()
    let color: Rgba = { r: 255, g: 255, b: 255, a: 1 }
    for (const item of chain) {
      const style = getComputedStyle(item)
      const next = parse(style.backgroundColor)
      if (next.a > 0) color = over(next, color)
    }
    return color
  }
  const opacity = (element: Element): number => {
    let value = 1
    let node: Element | null = element
    while (node) {
      value *= Number(getComputedStyle(node).opacity || '1')
      node = node.parentElement
    }
    return value
  }
  /**
   * True when a sample point of the text box belongs to the text element (or an
   * ancestor that let the pointer through). A loaded thumbnail, an answer sheet
   * or a sticky header on top of the run makes this false, so occluded text is
   * not graded; off-screen text fails the viewport check for the same reason.
   */
  const onTop = (element: Element, rect: DOMRect): boolean => {
    const inset = Math.min(3, rect.width / 2, rect.height / 2)
    const points: Array<[number, number]> = [
      [rect.left + rect.width / 2, rect.top + rect.height / 2],
      [rect.left + inset, rect.top + rect.height / 2],
      [rect.right - inset, rect.top + rect.height / 2],
      [rect.left + rect.width / 2, rect.top + inset],
      [rect.left + rect.width / 2, rect.bottom - inset],
    ]
    return points.some(([x, y]) => {
      if (x < 1 || y < 1 || x > window.innerWidth - 1 || y > window.innerHeight - 1) return false
      const hit = document.elementFromPoint(x, y)
      if (!hit) return false
      return hit === element || element.contains(hit) || hit.contains(element)
    })
  }
  const root = document.querySelector(rootSelector)
  const rows: ContrastRow[] = []
  let measured = 0
  if (root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const seen = new Set<Element>()
    let textNode = walker.nextNode()
    while (textNode) {
      const text = (textNode.textContent ?? '').replace(/\s+/g, ' ').trim()
      const parent = textNode.parentElement
      if (text && parent && !seen.has(parent)) {
        seen.add(parent)
        const style = getComputedStyle(parent)
        const rect = parent.getBoundingClientRect()
        // Punctuation and icon glyphs marked aria-hidden are decoration: they
        // are exempt from the text-contrast rule and are announced to nobody.
        const decorative = parent.closest('[aria-hidden="true"]') !== null
        const visible =
          !decorative &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          rect.width > 2 &&
          rect.height > 2 &&
          Number(style.opacity || '1') > 0 &&
          onTop(parent, rect)
        if (visible) {
          const bg = background(parent)
          const fgBase = parse(style.color)
          const alpha = fgBase.a * opacity(parent)
          if (alpha > 0.02) {
            const fg = over({ ...fgBase, a: alpha }, bg)
            const fontSize = Number.parseFloat(style.fontSize)
            const weight = Number(style.fontWeight) || 400
            const bold = weight >= 600
            const large = fontSize >= 24 || (bold && fontSize >= 18.66)
            const ratio = Math.round(ratioOf(fg, bg) * 100) / 100
            measured += 1
            const bar = large ? 3 : 4.5
            if (ratio < bar) {
              rows.push({
                selector: selectorOf(parent),
                text: text.slice(0, 90),
                ratio,
                fontSize: Math.round(fontSize * 10) / 10,
                bold,
                large,
                color: style.color,
                background: `rgb(${Math.round(bg.r)} ${Math.round(bg.g)} ${Math.round(bg.b)})`,
              })
            }
          }
        }
      }
      textNode = walker.nextNode()
    }
  }
  rows.sort((a, b) => a.ratio - b.ratio)
  return {
    measured,
    failing: rows.length,
    worst: rows.slice(0, 15),
    smallTextFailing: rows.filter((row) => row.fontSize < 12).length,
  }
}

type ClipRow = {
  selector: string
  text: string
  axis: 'horizontal' | 'vertical'
  loss: number
  lineClamp: string
  client: number
  scroll: number
}

function clipping(page: Page, rootSelector: string): Promise<ClipRow[]> {
  return page.evaluate((root) => {
    const selectorOf = (element: Element): string => {
      const tag = element.tagName.toLowerCase()
      const classes = (element.getAttribute('class') ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .join('.')
      return classes ? `${tag}.${classes}` : tag
    }
    const rows: ClipRow[] = []
    const seen = new Set<string>()
    const host = document.querySelector(root)
    if (!host) return rows
    for (const element of [host, ...Array.from(host.querySelectorAll('*'))]) {
      if (!(element instanceof HTMLElement)) continue
      const style = getComputedStyle(element)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!text) continue
      const clamp = (style as CSSStyleDeclaration & { webkitLineClamp?: string }).webkitLineClamp ?? 'none'
      const hides =
        style.overflowX === 'hidden' ||
        style.overflowY === 'hidden' ||
        style.textOverflow === 'ellipsis' ||
        clamp !== 'none'
      if (!hides) continue
      const horizontal = element.scrollWidth > element.clientWidth + 1
      const vertical = element.scrollHeight > element.clientHeight + 1 && style.overflowY === 'hidden'
      if (!horizontal && !vertical) continue
      const axis = horizontal ? 'horizontal' : 'vertical'
      const key = `${selectorOf(element)}|${axis}|${text.slice(0, 40)}|${clamp}`
      if (seen.has(key)) continue
      seen.add(key)
      rows.push({
        selector: selectorOf(element),
        text: text.slice(0, 90),
        axis,
        loss: horizontal
          ? element.scrollWidth - element.clientWidth
          : element.scrollHeight - element.clientHeight,
        lineClamp: clamp,
        client: horizontal ? element.clientWidth : element.clientHeight,
        scroll: horizontal ? element.scrollWidth : element.scrollHeight,
      })
      if (rows.length >= 40) break
    }
    return rows
  }, rootSelector)
}

type SurfaceMetrics = {
  viewport: { width: number; height: number }
  panel: { left: number; right: number; top: number; bottom: number; width: number; height: number } | null
  bodyScrolls: boolean
  container: {
    selector: string
    scrollHeight: number
    clientHeight: number
    overflowY: string
    horizontalOverflow: number
  } | null
  panelHorizontalOverflow: number
  overflowing: { selector: string; text: string; over: number }[]
}

async function surfaceMetrics(page: Page, containerSelector: string): Promise<SurfaceMetrics> {
  return page.evaluate((container) => {
    const rectOf = (element: Element | null) => {
      if (!element) return null
      const box = element.getBoundingClientRect()
      return {
        left: Math.round(box.left),
        right: Math.round(box.right),
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        width: Math.round(box.width),
        height: Math.round(box.height),
      }
    }
    const selectorOf = (element: Element): string => {
      const tag = element.tagName.toLowerCase()
      const classes = (element.getAttribute('class') ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .join('.')
      return classes ? `${tag}.${classes}` : tag
    }
    const panel = document.querySelector('.fld-panel')
    const panelRect = panel?.getBoundingClientRect() ?? null
    const scroll = document.querySelector(container)
    const overflowing: { selector: string; text: string; over: number }[] = []
    if (panelRect) {
      for (const element of Array.from(panel?.querySelectorAll('*') ?? [])) {
        if (!(element instanceof HTMLElement)) continue
        const style = getComputedStyle(element)
        if (style.display === 'none' || style.visibility === 'hidden') continue
        if (style.position === 'fixed') continue
        const box = element.getBoundingClientRect()
        if (box.width <= 0 || box.height <= 0) continue
        const over = Math.round(box.right - panelRect.right)
        if (over <= 1) continue
        overflowing.push({
          selector: selectorOf(element),
          text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
          over,
        })
        if (overflowing.length >= 20) break
      }
    }
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      panel: rectOf(panel),
      bodyScrolls:
        document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
      container: scroll
        ? {
            selector: container,
            scrollHeight: scroll.scrollHeight,
            clientHeight: scroll.clientHeight,
            overflowY: getComputedStyle(scroll).overflowY,
            horizontalOverflow: Math.max(0, scroll.scrollWidth - scroll.clientWidth),
          }
        : null,
      panelHorizontalOverflow: panel ? Math.max(0, panel.scrollWidth - panel.clientWidth) : 0,
      overflowing,
    }
  }, containerSelector)
}

type FrameRow = {
  frames: ScenarioSample['frames']
  budget: { p95Under16_7: boolean; longestUnder50: boolean }
}

function frameRow(sample: ScenarioSample): FrameRow {
  return {
    frames: sample.frames,
    budget: {
      p95Under16_7: sample.frames.p95 < 16.7,
      longestUnder50: sample.frames.longest < 50,
    },
  }
}

async function transition(page: Page, action: () => Promise<void>, settle = 350): Promise<FrameRow> {
  await startScenario(page)
  await action()
  await waitFrames(page, 2)
  await page.waitForTimeout(settle)
  return frameRow(await stopScenario(page))
}

/**
 * Wait until every thumbnail currently in the viewport has finished loading, so
 * a contrast pass does not grade (or trust) a tile that is still fading in.
 */
async function settleThumbnails(page: Page, timeout = 6000): Promise<number> {
  const deadline = Date.now() + timeout
  let pending = -1
  while (Date.now() < deadline) {
    pending = await page.evaluate(() => {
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
    if (pending === 0) break
    await page.waitForTimeout(120)
  }
  return pending
}

type Surface = {
  screenshot?: string
  frame?: FrameRow
  metrics?: SurfaceMetrics
  contrast?: ContrastReport
  clipping?: ClipRow[]
  notes?: Record<string, unknown>
}

/** A short, readable trace of the tab order, starting from an in-panel anchor. */
type FocusStep = {
  tag: string
  role: string | null
  label: string
  className: string
  inPanel: boolean
  visible: boolean
}

async function tabTrace(page: Page, anchor: string, steps: number): Promise<FocusStep[]> {
  await page.locator(anchor).first().focus()
  const trace: FocusStep[] = []
  for (let index = 0; index < steps; index += 1) {
    await page.keyboard.press('Tab')
    trace.push(
      await page.evaluate(() => {
        const element = document.activeElement
        if (!(element instanceof HTMLElement)) {
          return {
            tag: 'none',
            role: null,
            label: '',
            className: '',
            inPanel: false,
            visible: false,
          }
        }
        const box = element.getBoundingClientRect()
        return {
          tag: element.tagName.toLowerCase(),
          role: element.getAttribute('role'),
          label: (element.getAttribute('aria-label') ?? element.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 70),
          className: (element.getAttribute('class') ?? '').slice(0, 60),
          inPanel: Boolean(element.closest('.fld-panel')),
          visible: box.width > 1 && box.height > 1,
        }
      }),
    )
  }
  return trace
}

test('P4 read surfaces: clarity, keyboard, scroll and real-data honesty', async ({ page }, testInfo) => {
  const id = runId()
  const dir = ensureDir(ARTIFACTS, id)
  const shots = ensureDir(dir, 'screenshots', 'read-surfaces')

  const data = await sidecar()
  if (!data) {
    test.skip(true, `No audit sidecar at ${SIDECAR}; run python audit/runtime.py first.`)
    return
  }
  const labelSet = new Set(data.labels)

  const errors: { type: string; text: string }[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push({ type: 'console', text: message.text() })
  })
  page.on('pageerror', (error) => errors.push({ type: 'pageerror', text: error.message }))
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText ?? ''
    // Navigating away cancels in-flight thumbnail reads; that is expected.
    if (reason.includes('ERR_ABORTED')) return
    errors.push({
      type: 'requestfailed',
      text: `${request.method()} ${request.url()} ${reason}`,
    })
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/')) {
      errors.push({ type: 'http', text: `${response.status()} ${response.url()}` })
    }
  })

  await installObservers(page)
  const startup = await measureStartup(page, data.count, { query: false })
  await expect(page.locator('.fv-fixture-banner'), 'production build shows no fixture').toHaveCount(0)
  await expect(page.locator('.fld-status-name')).toBeVisible()
  await waitFrames(page, 30)

  const env = await environment(page)
  const surfaces: Record<string, Surface> = {}
  const interactions: Record<string, unknown> = {}

  const record = async (name: string, root: string, container: string, frame?: FrameRow) => {
    const file = await screenshot(page, shots, name)
    surfaces[name] = {
      screenshot: path.relative(ARTIFACTS, file),
      frame,
      metrics: await surfaceMetrics(page, container),
      contrast: await page.evaluate(CONTRAST_SCRIPT, root),
      clipping: await clipping(page, root),
    }
  }

  const answerData = async () =>
    page.evaluate(() => {
      const text = (selector: string) => {
        const element = document.querySelector(selector)
        return element ? (element.textContent ?? '').replace(/\s+/g, ' ').trim() : null
      }
      const labels = (selector: string) =>
        Array.from(document.querySelectorAll(selector)).map((element) =>
          (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
        )
      return {
        grade: text('.ans-grade-word'),
        title: text('.ans-title'),
        counts: labels('.ans-count'),
        confidence: text('.ans-confidence'),
        evidenceCount: document.querySelectorAll('.ans-evidence-row').length,
        evidenceLabels: labels('.ans-evidence-label'),
        evidenceReasons: labels('.ans-evidence-reason'),
        chipCaption: text('.ans-chip-caption'),
        chips: labels('.ans-chip'),
        nearToggle: text('.ans-near-toggle'),
        nearCount: document.querySelectorAll('.ans-near-row').length,
        runnerUp: text('.ans-runner'),
        sourcesButton: text('.ans-source-button'),
        sourceRows: labels('.ans-source-row'),
      }
    })

  // ---- search surface ------------------------------------------------------
  interactions.thumbnailsPendingHome = await settleThumbnails(page)
  await record('search-home-dark', '.fld-panel', '.fld-panel-scroll')

  const searchTabFocus = await tabTrace(page, '.fld-nav-tab', 8)
  interactions.searchTabFocus = searchTabFocus

  // ---- answer sheet --------------------------------------------------------
  const didoneFrame = await transition(page, async () => {
    await page.getByRole('searchbox', { name: 'Search the library' }).fill('didone')
    await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 10000 })
  }, 700)
  await record('answer-didone-dark', '.ans-card', '.ans-body', didoneFrame)
  const didone = await answerData()

  const sourceButton = page.locator('.ans-source-button')
  if (await sourceButton.count()) {
    const sourceFrame = await transition(page, async () => {
      await sourceButton.click()
      await page.locator('.ans-source-pop').waitFor({ state: 'visible', timeout: 4000 })
    }, 250)
    const file = await screenshot(page, shots, 'answer-sources-dark')
    const popover = await page.evaluate(() => {
      const pop = document.querySelector('.ans-source-pop')?.getBoundingClientRect()
      const panel = document.querySelector('.fld-panel')?.getBoundingClientRect()
      const rows = document.querySelectorAll('.ans-source-row').length
      const style = document.querySelector('.ans-source-pop')
      return {
        rect: pop
          ? {
              left: Math.round(pop.left),
              top: Math.round(pop.top),
              right: Math.round(pop.right),
              bottom: Math.round(pop.bottom),
            }
          : null,
        panel: panel
          ? {
              left: Math.round(panel.left),
              top: Math.round(panel.top),
              right: Math.round(panel.right),
              bottom: Math.round(panel.bottom),
            }
          : null,
        clipped: Boolean(pop && panel && (pop.top < panel.top || pop.left < panel.left || pop.right > panel.right)),
        rows,
        overflowY: style ? getComputedStyle(style).overflowY : null,
        focusableRows: Array.from(document.querySelectorAll('.ans-source-row')).filter((row) =>
          row.matches('a, button, input, select, textarea, [tabindex]'),
        ).length,
      }
    })
    interactions.sourcePopover = { frame: sourceFrame, ...popover, screenshot: path.relative(ARTIFACTS, file) }
    await page.locator('.ans-source-scrim').click({ position: { x: 3, y: 3 } })
    await page.waitForTimeout(200)
  }

  const nearToggle = page.locator('.ans-near-toggle')
  if (await nearToggle.count()) {
    const nearFrame = await transition(page, async () => {
      await nearToggle.click()
      await page.waitForTimeout(200)
    }, 200)
    await record('answer-near-dark', '.ans-card', '.ans-body', nearFrame)
    interactions.nearMisses = {
      toggle: (await nearToggle.textContent())?.replace(/\s+/g, ' ').trim(),
      rows: await page.locator('.ans-near-row').count(),
    }
    await nearToggle.click()
    await page.waitForTimeout(150)
  }

  // Evidence → detail: focus, keyboard return, fixture claims, contrast.
  const evidence = page.locator('.ans-evidence-row').first()
  let evidenceOpened = false
  if (await evidence.count()) {
    evidenceOpened = true
    await evidence.focus()
    const before = await page.evaluate(() => ({
      className: (document.activeElement as HTMLElement | null)?.className ?? '',
    }))
    const detailFrame = await transition(page, async () => {
      await evidence.click()
      await page.locator('.fld-panel-detail .asset-detail').waitFor({
        state: 'visible',
        timeout: 8000,
      })
    }, 500)
    const focusOnOpen = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null
      return {
        className: element?.className ?? '',
        label: element?.getAttribute('aria-label') ?? '',
      }
    })
    await record('detail-from-answer-dark', '.asset-detail', '.asset-meta', detailFrame)
    const detailHonesty = await page.evaluate(() => {
      const text = (selector: string) => {
        const element = document.querySelector(selector)
        return element ? (element.textContent ?? '').replace(/\s+/g, ' ').trim() : null
      }
      return {
        title: text('.asset-title'),
        sourceLine: text('.asset-source-line'),
        fixtureChip: text('.asset-fixture-chip'),
        provenance: Array.from(document.querySelectorAll('.asset-provenance dd')).map((element) =>
          (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
        ),
        provenanceNote: text('.asset-provenance-note'),
        previewHint: text('.asset-preview-hint'),
        metaChips: Array.from(document.querySelectorAll('.asset-mini-chip')).map((element) =>
          (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
        ),
      }
    })
    await page.keyboard.press('Escape')
    await page.waitForTimeout(450)
    const focusAfterClose = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null
      return {
        tag: element?.tagName ?? '',
        className: element?.className?.toString().slice(0, 80) ?? '',
        isBody: element === document.body,
      }
    })
    interactions.evidenceDetail = {
      openedFrom: before.className.toString().slice(0, 80),
      focusOnOpen,
      focusAfterClose,
      honesty: detailHonesty,
    }
  }

  // A nonsense query must still answer: no empty state.
  const nonsenseFrame = await transition(page, async () => {
    await page.getByRole('searchbox', { name: 'Search the library' }).fill('qwxz')
    await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 10000 })
  }, 700)
  await record('answer-nothing-dark', '.ans-card', '.ans-body', nonsenseFrame)
  const nonsense = await answerData()

  // Two facet slots that mostly overlap: the tight cluster is a real answer and
  // the references carrying only one anchor are the near-miss list. A query with
  // no overlap is a conjunction and lights every near miss instead.
  await transition(page, async () => {
    await page.getByRole('searchbox', { name: 'Search the library' }).fill('font sans')
    await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 10000 })
  }, 700)
  const twoSlot = await answerData()
  let twoSlotNear: {
    toggle: string | null
    rows: { label: string; reason: string }[]
    screenshot?: string
  } | null = null
  const twoSlotToggle = page.locator('.ans-near-toggle')
  if (await twoSlotToggle.count()) {
    const nearFrame = await transition(page, async () => {
      await twoSlotToggle.click()
      await page.locator('.ans-near-list').waitFor({ state: 'visible', timeout: 4000 })
    }, 300)
    const file = await screenshot(page, shots, 'answer-near-twoslot-dark')
    twoSlotNear = {
      toggle: (await twoSlotToggle.textContent())?.replace(/\s+/g, ' ').trim() ?? null,
      rows: await page.evaluate(() =>
        Array.from(document.querySelectorAll('.ans-near-row')).map((element) => ({
          label: (element.querySelector('.ans-near-label')?.textContent ?? '').trim(),
          reason: (element.querySelector('.ans-near-reason')?.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim(),
        })),
      ),
      screenshot: path.relative(ARTIFACTS, file),
    }
    await record('answer-near-twoslot-open-dark', '.ans-card', '.ans-body', nearFrame)
    interactions.twoSlotNear = { frame: nearFrame, ...twoSlotNear }
  }
  interactions.twoSlot = twoSlot

  await page.getByRole('searchbox', { name: 'Search the library' }).fill('')
  await expect(page.locator('.ans-card')).toHaveCount(0)
  await page.waitForTimeout(400)

  // ---- Library -------------------------------------------------------------
  const libraryFrame = await transition(page, async () => {
    await page.getByRole('tab', { name: 'Library' }).click()
    await page.locator('.fld-page--library').waitFor({ state: 'visible', timeout: 8000 })
  }, 500)
  interactions.thumbnailsPendingLibrary = await settleThumbnails(page)
  await record('page-library-dark', '.fld-page--library', '.fld-page-scroll', libraryFrame)

  const scroll = page.locator('.fld-page-scroll')
  const scrollReport = await scroll.evaluate((element) => {
    const before = element.scrollTop
    element.scrollTop = element.scrollHeight
    return {
      before,
      after: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
      atBottom:
        element.scrollTop + element.clientHeight >= element.scrollHeight - 2,
      wheelable: getComputedStyle(element).overflowY,
    }
  })
  await page.waitForTimeout(250)
  const afterWheel = await scroll.evaluate((element) => element.scrollTop)
  await page.mouse.move(400, 500)
  await page.mouse.wheel(0, -600)
  await page.waitForTimeout(250)
  const wheelBack = await scroll.evaluate((element) => element.scrollTop)
  interactions.libraryScroll = { ...scrollReport, afterWheel, wheelBack }

  const libraryTabFocus = await tabTrace(page, '.fld-nav-tab', 12)
  interactions.libraryTabFocus = libraryTabFocus

  // Light mode on the library page, through the menu.
  const openMenu = async () => {
    await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('menu').waitFor({ state: 'visible', timeout: 3000 })
  }
  const closeMenu = async () => {
    const scrim = page.locator('.fld-menu-scrim')
    if (await scrim.isVisible()) await scrim.click({ position: { x: 3, y: 3 } })
  }
  await openMenu()
  await page.getByRole('menuitem', { name: 'Light mode' }).click()
  await closeMenu()
  await page.waitForTimeout(500)
  await record('page-library-light', '.fld-page--library', '.fld-page-scroll')
  await openMenu()
  await page.getByRole('menuitem', { name: 'Dark mode' }).click()
  await closeMenu()
  await page.waitForTimeout(400)

  // Detail from a Library tile: open focus, close focus return.
  const tile = page.locator('.fld-tile').first()
  await tile.focus()
  const tileFrame = await transition(page, async () => {
    await tile.click()
    await page.locator('.asset-detail').waitFor({ state: 'visible', timeout: 8000 })
  }, 450)
  const tileFocusOpen = await page.evaluate(() => ({
    label: (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? '',
  }))
  await record('detail-library-dark', '.asset-detail', '.asset-meta', tileFrame)
  const tileHonesty = await page.evaluate(() => {
    const text = (selector: string) => {
      const element = document.querySelector(selector)
      return element ? (element.textContent ?? '').replace(/\s+/g, ' ').trim() : null
    }
    return {
      title: text('.asset-title'),
      fixtureChip: text('.asset-fixture-chip'),
      provenance: Array.from(document.querySelectorAll('.asset-provenance dd')).map((element) =>
        (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
      ),
      provenanceNote: text('.asset-provenance-note'),
      previewHint: text('.asset-preview-hint'),
    }
  })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(450)
  const tileFocusClosed = await page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null
    return {
      tag: element?.tagName ?? '',
      isBody: element === document.body,
      label: element?.getAttribute('aria-label') ?? '',
    }
  })
  interactions.libraryDetail = {
    focusOnOpen: tileFocusOpen,
    focusAfterClose: tileFocusClosed,
    honesty: tileHonesty,
  }

  // ---- Clusters -----------------------------------------------------------
  const clustersFrame = await transition(page, async () => {
    await page.getByRole('tab', { name: 'Clusters' }).click()
    await page.locator('.fld-page--clusters').waitFor({ state: 'visible', timeout: 8000 })
  }, 500)
  await record('page-clusters-dark', '.fld-page--clusters', '.fld-page-scroll', clustersFrame)

  const clusterName = page.locator('.fld-cluster-name').first()
  if (await clusterName.count()) {
    const name = (await clusterName.textContent())?.trim() ?? ''
    await clusterName.click()
    await page.waitForTimeout(900)
    const afterAsk = await page.evaluate(() => ({
      draft: (document.querySelector('.fld-nav-search-input') as HTMLInputElement | null)?.value ?? '',
      status: (document.querySelector('.fld-status')?.textContent ?? '')
        .replace(/\s+/g, ' ')
        .trim(),
      detail: Boolean(document.querySelector('.asset-detail')),
    }))
    interactions.clusterAsk = { name, afterAsk }
  }

  // ---- Upload -------------------------------------------------------------
  const uploadFrame = await transition(page, async () => {
    await page.getByRole('tab', { name: 'Upload' }).click()
    await page.locator('.capture-inbox').waitFor({ state: 'visible', timeout: 8000 })
  }, 500)
  await record('page-upload-dark', '.capture-inbox', '.fld-panel-page', uploadFrame)
  interactions.upload = await page.evaluate(() => ({
    cards: document.querySelectorAll('.capture-card').length,
    empty: (document.querySelector('.capture-empty')?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim(),
    dropLabel: (document.querySelector('.capture-drop-title')?.textContent ?? '').trim(),
  }))

  // ---- Approve ------------------------------------------------------------
  const approveFrame = await transition(page, async () => {
    await page.getByRole('tab', { name: 'Approve' }).click()
    await page.locator('.review').waitFor({ state: 'visible', timeout: 8000 })
  }, 500)
  await record('page-approve-dark', '.review', '.fld-panel-page', approveFrame)
  interactions.approve = await page.evaluate(() => ({
    progress: (document.querySelector('.review-count')?.textContent ?? '').trim(),
    title: document.querySelector<HTMLTextAreaElement>('.review .asset-title')?.value ?? '',
    claims: document.querySelectorAll('.asset-claim').length,
    scopes: Array.from(document.querySelectorAll('.review-scope button')).map((element) =>
      (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
    ),
  }))
  const reviewTabFocus = await tabTrace(page, '.fld-nav-tab', 10)
  interactions.approveTabFocus = reviewTabFocus

  // ---- Audit --------------------------------------------------------------
  const auditFrame = await transition(page, async () => {
    await page.getByRole('tab', { name: 'Audit' }).click()
    await page.locator('.fld-page--audit').waitFor({ state: 'visible', timeout: 8000 })
  }, 500)
  await record('page-audit-dark', '.fld-page--audit', '.fld-page-scroll', auditFrame)
  const weak = page.locator('.fld-audit-edge').first()
  if (await weak.count()) {
    const weakLabel = (await weak.textContent())?.replace(/\s+/g, ' ').trim()
    const weakFrame = await transition(page, async () => {
      await weak.click()
      await page.locator('.asset-detail').waitFor({ state: 'visible', timeout: 8000 })
    }, 400)
    await record('detail-audit-dark', '.asset-detail', '.asset-meta', weakFrame)
    interactions.auditWeakLink = { label: weakLabel, opened: true }
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
  }

  // ---- Settings -----------------------------------------------------------
  await openMenu()
  const settingsFrame = await transition(page, async () => {
    await page.getByRole('menuitem', { name: 'Settings' }).click()
    await page.locator('.settings-shell').waitFor({ state: 'visible', timeout: 8000 })
  }, 500)
  await record('page-settings-dark', '.settings-shell', '.fld-panel-page', settingsFrame)
  interactions.settings = await page.evaluate(() => {
    const contrastControls = Array.from(
      document.querySelectorAll('button, input, [role="switch"]'),
    ).filter((element) =>
      /contrast/i.test(
        (element.getAttribute('aria-label') ?? '') +
          (element.textContent ?? '') +
          (element.getAttribute('name') ?? ''),
      ),
    ).length
    return {
      sections: Array.from(document.querySelectorAll('.settings-nav-button')).map((element) =>
        (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
      ),
      contrastControls,
      themeControls: Array.from(document.querySelectorAll('.settings-shell *')).filter((element) =>
        /light mode|dark mode|theme/i.test(element.textContent ?? ''),
      ).length,
    }
  })

  await page.getByRole('button', { name: 'Map appearance' }).click()
  await page.locator('#settings-edge-brightness').waitFor({ state: 'visible', timeout: 5000 })
  const appearanceFrame = await transition(page, async () => {}, 300)
  await record('page-settings-appearance-dark', '.settings-section', '.fld-panel-page', appearanceFrame)
  const slider = page.locator('#settings-edge-brightness')
  await slider.focus()
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(250)
  interactions.edgeBrightness = await page.evaluate(() => ({
    value: (document.querySelector('#settings-edge-brightness') as HTMLInputElement | null)?.value,
    output: (document.querySelector('.settings-slider-value')?.textContent ?? '').trim(),
    resetVisible: Boolean(document.querySelector('.settings-edge-preview')),
  }))

  // Escape returns from the takeover page to the map.
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)
  interactions.escapeFromSettings = await page.evaluate(() => ({
    searchVisible: Boolean(document.querySelector('.fld-panel:not(.is-expanded)')),
    panelTitle: (document.querySelector('.fld-panel-title')?.textContent ?? '').trim(),
  }))

  const runtimePath = path.resolve(process.cwd(), '..', 'audit', '.work', 'runtime.json')
  const startupRuntime = fs.existsSync(runtimePath)
    ? JSON.parse(fs.readFileSync(runtimePath, 'utf8'))
    : null

  // ---- Data consistency ----------------------------------------------------
  const evidenceLabels = didone.evidenceLabels
  const unknownEvidence = evidenceLabels.filter((label) => !labelSet.has(label))
  const tileLabels = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.fld-tile')).slice(0, 24).map((element) =>
      (element.getAttribute('aria-label') ?? '').trim(),
    ),
  )
  const unknownTiles = tileLabels.filter((label) => label && !labelSet.has(label))

  const contrastSummary = Object.fromEntries(
    Object.entries(surfaces).map(([name, surface]) => [
      name,
      surface.contrast
        ? { measured: surface.contrast.measured, failing: surface.contrast.failing }
        : null,
    ]),
  )

  const result = {
    runId: id,
    date: new Date().toISOString(),
    git: process.env.FOVICA_AUDIT_GIT ?? null,
    target: 'production preview',
    environment: env,
    sidecar: { base: SIDECAR, count: data.count, kinds: data.kinds, runtime: startupRuntime },
    startup,
    home: await fieldSnapshot(page),
    surfaces,
    contrastSummary,
    interactions,
    answer: { didone, nonsense, twoSlot, twoSlotNear },
    honesty: {
      evidenceLabelsUnknown: unknownEvidence,
      tileLabelsUnknown: unknownTiles,
      evidenceDetail: interactions.evidenceDetail ?? null,
      libraryDetail: interactions.libraryDetail ?? null,
    },
    errors,
    screenshots: Object.values(surfaces)
      .map((surface) => surface.screenshot)
      .filter((file): file is string => Boolean(file)),
  }

  writeJson(path.join(dir, 'read-surfaces-p4.json'), result)
  writeJson(path.join(dir, 'surfaces.json'), surfaces)
  writeJson(path.join(dir, 'console.json'), errors)
  await testInfo.attach('read-surfaces-p4.json', {
    body: JSON.stringify(result, null, 2),
    contentType: 'application/json',
  })
  console.log(
    JSON.stringify(
      {
        run: path.relative(process.cwd(), dir),
        renderer: env.renderer,
        kinds: data.kinds,
        contrastSummary,
        interactions,
        answer: { didone, nonsense, twoSlot, twoSlotNear },
        honesty: result.honesty,
        errors,
      },
      null,
      2,
    ),
  )

  expect(errors, 'no page or network errors').toHaveLength(0)
  expect(didone.evidenceCount, 'strong query lists evidence').toBeGreaterThan(0)
  expect(nonsense.grade, 'nonsense query still answers').not.toBeNull()
  expect(
    (nonsense.evidenceCount ?? 0) + (nonsense.nearCount ?? 0) + (nonsense.chips?.length ?? 0),
    'nonsense query is never empty',
  ).toBeGreaterThan(0)
  expect(twoSlotNear?.rows.length ?? 0, 'a two-anchor query lists near misses').toBeGreaterThan(0)
  if (evidenceOpened) {
    expect(unknownEvidence, 'evidence labels come from the real library').toHaveLength(0)
  }
  expect(unknownTiles, 'tile labels come from the real library').toHaveLength(0)
  expect(surfaces['page-library-dark'].contrast?.measured).toBeGreaterThan(0)
  expect(surfaces['page-settings-dark'].contrast?.measured).toBeGreaterThan(0)
})
