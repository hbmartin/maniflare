import { describe, it, expect, beforeEach } from 'vitest'

import { loadTestSqlite } from '../test/sqlite'
import { D1Like, D1ResultLike, Db, DbError, QueryResultError } from './client'
import { isWrite, splitStatements } from './statements'

type SqliteDb = {
  exec(sql: string): void
  prepare(sql: string): {
    all(): Record<string, unknown>[]
    get(): Record<string, unknown>
  }
}
const sqliteModule = loadTestSqlite<SqliteDb>()
const describeSqlite = sqliteModule ? describe : describe.skip

// An in-memory stand-in for D1: one statement per prepare, atomic batches.
function fakeD1(db: SqliteDb) {
  const calls: string[][] = []
  const run = (sql: string): D1ResultLike => {
    const results = db.prepare(sql).all()
    const { c } = db.prepare('select changes() as c').get()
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

describeSqlite('Db over D1', () => {
  let sqlite: SqliteDb
  let calls: string[][]
  let db: Db

  beforeEach(() => {
    sqlite = new (sqliteModule as { DatabaseSync: new (p: string) => SqliteDb }).DatabaseSync(
      ':memory:'
    )
    sqlite.exec(`
      create table users (id text primary key, name text not null, balance real not null default 0, data text);
      create table _assertions (ok integer not null check (ok = 1));
      insert into users (id, name, balance, data) values ('a', 'Alice', 100, '{"x":1}'), ('b', 'Bob', 50, null);
    `)
    const fake = fakeD1(sqlite)
    calls = fake.calls
    db = new Db(fake.d1, {
      decode: (row) =>
        typeof row.data === 'string' ? { ...row, data: JSON.parse(row.data) } : row,
    })
  })

  const balanceOf = (id: string) =>
    Number(sqlite.prepare(`select balance from users where id = '${id}'`).get().balance)

  it('returns rows with pg-promise semantics', async () => {
    expect(await db.one('select id, data from users where id = $1', ['a'])).toEqual({
      id: 'a',
      data: { x: 1 },
    })
    expect(await db.oneOrNone('select id from users where id = $1', ['zz'])).toBeNull()
    expect(
      await db.oneOrNone('select id from users where id = $1', ['zz'], (r) => r?.id ?? 'none')
    ).toBe('none')
    expect(
      await db.one('select name from users where id = ${id}', { id: 'b' }, (r) => r.name)
    ).toBe('Bob')
    expect(
      await db.manyOrNone('select id from users where id in ($1:list) order by id', [['a', 'b']])
    ).toEqual([{ id: 'a' }, { id: 'b' }])
    expect(await db.map('select id from users order by id', [], (r, i) => `${i}:${r.id}`)).toEqual([
      '0:a',
      '1:b',
    ])
    expect(await db.none('update users set balance = 0 where id = $1', ['zz'])).toBeNull()
  })

  it('throws QueryResultError like pg-promise', async () => {
    await expect(db.one('select id from users where id = $1', ['zz'])).rejects.toBeInstanceOf(
      QueryResultError
    )
    await expect(db.one('select id from users')).rejects.toThrow('Multiple rows were not expected.')
    await expect(db.oneOrNone('select id from users')).rejects.toThrow('Multiple rows')
    await expect(db.many('select id from users where 0')).rejects.toThrow('No data returned')
    await expect(db.none('select id from users')).rejects.toThrow('No return data was expected.')
    await expect(db.manyOrNone('select 1; select 2')).rejects.toThrow('use multi')
  })

  it('reports rows changed by a write', async () => {
    expect((await db.result('update users set balance = balance + 1')).rowCount).toBe(2)
    expect((await db.result('select id from users where id = $1', ['a'])).rowCount).toBe(1)
  })

  it('maps constraint errors to Postgres codes', async () => {
    const err = await db.none(`insert into users (id, name) values ('a', 'Dup')`).catch((e) => e)
    expect(err).toBeInstanceOf(DbError)
    expect(err.code).toBe('23505')
    const nul = await db.none(`insert into users (id, name) values ('c', null)`).catch((e) => e)
    expect(nul.code).toBe('23502')
  })

  it('runs multi as one atomic batch', async () => {
    const [ids, , names] = await db.multi(
      `select id from users order by id; update users set balance = 1 where id = 'a'; select name from users where id = $1`,
      ['b']
    )
    expect(ids).toEqual([{ id: 'a' }, { id: 'b' }])
    expect(names).toEqual([{ name: 'Bob' }])
    await expect(
      db.multi(
        `update users set balance = 999 where id = 'b'; insert into users (id, name) values ('a', 'Dup')`
      )
    ).rejects.toMatchObject({ code: '23505' })
    expect(balanceOf('b')).toBe(50)
  })

  describe('strict transactions', () => {
    it('reads immediately, stages writes, commits them in one batch', async () => {
      const callsBefore = calls.length
      const moved = await db.tx(async (tx) => {
        const from = await tx.one('select balance from users where id = $1', ['a'])
        await tx.none('update users set balance = balance - $1 where id = $2', [30, 'a'])
        await tx.none('update users set balance = balance + $1 where id = $2', [30, 'b'])
        expect(balanceOf('a')).toBe(100)
        return from.balance
      })
      expect(moved).toBe(100)
      expect([balanceOf('a'), balanceOf('b')]).toEqual([70, 80])
      expect(calls.slice(callsBefore).map((c) => c.length)).toEqual([1, 2])
    })

    it('commits nothing when the callback throws', async () => {
      await expect(
        db.tx(async (tx) => {
          await tx.none(`update users set balance = 0 where id = 'a'`)
          throw new Error('boom')
        })
      ).rejects.toThrow('boom')
      expect(balanceOf('a')).toBe(100)
    })

    it('refuses a read after a staged write, committing nothing', async () => {
      await expect(
        db.tx(async (tx) => {
          await tx.none(`update users set balance = 0 where id = 'a'`)
          await tx.one(`select balance from users where id = 'a'`)
        })
      ).rejects.toThrow('runs after a staged write')
      expect(balanceOf('a')).toBe(100)
    })

    it('refuses a write whose result is needed', async () => {
      await expect(
        db.tx(async (tx) => tx.one(`update users set balance = 0 where id = 'a' returning *`))
      ).rejects.toThrow("can't be staged")
      expect(balanceOf('a')).toBe(100)
    })

    it('rolls back every staged write when one fails', async () => {
      await expect(
        db.tx({ mode: 'strict' }, async (tx) => {
          await tx.none(`update users set balance = 0 where id = 'a'`)
          await tx.none(`insert into users (id, name) values ('b', 'Dup')`)
        })
      ).rejects.toMatchObject({ code: '23505' })
      expect(balanceOf('a')).toBe(100)
    })

    it('aborts the batch when an assertion finds a violation', async () => {
      const spend = (amount: number) =>
        db.tx(async (tx) => {
          await tx.none('update users set balance = balance - $1 where id = $2', [amount, 'b'])
          tx.assert('select 1 from users where id = $1 and balance < 0', ['b'])
        })
      await expect(spend(60)).rejects.toMatchObject({ code: '23514' })
      expect(balanceOf('b')).toBe(50)
      await spend(50)
      expect(balanceOf('b')).toBe(0)
    })

    it('gives a staged write’s returning rows once committed, from the one batch', async () => {
      calls.length = 0
      let atCommit: unknown[] = []
      const written = await db.tx(async (tx) => {
        await tx.none(`insert into users (id, name) values ('r1', 'Rae')`)
        const staged = tx.stageReturning<{ name: string }>(
          `update users set name = name || $1 where id = 'r1' returning name`,
          ['!']
        )
        expect(staged.rows).toEqual([])
        tx.afterCommit(() => (atCommit = staged.rows))
        return staged
      })
      expect(written.rows).toEqual([{ name: 'Rae!' }])
      expect(atCommit).toEqual(written.rows)
      expect(calls).toHaveLength(1)
    })

    it('joins nested transactions to the outer batch', async () => {
      await db.tx(async (tx) => {
        await tx.none(`update users set balance = 1 where id = 'a'`)
        await tx.tx(async (inner) => inner.none(`update users set balance = 2 where id = 'b'`))
        expect(balanceOf('a')).toBe(100)
      })
      expect([balanceOf('a'), balanceOf('b')]).toEqual([1, 2])
    })
  })

  it('flushOnResult flushes staged writes before a dependent statement', async () => {
    const flushed: string[] = []
    const fake = fakeD1(sqlite)
    const lenient = new Db(fake.d1, {
      txMode: 'flushOnResult',
      onFlush: (s) => flushed.push(s),
    })
    const balance = await lenient.tx(async (tx) => {
      await tx.none(`update users set balance = 7 where id = 'a'`)
      return (await tx.one(`select balance from users where id = 'a'`)).balance
    })
    expect(balance).toBe(7)
    expect(flushed).toHaveLength(1)
  })
})

describe('statements', () => {
  it('splits on top-level semicolons only', () => {
    expect(
      splitStatements(`select ';' as a; -- c; d
        select "x;y" from [t;]; /* ; */ ;; select 'it''s;'`)
    ).toEqual([`select ';' as a`, `-- c; d\n        select "x;y" from [t;]`, `select 'it''s;'`])
  })

  it.each([
    ['insert into t values (1)', true],
    ['with x as (select 1) update t set a = 1', true],
    ['  -- delete\n select deleted, last_updated_time from t', false],
    [`select 'drop table x' as "update"`, false],
    ['delete from t', true],
    ['replace into t values (1)', true],
  ])('isWrite(%p) = %p', (sql, expected) => {
    expect(isWrite(sql)).toBe(expected)
  })

  it('rejects unterminated quotes and comments', () => {
    expect(() => splitStatements(`select 'oops`)).toThrow('Unterminated')
    expect(() => splitStatements(`select 1 /* oops`)).toThrow('Unterminated')
  })
})
