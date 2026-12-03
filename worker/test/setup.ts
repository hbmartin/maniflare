import { applyD1Migrations, env } from 'cloudflare:test'

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)

// Load the API before any test runs. In workerd under vitest each module is
// transformed on demand, so the Worker's lazy import takes seconds, and the
// first request of a file would otherwise spend its test timeout on it.
// The Worker's own import then finds the same module already loaded.
await import('api/hono/app')
