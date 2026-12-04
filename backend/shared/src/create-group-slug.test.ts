import { creategroup } from 'api/create-group'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { getUser } from 'shared/utils'

jest.mock('shared/supabase/init', () => ({
  ...jest.requireActual('shared/supabase/init'),
  createSupabaseDirectClient: jest.fn(),
}))
jest.mock('shared/utils', () => ({
  ...jest.requireActual('shared/utils'),
  getUser: jest.fn(),
  log: Object.assign(jest.fn(), { error: jest.fn(), warn: jest.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('creategroup', () => {
  let t: TestDatabase

  beforeEach(() => {
    t = testDatabase()
    jest
      .mocked(getUser)
      .mockResolvedValue({ id: 'alice', username: 'alice' } as never)
  })

  it('takes another slug when a Topic created at once took its own', async () => {
    t.insert('groups', { id: 'g0', slug: 'cats', name: 'Cats!' })
    // The slug check ran before the other Topic was written.
    const db = Object.create(t.db)
    db.oneOrNone = (sql: string, values?: unknown) =>
      sql.includes('where slug =') ? null : t.db.oneOrNone(sql, values)
    jest.mocked(createSupabaseDirectClient).mockReturnValue(db)

    const { group } = (await t.run(() =>
      creategroup(
        { name: 'Cats', memberIds: [], privacyStatus: 'public' } as never,
        { uid: 'alice', creds: { kind: 'session' } } as never,
        {} as never
      )
    )) as { group: { slug: string } }
    expect(group.slug).toMatch(/^cats-\w+$/)
    expect(
      t.query(`select slug from groups order by created_time, slug`)
    ).toHaveLength(2)
  })
})
