import { describe, it, expect, beforeEach, vi } from 'vitest'

import { creategroup } from 'api/create-group'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { getUser } from 'shared/utils'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  getUser: vi.fn(),
  log: Object.assign(vi.fn(), { error: vi.fn(), warn: vi.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('creategroup', () => {
  let t: TestDatabase

  beforeEach(() => {
    t = testDatabase()
    vi.mocked(getUser).mockResolvedValue({
      id: 'alice',
      username: 'alice',
    } as never)
  })

  it('takes another slug when a Topic created at once took its own', async () => {
    t.insert('groups', { id: 'g0', slug: 'cats', name: 'Cats!' })
    // The slug check ran before the other Topic was written.
    const db = Object.create(t.db)
    db.oneOrNone = (sql: string, values?: unknown) =>
      sql.includes('where slug =') ? null : t.db.oneOrNone(sql, values)
    vi.mocked(createSupabaseDirectClient).mockReturnValue(db)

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
