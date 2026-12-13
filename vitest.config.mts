import path from 'node:path'

import { defineConfig } from 'vitest/config'

// Every Vitest project. `pnpm test` runs the unit tests (common, backend, web,
// scripts); the Worker and installer tests run inside workerd with their own
// configs, as `pnpm test:worker` and `pnpm test:installer`.
// `vitest run --project <name>` runs one project.

const root = import.meta.dirname
// Jest, which ran common and backend before, never stopped a synchronous test:
// its timer can't fire while one runs. Vitest times them, and the market-math
// searches and the cron sweeps compute for seconds, more on a busy machine.
const computeTimeouts = { testTimeout: 30_000, hookTimeout: 60_000 }
const packageAlias = (prefix: string, dir: string) => ({
  find: new RegExp(`^${prefix}/(.*)$`),
  replacement: path.join(root, dir, '$1'),
})
const common = packageAlias('common', 'common/src')

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: [common] },
        test: {
          name: 'common',
          ...computeTimeouts,
          root: path.join(root, 'common'),
          include: ['src/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        resolve: {
          alias: [
            common,
            packageAlias('shared', 'backend/shared/src'),
            packageAlias('api', 'backend/api/src'),
            packageAlias('scheduler', 'backend/scheduler/src'),
          ],
        },
        test: {
          name: 'backend',
          ...computeTimeouts,
          root: path.join(root, 'backend'),
          include: ['*/src/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        resolve: {
          alias: [
            // Some web files import common by its package path (common/src/…).
            packageAlias('common/src', 'common/src'),
            common,
            packageAlias('client-common', 'client-common/src'),
            packageAlias('web', 'web'),
          ],
        },
        test: {
          name: 'web',
          root: path.join(root, 'web'),
          include: ['{components,hooks,lib}/**/*.test.{ts,tsx}'],
          environment: 'happy-dom',
          environmentOptions: { happyDOM: { url: 'http://localhost:3000' } },
          setupFiles: ['./lib/util/test-setup.ts'],
          // Some load a whole component's module tree inside the test.
          testTimeout: 30_000,
          // Each test starts from real functions and real timers.
          restoreMocks: true,
          unstubGlobals: true,
        },
      },
      {
        test: {
          name: 'scripts',
          root: path.join(root, 'scripts'),
          include: ['*.test.mjs'],
          environment: 'node',
          // They run the scripts as child processes, some of which wait out
          // their own timeouts (up to 20s).
          testTimeout: 60_000,
        },
      },
      path.join(root, 'worker/vitest.config.mts'),
      path.join(root, 'installer/vitest.config.mts'),
    ],
  },
})
