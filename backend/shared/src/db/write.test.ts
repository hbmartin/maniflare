import { describe, it, expect, beforeEach } from 'vitest'

import {
  FieldVal,
  MAX_STATEMENT_BYTES,
  bulkUpdateDataSql,
  bulkUpdateSql,
  insertSql,
  updateDataSql,
  updateSql,
  upsertSql,
} from './write'

type SqliteDb = {
  exec(sql: string): void
  prepare(sql: string): { all(): Record<string, any>[] }
}
// Looked up rather than imported, so a Node without node:sqlite skips these.
const sqliteModule = (
  process as unknown as {
    getBuiltinModule?: (
      id: string
    ) => { DatabaseSync: new (path: string) => SqliteDb } | undefined
  }
).getBuiltinModule?.('node:sqlite')
const describeSqlite = sqliteModule ? describe : describe.skip

const HOSTILE = `x' ); drop table t; -- "q" \\ 🎉`

describeSqlite('write statements on SQLite', () => {
  let db: SqliteDb
  const all = (sql: string) => db.prepare(sql).all()
  const run = (statements: string | string[]) =>
    ([] as string[]).concat(statements).flatMap((s) => all(s))
  const dataOf = (id: string) =>
    JSON.parse(all(`select data from t where id = '${id}'`)[0].data)

  beforeEach(() => {
    db = new (
      sqliteModule as { DatabaseSync: new (p: string) => SqliteDb }
    ).DatabaseSync(':memory:')
    db.exec(`create table t (id text primary key, name text, n real, data text not null default '{}');
             create table pairs (a text, b text, v real, primary key (a, b));`)
  })

  it('inserts rows, encoding objects as JSON and returning rows', () => {
    const rows = run(
      insertSql(
        't',
        [{ id: 'a', name: HOSTILE, n: -1.5, data: { x: [1, 'y'], ok: true } }],
        { returning: true }
      )
    )
    expect(rows).toEqual([
      { id: 'a', name: HOSTILE, n: -1.5, data: '{"x":[1,"y"],"ok":true}' },
    ])
  })

  it('chunks large inserts under the statement limit', () => {
    const rows = Array.from({ length: 3000 }, (_, i) => ({
      id: `id${i}`,
      name: 'n'.repeat(100),
    }))
    const statements = insertSql('t', rows)
    expect(statements.length).toBeGreaterThan(1)
    for (const s of statements)
      expect(Buffer.byteLength(s)).toBeLessThanOrEqual(MAX_STATEMENT_BYTES)
    run(statements)
    expect(all('select count(*) as c from t')[0].c).toBe(3000)
    expect(() =>
      insertSql('t', [{ id: 'big', name: 'x'.repeat(MAX_STATEMENT_BYTES) }])
    ).toThrow('exceeds')
  })

  it('upserts on a composite key', () => {
    run(insertSql('pairs', [{ a: '1', b: '2', v: 1 }]))
    run(
      upsertSql(
        'pairs',
        ['a', 'b'],
        [
          { a: '1', b: '2', v: 5 },
          { a: '1', b: '3', v: 7 },
        ]
      )
    )
    expect(all('select * from pairs order by b')).toEqual([
      { a: '1', b: '2', v: 5 },
      { a: '1', b: '3', v: 7 },
    ])
    run(
      upsertSql('pairs', ['a', 'b'], [{ a: '1', b: '2', v: 1 }], {
        updateExpressions: { v: 'pairs.v + excluded.v' },
      })
    )
    expect(all(`select v from pairs where b = '2'`)[0].v).toBe(6)
    run(upsertSql('pairs', ['a', 'b'], [{ a: '1', b: '2' }]))
    expect(all(`select v from pairs where b = '2'`)[0].v).toBe(6)
  })

  it('updates one row by id', () => {
    run(insertSql('t', [{ id: HOSTILE, name: 'old' }]))
    expect(
      run(updateSql('t', 'id', { id: HOSTILE, name: HOSTILE, n: 2 }))
    ).toEqual([{ id: HOSTILE, name: HOSTILE, n: 2, data: '{}' }])
  })

  it('bulk-updates rows whose values hold quotes', () => {
    run(insertSql('t', [{ id: 'a' }, { id: 'b' }, { id: 'c' }]))
    run(
      bulkUpdateSql(
        't',
        ['id'],
        [
          { id: 'a', name: HOSTILE, n: 1 },
          { id: 'b', name: 'B', n: null },
        ]
      )
    )
    expect(all('select id, name, n from t order by id')).toEqual([
      { id: 'a', name: HOSTILE, n: 1 },
      { id: 'b', name: 'B', n: null },
      { id: 'c', name: null, n: null },
    ])
  })

  describe('rows with different columns', () => {
    it('inserts each row with its own columns, in order', () => {
      const statements = insertSql('t', [
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' },
        { id: 'c', n: 3 },
        { name: 'D', id: 'd' },
      ])
      // Runs are consecutive: d has a's columns (in another order), but
      // follows c, so it starts a third statement.
      expect(statements).toHaveLength(3)
      run(statements)
      expect(all('select id, name, n, data from t order by rowid')).toEqual([
        { id: 'a', name: 'A', n: null, data: '{}' },
        { id: 'b', name: 'B', n: null, data: '{}' },
        { id: 'c', name: null, n: 3, data: '{}' },
        { id: 'd', name: 'D', n: null, data: '{}' },
      ])
    })

    it('keeps a default that only later rows set', () => {
      run(insertSql('t', [{ id: 'a' }, { id: 'b', data: { set: true } }]))
      expect(all('select id, data from t order by id')).toEqual([
        { id: 'a', data: '{}' },
        { id: 'b', data: '{"set":true}' },
      ])
    })

    it('upserts each run with its own update columns', () => {
      run(insertSql('pairs', [{ a: '1', b: '2', v: 1 }]))
      run(
        upsertSql(
          'pairs',
          ['a', 'b'],
          [
            { a: '1', b: '2' },
            { a: '1', b: '2', v: 9 },
          ]
        )
      )
      expect(all('select v from pairs')).toEqual([{ v: 9 }])
    })

    it('bulk-updates only the columns each row has', () => {
      run(
        insertSql('t', [
          { id: 'a', name: 'A', n: 1 },
          { id: 'b', name: 'B', n: 2 },
        ])
      )
      run(
        bulkUpdateSql(
          't',
          ['id'],
          [
            { id: 'a', n: 10 },
            { id: 'b', name: 'B2' },
          ]
        )
      )
      expect(all('select id, name, n from t order by id')).toEqual([
        { id: 'a', name: 'A', n: 10 },
        { id: 'b', name: 'B2', n: 2 },
      ])
      expect(() => bulkUpdateSql('t', ['id'], [{ name: 'no id' }])).toThrow(
        'missing id'
      )
    })
  })

  describe('data updates', () => {
    beforeEach(() => {
      run(
        insertSql('t', [
          {
            id: 'a',
            data: {
              nested: { keep: 1, drop: 2 },
              n: 10,
              flag: false,
              tags: ['x', 'y', 'x'],
              gone: 1,
            },
          },
        ])
      )
    })

    it('merges shallowly and keeps JSON types', () => {
      run(
        updateDataSql('t', 'id', {
          id: 'a',
          nested: { keep: 3 },
          flag: true,
          nil: null,
          s: HOSTILE,
          skip: undefined,
        })
      )
      expect(dataOf('a')).toEqual({
        nested: { keep: 3 },
        n: 10,
        flag: true,
        nil: null,
        s: HOSTILE,
        tags: ['x', 'y', 'x'],
        gone: 1,
      })
    })

    it('applies FieldVal operations', () => {
      run(
        updateDataSql('t', 'id', {
          id: 'a',
          n: FieldVal.increment(-2.5),
          fresh: FieldVal.incrementFromZero(3),
          tags: FieldVal.arrayRemove('x'),
          more: FieldVal.arrayConcat('p', HOSTILE),
          gone: FieldVal.delete(),
        })
      )
      expect(dataOf('a')).toEqual({
        nested: { keep: 1, drop: 2 },
        n: 7.5,
        flag: false,
        tags: ['y'],
        more: ['p', HOSTILE],
        fresh: 3,
      })
      run(
        updateDataSql('t', 'id', { id: 'a', more: FieldVal.arrayConcat('q') })
      )
      expect(dataOf('a').more).toEqual(['p', HOSTILE, 'q'])
      run(updateDataSql('t', 'id', { id: 'a', more: FieldVal.arrayRemove() }))
      expect(dataOf('a').more).toEqual(['p', HOSTILE, 'q'])
    })

    it('fails an increment of a missing or non-numeric field', () => {
      expect(() =>
        run(
          updateDataSql('t', 'id', { id: 'a', missing: FieldVal.increment(1) })
        )
      ).toThrow(/JSON/)
      expect(() =>
        run(updateDataSql('t', 'id', { id: 'a', tags: FieldVal.increment(1) }))
      ).toThrow(/JSON/)
      expect(() => FieldVal.increment(NaN)).toThrow('finite')
      expect(dataOf('a').n).toBe(10)
    })

    it('sets more keys than one json_set call can take', () => {
      const update = Object.fromEntries(
        Array.from({ length: 150 }, (_, i) => [`k${i}`, i])
      )
      run(updateDataSql('t', 'id', { id: 'a', ...update }))
      expect(dataOf('a')).toMatchObject(update)
    })

    it('bulk-merges per row, chunked', () => {
      const ids = Array.from({ length: 2000 }, (_, i) => `r${i}`)
      run(
        insertSql(
          't',
          ids.map((id) => ({ id, data: { keep: id, v: 0 } }))
        )
      )
      const statements = bulkUpdateDataSql(
        't',
        ids.map((id, i) => ({
          id,
          v: i,
          ok: true,
          s: `${HOSTILE}${'p'.repeat(50)}`,
        }))
      )
      expect(statements.length).toBeGreaterThan(1)
      for (const s of statements)
        expect(Buffer.byteLength(s)).toBeLessThanOrEqual(MAX_STATEMENT_BYTES)
      run(statements)
      expect(dataOf('r1999')).toEqual({
        keep: 'r1999',
        v: 1999,
        ok: true,
        s: `${HOSTILE}${'p'.repeat(50)}`,
      })
      expect(dataOf('a').n).toBe(10)
    })
  })
})
