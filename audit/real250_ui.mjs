// S1 real-250 UI walkthrough + independent matrix verification.
// Reads the audit sidecar copy via the production preview; never writes the real DB.
// Run from the repo root: node audit/real250_ui.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '../app/node_modules/playwright/index.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const ARTIFACTS = path.join(ROOT, 'audit', 'artifacts', '2026-12-18_real250')
const OUT = path.join(ARTIFACTS, 'real-250')
const SHOTS = path.join(ARTIFACTS, 'screenshots', 'ui-walkthrough')
fs.mkdirSync(OUT, { recursive: true })
fs.mkdirSync(SHOTS, { recursive: true })

const BASE = process.env.FOVICA_AUDIT_BASE ?? 'http://localhost:4173'
const SIDECAR = process.env.FOVICA_AUDIT_SIDECAR ?? 'http://127.0.0.1:8765'
const TOKEN = process.env.FOVICA_AUDIT_TOKEN ?? 'dev'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function sidecarAssets() {
  const response = await fetch(`${SIDECAR}/api/v1/assets?limit=1000`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  })
  if (!response.ok) throw new Error(`sidecar assets ${response.status}`)
  return (await response.json()).items
}

async function settleTransition(page, timeout = 5000) {
  const started = Date.now()
  let sawTransition = false
  for (;;) {
    const state = await page.evaluate(() => {
      const list = document
        .getAnimations()
        .filter((animation) =>
          ((animation.effect && animation.effect.pseudoElement) || '').includes('view-transition'),
        )
      return {
        total: list.length,
        running: list.filter((animation) => animation.playState === 'running').length,
      }
    })
    if (state.total > 0) sawTransition = true
    if (sawTransition && state.running === 0) break
    if (!sawTransition && Date.now() - started > 900) break
    if (Date.now() - started > timeout) break
    await wait(50)
  }
  await wait(80)
}

async function settleThumbnails(page, timeout = 5000) {
  const deadline = Date.now() + timeout
  for (;;) {
    const pending = await page.evaluate(() => {
      const images = Array.from(document.querySelectorAll('.fld-tile img'))
      return images.filter((image) => {
        const rect = image.getBoundingClientRect()
        const onscreen =
          rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth
        return onscreen && !image.complete
      }).length
    })
    if (pending === 0 || Date.now() > deadline) return pending
    await wait(120)
  }
}

async function waitForField(page, expected = 250) {
  await page.locator('.fld-status-name').waitFor({ state: 'visible', timeout: 20000 })
  await page
    .waitForFunction(
      (count) => {
        const scene = window.__fieldScene
        return !!scene && !!scene.nodes && scene.nodes.size >= count
      },
      expected,
      { timeout: 30000 },
    )
    .catch(() => {})
  await wait(500)
}

async function openMenu(page) {
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('menu').waitFor({ state: 'visible', timeout: 4000 })
}

async function closeMenuIfOpen(page) {
  const scrim = page.locator('.fld-menu-scrim')
  if (await scrim.count()) {
    const visible = await scrim.first().isVisible().catch(() => false)
    if (visible) await scrim.first().click({ position: { x: 3, y: 3 } })
  }
}

async function goTab(page, name, selector) {
  await page.getByRole('tab', { name }).click()
  if (selector) await page.locator(selector).waitFor({ state: 'visible', timeout: 10000 })
  await settleTransition(page)
  await wait(300)
}

async function shot(page, name) {
  const file = path.join(SHOTS, name)
  await page.screenshot({ path: file })
  return path.relative(ARTIFACTS, file)
}

const browser = await chromium.launch({
  channel: 'msedge',
  headless: false,
  args: ['--enable-unsafe-swiftshader'],
})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
page.setDefaultTimeout(12000)

const errors = []
const queryRequests = []
page.on('console', (message) => {
  if (message.type() === 'error') errors.push({ type: 'console', text: message.text() })
})
page.on('pageerror', (error) => errors.push({ type: 'pageerror', text: error.message }))
page.on('requestfailed', (request) => {
  const reason = (request.failure() && request.failure().errorText) || ''
  if (reason.includes('ERR_ABORTED')) return
  errors.push({ type: 'requestfailed', text: `${request.method()} ${request.url()} ${reason}` })
})
page.on('response', (response) => {
  if (response.status() >= 400 && response.url().includes('/api/')) {
    errors.push({ type: 'http', text: `${response.status()} ${response.url()}` })
  }
})
page.on('request', (request) => {
  if (request.url().endsWith('/api/v1/query') && request.method() === 'POST') {
    queryRequests.push({ at: Date.now(), body: request.postData() })
  }
})

const result = {
  runId: '2026-12-18_real250',
  date: new Date().toISOString(),
  target: 'production preview',
  base: BASE,
  environment: null,
  probeErrors: [],
  queries: {},
  library: null,
  details: {},
  clusters: null,
  pages: {},
  matrixChecks: { settings: {}, answer: {} },
  errors,
  screenshots: [],
}

const assets = await sidecarAssets()
try {
  // ---- boot ---------------------------------------------------------------
  await page.goto(BASE + '/?audit=1', { waitUntil: 'domcontentloaded' })
  await page.locator('.fld-main canvas').waitFor({ state: 'visible', timeout: 20000 })
  await waitForField(page, assets.length)
  await settleThumbnails(page)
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
    const scene = window.__fieldScene
    return {
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      hardwareConcurrency: navigator.hardwareConcurrency,
      devicePixelRatio: window.devicePixelRatio,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      renderer,
      vendor,
      webgl2: !!gl2,
      nodes: scene && scene.nodes ? scene.nodes.size : null,
    }
  })
  result.screenshots.push(await shot(page, 'home-1440x900.png'))

  // ---- S1 queries ---------------------------------------------------------
  const search = page.getByRole('searchbox', { name: 'Search the library' })
  const terms = ['portfolio', 'editorial', 'minimal', 'dark', 'sans', 'didone', 'dithering', 'red', 'halftone', 'website', '3d']
  const answerData = () =>
    page.evaluate(() => {
      const text = (selector) => {
        const el = document.querySelector(selector)
        return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null
      }
      const labels = (selector) =>
        Array.from(document.querySelectorAll(selector)).map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
      const scene = window.__fieldScene
      const snap = scene && scene.snapshot ? scene.snapshot() : null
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
        status: text('.fld-status'),
        statusName: text('.fld-status-name'),
        statusCount: text('.fld-status-count'),
        statusUnit: text('.fld-status-unit'),
        statusGrade: text('.fld-status-grade'),
        lit: snap && snap.info ? snap.info.lit : null,
        zoom: snap && snap.info ? snap.info.zoom : null,
      }
    })

  for (const term of terms) {
    try {
      const t0 = Date.now()
      const responsePromise = page
        .waitForResponse(
          (response) =>
            response.url().endsWith('/api/v1/query') &&
            response.request().method() === 'POST' &&
            (response.request().postData() || '').includes(term),
          { timeout: 30000 },
        )
        .catch(() => null)
      await search.fill(term)
      const response = await responsePromise
      const tResponse = Date.now() - t0
      await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 12000 }).catch(() => {})
      await wait(350)
      const data = await answerData()
      const loadError = response ? null : 'no /api/v1/query response observed'
      const file = await shot(page, `query-${term.replace(/[^a-z0-9]+/gi, '-')}.png`)
      result.screenshots.push(file)
      result.queries[term] = {
        ...data,
        queryResponseMs: response ? tResponse : null,
        responseStatus: response ? response.status() : null,
        loadError,
        screenshot: file,
      }
    } catch (error) {
      result.probeErrors.push(`query ${term}: ${error.message}`)
      result.queries[term] = { error: error.message }
    }
  }

  try {
    await search.fill('')
    await wait(800)
  } catch (error) {
    result.probeErrors.push(`clear search: ${error.message}`)
  }

  // ---- S1 Library ---------------------------------------------------------
  try {
    await goTab(page, 'Library', '.fld-page--library')
    await settleThumbnails(page)
    await wait(900)
    const libraryData = await page.evaluate(() => {
      const text = (selector) => {
        const el = document.querySelector(selector)
        return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null
      }
      const filters = Array.from(
        document.querySelectorAll('.fld-page-bar .fld-filters[aria-label="Filter references by type"] button'),
      ).map((el) => ({
        text: (el.textContent || '').trim(),
        title: el.getAttribute('title'),
        pressed: el.getAttribute('aria-pressed'),
      }))
      const statuses = Array.from(document.querySelectorAll('.fld-page-status button')).map((el) => ({
        text: (el.textContent || '').trim(),
        title: el.getAttribute('title'),
        pressed: el.getAttribute('aria-pressed'),
      }))
      const tiles = Array.from(document.querySelectorAll('.fld-page--library .fld-tile'))
      const sample = tiles.slice(0, 80).map((el) => {
        const label = el.querySelector('.fld-tile-label')
        const style = getComputedStyle(el)
        const labelStyle = label ? getComputedStyle(label) : null
        return {
          kind: el.getAttribute('data-kind'),
          class: (el.getAttribute('class') || '').slice(0, 80),
          clientHeight: el.clientHeight,
          scrollHeight: el.scrollHeight,
          lossY: el.scrollHeight - el.clientHeight,
          clientWidth: el.clientWidth,
          scrollWidth: el.scrollWidth,
          lossX: el.scrollWidth - el.clientWidth,
          overflowY: style.overflowY,
          labelLossY: label ? label.scrollHeight - label.clientHeight : null,
          labelLossX: label ? label.scrollWidth - label.clientWidth : null,
          labelOverflow: labelStyle ? `${labelStyle.overflowX}/${labelStyle.overflowY}` : null,
          labelText: (label ? label.textContent : '').trim().slice(0, 48),
        }
      })
      const images = Array.from(document.querySelectorAll('.fld-page--library .fld-tile img'))
      const scroller = document.querySelector('.fld-page--library .fld-page-scroll')
      return {
        countText: text('.fld-page-count'),
        filters,
        statuses,
        tilesMounted: tiles.length,
        tilesByKind: tiles.reduce((acc, el) => {
          const key = el.getAttribute('data-kind') || 'unknown'
          acc[key] = (acc[key] || 0) + 1
          return acc
        }, {}),
        images: images.length,
        imagesComplete: images.filter((img) => img.complete && img.naturalWidth > 0).length,
        imagesPending: images.filter((img) => !img.complete).length,
        scroller: scroller
          ? {
              clientHeight: scroller.clientHeight,
              scrollHeight: scroller.scrollHeight,
              maxScroll: scroller.scrollHeight - scroller.clientHeight,
              overflowY: getComputedStyle(scroller).overflowY,
            }
          : null,
        sample,
        sampleLossY: sample.filter((row) => row.lossY > 0).length,
        sampleMaxLossY: Math.max(0, ...sample.map((row) => row.lossY)),
        sampleMaxLossX: Math.max(0, ...sample.map((row) => row.lossX)),
        sampleLabelLossX: sample.filter((row) => (row.labelLossX || 0) > 1).length,
      }
    })
    result.screenshots.push(await shot(page, 'library-1440x900.png'))

    // Filter behavior + counts.
    const filterResults = {}
    for (const label of ['Images', 'Fonts', 'PDFs', 'Links', 'All']) {
      try {
        await page
          .locator('.fld-page-bar .fld-filters[aria-label="Filter references by type"] button', { hasText: label })
          .first()
          .click()
        await wait(500)
        filterResults[label] = await page.evaluate(() => ({
          countText: (document.querySelector('.fld-page-count')?.textContent || '').replace(/\s+/g, ' ').trim(),
          tiles: document.querySelectorAll('.fld-page--library .fld-tile').length,
          empty: (document.querySelector('.fld-panel-empty')?.textContent || '').replace(/\s+/g, ' ').trim() || null,
          titles: Array.from(
            document.querySelectorAll('.fld-page-bar .fld-filters[aria-label="Filter references by type"] button'),
          ).map((el) => `${(el.textContent || '').trim()}:${el.getAttribute('title')}`),
        }))
      } catch (error) {
        filterResults[label] = { error: error.message }
      }
    }

    // Scroll + late lazy tiles.
    const scroller = page.locator('.fld-page--library .fld-page-scroll')
    const scrollBefore = await scroller.evaluate((el) => ({
      top: el.scrollTop,
      max: el.scrollHeight - el.clientHeight,
    }))
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await wait(900)
    await settleThumbnails(page)
    const afterBottom = await page.evaluate(() => {
      const scroller = document.querySelector('.fld-page--library .fld-page-scroll')
      const tiles = document.querySelectorAll('.fld-page--library .fld-tile')
      const images = Array.from(document.querySelectorAll('.fld-page--library .fld-tile img'))
      return {
        top: scroller ? scroller.scrollTop : null,
        max: scroller ? scroller.scrollHeight - scroller.clientHeight : null,
        tilesMounted: tiles.length,
        imagesComplete: images.filter((img) => img.complete && img.naturalWidth > 0).length,
        imagesFailed: images.filter((img) => img.complete && img.naturalWidth === 0).length,
      }
    })
    await page.mouse.move(600, 500)
    await page.mouse.wheel(0, -600)
    await wait(300)
    const wheelBack = await scroller.evaluate((el) => el.scrollTop)
    result.screenshots.push(await shot(page, 'library-bottom-1440x900.png'))
    await scroller.evaluate((el) => {
      el.scrollTop = 0
    })
    await wait(300)

    result.library = {
      ...libraryData,
      filterResults,
      scroll: { before: scrollBefore, ...afterBottom, wheelBack },
    }
  } catch (error) {
    result.probeErrors.push(`library: ${error.message}`)
  }

  // ---- S1 detail comparison ------------------------------------------------
  const detailData = () =>
    page.evaluate(() => {
      const text = (selector) => {
        const el = document.querySelector(selector)
        return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null
      }
      const detail = document.querySelector('.asset-detail')
      const inner = detail ? detail.innerText.replace(/\s+/g, ' ').trim() : ''
      const facts = Array.from(document.querySelectorAll('.asset-fact')).map((el) => ({
        key: (el.querySelector('dt')?.textContent || '').trim(),
        value: (el.querySelector('dd')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400),
      }))
      const factLines = Array.from(document.querySelectorAll('.asset-fact-line')).map((el) => ({
        key: (el.querySelector('.asset-fact-key')?.textContent || '').trim(),
        value: (el.querySelector('.asset-fact-value')?.textContent || '').trim(),
      }))
      const meta = document.querySelector('.asset-meta')
      const terms = {
        robots: /robots/i.test(inner),
        robots_allowed: /allowed by robots\.txt/i.test(inner),
        terms_basis: /terms_basis|terms basis/i.test(inner),
        terms_text: /gallery-listed public site/i.test(inner),
        third_party_site: /third-party-site/i.test(inner),
        viewport_word: /\bviewport\b/i.test(inner),
        pages_captured: /\bpages captured\b|\bpages_captured\b/i.test(inner),
        three_pages: /\b3 pages\b/i.test(inner),
        canonical_word: /\bcanonical\b/i.test(inner),
        canonical_url: /https:\/\/quynh\.moe\//i.test(inner),
        source_url: /https:\/\/quynh\.moe\//i.test(inner) || /source_url/i.test(inner),
        platform_awwwards: /awwwards/i.test(inner),
        listing_url: /awwwards\.com\/sites\/quynh-folio/i.test(inner),
        listing_word: /\blisting\b/i.test(inner),
        discovered: /\bdiscovered\b|2026-12-17/i.test(inner),
        capture_word: /\bcapture\b|captured/i.test(inner),
        screenshot_frames: /screenshot_frames|screenshot frames/i.test(inner),
        meta_description: /Portfolio of Quynh Cao/i.test(inner),
        h1_text: /Quynh Cao \(Zizi\) - Folio/i.test(inner),
      }
      return {
        title: text('.asset-title'),
        barKind: text('.asset-bar-kind'),
        kicker: text('.asset-kicker'),
        sourceLine: text('.asset-source-line'),
        previewStageKind: document.querySelector('.asset-preview-stage')?.getAttribute('data-kind') || null,
        hasWebFrame: !!document.querySelector('.asset-web-frame'),
        hasWebUrl: !!document.querySelector('.asset-web-url'),
        webUrlText: text('.asset-web-url'),
        copyUrlButton: !!document.querySelector('.asset-copy-url'),
        hasZoomViewport: !!document.querySelector('.asset-zoom-viewport'),
        zoomRoleLabel: document.querySelector('.asset-zoom-viewport')?.getAttribute('aria-label') || null,
        previewHint: text('.asset-preview-hint'),
        previewMeta: text('.asset-preview-meta'),
        previewImgAlt: document.querySelector('.asset-preview-pane img')?.getAttribute('alt') || null,
        facts,
        factLines,
        paletteCount: document.querySelectorAll('.asset-palette-swatch').length,
        reading: text('.asset-reading'),
        associations: Array.from(document.querySelectorAll('.asset-assoc')).map((el) => ({
          label: (el.querySelector('.asset-assoc-label')?.textContent || '').trim(),
          facet: (el.querySelector('.asset-assoc-facet')?.textContent || '').replace(/\s+/g, ' ').trim(),
          evidence: (el.querySelector('.asset-assoc-evidence')?.textContent || '').trim(),
          confidence: (el.querySelector('.asset-assoc-confidence')?.textContent || '').trim() || null,
        })),
        associationsCountText: text('.asset-section-count'),
        helper: text('.asset-helper'),
        provenance: Array.from(document.querySelectorAll('.asset-provenance dd')).map((el) =>
          (el.textContent || '').replace(/\s+/g, ' ').trim(),
        ),
        provenanceNote: text('.asset-provenance-note'),
        actions: Array.from(document.querySelectorAll('.asset-actions .asset-action')).map((el) =>
          (el.textContent || '').replace(/\s+/g, ' ').trim(),
        ),
        links: Array.from(document.querySelectorAll('.asset-detail a')).map((el) => ({
          text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
          href: el.getAttribute('href'),
        })),
        buttons: Array.from(document.querySelectorAll('.asset-detail button')).map((el) =>
          (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
        ),
        metaScroll: meta
          ? {
              clientHeight: meta.clientHeight,
              scrollHeight: meta.scrollHeight,
              overflowY: getComputedStyle(meta).overflowY,
            }
          : null,
        detailScroll: detail
          ? {
              clientHeight: detail.clientHeight,
              scrollHeight: detail.scrollHeight,
            }
          : null,
        terms,
        innerTextLength: inner.length,
      }
    })

  async function clearLibraryFilter() {
    const clear = page.locator('.fld-nav-search-clear')
    if (await clear.count()) {
      const vis = await clear.first().isVisible().catch(() => false)
      if (vis) await clear.first().click()
    }
    const input = page.getByRole('searchbox', { name: 'Search the library' })
    if ((await input.inputValue()) !== '') await input.fill('')
    await wait(800)
  }

  async function closeDetail() {
    if (await page.locator('.asset-detail').count()) {
      await page.keyboard.press('Escape')
      await wait(450)
    }
  }

  async function openFromLibrary(term, label, kind) {
    if (!(await page.locator('.fld-page--library').count())) {
      await goTab(page, 'Library', '.fld-page--library')
      await settleThumbnails(page)
    }
    await clearLibraryFilter()
    await page.getByRole('searchbox', { name: 'Search the library' }).fill(term)
    await wait(900)
    const selector = `.fld-page--library .fld-tile[aria-label=${JSON.stringify(label)}]`
    const loc = page.locator(selector).first()
    const count = await page.locator(selector).count()
    if (!count) {
      const visible = await page.evaluate(() =>
        Array.from(document.querySelectorAll('.fld-page--library .fld-tile')).slice(0, 20).map((el) => ({
          label: el.getAttribute('aria-label'),
          kind: el.getAttribute('data-kind'),
        })),
      )
      return { error: `tile not found for search "${term}"`, expected: label, kind, visible }
    }
    await loc.click()
    await page.locator('.asset-detail').waitFor({ state: 'visible', timeout: 8000 })
    await wait(700)
    return { opened: true }
  }

  // Captured site detail
  try {
    const opened = await openFromLibrary('Quynh', 'Quynh Cao (Zizi) - Folio', 'website_screenshot')
    if (opened.error) {
      result.details.captured = opened
    } else {
      const data = await detailData()
      const file = await shot(page, 'detail-captured-quynh.png')
      result.screenshots.push(file)
      // Find similar action on captured record.
      let similarToast = null
      try {
        await page.locator('.asset-action--primary').click()
        await page.locator('.fv-toast').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
        await wait(900)
        similarToast = await page.evaluate(() => {
          const el = document.querySelector('.fv-toast')
          return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null
        })
      } catch (error) {
        similarToast = `error: ${error.message}`
      }
      result.details.captured = { ...data, screenshot: file, similarToast }
    }
  } catch (error) {
    result.details.captured = { error: error.message }
  }
  await closeDetail()

  // Curated web detail
  try {
    const opened = await openFromLibrary('Astral', 'Astral', 'web')
    if (opened.error) {
      result.details.web = opened
    } else {
      const data = await detailData()
      const file = await shot(page, 'detail-curated-web-astral.png')
      result.screenshots.push(file)
      result.details.web = { ...data, screenshot: file }
    }
  } catch (error) {
    result.details.web = { error: error.message }
  }
  await closeDetail()

  // Font detail
  try {
    const opened = await openFromLibrary('Abril Fatface', 'Abril Fatface', 'font')
    if (opened.error) {
      result.details.font = opened
    } else {
      const data = await detailData()
      const file = await shot(page, 'detail-font-abril.png')
      result.screenshots.push(file)
      result.details.font = { ...data, screenshot: file }
    }
  } catch (error) {
    result.details.font = { error: error.message }
  }
  await closeDetail()
  await clearLibraryFilter()

  // ---- S1 Clusters ---------------------------------------------------------
  try {
    await goTab(page, 'Clusters', '.fld-page--clusters')
    const clusterData = await page.evaluate(() => {
      const text = (selector) => {
        const el = document.querySelector(selector)
        return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null
      }
      const sections = Array.from(document.querySelectorAll('.fld-cluster')).map((el) => ({
        name: (el.querySelector('.fld-cluster-name')?.textContent || '').trim(),
        count: (el.querySelector('.fld-cluster-count')?.textContent || '').trim(),
        tiles: el.querySelectorAll('.fld-tile').length,
      }))
      return {
        sections,
        sectionCount: sections.length,
        totalTiles: document.querySelectorAll('.fld-page--clusters .fld-tile').length,
        searchValue: document.querySelector('.fld-nav-search-input')?.value || '',
        status: text('.fld-status'),
      }
    })
    result.screenshots.push(await shot(page, 'clusters-1440x900.png'))

    // Click the first cluster name from a clean query state.
    const input = page.getByRole('searchbox', { name: 'Search the library' })
    if ((await input.inputValue()) !== '') {
      await clearLibraryFilter()
    }
    queryRequests.length = 0
    const firstName = clusterData.sections[0]?.name ?? null
    await page.locator('.fld-cluster-name').first().click()
    await wait(1600)
    const afterAsk = await page.evaluate(() => {
      const text = (selector) => {
        const el = document.querySelector(selector)
        return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null
      }
      const activeTab = document.querySelector('.fld-nav-tab[aria-selected="true"]')
      const scene = window.__fieldScene
      const snap = scene && scene.snapshot ? scene.snapshot() : null
      return {
        searchValue: document.querySelector('.fld-nav-search-input')?.value || '',
        activeTab: activeTab ? (activeTab.textContent || '').trim() : null,
        status: text('.fld-status'),
        statusName: text('.fld-status-name'),
        statusGrade: text('.fld-status-grade'),
        clustersVisible: !!document.querySelector('.fld-page--clusters'),
        answerCount: document.querySelectorAll('.ans-card').length,
        detailCount: document.querySelectorAll('.asset-detail').length,
        lit: snap && snap.info ? snap.info.lit : null,
        screenshot: null,
      }
    })
    const afterShot = await shot(page, 'clusters-after-click.png')
    result.screenshots.push(afterShot)
    result.clusters = {
      ...clusterData,
      clicked: firstName,
      queryRequests: queryRequests.map((entry) => entry.body),
      afterAsk: { ...afterAsk, screenshot: afterShot },
    }
  } catch (error) {
    result.probeErrors.push(`clusters: ${error.message}`)
    result.clusters = { error: error.message }
  }

  // ---- S1 Upload / Approve / Audit / Settings ------------------------------
  try {
    await goTab(page, 'Upload', '.capture-inbox')
    await wait(300)
    result.pages.upload = await page.evaluate(() => ({
      cards: document.querySelectorAll('.capture-card').length,
      empty: (document.querySelector('.capture-empty')?.textContent || '').replace(/\s+/g, ' ').trim() || null,
      dropTitle: (document.querySelector('.capture-drop-title')?.textContent || '').trim() || null,
      inputs: Array.from(document.querySelectorAll('.capture-inbox input')).map((el) => el.getAttribute('placeholder')),
    }))
    result.screenshots.push(await shot(page, 'upload-1440x900.png'))
  } catch (error) {
    result.probeErrors.push(`upload: ${error.message}`)
    result.pages.upload = { error: error.message }
  }

  try {
    await goTab(page, 'Approve', '.review-queue')
    await wait(300)
    result.pages.approve = await page.evaluate(() => ({
      rows: document.querySelectorAll('.review-item').length,
      filters: Array.from(document.querySelectorAll('.review-filter')).map((el) =>
        (el.textContent || '').replace(/\s+/g, ' ').trim(),
      ),
      bodyText: (document.querySelector('.review-queue')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300),
    }))
    result.screenshots.push(await shot(page, 'approve-1440x900.png'))
  } catch (error) {
    result.probeErrors.push(`approve: ${error.message}`)
    result.pages.approve = { error: error.message }
  }

  try {
    await goTab(page, 'Audit', '.fld-page--audit')
    await wait(500)
    result.pages.audit = await page.evaluate(() => {
      const dl = (selector) =>
        Array.from(document.querySelectorAll(selector)).map((row) => {
          const key = (row.querySelector('dt')?.textContent || '').trim()
          const value = (row.querySelector('dd')?.textContent || '').trim()
          return { key, value }
        })
      return {
        stats: dl('.fld-page--audit .fld-audit-stats:not(.fld-audit-enrich-stats) > div'),
        enrichmentStats: dl('.fld-audit-enrich-stats > div'),
        enrichmentTitle: (document.querySelector('.fld-audit-enrich h2')?.textContent || '').trim() || null,
        enrichmentHead: (document.querySelector('.fld-audit-enrich-head')?.textContent || '').replace(/\s+/g, ' ').trim() || null,
        batch: (document.querySelector('.fld-audit-batch')?.textContent || '').replace(/\s+/g, ' ').trim() || null,
        muted: Array.from(document.querySelectorAll('.fld-audit-muted')).map((el) =>
          (el.textContent || '').replace(/\s+/g, ' ').trim(),
        ),
        weakButtons: document.querySelectorAll('.fld-audit-edge').length,
      }
    })
    result.screenshots.push(await shot(page, 'audit-1440x900.png'))
  } catch (error) {
    result.probeErrors.push(`audit: ${error.message}`)
    result.pages.audit = { error: error.message }
  }

  try {
    await openMenu(page)
    await page.getByRole('menuitem', { name: 'Settings' }).click()
    await page.locator('.settings-shell').waitFor({ state: 'visible', timeout: 10000 })
    await settleTransition(page)
    await wait(600)
    result.pages.settings = await page.evaluate(() => {
      const sidebar = document.querySelector('.settings-sidebar')
      const preview = document.querySelector('.fld-main')
      const box = (el) => (el ? el.getBoundingClientRect().toJSON() : null)
      const trim = (rect) =>
        rect
          ? {
              left: Math.round(rect.left),
              top: Math.round(rect.top),
              right: Math.round(rect.right),
              bottom: Math.round(rect.bottom),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            }
          : null
      return {
        sections: Array.from(document.querySelectorAll('.settings-nav-button')).map((el) =>
          (el.textContent || '').replace(/\s+/g, ' ').trim(),
        ),
        sidebar: sidebar
          ? {
              box: trim(box(sidebar)),
              maxHeight: getComputedStyle(sidebar).maxHeight,
              varMaxHeight: sidebar.style.getPropertyValue('--settings-sidebar-max'),
              scrollHeight: sidebar.scrollHeight,
              clientHeight: sidebar.clientHeight,
              overflowY: getComputedStyle(sidebar).overflowY,
            }
          : null,
        preview: trim(box(preview)),
        panelPage: (() => {
          const el = document.querySelector('.fld-panel-page')
          return el
            ? {
                clientHeight: el.clientHeight,
                scrollHeight: el.scrollHeight,
                overflowY: getComputedStyle(el).overflowY,
              }
            : null
        })(),
      }
    })
    result.screenshots.push(await shot(page, 'settings-1440x900.png'))
    await page.keyboard.press('Escape')
    await wait(500)
  } catch (error) {
    result.probeErrors.push(`settings: ${error.message}`)
    result.pages.settings = { error: error.message }
  }

  // ---- Independent matrix verification ------------------------------------
  const applyMode = async (mode) => {
    await page.evaluate(({ darkMode, highContrast }) => {
      const key = 'fovica.settings.v1'
      let stored = {}
      try {
        stored = JSON.parse(localStorage.getItem(key) || '{}')
      } catch {
        stored = {}
      }
      localStorage.setItem(key, JSON.stringify({ ...stored, darkMode, highContrast }))
    }, mode)
    await page.reload({ waitUntil: 'load' })
    await waitForField(page, assets.length)
    await settleThumbnails(page)
  }

  async function checkSettings(viewport) {
    await page.setViewportSize(viewport)
    await applyMode({ darkMode: true, highContrast: false })
    await openMenu(page)
    await page.getByRole('menuitem', { name: 'Settings' }).click()
    await page.locator('.settings-shell').waitFor({ state: 'visible', timeout: 10000 })
    await settleTransition(page)
    await wait(700)
    const size = `${viewport.width}x${viewport.height}`
    const read = () =>
      page.evaluate(() => {
        const text = (selector) => {
          const el = document.querySelector(selector)
          return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null
        }
        const preview = document.querySelector('.fld-main')
        const sidebar = document.querySelector('.settings-sidebar')
        const pbox = preview ? preview.getBoundingClientRect() : null
        const trim = (rect) =>
          rect
            ? {
                left: Math.round(rect.left),
                top: Math.round(rect.top),
                right: Math.round(rect.right),
                bottom: Math.round(rect.bottom),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              }
            : null
        const controls = Array.from(sidebar ? sidebar.querySelectorAll('button') : []).map((el) => {
          const box = el.getBoundingClientRect()
          const x = box.left + box.width / 2
          const y = box.top + box.height / 2
          const under = !!(
            pbox &&
            x >= pbox.left &&
            x <= pbox.right &&
            y >= pbox.top &&
            y <= pbox.bottom
          )
          const hit = document.elementFromPoint(x, y)
          return {
            label: (el.textContent || '').replace(/\s+/g, ' ').trim(),
            rect: trim(box),
            center: { x: Math.round(x), y: Math.round(y) },
            underPreview: under,
            hitTag: hit ? hit.tagName.toLowerCase() : null,
            hitClass: hit ? (hit.getAttribute('class') || '').slice(0, 80) : null,
            hitIsSelfOrChild: hit ? hit === el || el.contains(hit) : false,
          }
        })
        const shell = document.querySelector('.settings-shell')
        return {
          preview: trim(pbox),
          sidebar: sidebar
            ? {
                rect: trim(sidebar.getBoundingClientRect()),
                maxHeight: getComputedStyle(sidebar).maxHeight,
                varMaxHeight: sidebar.style.getPropertyValue('--settings-sidebar-max'),
                clientHeight: sidebar.clientHeight,
                scrollHeight: sidebar.scrollHeight,
                scrollTop: sidebar.scrollTop,
                overflowY: getComputedStyle(sidebar).overflowY,
              }
            : null,
          shell: shell
            ? {
                clientHeight: shell.clientHeight,
                scrollHeight: shell.scrollHeight,
                rect: trim(shell.getBoundingClientRect()),
              }
            : null,
          controls,
          covered: controls.filter((c) => c.underPreview).map((c) => c.label),
          wrongHit: controls.filter((c) => !c.hitIsSelfOrChild).map((c) => `${c.label} -> ${c.hitClass || c.hitTag}`),
          activeTitle: text('.settings-title'),
          hasFldPageScroll: !!document.querySelector('.fld-page-scroll'),
          documentOverflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          bodyScrolls: document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
        }
      })
    const rest = await read()
    const topShot = await shot(page, `matrix-settings-${size}-top.png`)
    result.screenshots.push(topShot)

    // Scroll sidebar to its maximum (if it scrolls) and re-check reachability.
    await page.evaluate(() => {
      const sidebar = document.querySelector('.settings-sidebar')
      if (sidebar) sidebar.scrollTop = sidebar.scrollHeight
    })
    await wait(300)
    const scrolled = await read()
    const bottomShot = await shot(page, `matrix-settings-${size}-bottom.png`)
    result.screenshots.push(bottomShot)

    // Try the last sidebar button by pointer from the scrolled position.
    let clickResult = null
    try {
      await page.locator('.settings-nav-button').last().click({ timeout: 3000 })
      await wait(350)
      clickResult = {
        clicked: true,
        activeTitle: await page.locator('.settings-title').textContent().catch(() => null),
      }
    } catch (error) {
      clickResult = { clicked: false, error: error.message.split('\n')[0] }
    }
    result.matrixChecks.settings[size] = {
      rest,
      scrolled,
      clickLastAfterScroll: clickResult,
      screenshots: [topShot, bottomShot],
    }
    await page.keyboard.press('Escape')
    await wait(500)
  }

  for (const viewport of [
    { width: 900, height: 700 },
    { width: 1024, height: 768 },
    { width: 1280, height: 720 },
    { width: 1366, height: 600 },
  ]) {
    try {
      await checkSettings(viewport)
    } catch (error) {
      result.probeErrors.push(`matrix settings ${viewport.width}x${viewport.height}: ${error.message}`)
      result.matrixChecks.settings[`${viewport.width}x${viewport.height}`] = { error: error.message }
      await page.keyboard.press('Escape').catch(() => {})
    }
  }

  async function checkAnswer(viewport, mode) {
    await page.setViewportSize(viewport)
    await applyMode({ darkMode: mode.darkMode, highContrast: mode.highContrast })
    const input = page.getByRole('searchbox', { name: 'Search the library' })
    const responsePromise = page
      .waitForResponse(
        (response) =>
          response.url().endsWith('/api/v1/query') &&
          response.request().method() === 'POST' &&
          (response.request().postData() || '').includes('didone'),
        { timeout: 20000 },
      )
      .catch(() => null)
    await input.fill('didone')
    await responsePromise
    await page.locator('.ans-card').waitFor({ state: 'visible', timeout: 10000 })
    await wait(600)
    const size = `${viewport.width}x${viewport.height}`
    const read = () =>
      page.evaluate(() => {
        const trim = (rect) =>
          rect
            ? {
                left: Math.round(rect.left),
                top: Math.round(rect.top),
                right: Math.round(rect.right),
                bottom: Math.round(rect.bottom),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              }
            : null
        const dock = document.querySelector('.fld-answer-dock')
        const card = document.querySelector('.ans-card')
        const body = document.querySelector('.ans-body')
        const dockBox = dock ? dock.getBoundingClientRect() : null
        const bodyBox = body ? body.getBoundingClientRect() : null
        const items = Array.from(
          document.querySelectorAll('.ans-card .ans-evidence-row, .ans-card .ans-chip, .ans-card .ans-runner, .ans-card .ans-near'),
        ).map((el) => {
          const box = el.getBoundingClientRect()
          const x = box.left + box.width / 2
          const y = box.top + box.height / 2
          const hit = document.elementFromPoint(x, y)
          return {
            name: (el.getAttribute('class') || '').split(/\s+/)[0],
            text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 36),
            rect: trim(box),
            pastDockBottom: dockBox ? Math.round(box.bottom - dockBox.bottom) : null,
            insideBody:
              !!bodyBox &&
              box.top >= bodyBox.top - 1 &&
              box.bottom <= bodyBox.bottom + 1 &&
              box.bottom <= window.innerHeight &&
              box.top >= 0,
            hitOk: !!hit && (hit === el || el.contains(hit) || (hit.closest && hit.closest('.ans-body') && el.contains(hit))),
          }
        })
        return {
          dock: dock ? { rect: trim(dockBox), overflowY: getComputedStyle(dock).overflowY } : null,
          card: card ? { rect: trim(card.getBoundingClientRect()), overflowY: getComputedStyle(card).overflowY } : null,
          body: body
            ? {
                rect: trim(bodyBox),
                clientHeight: body.clientHeight,
                scrollHeight: body.scrollHeight,
                scrollTop: body.scrollTop,
                maxScroll: body.scrollHeight - body.clientHeight,
                overflowY: getComputedStyle(body).overflowY,
                overscrollBehavior: getComputedStyle(body).overscrollBehaviorY,
              }
            : null,
          items,
          maxPastDock: Math.max(0, ...items.map((item) => item.pastDockBottom || 0)),
          belowFold: items.filter((item) => !item.insideBody).map((item) => `${item.name}:${item.text}`),
          panelOverflowX: (() => {
            const panel = document.querySelector('.fld-panel')
            return panel ? Math.max(0, panel.scrollWidth - panel.clientWidth) : 0
          })(),
        }
      })
    const top = await read()
    const key = `${size}-${mode.id}`
    const topShot = await shot(page, `matrix-answer-${key}-top.png`)
    result.screenshots.push(topShot)

    // Scroll the answer body to the bottom, then check reachability again.
    await page.evaluate(() => {
      const body = document.querySelector('.ans-body')
      if (body) body.scrollTop = body.scrollHeight
    })
    await wait(350)
    const bottom = await read()
    const bottomShot = await shot(page, `matrix-answer-${key}-bottom.png`)
    result.screenshots.push(bottomShot)

    // Wheel inside the answer body should move it (keyboard/wheel reachable).
    if (bottom.body && bottom.body.maxScroll > 0) {
      await page.mouse.move(
        bottom.body.rect.left + Math.round(bottom.body.rect.width / 2),
        bottom.body.rect.top + Math.round(bottom.body.rect.height / 2),
      )
      await page.mouse.wheel(0, -500)
      await wait(250)
    }
    const afterWheel = await page.evaluate(() => {
      const body = document.querySelector('.ans-body')
      return body ? body.scrollTop : null
    })
    result.matrixChecks.answer[key] = {
      mode: mode.id,
      top,
      bottom,
      afterWheelScrollTop: afterWheel,
      screenshots: [topShot, bottomShot],
    }
    await input.fill('')
    await wait(500)
  }

  for (const mode of [
    { id: 'dark', darkMode: true, highContrast: false },
    { id: 'light', darkMode: false, highContrast: false },
    { id: 'high', darkMode: true, highContrast: true },
  ]) {
    try {
      await checkAnswer({ width: 1366, height: 600 }, mode)
    } catch (error) {
      result.probeErrors.push(`matrix answer 1366x600 ${mode.id}: ${error.message}`)
      result.matrixChecks.answer[`1366x600-${mode.id}`] = { error: error.message }
    }
  }
} catch (error) {
  result.probeErrors.push(`fatal: ${error.stack || error.message}`)
} finally {
  try {
    await browser.close()
  } catch {
    /* ignore */
  }
}

fs.writeFileSync(path.join(OUT, 'ui-walkthrough.json'), JSON.stringify(result, null, 2), 'utf8')
console.log(
  JSON.stringify(
    {
      out: path.join(OUT, 'ui-walkthrough.json'),
      probeErrors: result.probeErrors,
      errors: result.errors.slice(0, 10),
      screenshots: result.screenshots.length,
    },
    null,
    2,
  ),
)
