// `pnpm run deploy`: applies the D1 migrations, then deploys the Worker that
// `pnpm build` built. The Deploy to Cloudflare button runs this after
// creating the database; deploying from the command line the first time,
// the database doesn't exist yet, and this creates it, with the name in
// wrangler.jsonc. Both steps use the same Wrangler config and environment.
// The first deploy from the command line needs the required secrets, as in
// `pnpm run deploy --secrets-file .dev.vars.production`.

import { spawnSync } from 'node:child_process'

// pnpm passes on the `--` in `pnpm run deploy -- --dry-run`, where npm drops
// it, so a `--` anywhere is dropped: the options after it are still for this
// script and wrangler deploy, and a dry run must not apply migrations.
const deployArgs = process.argv.slice(2).filter((arg) => arg !== '--')
const targetArgs = []
let dryRun = false

for (let index = 0; index < deployArgs.length; index++) {
  const arg = deployArgs[index]
  const [flag] = arg.split('=', 1)
  const inlineValue = arg === flag ? undefined : arg.slice(flag.length + 1)
  const next = deployArgs[index + 1]

  if (flag === '--dry-run' || flag === '--dryRun') {
    dryRun =
      inlineValue === undefined
        ? next !== 'false'
        : /^(true|"true"|'true')$/.test(inlineValue)
  } else if (arg === '--no-dry-run' || arg === '--no-dryRun') {
    dryRun = false
  } else if (
    /^(--config|-c|--env|-e|--cwd|--env-file|--envFile|--profile)$/.test(flag)
  ) {
    if (
      inlineValue === undefined &&
      (next === undefined || next.startsWith('-'))
    ) {
      console.error(`${flag} requires a value.`)
      process.exit(1)
    }
    targetArgs.push(arg)
    if (inlineValue === undefined) targetArgs.push(deployArgs[++index])

    // Wrangler accepts multiple paths after one --env-file option.
    if (flag === '--env-file' || flag === '--envFile') {
      while (
        index + 1 < deployArgs.length &&
        !deployArgs[index + 1].startsWith('-')
      ) {
        targetArgs.push(deployArgs[++index])
      }
    }
  }
}

const wrangler = (args, { capture = false } = {}) =>
  // The repo's wrangler: npx would fetch another if it were missing.
  spawnSync('pnpm', ['exec', 'wrangler', ...args], {
    // Without a terminal, wrangler answers its confirmation prompts itself.
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })

const migrate = () => {
  const result = wrangler(
    ['d1', 'migrations', 'apply', 'DB', '--remote', ...targetArgs],
    { capture: true }
  )
  process.stdout.write(result.stdout ?? '')
  process.stderr.write(result.stderr ?? '')
  return result
}

// The deployed commit tags the Worker version, so /api/health can say which
// commit is live. Workers Builds names the commit it built; elsewhere git
// does. A --tag given here wins.
const commit = () => {
  const built = process.env.WORKERS_CI_COMMIT_SHA
  if (built) return built
  const head = spawnSync('git', ['rev-parse', 'HEAD'], {
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
  })
  return head.status === 0 ? head.stdout?.trim() : undefined
}
const tagged = deployArgs.some(
  (arg) => arg === '--tag' || arg.startsWith('--tag=')
)
const sha = tagged ? undefined : commit()
const tagArgs =
  sha && /^[0-9a-f]{7,40}$/i.test(sha) ? ['--tag', sha.slice(0, 12)] : []

const deploy = () => wrangler(['deploy', ...deployArgs, ...tagArgs]).status ?? 1

if (dryRun) process.exit(deploy())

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
    ...targetArgs,
  ])
  if (created.status !== 0) process.exit(created.status ?? 1)
  migrated = migrate()
}
if (migrated.status !== 0) process.exit(migrated.status ?? 1)

process.exit(deploy())
