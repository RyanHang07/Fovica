import { expect, test } from '@playwright/test'

for (const size of [
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
  { width: 1100, height: 640 },
]) {
  test(`detail: a website capture is shown whole at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size)
    await page.goto('/')
    await page.getByRole('tab', { name: 'Library' }).click()
    await page.getByRole('button', { name: 'Links' }).click()
    await page.locator('.fld-grid--wide .fld-tile').first().click({ position: { x: 20, y: 12 } })
    const shot = page.locator('.asset-web-shot img')
    await expect(shot).toBeVisible()
    // The size every real capture has.
    await shot.evaluate(async (img: HTMLImageElement) => {
      img.src = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><rect width="1440" height="900" fill="#88f"/></svg>')}`
      await img.decode()
    })
    const read = await shot.evaluate((img: HTMLImageElement) => {
      const box = img.getBoundingClientRect()
      const frame = img.closest('.asset-web-frame')!.getBoundingClientRect()
      const stage = img.closest('.asset-preview-stage')!.getBoundingClientRect()
      return {
        fit: getComputedStyle(img).objectFit,
        ratio: box.width / box.height,
        inside: box.bottom <= frame.bottom + 1 && frame.bottom <= stage.bottom + 1 && frame.right <= stage.right + 1,
      }
    })
    expect(read.fit).toBe('contain')
    expect(read.inside).toBe(true)
    // No tall empty bands above and below the picture.
    expect(read.ratio).toBeGreaterThan(1.55)
  })
}
