import { readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, it } from 'vitest'

import { readSourceGraph } from './source-graph.mjs'
import { affectedPlan, crossDomainSuites, fullRunOnlySuites, selections } from './verify.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const tasks = (paths, domains) => affectedPlan(paths, domains).map(({ args }) => args.slice(1))
const workerTask = (paths, domains) =>
  tasks(paths, domains).find(([name]) => name === 'test:worker')

it('selects web checks for client changes and skips execution for a documentation-only plan beyond formatting', () => {
  expect(tasks(['web/hooks/use-user.ts'])).toContainEqual(['test:web'])
  expect(tasks(['client-common/src/hooks/use-event.ts'])).toContainEqual(['typecheck:web'])
  expect(tasks(['dev-docs/local-development.md'])).toEqual([['format:check']])
  expect(tasks([])).toEqual([])
})

it('selects matching Worker domains and falls back to all Worker tests for unknown impact', () => {
  const api = ['backend/api/src/place-bet.ts']
  const test = 'worker/test/trading.test.ts'
  expect(workerTask(api, () => [test])).toEqual(['test:worker', ...crossDomainSuites, test].sort())
  expect(tasks(api, () => [])).toContainEqual(['test:worker'])
  expect(tasks(['backend/shared/src/runtime/env.ts'])).toContainEqual(['test:worker'])
  expect(tasks([test])).toContainEqual(['test:worker', test])
})

it('selects optional extras based on affected deployment and navigation paths', () => {
  expect(selections(['migrations/meta/0010_snapshot.json', 'notes.md'])).toEqual({
    migrations: false,
    webkit: false,
  })
  expect(selections(['migrations/0027_new_table.sql', 'web/lib/back-history.ts'])).toEqual({
    migrations: true,
    webkit: true,
  })
})

it('resolves real API handler imports to trading suites', () => {
  const worker = tasks(['backend/api/src/place-bet.ts']).find(([name]) => name === 'test:worker')
  expect(worker).toContain('worker/test/trading.test.ts')
  expect(worker).toContain('worker/test/trading-concurrency.test.ts')
  expect(worker).toContain('worker/test/routes.test.ts')
})

it('runs the cross-domain suites, dead-code and script checks for an API change', () => {
  const plan = tasks(['backend/api/src/on-create-bet.ts'])
  expect(plan.find(([name]) => name === 'test:worker')).toContain('worker/test/realtime.test.ts')
  expect(plan).toContainEqual(['check:dead-code'])
  expect(plan).toContainEqual(['test:scripts'])
})

it('runs a Worker suite that imports the changed API module', () => {
  expect(workerTask(['backend/api/src/get-daily-changed-metrics-and-contracts.ts'])).toContain(
    'worker/test/daily-profit.test.ts'
  )
})

it('reaches every Worker suite from some API change, or names why it does not', () => {
  const suites = readdirSync(path.join(root, 'worker/test'))
    .filter((file) => file.endsWith('.test.ts'))
    .map((file) => `worker/test/${file}`)
  const domains = readdirSync(path.join(root, 'backend/api/src/worker-routes'))
    .filter((file) => file !== 'types.ts')
    .map((file) => path.basename(file, '.ts'))
    .map((domain) => (domain === 'manalinks' ? 'transfers' : domain))
  const helpers = readdirSync(path.join(root, 'worker/test'), { recursive: true })
    .filter((file) => /\.ts$/.test(file))
    .map((file) => `worker/test/${file}`)
  const graph = readSourceGraph(root, { files: helpers })
  const api = path.join(root, 'backend/api/src') + path.sep
  const importsApi = (file, seen = new Set()) => {
    if (seen.has(file)) return false
    seen.add(file)
    return [...(graph.get(file) ?? [])].some(
      (edge) => edge.startsWith(api) || importsApi(edge, seen)
    )
  }
  const unclassified = suites.filter(
    (suite) =>
      !domains.includes(path.basename(suite, '.test.ts')) &&
      !['worker/test/routes.test.ts', 'worker/test/trading-concurrency.test.ts'].includes(suite) &&
      !crossDomainSuites.includes(suite) &&
      !fullRunOnlySuites.includes(suite) &&
      !importsApi(path.join(root, suite))
  )
  expect(unclassified).toEqual([])
  for (const suite of [...crossDomainSuites, ...fullRunOnlySuites]) expect(suites).toContain(suite)
})
