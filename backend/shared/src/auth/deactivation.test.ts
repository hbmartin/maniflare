import type { KVNamespace } from '@cloudflare/workers-types'

import {
  deactivateUser,
  finishPendingDeactivations,
  reactivateUser,
} from './deactivation'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('Deactivation cleanup', () => {
  const created = Date.now() - 5000
  const setup = () => {
    const t = testDatabase()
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
    return t
  }
  const kvFailing = (times: number) => {
    const remove = jest.fn()
    for (let i = 0; i < times; i++)
      remove.mockRejectedValueOnce(new Error('KV unavailable'))
    remove.mockResolvedValue(undefined)
    return { remove, kv: { delete: remove } as unknown as KVNamespace }
  }

  it('deactivates even when cleanup fails, and finishes it before a reactivation', async () => {
    const t = setup()
    const { remove, kv } = kvFailing(2)

    // The Deactivation stands; only the KV copy is left to revoke.
    await t.run(() => deactivateUser(t.db, kv, 'member'))
    expect(t.query('select id from auth_session')).toEqual([])
    expect(t.query('select user_id from deactivation_cleanup')).toEqual([
      { user_id: 'member' },
    ])

    // Not reactivated while their old session could still work.
    await expect(reactivateUser(t.db, kv, 'member')).rejects.toMatchObject({
      code: 503,
    })
    expect(
      t.query<{ deactivated_time: number | null }>(
        'select deactivated_time from users'
      )[0].deactivated_time
    ).toEqual(expect.any(Number))

    await reactivateUser(t.db, kv, 'member')
    expect(t.query('select user_id from deactivation_cleanup')).toEqual([])
    expect(t.query('select deactivated_time from users')).toEqual([
      { deactivated_time: null },
    ])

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
    expect(remove.mock.calls).toEqual([
      ['old-token'],
      ['old-token'],
      ['old-token'],
    ])
    expect(t.query('select token from auth_session')).toEqual([
      { token: 'new-token' },
    ])
  })

  it('finishes a failed cleanup on the next try of the job', async () => {
    const t = setup()
    const { remove, kv } = kvFailing(2)
    await t.run(() => deactivateUser(t.db, kv, 'member'))

    // Still failing: kept for the next run.
    await t.run(() => finishPendingDeactivations(t.db, kv))
    expect(t.query('select user_id from deactivation_cleanup')).toEqual([
      { user_id: 'member' },
    ])

    await t.run(() => finishPendingDeactivations(t.db, kv))
    expect(t.query('select user_id from deactivation_cleanup')).toEqual([])
    expect(remove.mock.calls).toEqual([
      ['old-token'],
      ['old-token'],
      ['old-token'],
    ])
    await reactivateUser(t.db, kv, 'member')
    expect(remove).toHaveBeenCalledTimes(3)
  })
})
