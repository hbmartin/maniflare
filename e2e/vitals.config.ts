import { defineConfig } from '@playwright/test'

import config from './playwright.config'

// pnpm exec playwright test --config e2e/vitals.config.ts, after pnpm build.
export default defineConfig(config, {
  testMatch: '**/vitals.perf.ts',
  timeout: 1800000,
  outputDir: '../test-results/vitals-run',
  use: { trace: 'off' },
})
