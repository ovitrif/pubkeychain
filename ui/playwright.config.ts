import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  reporter: [['list']],
  use: {
    viewport: { width: 1360, height: 860 },
    colorScheme: 'dark',
    permissions: ['clipboard-read', 'clipboard-write'],
  },
})
