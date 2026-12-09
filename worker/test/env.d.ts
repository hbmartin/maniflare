import type { D1Migration } from 'cloudflare:test'

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[]
      EMAIL_DELIVERY: 'log'
      TEST_EMAIL_DLQ: Fetcher
    }
    interface GlobalProps {
      // The tests run the API-only Worker (vitest.config.mts `main`).
      mainModule: typeof import('../api-only')
    }
  }
}
