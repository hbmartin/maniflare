// `pnpm run deploy`: applies the D1 migrations, then deploys the Worker that
// `pnpm build` built. The Deploy to Cloudflare button runs this after
// creating the database; deploying from the command line the first time,
// the database doesn't exist yet, and this creates it, with the name in
// wrangler.jsonc. Arguments go on to `wrangler deploy`: the first deploy
// from the command line needs the required secrets, as in
// `pnpm run deploy --secrets-file .dev.vars.production`.

import { spawnSync } from 'node:child_process'

const wrangler = (args, { capture = false } = {}) =>
  // The repo's wrangler: npx would fetch another if it were missing.
  spawnSync('pnpm', ['exec', 'wrangler', ...args], {
    // Without a terminal, wrangler answers its confirmation prompts itself.
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })

const migrate = () => {
  const result = wrangler(['d1', 'migrations', 'apply', 'DB', '--remote'], {
    capture: true,
  })
  process.stdout.write(result.stdout ?? '')
  process.stderr.write(result.stderr ?? '')
  return result
}

let migrated = migrate()
const missing = /Couldn't find a D1 DB named '([^']+)'/.exec(
  `${migrated.stdout}${migrated.stderr}`
)
if (migrated.status !== 0 && missing) {
  console.log(`\nCreating the D1 database ${missing[1]}.\n`)
  const created = wrangler([
    'd1',
    'create',
    missing[1],
    '--update-config=false',
  ])
  if (created.status !== 0) process.exit(created.status ?? 1)
  migrated = migrate()
}
if (migrated.status !== 0) process.exit(migrated.status ?? 1)

process.exit(wrangler(['deploy', ...process.argv.slice(2)]).status ?? 1)
