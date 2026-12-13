import { describe, it, expect } from 'vitest'
import pgPromise from 'pg-promise'

import { as, format, rawSql } from './format'

const pgp = pgPromise()

type SqliteDb = { prepare: (sql: string) => { get: () => unknown } }
// Looked up rather than imported, so a Node without node:sqlite skips these.
// Node 22.5+ has it; on older runtimes the round-trip tests are skipped.
const sqlite: SqliteDb | undefined = (() => {
  const mod = (
    process as unknown as {
      getBuiltinModule?: (
        id: string
      ) => { DatabaseSync: new (path: string) => SqliteDb } | undefined
    }
  ).getBuiltinModule?.('node:sqlite')
  return mod && new mod.DatabaseSync(':memory:')
})()
const itSqlite = sqlite ? it : it.skip
const selectOne = (expr: string) =>
  (sqlite as SqliteDb).prepare(`select ${expr} as v`).get() as { v: unknown }

const HOSTILE = [
  `x' returning *; select 1; --`,
  `x'); drop table users; --`,
  `'`,
  `''`,
  `\\'`,
  `back\\slash`,
  `"quoted"`,
  `$1`,
  `$1:raw`,
  '${a}',
  `/* c */`,
  `-- c`,
  `emoji 🎉 and ünïcödé`,
  `line\nbreak\r\ttab`,
]

describe('format matches pg-promise where the dialects agree', () => {
  const cases: [string, unknown][] = [
    ['select 1', undefined],
    ['$1', [undefined]],
    ['$1', [null]],
    ['$1', 'x'],
    ['$1', null],
    ['$1 $2 $1', ['a', 2]],
    ['$10', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['$1', [0]],
    ['$1', [1.5e21]],
    ['$1', [true]],
    ['$1', [false]],
    ['$1', [{ a: "it's" }]],
    ['$1', [() => 3]],
    ['$1:json', [{ a: "it's" }]],
    ['$1:json', [undefined]],
    ['$1:json', [[1, 'b']]],
    ['$1:csv', [[1, 'x', null, true]]],
    ['$1:list', [[]]],
    ['$1:list', ['x']],
    ['$1:list', [{ a: 1, b: 'x' }]],
    ['$1:name', ['*']],
    ['$1~', ['weird"name']],
    ['$1:name', [['a', 'b']]],
    ['$1:name', [{ x: 1, y: 2 }]],
    ['$1:alias', ['Foo.bar']],
    ['$1:alias', ['foo.bar']],
    ['$1#', ["it's"]],
    ['$1:value', [5]],
    ['$1^', ['now()']],
    ['$1:raw', [5]],
    ['$1::text', ['a']],
    ['$1 $1:raw', ['a']],
    ['${a} $(a) $<a> $[a] $/a/', { a: 1 }],
    ['${ a }', { a: 1 }],
    ['${a:csv}', { a: [1, 'x'] }],
    ['$<a.b>', { a: { b: 2 } }],
    ['${a}', { a: undefined }],
    ['${this}', { a: 1 }],
    ['$1', { a: 1 }],
    ...HOSTILE.map((s): [string, unknown] => ['$1', [s]]),
    ...HOSTILE.map((s): [string, unknown] => ['${s}', { s }]),
    ...HOSTILE.map((s): [string, unknown] => ['$1:json', [{ s }]]),
    ...HOSTILE.map((s): [string, unknown] => ['$1:name', [s]]),
  ]
  it.each(cases)('%s with %p', (query, values) => {
    expect(format(query, values)).toBe(pgp.as.format(query, values))
  })

  it.each([
    ['$2', [1]],
    ['$1', []],
    ['${a}', {}],
    ['$<a.b>', { a: {} }],
    ['$1^', [null]],
    ['$1#', [undefined]],
  ])('throws like pg-promise for %s with %p', (query, values) => {
    expect(() => pgp.as.format(query, values)).toThrow()
    expect(() => format(query, values)).toThrow()
  })
})

describe('SQLite-specific encodings', () => {
  it.each([
    ['$1', [[1, 'a']], `'[1,"a"]'`],
    ['$1:csv', [[1, [2, 3]]], `1,'[2,3]'`],
    ['$1', [new Date(1700000000123)], '1700000000123'],
    ['$1', [-5], '(-5)'],
    ['x-$1', [-5], 'x-(-5)'],
    ['$1', [-0], '(0)'],
    ['$1', [BigInt(-12)], '(-12)'],
    ['$1', [NaN], 'null'],
    ['$1', [Infinity], '9e999'],
    ['$1', [-Infinity], '(-9e999)'],
    ['$1', [Buffer.from('ab')], `X'6162'`],
    ['$1#', [-5], '-5'],
    ['$1', [rawSql('unixepoch()')], 'unixepoch()'],
    ['${f}', { f: rawSql('a || b') }, 'a || b'],
  ])('%s with %p → %s', (query, values, expected) => {
    expect(format(query, values)).toBe(expected)
  })

  it('refuses NUL and invalid dates', () => {
    expect(() => format('$1', ['a\0b'])).toThrow(/NUL/)
    expect(() => format('$1', [new Date(NaN)])).toThrow(/Invalid Date/)
  })

  it('formats in a single pass, never re-reading substituted values', () => {
    expect(format('$1 $2', ['$2', 'x'])).toBe(`'$2' 'x'`)
    expect(format('${a} ${b}', { a: '${b}', b: 'x' })).toBe(`'\${b}' 'x'`)
  })

  // sql-builder inlines values into fragments, and the rendered query is then
  // formatted again with [], null or {} (renderSql's callers).
  describe('formatting SQL that already holds values', () => {
    const TEXTS = [
      '$1',
      '$100',
      '$2:raw',
      '${toString}',
      '$(constructor)',
      '$<a>',
      '$/a/',
      '$[a]',
      '${valueOf}',
    ]
    const inlined = (text: string) =>
      `select * from t where name = ${as.text(text)}`

    it.each(TEXTS)('leaves %s in a literal alone', (text) => {
      const sql = inlined(text)
      expect(format(sql, [])).toBe(sql)
      expect(format(sql, [null])).toBe(sql)
      expect(format(sql, [5, 6])).toBe(sql)
      expect(format(sql, {})).toBe(sql)
      expect(format(sql, { a: 1 })).toBe(sql)
    })

    it('leaves placeholders in quoted identifiers and comments alone', () => {
      const sql = `select "$1", [$2], \`\${a}\` -- $3 \${a}\n/* $1 \${a} */ from t`
      expect(format(sql, [])).toBe(sql)
      expect(format(sql, {})).toBe(sql)
    })

    it('still fills placeholders around literals', () => {
      expect(format(`'$1' || $1 || 'it''s $2'`, ['x'])).toBe(
        `'$1' || 'x' || 'it''s $2'`
      )
      expect(format(`json_set(data, '$.a', $(a))`, { a: 1 })).toBe(
        `json_set(data, '$.a', 1)`
      )
      expect(format('$[a] $/a/', { a: 2 })).toBe('2 2')
    })

    itSqlite('round-trips a hostile value formatted twice', () => {
      for (const text of [...TEXTS, ...HOSTILE]) {
        const sql = format(format('select $1 as v', [text]), {})
        expect(sqlite?.prepare(sql).get()).toEqual({ v: text })
      }
    })

    it('formats a long literal quickly', () => {
      const long = "it's ".repeat(200_000)
      const started = Date.now()
      expect(format(format('$1', [long]), [])).toBe(as.text(long))
      expect(Date.now() - started).toBeLessThan(1000)
    })
  })

  it('reads named values from own properties only', () => {
    expect(() => format('${toString}', {})).toThrow(/doesn't exist/)
    expect(() => format('$(constructor)', { a: 1 })).toThrow(/doesn't exist/)
    expect(() => format('${a.hasOwnProperty}', { a: {} })).toThrow(
      /doesn't exist/
    )
    expect(format('${toString}', { toString: 'x' })).toBe(`'x'`)
  })

  it('exposes pg-promise-style as helpers', () => {
    expect(as.text("it's")).toBe(`'it''s'`)
    expect(as.text(null)).toBe('null')
    expect(as.name('a"b')).toBe('"a""b"')
    expect(as.csv(['a', 1])).toBe(`'a',1`)
    expect(as.value([1])).toBe(`'[1]'`)
  })
})

describe('literals round-trip through SQLite', () => {
  itSqlite.each(HOSTILE)('string %p', (s) => {
    expect(selectOne(format('$1', [s])).v).toBe(s)
    expect(selectOne(format("json_extract($1, '$.s')", [{ s }])).v).toBe(s)
  })

  itSqlite.each([0, 1, -1, 1.5, -2.25, 2 ** 53 - 1, -(2 ** 53 - 1), 1e-7])(
    'number %p',
    (n) => {
      expect(selectOne(format('$1', [n])).v).toBe(n)
      expect(selectOne(format('0-$1', [n])).v).toBe(0 - n)
    }
  )

  itSqlite('booleans, null, infinities and blobs', () => {
    expect(selectOne(format('$1', [true])).v).toBe(1)
    expect(selectOne(format('$1', [false])).v).toBe(0)
    expect(selectOne(format('$1', [null])).v).toBe(null)
    expect(selectOne(format('$1', [Infinity])).v).toBe(Infinity)
    expect(selectOne(format('$1', [-Infinity])).v).toBe(-Infinity)
    expect(
      Buffer.from(selectOne(format('$1', [Buffer.from('ab')])).v as Uint8Array)
    ).toEqual(Buffer.from('ab'))
  })

  itSqlite('arrays are readable with json_each and in-lists', () => {
    const ids = ["a'1", 'b"2', 'c']
    expect(
      selectOne(
        format("(select group_concat(value, '|') from json_each($1))", [ids])
      ).v
    ).toBe(ids.join('|'))
    expect(selectOne(format("'c' in ($1:list)", [ids])).v).toBe(1)
    expect(selectOne(format("'z' in ($1:list)", [[]])).v).toBe(0)
  })

  itSqlite.each(HOSTILE)('identifier %p', (s) => {
    expect(selectOne(format('1 as $1:name, 2', [s])).v).toBe(2)
  })
})
