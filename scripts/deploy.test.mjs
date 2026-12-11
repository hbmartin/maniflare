import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./deploy.mjs', import.meta.url))
const mock = `
  import childProcess from 'node:child_process'
  import { syncBuiltinESMExports } from 'node:module'

  const responses = JSON.parse(process.env.MANIFLARE_TEST_DEPLOY_RESPONSES)
  childProcess.spawnSync = (command, args) => {
    console.log('CALL ' + JSON.stringify([command, ...args]))
    return responses.shift() ?? { status: 0 }
  }
  syncBuiltinESMExports()
`

function runDeploy(args, responses = []) {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      `data:text/javascript,${encodeURIComponent(mock)}`,
      '--',
      script,
      ...args,
    ],
    {
      env: {
        ...process.env,
        MANIFLARE_TEST_DEPLOY_RESPONSES: JSON.stringify(responses),
      },
      encoding: 'utf8',
      timeout: 10000,
    }
  )
  assert.ifError(result.error)
  const calls = result.stdout
    .split('\n')
    .filter((line) => line.startsWith('CALL '))
    .map((line) => JSON.parse(line.slice('CALL '.length)))
  return { ...result, calls }
}

const wrangler = (...args) => ['pnpm', 'exec', 'wrangler', ...args]
const migrate = (...args) =>
  wrangler('d1', 'migrations', 'apply', 'DB', '--remote', ...args)
const missingDatabase = {
  status: 1,
  stderr: "Couldn't find a D1 DB named 'instance-db' (bound as 'DB').\n",
}

test('applies migrations with the same config and environment used to publish', () => {
  const target = [
    '--config',
    '.wrangler-production.json',
    '--env=production',
    '--cwd=project',
    '--env-file',
    '.env.base',
    '.env.production',
    '--env-file=.env.override',
    '--profile',
    'production',
  ]
  const args = [...target, '--secrets-file', '.dev.vars.production']
  const result = runDeploy(args)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.calls, [
    migrate(...target),
    wrangler('deploy', ...args),
  ])
})

test('creates a missing self-hosted database and retries in the selected environment', () => {
  const args = ['-c=custom.jsonc', '-e', 'self-hosted']
  const result = runDeploy(args, [missingDatabase])
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.calls, [
    migrate(...args),
    wrangler('d1', 'create', 'instance-db', '--update-config=false', ...args),
    migrate(...args),
    wrangler('deploy', ...args),
  ])
})

test('runs only Wrangler deploy when dry-run is enabled', () => {
  for (const dryRun of [
    ['--dry-run'],
    ['--dry-run=true'],
    ['--dryRun', 'true'],
  ]) {
    const args = ['--config', '.wrangler-production.json', ...dryRun]
    const result = runDeploy(args)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.calls, [wrangler('deploy', ...args)])
  }
})

test('reads options after the -- that pnpm passes on', () => {
  const dryRun = runDeploy([
    '--',
    '--config',
    '.wrangler-production.json',
    '--dry-run',
  ])
  assert.equal(dryRun.status, 0, dryRun.stderr)
  assert.deepEqual(dryRun.calls, [
    wrangler('deploy', '--config', '.wrangler-production.json', '--dry-run'),
  ])

  const target = ['--config', '.wrangler-production.json', '--env', 'prod']
  const result = runDeploy([...target.slice(0, 2), '--', ...target.slice(2)])
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.calls, [
    migrate(...target),
    wrangler('deploy', ...target),
  ])
})

test('applies migrations when dry-run is explicitly disabled', () => {
  for (const args of [
    ['--dry-run=false'],
    ['--dry-run', 'false'],
    ['--dry-run', '--no-dry-run'],
  ]) {
    const result = runDeploy(args)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.calls, [migrate(), wrangler('deploy', ...args)])
  }
})

test('stops before publishing when a migration fails', () => {
  const args = ['--config', '.wrangler-production.json']
  const result = runDeploy(args, [{ status: 2, stderr: 'Migration failed.\n' }])
  assert.equal(result.status, 2)
  assert.match(result.stderr, /Migration failed/)
  assert.deepEqual(result.calls, [migrate(...args)])
})

test('rejects a missing target option value before any Wrangler command', () => {
  const result = runDeploy(['--config', '--dry-run'])
  assert.equal(result.status, 1)
  assert.match(result.stderr, /--config requires a value/)
  assert.deepEqual(result.calls, [])
})
