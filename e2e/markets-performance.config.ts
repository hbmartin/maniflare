import { defineConfig } from '@playwright/test'

import config from './playwright.config'

export default defineConfig(config, {
  testMatch: process.env.MARKETS_INTERACTIONS
    ? '**/markets-interactions.perf.ts'
    : '**/markets.perf.ts',
  timeout: 3600000,
  outputDir: '../test-results/markets-run',
  use: { trace: 'off' },
})
