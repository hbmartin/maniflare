import { HOUR_MS } from 'common/util/time'
import { sendBulkEmails } from 'shared/emails'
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
jest.mock('shared/emails', () => ({
  ...jest.requireActual('shared/emails'),
  sendBulkEmails: jest.fn(),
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
    jest.mocked(sendBulkEmails).mockClear()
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

    expect(sendBulkEmails).toHaveBeenCalledTimes(1)
    const [[, , recipients]] = jest.mocked(sendBulkEmails).mock.calls
    expect(recipients).toHaveLength(1)
    const [email, data] = recipients[0]
    expect(email).toBe('fan@example.test')
    expect(data).toMatchObject({
      name: 'Fan',
      question1Title: 'Q high',
      question1Prob: '60%',
      question2Title: 'Q low',
    })
    expect((data as Record<string, string>).question3Title).toBe('')

    // Run again (a retried step, or tomorrow's run within the day), it
    // doesn't email them again.
    jest.mocked(sendBulkEmails).mockClear()
    await t.run(() => sendUnseenMarketMovementNotifications())
    expect(sendBulkEmails).not.toHaveBeenCalled()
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
    market('m', 1)
    movement('n1', 'm', HOUR_MS, false, 0.6)
    jest
      .mocked(sendBulkEmails)
      .mockRejectedValueOnce(new Error('queue unavailable'))

    await expect(
      t.run(() => sendUnseenMarketMovementNotifications())
    ).rejects.toThrow('queue unavailable')
    // The retry sends it.
    await t.run(() => sendUnseenMarketMovementNotifications())
    expect(sendBulkEmails).toHaveBeenCalledTimes(2)
  })
})
