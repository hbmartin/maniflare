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
