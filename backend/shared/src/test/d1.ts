import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'

import type { TableName } from 'common/db/types'
import type { D1Like, D1ResultLike, DbOptions } from 'shared/db/client'
import { createDb } from 'shared/db/decode'
import { insertSql } from 'shared/db/write'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { loadTestSqlite } from './sqlite'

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

const sqliteModule = loadTestSqlite<SqliteDb>()

/** False on a Node without node:sqlite; suites using it skip there (not in CI). */
export const sqliteAvailable = !!sqliteModule

/** An empty in-memory database, with no migrations. */
export function emptySqlite(): SqliteDb {
  if (!sqliteModule) throw new Error('node:sqlite is not available')
  return new sqliteModule.DatabaseSync(':memory:')
}

const migrationsDir = resolve(__dirname, '../../../../migrations')

/** A fresh in-memory database with every migration applied. */
function migratedSqlite(): SqliteDb {
  const db = emptySqlite()
  applySqliteMigrations(db)
  return db
}

export function applySqliteMigrations(db: SqliteDb, { after = -1, through = Infinity } = {}) {
  const files = readdirSync(migrationsDir)
    .filter((file) => {
      const number = Number(file.slice(0, 4))
      return file.endsWith('.sql') && number > after && number <= through
    })
    .sort()
  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), 'utf8')
    for (const statement of sql.split('--> statement-breakpoint')) db.exec(statement)
  }
}

// D1's limit on one statement's length.
const D1_STATEMENT_LIMIT_BYTES = 100_000

/**
 * A stand-in for the D1 binding: one statement per prepare, and atomic
 * batches. `calls` records each call's statements, one array per call. A
 * statement longer than D1 takes fails, as it does in D1, and with it its
 * batch.
 */
function fakeD1(db: SqliteDb) {
  const calls: string[][] = []
  const run = (sql: string): D1ResultLike => {
    const length = Buffer.byteLength(sql, 'utf8')
    if (length > D1_STATEMENT_LIMIT_BYTES)
      throw new Error(`D1_ERROR: statement too long: ${length} bytes: SQLITE_TOOBIG`)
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
  const run = <T>(fn: () => T) => runWithContext({ env, waitUntil: () => {} }, fn)
  /** Inserts rows directly, encoding values as the facade does. */
  const insert = <T extends TableName>(
    table: T,
    rows: Record<string, unknown> | Record<string, unknown>[]
  ) => {
    const list = Array.isArray(rows) ? rows : [rows]
    for (const statement of insertSql(table, list)) sqlite.exec(statement)
  }
  const query = <R = Record<string, unknown>>(sql: string) => sqlite.prepare(sql).all() as R[]
  return { sqlite, d1, calls, db, env, run, insert, query }
}
export type TestDatabase = ReturnType<typeof testDatabase>
