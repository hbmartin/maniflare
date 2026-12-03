import type { D1Migration } from 'cloudflare:test'

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[]
      AUTH_EMAIL_DELIVERY: 'log'
    }
    interface GlobalProps {
      // The tests run the API-only Worker (vitest.config.mts `main`).
      mainModule: typeof import('../api-only')
    }
  }
}
