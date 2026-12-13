import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('shared/websockets/helpers', () => ({
  broadcastUpdatedPrivateUser: vi.fn(),
}))
vi.mock('api/follow-user', () => ({ followUserInternal: vi.fn() }))
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  getUser: vi.fn(),
}))
vi.mock('shared/supabase/init', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared/supabase/init')>()
  return { ...actual, createSupabaseDirectClient: vi.fn() }
})

import { API } from 'common/api/schema'
import { as } from 'shared/db/format'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { getUser } from 'shared/utils'
import { FieldVal, updateDataQuery } from './utils'
import { blockUser, unblockUser } from 'api/block-user'
import { unblockMarket } from 'api/block-market'
import { unblockGroup } from 'api/block-group'
import { updateNotifSettings } from 'api/update-notif-settings'

const describeSqlite = sqliteAvailable ? describe : describe.skip

// Strips quoted literals ('...' with '' escapes) and quoted identifiers, so
// whatever is left is the statement structure SQLite will parse.
const structureOf = (sql: string) =>
  sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, '""')

const expectSingleStatement = (sql: string) => {
  const structure = structureOf(sql)
  expect(structure).not.toMatch(/;/)
  expect(structure).not.toMatch(/--/)
  expect(structure).not.toMatch(/\/\*/)
}

const HOSTILE = [
  `x' returning *; select 1; --`,
  `x'); select 1; --`,
  `x')) where false; select 1; --`,
  `$1`,
  `$1:raw`,
  `\${a}`,
  `a,b}`,
  `"quoted"`,
  `back\\slash`,
  `$.a`,
]

describe('updateDataQuery', () => {
  it.each(HOSTILE)('keeps a hostile id inside a literal: %s', (id) => {
    const sql = updateDataQuery('private_users', 'id', {
      id,
      blockedByUserIds: FieldVal.arrayConcat('u1'),
    })
    expectSingleStatement(sql)
    expect(sql).toContain(`where "id" = ${as.text(id)} returning *`)
  })

  it('does not re-format values already inside FieldVal fragments', () => {
    // basic data with a quote plus a fragment value that looks like a
    // placeholder: the placeholder must stay literal text.
    const sql = updateDataQuery('private_users', 'id', {
      id: 'u1',
      email: "o'brien@example.com",
      blockedContractIds: FieldVal.arrayConcat('$3:raw', '$1'),
    } as any)
    expectSingleStatement(sql)
    expect(sql).toContain(`'["$3:raw","$1"]'`)
    expect(sql).toContain(`json('"o''brien@example.com"')`)
  })

  it('quotes identifiers', () => {
    const sql = updateDataQuery('contracts', 'id', { id: 'c1', question: 'q' })
    expect(sql).toMatch(/^update "contracts" set data = /)
    expect(sql).toContain(`where "id" = 'c1' returning *`)
    const odd = updateDataQuery(
      'contracts' as any,
      'a"b' as any,
      {
        'a"b': 'c1',
      } as any
    )
    expect(odd).toContain(`where "a""b" = 'c1' returning *`)
    expectSingleStatement(odd)
  })
})

describe('FieldVal', () => {
  it.each(HOSTILE)('arrayRemove keeps values as literals: %s', (v) => {
    const sql = updateDataQuery('private_users', 'id', {
      id: 'u1',
      blockedContractIds: FieldVal.arrayRemove(v),
    })
    expectSingleStatement(sql)
    expect(sql).toContain(`not in (${as.text(v)})`)
  })

  // A JSON path can't escape a double quote inside a key, so such keys are
  // refused rather than written.
  it.each(HOSTILE)('keeps a hostile field name inside a path: %s', (field) => {
    const write = () =>
      updateDataQuery('private_users', 'id', {
        id: 'u1',
        [field]: FieldVal.increment(1),
      } as any)
    if (field.includes('"')) expect(write).toThrow('Unsupported JSON key')
    else expectSingleStatement(write())
  })

  it.each([NaN, Infinity, -Infinity, '1; select 1' as any])(
    'increment rejects %s',
    (n) => {
      expect(() => FieldVal.increment(n)).toThrow()
      expect(() => FieldVal.incrementFromZero(n)).toThrow()
    }
  )
})

describe('route id validation', () => {
  const routes = [
    ['user/by-id/:id/block', 'id'],
    ['user/by-id/:id/unblock', 'id'],
    ['market/:contractId/block', 'contractId'],
    ['market/:contractId/unblock', 'contractId'],
  ] as const

  it.each(routes)('%s accepts real ids', (route, field) => {
    const props = API[route].props
    expect(
      props.safeParse({ [field]: 'TmnWR9E6lAYtlJa9lvXdwP47rPR2' }).success
    ).toBe(true)
    expect(props.safeParse({ [field]: 'aB3_x-9Qz' }).success).toBe(true)
  })

  it.each(routes)('%s rejects non-id strings', (route, field) => {
    const props = API[route].props
    for (const v of ['', `x'`, 'a b', 'a;b', 'a/b', '$1']) {
      expect(props.safeParse({ [field]: v }).success).toBe(false)
    }
  })
})

// The handlers below run against SQLite with the facade's formatting, as in
// production. The canary table is what a statement smuggled into a literal
// would drop.
describeSqlite('handlers against SQLite', () => {
  type Handler = (props: any, auth: { uid: string }) => Promise<unknown>
  let t: TestDatabase

  const dataOf = (id: string) => {
    const row = t.sqlite
      .prepare('select data from private_users where id = ?')
      .get(id) as { data: string }
    return JSON.parse(row.data)
  }
  const setData = (id: string, data: unknown) =>
    t.sqlite
      .prepare('update private_users set data = ? where id = ?')
      .all(JSON.stringify(data), id)

  beforeEach(() => {
    t = testDatabase()
    t.sqlite.exec('create table canary (x)')
    t.insert(
      'private_users',
      ['me', 'target', ...HOSTILE].map((id) => ({
        id,
        data: { id, blockedUserIds: [], blockedByUserIds: [] },
      }))
    )
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    vi.mocked(getUser).mockResolvedValue({ id: 'target' } as any)
  })

  afterEach(() => {
    expect(
      t.query(`select name from sqlite_master where name = 'canary'`)
    ).toHaveLength(1)
    t.calls.flat().forEach(expectSingleStatement)
  })

  it.each(HOSTILE)('block then unblock user %s', async (v) => {
    await (blockUser as Handler)({ id: v }, { uid: 'me' })
    expect(dataOf('me').blockedUserIds).toEqual([v])
    expect(dataOf(v).blockedByUserIds).toEqual(['me'])

    await (unblockUser as Handler)({ id: v }, { uid: 'me' })
    expect(dataOf('me').blockedUserIds).toEqual([])
    expect(dataOf(v).blockedByUserIds).toEqual([])
    expect(dataOf('target').blockedByUserIds).toEqual([])
  })

  it.each(HOSTILE)('unblock market and group %s', async (v) => {
    setData('me', {
      blockedContractIds: ['a', v, 'b,c'],
      blockedGroupSlugs: ['{x}', v],
    })
    await (unblockMarket as Handler)({ contractId: v }, { uid: 'me' })
    await (unblockGroup as Handler)({ slug: v }, { uid: 'me' })
    const data = dataOf('me')
    expect(data.blockedContractIds).toEqual(['a', 'b,c'])
    expect(data.blockedGroupSlugs).toEqual(['{x}'])
  })

  it('FieldVal operations keep their meaning', async () => {
    setData('me', { n: 10, gone: true, list: ['a', 'b', 'c'] })
    await t.db.one(
      updateDataQuery('private_users', 'id', {
        id: 'me',
        n: FieldVal.increment(-2.5),
        gone: FieldVal.delete(),
        list: FieldVal.arrayRemove('a', 'c'),
        added: FieldVal.arrayConcat('x', "y'z"),
        plain: "it's",
      } as any)
    )
    expect(dataOf('me')).toEqual({
      n: 7.5,
      list: ['b'],
      added: ['x', "y'z"],
      plain: "it's",
    })
  })

  it('blockUser 404s for a user that does not exist', async () => {
    vi.mocked(getUser).mockResolvedValue(null)
    await expect(
      (blockUser as Handler)({ id: 'nobody' }, { uid: 'me' })
    ).rejects.toMatchObject({ code: 404 })
    expect(t.calls).toEqual([])
  })

  it('update-notif-settings rejects unknown preference types', async () => {
    for (const type of HOSTILE.concat(['not_a_preference', '__proto__'])) {
      await expect(
        (updateNotifSettings as Handler)(
          { type, medium: 'email', enabled: true },
          { uid: 'me' }
        )
      ).rejects.toMatchObject({ code: 400 })
    }
    expect(t.calls).toEqual([])
  })

  it('update-notif-settings writes the preference', async () => {
    setData('me', { notificationPreferences: { tagged_user: ['email'] } })
    await (updateNotifSettings as Handler)(
      { type: 'tagged_user', medium: 'browser', enabled: true },
      { uid: 'me' }
    )
    expect(dataOf('me').notificationPreferences.tagged_user).toEqual([
      'email',
      'browser',
    ])
  })

  it('update-notif-settings writes a first preference', async () => {
    setData('me', {})
    await (updateNotifSettings as Handler)(
      { type: 'tagged_user', medium: 'browser', enabled: true },
      { uid: 'me' }
    )
    expect(dataOf('me').notificationPreferences.tagged_user).toContain(
      'browser'
    )
  })

  it('update-notif-settings keeps a toggle made between its read and write', async () => {
    setData('me', { notificationPreferences: { tagged_user: ['email'] } })
    const one = t.db.one.bind(t.db)
    let raced = false
    vi.spyOn(t.db, 'one').mockImplementation((async (...args: any[]) => {
      const row = await (one as any)(...args)
      if (!raced) {
        raced = true
        setData('me', {
          notificationPreferences: {
            tagged_user: ['email'],
            on_new_follow: [],
          },
        })
      }
      return row
    }) as any)
    await (updateNotifSettings as Handler)(
      { type: 'tagged_user', medium: 'browser', enabled: true },
      { uid: 'me' }
    )
    expect(dataOf('me').notificationPreferences).toEqual({
      tagged_user: ['email', 'browser'],
      on_new_follow: [],
    })
  })
})
