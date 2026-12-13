import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import {
  localConfig,
  migrate,
  query,
  root,
  seedMarket,
  withLocalWorker,
} from './local-worker-probe.mjs'

const sqlMigrations = (names) => names.filter((name) => name.endsWith('.sql')).sort()
const migrationsDir = join(root, 'migrations')

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 60_000 })

function migrationsAfter(base) {
  const baseFiles = sqlMigrations(
    git('ls-tree', '--name-only', `${base}:migrations`).trim().split('\n')
  )
  const files = sqlMigrations(readdirSync(migrationsDir))
  for (const file of baseFiles) {
    const path = join(migrationsDir, file)
    assert(
      existsSync(path) && readFileSync(path, 'utf8') === git('show', `${base}:migrations/${file}`),
      `Applied migration ${file} changed or was removed. Wrangler skips applied filenames. Append a new migration.`
    )
  }
  assert.deepEqual(
    files.slice(0, baseFiles.length),
    baseFiles,
    'Pending SQL migrations must be appended in order.'
  )
  return { baseFiles, files, pending: files.slice(baseFiles.length) }
}

async function loadFixtures(pending) {
  return Promise.all(
    pending.map(async (name) => {
      const file = join(root, 'scripts', 'migration-fixtures', name.replace(/\.sql$/, '.mjs'))
      assert(
        existsSync(file),
        `Add a migration rehearsal fixture at scripts/migration-fixtures/${name.replace(
          /\.sql$/,
          '.mjs'
        )}.`
      )
      const fixture = await import(pathToFileURL(file).href)
      assert.equal(typeof fixture.seed, 'function', `${name} fixture must export seed().`)
      assert.equal(typeof fixture.verify, 'function', `${name} fixture must export verify().`)
      return fixture
    })
  )
}

function buildBase(base, directory) {
  const archive = join(directory, 'base.tar')
  const checkout = join(directory, 'base-checkout')
  mkdirSync(checkout)
  git('archive', '--format=tar', `--output=${archive}`, base)
  execFileSync('tar', ['xf', archive, '-C', checkout], {
    stdio: 'inherit',
    timeout: 60_000,
  })
  rmSync(archive)
  for (const args of [
    ['install', '--frozen-lockfile'],
    ['run', 'build'],
  ]) {
    execFileSync('pnpm', args, {
      cwd: checkout,
      env: {
        ...process.env,
        CI: '1',
        HUSKY: '0',
        NEXT_TELEMETRY_DISABLED: '1',
      },
      stdio: 'inherit',
      timeout: 600_000,
    })
  }
  return checkout
}

const recordedMigrations = (config, state) =>
  query(config, state, 'select name from d1_migrations order by id').map((row) => row.name)

async function smoke(client, sample, { onboard = false } = {}) {
  const { operator, trader, contractId, seedBetId } = sample
  const me = await client.call('/api/v0/me', trader.cookie)
  assert.equal(me.id, trader.id, 'Signed-in fixture User was not preserved.')
  const users = await client.call('/api/search-users?term=trader', operator.cookie)
  assert(
    users.some((user) => user.id === trader.id),
    'Existing User is missing from search.'
  )
  const holders = await client.call(
    `/api/search-contract-positions?contractId=${contractId}&term=trader`,
    operator.cookie
  )
  assert(
    holders.some((user) => user.id === trader.id),
    'Existing market position is missing from holder search.'
  )
  const history = await client.call(
    `/api/v0/get-user-portfolio-history?userId=${trader.id}&period=allTime`,
    trader.cookie
  )
  assert(Array.isArray(history), 'User balance history returned an unexpected shape.')
  const market = await client.call(`/api/v0/market/${contractId}`, trader.cookie)
  assert.equal(market.id, contractId, 'Existing Market was not preserved.')
  const bet = await client.placeBet(trader, contractId)
  assert(bet.betId && bet.betId !== seedBetId, 'Worker could not place a new bet after migration.')
  const bets = await client.call(`/api/v0/bets?contractId=${contractId}`, trader.cookie)
  assert(
    bets.some((item) => item.id === seedBetId),
    'The pre-migration bet is missing.'
  )
  assert(
    bets.some((item) => item.id === bet.betId),
    'The new bet was not persisted.'
  )
  if (onboard) {
    const newMember = await client.onboard('onboarding@maniflare.test', 'newmember')
    assert.equal((await client.call('/api/v0/me', newMember.cookie)).id, newMember.id)
  }
}

async function rehearse(baseRef) {
  assert(baseRef, 'Pass --base <commit> to select the previous deployed schema.')
  const base = git('rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`).trim()
  const { baseFiles, files, pending } = migrationsAfter(base)
  if (!pending.length) {
    console.log('No pending D1 SQL migrations.')
    return
  }
  assert(
    existsSync(join(root, 'web/.open-next/worker.js')),
    'Build the candidate Worker with pnpm build first.'
  )
  const fixtures = await loadFixtures(pending)
  const directory = mkdtempSync(join(tmpdir(), 'maniflare-d1-rehearsal-'))
  try {
    const checkout = buildBase(base, directory)
    const previous = localConfig(checkout, join(directory, 'previous-config'))
    const candidate = localConfig(root, join(directory, 'candidate-config'))
    const state = join(directory, 'state')
    migrate(previous, state)
    assert.deepEqual(recordedMigrations(previous, state), baseFiles)
    const sample = await withLocalWorker(previous, state, async (client) => {
      const market = await seedMarket(client)
      const { betId } = await client.placeBet(market.trader, market.contractId)
      const sample = { ...market, seedBetId: betId }
      await smoke(client, sample)
      return sample
    })
    for (const fixture of fixtures)
      await fixture.seed({
        sample,
        query: (sql) => query(previous, state, sql),
      })

    // Keep the same local D1 state through migration apply, as on deploy.
    migrate(candidate, state)
    assert.deepEqual(recordedMigrations(candidate, state), files)
    assert.deepEqual(query(candidate, state, 'pragma quick_check'), [{ quick_check: 'ok' }])
    migrate(candidate, state)
    assert.deepEqual(recordedMigrations(candidate, state), files)

    const previousState = join(directory, 'previous-on-upgrade')
    cpSync(state, previousState, { recursive: true })
    const failures = []
    for (const [config, workerState, phase] of [
      [previous, previousState, 'previous'],
      [candidate, state, 'candidate'],
    ]) {
      try {
        for (const fixture of fixtures)
          await fixture.verify({
            sample,
            phase,
            query: (sql) => query(config, workerState, sql),
          })
        await withLocalWorker(config, workerState, async (client) => {
          await smoke(client, sample, { onboard: true })
          for (const fixture of fixtures) await fixture.smoke?.({ sample, phase, client })
        })
        console.log(`The ${phase} Worker passed against the upgraded D1 database.`)
      } catch (error) {
        failures.push(
          `The ${phase} Worker failed against the upgraded D1 database. ${error.message}`
        )
      }
    }
    if (failures.length) throw new Error(failures.join('\n'))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

try {
  const { values } = parseArgs({ options: { base: { type: 'string' } } })
  await rehearse(values.base)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
