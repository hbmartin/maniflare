// Shared loopback Worker and synthetic accounts for the D1 and realtime checks.
import assert from 'node:assert/strict'
import { execFileSync, fork } from 'node:child_process'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'

import ts from 'typescript'

export const root = fileURLToPath(new URL('../', import.meta.url))
const operatorEmail = 'operator@maniflare.test'
const traderEmail = 'trader@maniflare.test'
const fixtureEmails = [operatorEmail, traderEmail, 'onboarding@maniflare.test']
const localEnv = {
  ...process.env,
  CI: '1',
  NO_COLOR: '1',
  WRANGLER_SEND_METRICS: 'false',
  WRANGLER_WRITE_LOGS: 'false',
}

const wranglerPath = (checkout) => join(checkout, 'node_modules/wrangler/bin/wrangler.js')

export function localConfig(checkout, directory, { apiOnly = false } = {}) {
  mkdirSync(directory)
  for (const path of ['worker', 'web', 'migrations', 'node_modules'])
    symlinkSync(join(checkout, path), join(directory, path), 'junction')
  const { config, error } = ts.parseConfigFileTextToJson(
    'wrangler.jsonc',
    readFileSync(join(checkout, 'wrangler.jsonc'), 'utf8')
  )
  if (error) throw new Error(`Could not parse ${checkout}/wrangler.jsonc.`)
  const database = config.d1_databases.find((binding) => binding.binding === 'DB')
  assert(database, 'Missing DB binding.')
  // Both revisions must point at the same local database even if the
  // checked-in resource identifiers diverged.
  database.database_id = '00000000-0000-4000-8000-000000000001'
  if (apiOnly) {
    config.main = 'worker/api-only.ts'
    delete config.assets
    delete config.alias
  }
  const configFile = join(directory, 'wrangler.jsonc')
  writeFileSync(configFile, JSON.stringify(config))
  writeFileSync(join(directory, 'probe.env'), '')
  return { checkout, configFile, envFile: join(directory, 'probe.env') }
}

function wrangler({ checkout, configFile, envFile }, args, capture = false) {
  return execFileSync(
    process.execPath,
    [wranglerPath(checkout), ...args, '--config', configFile, '--env-file', envFile],
    {
      cwd: checkout,
      env: localEnv,
      encoding: 'utf8',
      stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
      timeout: 180_000,
    }
  )
}

export function migrate(config, state) {
  try {
    wrangler(config, ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state], true)
  } catch (error) {
    if (error.stdout) process.stderr.write(error.stdout)
    throw error
  }
}

export function query(config, state, sql) {
  let result
  try {
    result = JSON.parse(
      wrangler(
        config,
        ['d1', 'execute', 'DB', '--local', '--persist-to', state, '--json', '--command', sql],
        true
      )
    )
  } catch (error) {
    if (error.stdout) process.stderr.write(error.stdout)
    throw error
  }
  assert(Array.isArray(result) && result.every((statement) => statement.success))
  return result.flatMap((statement) => statement.results)
}

const workerOptions = {
  BETTER_AUTH_SECRET: 'probe-secret-for-local-worker-testing-only',
  INITIAL_ADMIN_EMAILS: fixtureEmails.join(','),
  EMAIL_FROM: 'sender@maniflare.test',
  EMAIL_DELIVERY: 'log',
}

export async function withLocalWorker(config, state, run) {
  const { checkout, configFile, envFile } = config
  const child = fork(
    wranglerPath(checkout),
    [
      'dev',
      '--local',
      '--ip',
      '127.0.0.1',
      '--port',
      '0',
      '--show-interactive-dev-session=false',
      '--config',
      configFile,
      '--env-file',
      envFile,
      '--persist-to',
      state,
      ...Object.entries(workerOptions).flatMap(([key, value]) => ['--var', `${key}:${value}`]),
    ],
    { cwd: checkout, env: localEnv, silent: true, detached: true, execArgv: [] }
  )

  let logs = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8')
    stream.on('data', (chunk) => {
      logs = (logs + stripVTControlCharacters(chunk)).slice(-64_000)
    })
  }

  const exited = new Promise((resolve) => {
    child.once('error', (error) => resolve(error.message))
    child.once('close', (code, signal) => resolve(signal ?? code))
  })
  const abort = new AbortController()
  const ready = new Promise((resolve) => {
    child.on('message', (payload) => {
      if (typeof payload !== 'string') return
      const message = JSON.parse(payload)
      if (message.event === 'DEV_SERVER_READY') resolve(message)
    })
  })

  const terminate = (signal) => {
    if (child.pid) {
      try {
        if (process.platform === 'win32') child.kill(signal)
        else process.kill(-child.pid, signal)
      } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
    }
  }
  const stop = async () => {
    terminate('SIGTERM')
    const stopped = await Promise.race([
      exited.then(() => true),
      delay(3000, false, { ref: false }),
    ])
    if (!stopped) {
      terminate('SIGKILL')
      const closed = await Promise.race([
        exited.then(() => true),
        delay(3000, false, { ref: false }),
      ])
      assert(closed, 'Local Wrangler dev did not close after shutdown.')
    }
  }
  const interrupt = () => {
    stop().finally(() => process.exit(1))
  }
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  try {
    const result = await Promise.race([
      ready,
      exited.then((code) => {
        throw new Error(`Local Wrangler dev exited (${code}).`)
      }),
      delay(120_000, null, { signal: abort.signal }).then(() => {
        throw new Error('Local Wrangler dev timed out.')
      }),
    ])
    assert.equal(result.ip, '127.0.0.1')
    assert(Number.isSafeInteger(result.port) && result.port > 0)
    const client = makeClient(`http://127.0.0.1:${result.port}`, () => logs)
    await client.call('/api/health')
    return await run(client)
  } catch (error) {
    const diagnostic = logs
      .split('\n')
      .filter((line) => !/"message":\s*"(sign-in code|invitation)"/.test(line))
      .join('\n')
      .trim()
      .slice(-8000)
    throw new Error(diagnostic ? `${error.message}\n${diagnostic}` : error.message, {
      cause: error,
    })
  } finally {
    abort.abort()
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
    await stop()
  }
}

function entries(logs, email) {
  return logs.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line.slice(line.indexOf('{')))
      return entry.message === 'sign-in code' && entry.email === email ? [entry] : []
    } catch {
      return []
    }
  })
}

function makeClient(origin, logs) {
  let requests = 0

  async function request(path, cookie, body) {
    requests++
    const response = await fetch(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        'cf-connecting-ip': `10.0.${requests >> 8}.${requests & 255}`,
        ...(cookie ? { cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok)
      throw new Error(`${path} returned ${response.status}. ${await response.text()}`)
    return response
  }

  const call = async (path, cookie, body) => (await request(path, cookie, body)).json()

  async function onboard(email, username) {
    const previousCount = entries(logs(), email).length
    await call('/api/auth/email-otp/send-verification-otp', undefined, {
      email,
      type: 'sign-in',
    })
    const deadline = Date.now() + 10_000
    let code
    while (!code && Date.now() < deadline) {
      code = entries(logs(), email)[previousCount]?.code
      if (!code) await delay(50)
    }
    assert(code, `No new local sign-in code for ${email}.`)
    const response = await request('/api/auth/sign-in/email-otp', undefined, {
      email,
      otp: code,
    })
    const cookie = response.headers
      .getSetCookie()
      .map((header) => header.split(';')[0])
      .join('; ')
    assert(cookie, 'Sign-in did not return a session cookie.')
    const { user } = await call('/api/createuser', cookie, { username })
    return { cookie, id: user.id, username }
  }

  return {
    call,
    origin,
    onboard,
    placeBet: (trader, contractId) =>
      call('/api/v0/bet', trader.cookie, {
        amount: 10,
        contractId,
        outcome: 'YES',
      }),
  }
}

export async function seedMarket(client) {
  const operator = await client.onboard(operatorEmail, 'operator')
  const trader = await client.onboard(traderEmail, 'trader')
  const market = await client.call('/api/v0/market', operator.cookie, {
    question: 'Will the local Worker check pass?',
    outcomeType: 'BINARY',
    initialProb: 50,
    liquidityTier: 100,
  })
  assert(market.id, 'Market did not return an id.')
  return { operator, trader, contractId: market.id }
}
