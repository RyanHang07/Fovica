import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  timeout: 30000,
  workers: 1,
  use: {
    baseURL: 'http://localhost:5173',
    // No downloaded browsers in this environment; the app runs on the system
    // Edge build, which is available through Playwright's msedge channel.
    launchOptions: {
      channel: 'msedge',
      args: ['--enable-unsafe-swiftshader'],
    },
  },
})
