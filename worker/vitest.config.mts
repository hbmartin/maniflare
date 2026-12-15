import path from 'node:path'

import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

// Worker tests run inside workerd against the API-only Worker, with a local
// D1 migrated from ../migrations. `pnpm test:worker` runs them.

const root = path.resolve(import.meta.dirname, '..')
// Replay options originate in the host process. Supply them to workerd as
// test-only string bindings so the property can read them from process.env.
const propertyReplay = Object.fromEntries(
  ['FAST_CHECK_SEED', 'FAST_CHECK_PATH', 'FAST_CHECK_NUM_RUNS'].flatMap((key) => {
    const value = process.env[key]
    return value === undefined ? [] : [[key, value]]
  })
)
const packageAlias = (prefix: string, dir: string) => ({
  find: new RegExp(`^${prefix}/(.*)$`),
  replacement: path.join(root, dir, '$1'),
})

export default defineConfig(async () => ({
  resolve: {
    alias: [
      packageAlias('common', 'common/src'),
      packageAlias('shared', 'backend/shared/src'),
      packageAlias('api', 'backend/api/src'),
      packageAlias('scheduler', 'backend/scheduler/src'),
    ],
  },
  plugins: [
    cloudflareTest({
      main: path.join(root, 'worker/api-only.ts'),
      // The Analytics SQL binding has no local version: without this, the
      // tests would connect to the signed-in Cloudflare account.
      remoteBindings: false,
      wrangler: { configPath: path.join(root, 'wrangler.jsonc') },
      miniflare: {
        serviceBindings: { TEST_EMAIL_DLQ: 'test-email-dlq' },
        workers: [
          {
            name: 'test-email-dlq',
            modules: true,
            scriptPath: path.join(root, 'worker/test/email-dlq-sink.mjs'),
            queueConsumers: {
              'maniflare-email-dlq': { maxBatchSize: 1, maxBatchTimeout: 0 },
            },
          },
        ],
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(root, 'migrations')),
          BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters',
          INITIAL_ADMIN_EMAILS: 'operator@example.test',
          EMAIL_DELIVERY: 'log',
          ANALYTICS_SQL_DISABLED: 'true',
          ...propertyReplay,
        },
      },
    }),
  ],
  test: {
    name: 'worker',
    root: import.meta.dirname,
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/setup.ts'],
  },
}))
