// Serves the built Worker (web/.open-next plus the API) for the end-to-end
// tests: a fresh local D1, KV and R2 under .wrangler/e2e, migrations
// applied, sign-in codes logged instead of emailed. Its output goes to
// .wrangler/e2e/dev.log, where the tests read the codes.
import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const state = join(root, '.wrangler/e2e')
export const PORT = Number(process.env.E2E_PORT ?? 8799)
export const OPERATOR_EMAIL = 'operator@e2e.test'

rmSync(state, { recursive: true, force: true })
mkdirSync(state, { recursive: true })

const wrangler = join(root, 'node_modules/.bin/wrangler')
const migrate = spawnSync(
  wrangler,
  ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state],
  { cwd: root, stdio: 'inherit', env: { ...process.env, CI: '1' } }
)
if (migrate.status !== 0) process.exit(migrate.status ?? 1)

const vars = {
  BETTER_AUTH_SECRET: 'e2e-secret-that-is-at-least-32-characters-long',
  INITIAL_ADMIN_EMAILS: OPERATOR_EMAIL,
  AUTH_EMAIL_DELIVERY: 'log',
  INSTANCE_NAME: 'E2E Markets',
}
const log = createWriteStream(join(state, 'dev.log'))
const dev = spawn(
  wrangler,
  [
    'dev',
    '--port',
    String(PORT),
    '--persist-to',
    state,
    ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
  ],
  { cwd: root, env: { ...process.env, CI: '1' } }
)
for (const stream of [dev.stdout, dev.stderr]) {
  stream.pipe(log)
  stream.pipe(process.stdout)
}
dev.on('exit', (code) => process.exit(code ?? 0))
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => dev.kill(signal))
