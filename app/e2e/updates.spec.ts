import { expect, test } from '@playwright/test'

/** Stands in for the desktop shell: the page asks, `updates.rs` answers. */
async function asDesktop(page: import('@playwright/test').Page, available: string | null, fail = false) {
  await page.addInitScript(
    ([available, fail]) => {
      const calls: string[] = []
      Object.assign(window, {
        calls,
        __TAURI_INTERNALS__: {
          transformCallback: () => 1,
          invoke: async (command: string) => {
            calls.push(command)
            if (command === 'update_state' || command === 'choose_update_folder')
              return { version: '0.2.0', folder: 'C:\\Installers', available, missing: false }
            if (command === 'install_update' && fail) throw 'The installer is damaged or incomplete.'
            if (command === 'sidecar_info')
              return { status: 'starting', base: '', token: '', port: null, db: '', library: '', error: null, pid: null }
            return null
          },
        },
      })
    },
    [available, fail] as const,
  )
  await page.goto('/')
}

const calls = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { calls: string[] }).calls)

test('updates: the toast sits bottom right, installs, and can be set aside', async ({ page }) => {
  await asDesktop(page, '0.3.0')
  const toast = page.locator('.fv-update')
  await expect(toast).toContainText('Fovica 0.3.0')
  const box = (await toast.boundingBox())!
  const view = page.viewportSize()!
  expect(view.width - (box.x + box.width)).toBeLessThan(60)
  expect(view.height - (box.y + box.height)).toBeLessThan(60)

  await toast.getByRole('button', { name: 'Update' }).click()
  await expect(toast).toContainText('restarting')
  expect(await calls(page)).toContain('install_update')

  await page.reload()
  await toast.getByRole('button', { name: 'Later' }).click()
  await expect(toast).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.waitForTimeout(200)
  await expect(toast).toHaveCount(0)
})

test('updates: a damaged installer says so and can be tried again', async ({ page }) => {
  await asDesktop(page, '0.3.0', true)
  await page.locator('.fv-update').getByRole('button', { name: 'Update' }).click()
  await expect(page.locator('.fv-update')).toContainText('damaged')
  await expect(page.locator('.fv-update').getByRole('button', { name: 'Try again' })).toBeEnabled()
})

test('updates: Settings shows the version, and no toast when nothing is newer', async ({ page }) => {
  await asDesktop(page, null)
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Version and updates' }).click()
  await expect(page.locator('.settings-privacy-list')).toContainText('0.2.0')
  await expect(page.locator('.settings-privacy-list')).toContainText('newest version')
  await expect(page.getByRole('button', { name: 'Change folder' })).toBeVisible()
  await expect(page.locator('.fv-update')).toHaveCount(0)
})
