import { defineConfig } from 'drizzle-kit'

// `yarn db:generate` writes D1 migrations from the Drizzle schema; wrangler
// applies them (`wrangler d1 migrations apply DB`). Views, triggers and FTS
// tables are hand-written migrations made with `drizzle-kit generate --custom`.
export default defineConfig({
  dialect: 'sqlite',
  schema: './common/src/db/schema/index.ts',
  out: './migrations',
})
