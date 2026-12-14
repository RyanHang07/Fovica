import { test } from '@playwright/test'

test('probe settings under the preview', async ({ page }) => {
  test.setTimeout(90000)
  await page.setViewportSize({ width: 900, height: 700 })
  await page.goto('/?audit=1', { waitUntil: 'load' })
  await page.locator('.fld-status-name').waitFor({ state: 'visible', timeout: 15000 })
  await page.getByRole('button', { name: 'Menu' }).click({ timeout: 8000 })
  await page.getByRole('menuitem', { name: 'Settings' }).click({ timeout: 8000 })
  await page.locator('.settings-shell').waitFor({ state: 'visible', timeout: 12000 })
  await page.waitForTimeout(900)

  const report = await page.evaluate(() => {
    const preview = document.querySelector('.fld-main')?.getBoundingClientRect()
    const under = () => {
      const rows: string[] = []
      if (!preview) return rows
      for (const control of document.querySelectorAll(
        '.fld-panel button, .fld-panel input, .fld-panel a[href], .fld-panel [role="tab"], .fld-panel select',
      )) {
        if (document.querySelector('.fld-main')?.contains(control)) continue
        const box = control.getBoundingClientRect()
        if (box.width < 2 || box.height < 2) continue
        const x = box.left + box.width / 2
        const y = box.top + box.height / 2
        if (preview && x >= preview.left && x <= preview.right && y >= preview.top && y <= preview.bottom) {
          rows.push(
            `${control.tagName.toLowerCase()}.${(control.getAttribute('class') ?? '').split(/\s+/)[0]}` +
              ` "${(control.getAttribute('aria-label') ?? control.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 34)}"` +
              ` @${Math.round(x)},${Math.round(y)}`,
          )
        }
      }
      return rows
    }
    const scrollers: string[] = []
    for (const element of document.querySelectorAll<HTMLElement>('.fld-panel, .fld-panel *')) {
      const style = getComputedStyle(element)
      if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && element.scrollHeight > element.clientHeight + 2) {
        scrollers.push(
          `${element.tagName.toLowerCase()}.${(element.getAttribute('class') ?? '').split(/\s+/)[0]}` +
            ` sh=${element.scrollHeight} ch=${element.clientHeight}`,
        )
      }
      if (scrollers.length >= 6) break
    }
    const atRest = under()
    const results: Record<string, string[]> = { atRest }
    for (const selector of ['.fld-page-scroll', '.settings-shell', '.fld-panel-page']) {
      const scroller = document.querySelector<HTMLElement>(selector)
      if (!scroller) continue
      const restore = scroller.scrollTop
      scroller.scrollTop = scroller.scrollHeight
      results[selector] = under()
      scroller.scrollTop = restore
    }
    return {
      preview: preview
        ? { left: Math.round(preview.left), top: Math.round(preview.top), right: Math.round(preview.right), bottom: Math.round(preview.bottom) }
        : null,
      scrollers,
      results,
    }
  })
  console.log('SETTINGS', JSON.stringify(report, null, 1))
})
