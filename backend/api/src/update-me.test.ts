import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { User } from 'common/user'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, type TestDatabase } from 'shared/test/d1'
import { seedUser } from 'shared/test/market-fixtures'
import { broadcastUpdatedUser } from 'shared/websockets/helpers'
import type { AuthedUser } from './helpers/endpoint'
import { updateMe } from './update-me'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/websockets/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/websockets/helpers')>()),
  broadcastUpdatedUser: vi.fn(),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('saving a birthday', () => {
  let t: TestDatabase
  beforeEach(() => {
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    vi.mocked(broadcastUpdatedUser).mockClear()
    seedUser(t, 'ann', 100, { birthday: '03-05', birthdayRevision: 1 })
  })

  const save = (props: Parameters<typeof updateMe>[0]) =>
    t.run(() => updateMe(props, { uid: 'ann' } as AuthedUser, {} as never)) as Promise<User>
  const stored = () => {
    const [{ data }] = t.query<{ data: string }>(`select data from users where id = 'ann'`)
    return JSON.parse(data) as User
  }

  it('answers and broadcasts from the write itself, though D1 fails right after it', async () => {
    const tx = t.db.tx.bind(t.db)
    vi.spyOn(t.db, 'tx').mockImplementation(async (...args: Parameters<typeof tx>) => {
      const result = await tx(...args)
      vi.spyOn(t.db as any, 'run').mockRejectedValue(new Error('D1 is down'))
      return result
    })
    const saved = { birthday: '04-05', birthdayRevision: 2 }
    expect(await save({ birthday: '04-05' })).toMatchObject(saved)
    expect(stored()).toMatchObject(saved)
    expect(vi.mocked(broadcastUpdatedUser).mock.calls).toEqual([[{ id: 'ann', ...saved }]])
  })

  it('saves and announces nothing when another field of the request is refused', async () => {
    seedUser(t, 'bob')
    await expect(save({ birthday: '04-05', username: 'bob' })).rejects.toThrow('already taken')
    expect(stored()).toMatchObject({ birthday: '03-05', birthdayRevision: 1 })
    expect(broadcastUpdatedUser).not.toHaveBeenCalled()
  })
})
