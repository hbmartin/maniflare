import { expect, it } from 'vitest'

import { affectedPlan, selections } from './verify.mjs'

const tasks = (paths, exists) => affectedPlan(paths, exists).map(({ args }) => args.slice(1))
const workerTasks = (paths, exists) =>
  tasks(paths, exists).filter(([name]) => name === 'test:worker')

it('selects web checks for client changes and skips execution for a documentation-only plan beyond formatting', () => {
  expect(tasks(['web/hooks/use-user.ts'])).toContainEqual(['test:web'])
  expect(tasks(['client-common/src/hooks/use-event.ts'])).toContainEqual(['typecheck:web'])
  expect(tasks(['dev-docs/local-development.md'])).toEqual([['format:check']])
  expect(tasks([])).toEqual([])
})

it('checks interface words for web changes and for a change to the glossary', () => {
  expect(tasks(['web/components/bet/bet-panel.tsx'])).toContainEqual(['check:ui-words'])
  expect(tasks(['GLOSSARY.md'])).toEqual([['check:ui-words'], ['format:check']])
  expect(tasks(['backend/api/src/place-bet.ts'])).not.toContainEqual(['check:ui-words'])
})

it('runs all Worker suites for an API change, including suites that call it over HTTP', () => {
  const api = 'backend/api/src/place-bet.ts'
  expect(workerTasks([api])).toEqual([['test:worker']])
  expect(workerTasks([api, 'worker/test/trading.test.ts'])).toEqual([['test:worker']])
  expect(tasks([api])).toContainEqual(['check:dead-code'])
  expect(tasks([api])).toContainEqual(['test:scripts'])
})

it('filters existing Worker test edits and runs all suites for changed inputs or removed tests', () => {
  const nested = 'worker/test/regressions/example.test.ts'
  const test = 'worker/test/trading.test.ts'
  expect(workerTasks([test])).toEqual([['test:worker', test]])
  expect(workerTasks([nested], (file) => file === nested)).toEqual([['test:worker', nested]])
  expect(workerTasks([nested], () => false)).toEqual([['test:worker']])
  expect(workerTasks(['worker/test/fixtures.ts', test])).toEqual([['test:worker']])
  expect(workerTasks(['backend/shared/src/runtime/env.ts'])).toEqual([['test:worker']])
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
