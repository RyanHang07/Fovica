import { defineConfig } from '@playwright/test'

/**
 * Audit runs against the production build, not the Vite dev server: bundle and
 * parse cost must be the shipped cost. The build is produced by the webServer
 * command so a run can never silently use a stale dist.
 *
 * Start the real sidecar first:
 *
 *   python audit/runtime.py
 *
 * Then:
 *
 *   cd app
 *   npm run audit
 */
export default defineConfig({
  testDir: './audit',
  timeout: 180000,
  workers: 1,
  reporter: [['list']],
  outputDir: '../audit/.work/test-results',
  use: {
    baseURL: process.env.FOVICA_AUDIT_BASE ?? 'http://localhost:4173',
    viewport: { width: 1440, height: 900 },
    headless: !process.env.FOVICA_AUDIT_HEADED,
    launchOptions: {
      channel: 'msedge',
      args: ['--enable-unsafe-swiftshader'],
    },
  },
  webServer: process.env.FOVICA_AUDIT_NO_SERVER
    ? undefined
    : {
        command: 'npm run build && npm run preview -- --port 4173 --strictPort',
        url: 'http://localhost:4173',
        reuseExistingServer: false,
        timeout: 180000,
      },
})
