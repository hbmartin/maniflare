import type { KVNamespace } from '@cloudflare/workers-types'

import { deactivateUser, reactivateUser } from './deactivation'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('Deactivation cleanup', () => {
  it('allows reactivation after retrying incomplete cleanup and touches only old credentials', async () => {
    const t = testDatabase()
    const created = Date.now() - 5000
    t.insert('users', {
      id: 'member',
      name: 'Member',
      username: 'member',
      data: {},
    })
    t.insert('auth_user', {
      id: 'member',
      name: 'Member',
      email: 'member@example.test',
      created_at: created,
      updated_at: created,
    })
    t.insert('auth_session', {
      id: 'session',
      token: 'old-token',
      user_id: 'member',
      expires_at: created + 30_000,
      created_at: created,
      updated_at: created,
    })
    const remove = jest
      .fn()
      .mockRejectedValueOnce(new Error('KV unavailable'))
      .mockResolvedValue(undefined)
    const kv = { delete: remove } as unknown as KVNamespace

    await expect(
      t.run(() => deactivateUser(t.db, kv, 'member'))
    ).rejects.toMatchObject({ code: 503 })
    expect(t.query('select id from auth_session')).toEqual([])
    await expect(reactivateUser(t.db, 'member')).rejects.toMatchObject({
      code: 409,
    })
    await t.run(() => deactivateUser(t.db, kv, 'member'))
    await reactivateUser(t.db, 'member')

    const revokedBefore = t.query<{ auth_revoked_before: number }>(
      'select auth_revoked_before from users'
    )[0].auth_revoked_before
    t.insert('auth_session', {
      id: 'fresh',
      token: 'new-token',
      user_id: 'member',
      expires_at: revokedBefore + 30_000,
      created_at: revokedBefore + 1,
      updated_at: revokedBefore + 1,
    })
    expect(remove.mock.calls).toEqual([['old-token'], ['old-token']])
    expect(t.query('select token from auth_session')).toEqual([
      { token: 'new-token' },
    ])
  })
})
