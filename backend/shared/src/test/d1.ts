import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'

import type { TableName } from 'common/db/types'
import type { D1Like, D1ResultLike, DbOptions } from 'shared/db/client'
import { createDb } from 'shared/db/decode'
import { insertSql } from 'shared/db/write'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'

// For the unit tests: the D1 migrations applied to an in-memory node:sqlite
// database, behind a stand-in for the D1 binding, so code under test runs its
// own SQL on the real schema. Worker-level behavior (bindings, the API over
// fetch) is tested in workerd, in worker/test, instead.

export type SqliteDb = {
  exec(sql: string): void
  prepare(sql: string): {
    all(...params: unknown[]): Record<string, unknown>[]
    get(...params: unknown[]): Record<string, unknown> | undefined
  }
}
type SqliteModule = { DatabaseSync: new (path: string) => SqliteDb }

// Looked up rather than imported, so a Node without node:sqlite can still
// load this file and skip the suites that need it.
const sqliteModule = (
  process as unknown as {
    getBuiltinModule?: (id: string) => SqliteModule | undefined
  }
).getBuiltinModule?.('node:sqlite')
// CI must run them: skipping there would pass without testing anything.
if (!sqliteModule && process.env.CI)
  throw new Error('node:sqlite is missing: the D1 suites would be skipped')

/** False on a Node without node:sqlite; suites using it skip there (not in CI). */
export const sqliteAvailable = !!sqliteModule

/** An empty in-memory database, with no migrations. */
export function emptySqlite(): SqliteDb {
  if (!sqliteModule) throw new Error('node:sqlite is not available')
  return new sqliteModule.DatabaseSync(':memory:')
}

const migrationsDir = resolve(__dirname, '../../../../migrations')

/** A fresh in-memory database with every migration applied. */
export function migratedSqlite(): SqliteDb {
  const db = emptySqlite()
  applySqliteMigrations(db)
  return db
}

export function applySqliteMigrations(
  db: SqliteDb,
  { after = -1, through = Infinity } = {}
) {
  const files = readdirSync(migrationsDir)
    .filter((file) => {
      const number = Number(file.slice(0, 4))
      return file.endsWith('.sql') && number > after && number <= through
    })
    .sort()
  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), 'utf8')
    for (const statement of sql.split('--> statement-breakpoint'))
      db.exec(statement)
  }
}

/**
 * A stand-in for the D1 binding: one statement per prepare, and atomic
 * batches. `calls` records each call's statements, one array per call.
 */
export function fakeD1(db: SqliteDb) {
  const calls: string[][] = []
  const run = (sql: string): D1ResultLike => {
    const results = db.prepare(sql).all()
    const { c } = db.prepare('select changes() as c').get() as { c: number }
    return { results, meta: { changes: Number(c) } }
  }
  const d1: D1Like = {
    prepare: (sql) => ({
      all: async () => {
        calls.push([sql])
        return run(sql)
      },
      sql,
    }),
    batch: async (statements) => {
      const sqls = statements.map((s) => (s as unknown as { sql: string }).sql)
      calls.push(sqls)
      db.exec('begin')
      try {
        const results = sqls.map(run)
        db.exec('commit')
        return results
      } catch (e) {
        db.exec('rollback')
        throw e
      }
    },
  }
  return { d1, calls }
}

/**
 * A migrated database with the facade over it. `run` runs a function in a
 * runtime context whose `DB` is this database, so code that calls getDb() or
 * createSupabaseDirectClient() reaches it.
 */
export function testDatabase(opts: DbOptions = {}) {
  const sqlite = migratedSqlite()
  const { d1, calls } = fakeD1(sqlite)
  const db = createDb(d1, opts)
  const env = { DB: d1 } as unknown as Env
  const run = <T>(fn: () => T) =>
    runWithContext({ env, waitUntil: () => {} }, fn)
  /** Inserts rows directly, encoding values as the facade does. */
  const insert = <T extends TableName>(
    table: T,
    rows: Record<string, unknown> | Record<string, unknown>[]
  ) => {
    const list = Array.isArray(rows) ? rows : [rows]
    for (const statement of insertSql(table, list)) sqlite.exec(statement)
  }
  const query = <R = Record<string, unknown>>(sql: string) =>
    sqlite.prepare(sql).all() as R[]
  return { sqlite, d1, calls, db, run, insert, query }
}
export type TestDatabase = ReturnType<typeof testDatabase>
