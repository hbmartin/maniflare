import { describe, it, expect, vi } from 'vitest'

import { runJob } from 'shared/jobs/run-job'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'
import {
  deactivateUser,
  finishPendingDeactivations,
  reactivateUser,
} from './deactivation'

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('Deactivation cleanup', () => {
  const created = Date.now() - 5000
  const setup = () => {
    const t = testDatabase()
    t.insert('users', {
      id: 'member',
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
  const cleanupBindings = () => {
    const remove = vi.fn().mockResolvedValue(undefined)
    const disconnect = vi.fn().mockResolvedValue(undefined)
    const env = {
      KV: { delete: remove },
      REALTIME: {
        get: () => ({ disconnectUser: disconnect }),
        idFromName: vi.fn(),
      },
    } as unknown as Parameters<typeof deactivateUser>[1]
    return { remove, disconnect, env }
  }

  it('deactivates even when cleanup fails, and finishes it before a reactivation', async () => {
    const t = setup()
    const { remove, disconnect, env } = cleanupBindings()
    remove
      .mockRejectedValueOnce(new Error('KV unavailable'))
      .mockRejectedValueOnce(new Error('KV unavailable'))

    // The Deactivation stands; only the KV copy is left to revoke. The log
    // says why.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await t.run(() => deactivateUser(t.db, env, 'member'))
      expect(logged.mock.calls.flat().join('\n')).toContain(
        'Cleanup failed: KV deletion failed for 1 of 1 session(s): KV unavailable'
      )
    } finally {
      logged.mockRestore()
    }
    expect(disconnect).toHaveBeenCalledWith('member', expect.any(Number))
    expect(t.query('select id from auth_session')).toEqual([])
    expect(t.query('select user_id from deactivation_cleanup')).toEqual([
      { user_id: 'member' },
    ])

    // Not reactivated while their old session could still work.
    await expect(reactivateUser(t.db, env, 'member')).rejects.toMatchObject({
      code: 503,
    })
    expect(
      t.query<{ deactivated_time: number | null }>(
        'select deactivated_time from users'
      )[0].deactivated_time
    ).toEqual(expect.any(Number))

    await reactivateUser(t.db, env, 'member')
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

  it('retries a failed socket cleanup and records failures while finishing other users', async () => {
    const t = setup()
    const { remove, disconnect, env } = cleanupBindings()
    let failuresLeft = 2
    disconnect.mockImplementation(async (userId: string) => {
      if (userId === 'member' && failuresLeft > 0) {
        failuresLeft--
        throw new Error('Realtime unavailable')
      }
    })
    await t.run(() => deactivateUser(t.db, env, 'member'))
    expect(remove).toHaveBeenCalledWith('old-token')
    t.insert('deactivation_cleanup', {
      user_id: 'other',
      cutoff: created,
      session_tokens: [],
    })

    const runCleanupJob = () =>
      t.run(() =>
        runJob('finish-deactivations', () =>
          finishPendingDeactivations(t.db, env)
        )
      )
    const lastError = () => t.query('select last_error from scheduler_info')

    await expect(runCleanupJob()).rejects.toThrow(
      'still pending for 1 user(s); first: Cleanup failed: Realtime: Realtime unavailable'
    )
    expect(t.query('select user_id from deactivation_cleanup')).toEqual([
      { user_id: 'member' },
    ])
    expect(lastError()).toEqual([
      {
        last_error:
          'Deactivation cleanup still pending for 1 user(s); first: Cleanup failed: Realtime: Realtime unavailable',
      },
    ])

    await runCleanupJob()
    expect(t.query('select user_id from deactivation_cleanup')).toEqual([])
    expect(lastError()).toEqual([{ last_error: null }])
    expect(remove.mock.calls).toEqual([
      ['old-token'],
      ['old-token'],
      ['old-token'],
    ])
    await reactivateUser(t.db, env, 'member')
    expect(remove).toHaveBeenCalledTimes(3)
  })

  it('advances the generation even when the previous cutoff is ahead of the clock', async () => {
    const t = setup()
    const { disconnect, env } = cleanupBindings()
    const previous = Date.now() + 60_000
    await t.db.none('update users set auth_revoked_before = $1', [previous])

    await t.run(() => deactivateUser(t.db, env, 'member'))

    expect(disconnect).toHaveBeenCalledWith('member', previous + 1)
    expect(t.query('select auth_revoked_before from users')).toEqual([
      { auth_revoked_before: previous + 1 },
    ])
  })
})
