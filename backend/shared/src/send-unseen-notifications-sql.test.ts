import { instanceDateString } from 'common/instance-timezone'
import { DAY_MS, HOUR_MS } from 'common/util/time'
import {
  queueMovementDigests,
  deliverMovementDigest,
} from 'shared/email/movement-digests'
import type { EmailJob } from 'shared/email/send'
import type { Env } from 'shared/runtime/env'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { sendUnseenMarketMovementNotifications } from './send-unseen-notifications'

jest.mock('shared/supabase/init', () => ({
  ...jest.requireActual('shared/supabase/init'),
  createSupabaseDirectClient: jest.fn(),
}))
jest.mock('shared/email/movement-digests', () => ({
  ...jest.requireActual('shared/email/movement-digests'),
  queueMovementDigests: jest.fn(),
}))
jest.mock('shared/utils', () => ({
  ...jest.requireActual('shared/utils'),
  log: Object.assign(jest.fn(), { error: jest.fn(), warn: jest.fn() }),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

// The daily email of market movements a User didn't see in the browser:
// the latest unseen one per market, most important markets first.
describeSqlite('unseen market movement SQL', () => {
  let t: TestDatabase
  const NOW = Date.now()

  const market = (id: string, importance: number, extra = {}) =>
    t.insert('contracts', {
      id,
      importance_score: importance,
      data: { id, slug: id, question: `Q ${id}`, creatorId: 'c', ...extra },
    })
  const movement = (
    id: string,
    contractId: string,
    ago: number,
    isSeen: boolean,
    valEnd: number
  ) => {
    t.insert('contract_movement_notifications', {
      contract_id: contractId,
      user_id: 'fan',
      prev_val: 0.2,
      new_val: valEnd,
      destination: 'browser',
      notification_id: id,
      created_time: NOW - ago,
    })
    t.insert('user_notifications', {
      user_id: 'fan',
      notification_id: id,
      data: {
        id,
        userId: 'fan',
        reason: 'market_movements',
        isSeen,
        sourceContractTitle: `Q ${contractId}`,
        sourceContractSlug: contractId,
        sourceContractCreatorUsername: 'c',
        data: { val_start: 0.2, val_end: valEnd },
      },
    })
  }

  beforeEach(() => {
    t = testDatabase()
    jest.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    jest.mocked(queueMovementDigests).mockClear()
  })

  it('emails the latest unseen movement on each market', async () => {
    t.insert('users', {
      id: 'fan',
      name: 'Fan Person',
      username: 'fan',
      data: {},
    })
    t.insert('private_users', {
      id: 'fan',
      data: {
        id: 'fan',
        email: 'fan@example.test',
        notificationPreferences: {
          market_movements: ['email', 'browser'],
          opt_out_all: [],
        },
      },
    })
    market('low', 1)
    market('high', 5)
    market('done', 9, { resolution: 'YES' })
    movement('n1', 'high', 3 * HOUR_MS, false, 0.5)
    movement('n2', 'high', HOUR_MS, false, 0.6)
    movement('n3', 'low', HOUR_MS, false, 0.7)
    movement('n4', 'done', HOUR_MS, false, 0.9)
    // Seen in the browser, or too old: not emailed.
    market('seen', 7)
    movement('n5', 'seen', HOUR_MS, true, 0.8)
    market('old', 8)
    movement('n6', 'old', 30 * HOUR_MS, false, 0.8)

    await t.run(() => sendUnseenMarketMovementNotifications())

    expect(queueMovementDigests).toHaveBeenCalledTimes(1)
    const [[ids]] = jest.mocked(queueMovementDigests).mock.calls
    expect(ids).toHaveLength(1)
    const [{ email_job }] = t.query<{ email_job: string }>(
      'select email_job from movement_digests'
    )
    const { to, data } = JSON.parse(email_job) as EmailJob
    expect(to).toBe('fan@example.test')
    await expect(
      t.run(() =>
        deliverMovementDigest(
          { EMAIL_FROM: 'site@example.test' } as Env,
          ids[0]
        )
      )
    ).resolves.toBe(60)
    expect(t.query('select state, email_job from movement_digests')).toEqual([
      { state: 'pending', email_job },
    ])
    await t.run(() =>
      deliverMovementDigest({ EMAIL_DELIVERY: 'log' } as Env, ids[0])
    )
    expect(data).toMatchObject({
      name: 'Fan',
      question1Title: 'Q high',
      question1Prob: '60%',
      question2Title: 'Q low',
    })
    expect((data as Record<string, string>).question3Title).toBe('')

    // Run again (a retried step, or tomorrow's run within the day), it
    // doesn't email them again.
    jest.mocked(queueMovementDigests).mockClear()
    await t.run(() => sendUnseenMarketMovementNotifications())
    expect(queueMovementDigests).not.toHaveBeenCalled()
    expect(
      t.query(
        `select notification_id from contract_movement_notifications
         where destination = 'email' order by notification_id`
      )
    ).toEqual([{ notification_id: 'n2' }, { notification_id: 'n3' }])
  })

  it("doesn't record emails that weren't queued", async () => {
    t.insert('users', { id: 'fan', name: 'Fan', username: 'fan', data: {} })
    t.insert('private_users', {
      id: 'fan',
      data: {
        id: 'fan',
        email: 'fan@example.test',
        notificationPreferences: {
          market_movements: ['email', 'browser'],
          opt_out_all: [],
        },
      },
    })
    for (let i = 0; i < 7; i++) {
      market(`m${i}`, i)
      movement(`n${i}`, `m${i}`, HOUR_MS, false, 0.6)
    }
    jest
      .mocked(queueMovementDigests)
      .mockRejectedValueOnce(new Error('queue unavailable'))

    await expect(
      t.run(() => sendUnseenMarketMovementNotifications())
    ).rejects.toThrow('queue unavailable')
    // Retries reuse the six selected movements, even if the queue accepted the
    // first attempt before its response was lost.
    await t.run(() => sendUnseenMarketMovementNotifications())
    const [[first], [second]] = jest.mocked(queueMovementDigests).mock.calls
    expect(second).toEqual(first)
    const send = jest.fn().mockRejectedValue(new Error('response lost'))
    const env = {
      EMAIL_FROM: 'site@example.test',
      EMAIL: { send },
    } as unknown as Env
    await t.run(async () => {
      await deliverMovementDigest(env, first[0])
      await deliverMovementDigest(env, first[0])
      await sendUnseenMarketMovementNotifications()
    })
    expect(send).toHaveBeenCalledTimes(1)
    expect(queueMovementDigests).toHaveBeenCalledTimes(2)
    expect(
      t.query(
        'select state, json_array_length(movement_ids) as movements from movement_digests'
      )
    ).toEqual([{ state: 'uncertain', movements: 6 }])
  })

  it('sends again the digests of the last few days still pending, and gives up older ones', async () => {
    const now = Date.parse('2026-07-15T20:00:00Z')
    const digest = (id: string, daysAgo: number) =>
      t.insert('movement_digests', {
        id,
        day: instanceDateString(new Date(now - daysAgo * DAY_MS)),
        user_id: `user-${id}`,
        email_job: {},
        movement_ids: [],
      })
    digest('two-days', 2)
    digest('five-days', 5)
    jest.mocked(queueMovementDigests).mockClear()

    await t.run(() => sendUnseenMarketMovementNotifications({ startedAt: now }))
    expect(jest.mocked(queueMovementDigests).mock.calls).toEqual([
      [['two-days']],
    ])
    expect(
      t.query('select id, state from movement_digests order by id')
    ).toEqual([
      { id: 'five-days', state: 'failed' },
      { id: 'two-days', state: 'pending' },
    ])
  })

  it.each([
    {
      reason: 'opted out',
      deactivatedTime: null,
      optedOut: ['email'],
      email: 'fan@example.test',
    },
    {
      reason: 'deactivated',
      deactivatedTime: NOW,
      optedOut: [],
      email: 'fan@example.test',
    },
    {
      reason: 'changed email',
      deactivatedTime: null,
      optedOut: [],
      email: 'other@example.test',
    },
  ])(
    'discards a requeued digest when the recipient $reason',
    async ({ deactivatedTime, optedOut, email }) => {
      t.insert('users', {
        id: 'fan',
        name: 'Fan',
        username: 'fan',
        data: {},
        deactivated_time: deactivatedTime,
      })
      t.insert('private_users', {
        id: 'fan',
        data: {
          id: 'fan',
          email,
          notificationPreferences: {
            market_movements: ['email'],
            opt_out_all: optedOut,
          },
        },
      })
      t.insert('movement_digests', {
        id: 'digest',
        day: instanceDateString(new Date(NOW - DAY_MS)),
        user_id: 'fan',
        movement_ids: [],
        email_job: {
          to: 'fan@example.test',
          subject: 'Digest',
          template: 'market-movement-bulk',
          data: {},
          origin: 'https://example.test',
        } satisfies EmailJob,
      })

      await t.run(() =>
        sendUnseenMarketMovementNotifications({ startedAt: NOW })
      )
      expect(queueMovementDigests).toHaveBeenCalledWith(['digest'])
      const send = jest.fn()
      const env = {
        EMAIL_FROM: 'site@example.test',
        EMAIL: { send },
      } as unknown as Env
      await t.run(() => deliverMovementDigest(env, 'digest'))

      expect(send).not.toHaveBeenCalled()
      expect(t.query('select state, email_job from movement_digests')).toEqual([
        { state: 'failed', email_job: 'null' },
      ])
    }
  )
})
