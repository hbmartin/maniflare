import { expect, test } from 'vitest'

import { checkBindings, checkConfig } from './check-production-config.mjs'

const oldMigration = { tag: 'v1', new_sqlite_classes: ['Realtime'] }
const base = { migrations: [oldMigration] }
const current = {
  durable_objects: { bindings: [{ class_name: 'Realtime' }] },
  workflows: [{ class_name: 'JobWorkflow' }],
  migrations: [oldMigration, { tag: 'v2', new_sqlite_classes: ['Other'] }],
}
const exports = new Set(['Realtime', 'JobWorkflow'])

test('accepts configured classes and append-only durable object migrations', () => {
  expect(() => checkConfig(current, base, exports)).not.toThrow()
})

test('rejects missing classes and modifications to old migrations', () => {
  expect(() => checkConfig(current, base, new Set(['Realtime']))).toThrow('JobWorkflow')
  expect(() =>
    checkConfig({ ...current, migrations: [current.migrations[1]] }, base, exports)
  ).toThrow('exact prefix')
  expect(() =>
    checkConfig({ ...current, migrations: [oldMigration, oldMigration] }, base, exports)
  ).toThrow('unique')
})

test('requires a migration for every bound durable object class', () => {
  const bind = (...names) => ({
    durable_objects: { bindings: names.map((class_name) => ({ class_name })) },
  })
  const withNew = (...later) => ({ migrations: [oldMigration, ...later] })
  const check = (config) => () => checkConfig(config, base, new Set(['Realtime', 'Other', 'Next']))

  expect(check({ ...bind('Realtime', 'Other'), ...withNew() })).toThrow('Other')
  expect(
    check({ ...bind('Realtime'), ...withNew({ tag: 'v2', deleted_classes: ['Realtime'] }) })
  ).toThrow('Realtime')
  expect(
    check({
      ...bind('Next'),
      ...withNew({ tag: 'v2', renamed_classes: [{ from: 'Realtime', to: 'Next' }] }),
    })
  ).not.toThrow()
  expect(
    check({
      ...bind('Next'),
      ...withNew({ tag: 'v2', renamed_classes: [{ from: 'Missing', to: 'Next' }] }),
    })
  ).toThrow('Missing')
  expect(
    check({
      durable_objects: { bindings: [{ class_name: 'Elsewhere', script_name: 'other-worker' }] },
      ...withNew(),
    })
  ).not.toThrow()
})

test('checks exports and migrations for bindings that explicitly name this Worker', () => {
  const config = {
    name: 'maniflare',
    durable_objects: {
      bindings: [{ class_name: 'Realtime', script_name: 'maniflare' }],
    },
    migrations: [oldMigration],
  }
  const exported = new Set(['Realtime'])
  expect(() => checkConfig(config, base, new Set())).toThrow('does not export class Realtime')
  expect(() => checkConfig({ ...config, migrations: [] }, undefined, exported)).toThrow(
    'Realtime has no migration'
  )
  expect(() => checkConfig(config, base, exported)).not.toThrow()
})

test('compares binding kinds and recognizes explicitly optional runtime vars', () => {
  const handwritten = new Map([
    ['EMAIL_DELIVERY', { kind: 'string', optional: true }],
    ['DB', { kind: 'D1Database', optional: false }],
  ])
  expect(() => checkBindings(new Map([['DB', 'D1Database']]), handwritten)).not.toThrow()
  expect(() => checkBindings(new Map([['DB', 'KVNamespace']]), handwritten)).toThrow('D1Database')
  expect(() => checkBindings(new Map([['NEW_VAR', 'string']]), handwritten)).toThrow('NEW_VAR')
  expect(() => checkBindings(new Map(), handwritten)).toThrow('DB is in the runtime Env')
})
