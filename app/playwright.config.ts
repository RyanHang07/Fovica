import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  timeout: 30000,
  workers: 1,
  use: {
    baseURL: 'http://localhost:5173',
    // Locally the app runs on the system Edge build through Playwright's
    // msedge channel. CI installs Playwright's own Chromium instead.
    launchOptions: {
      ...(process.env.CI ? {} : { channel: 'msedge' }),
      args: ['--enable-unsafe-swiftshader'],
    },
  },
  // Starts the dev server when none is running; an open one is reused.
  webServer: {
    command: 'npm run dev -- --port 5173 --strictPort',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 120000,
  },
})
