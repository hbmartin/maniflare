import { expect, it } from 'vitest'

import { affectedPlan, selections } from './verify.mjs'

const tasks = (paths, domains) => affectedPlan(paths, domains).map(({ args }) => args.slice(1))

it('selects web checks for client changes and skips execution for a documentation-only plan beyond formatting', () => {
  expect(tasks(['web/hooks/use-user.ts'])).toContainEqual(['test:web'])
  expect(tasks(['client-common/src/hooks/use-event.ts'])).toContainEqual(['typecheck:web'])
  expect(tasks(['dev-docs/local-development.md'])).toEqual([['format:check']])
  expect(tasks([])).toEqual([])
})

it('selects matching Worker domains and falls back to all Worker tests for unknown impact', () => {
  const api = ['backend/api/src/place-bet.ts']
  const test = 'worker/test/trading.test.ts'
  expect(tasks(api, () => [test])).toContainEqual(['test:worker', test])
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
