import { defineConfig, devices } from '@playwright/test'

// End-to-end: the built Worker (`pnpm build:web` first) on a fresh local
// database. The WebKit pilot starts its own Worker state and log.

const webkit = process.env.E2E_BROWSER === 'webkit'
const PORT = Number(process.env.E2E_PORT ?? (webkit ? 8801 : 8799))

export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  outputDir: webkit ? '../test-results/webkit' : '../test-results/chromium',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    ...devices[webkit ? 'Desktop Safari' : 'Desktop Chrome'],
  },
  webServer: {
    command: 'node e2e/serve.mjs',
    cwd: '..',
    url: `http://localhost:${PORT}/api/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
