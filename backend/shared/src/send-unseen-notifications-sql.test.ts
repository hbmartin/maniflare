import type { DatabaseSync } from 'node:sqlite'

import { instanceDateString } from 'common/instance-timezone'
import { DAY_MS, HOUR_MS, MINUTE_MS, sleep } from 'common/util/time'
import { deleteFinishedRecords } from 'scheduler/jobs/clean-old-notifications'
import { handleEmailBatch } from 'shared/email/consumer'
import {
  queueMovementDigests,
  deliverMovementDigest,
  expireDigestClaims,
  oldestPendingDigestDay,
  pruneAndListPendingMovementDigests,
  recoverPendingMovementDigests,
  repairMovementDigestRefusal,
  type DigestRefusalRepair,
} from 'shared/email/movement-digests'
import type { DigestClaimRepair, EmailJob } from 'shared/email/send'
import {
  D1_OPERATION_BUDGET_MS,
  JobDeferredError,
  QUEUE_CONSUMER_WALL_TIME_MS,
} from 'shared/jobs/budget'
import { getEnv, runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  applySqliteMigrations,
  emptySqlite,
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { sendUnseenMarketMovementNotifications } from './send-unseen-notifications'

jest.mock('common/util/time', () => ({
  ...jest.requireActual('common/util/time'),
  sleep: jest.fn().mockResolvedValue(undefined),
}))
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

const { queueMovementDigests: queueReal } = jest.requireActual<
  typeof import('shared/email/movement-digests')
>('shared/email/movement-digests')

const describeSqlite = sqliteAvailable ? describe : describe.skip
// A claim (30s), a send (2 minutes), its outcome (30s), a hand-off of a
// failed refusal write (30s), a final reset/handoff (20s), the scheduler's
// outcome write (35s), and releasing the shared lease (30s).
const INLINE_CLAIM_RESERVE_MS = 295_000
const INLINE_START_RESERVE_MS = INLINE_CLAIM_RESERVE_MS + D1_OPERATION_BUDGET_MS
const REAL_IO_TIMERS = [
  'Date',
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'setImmediate',
  'clearImmediate',
] as const

function signal() {
  let resolve = () => {}
  const promise = new Promise<void>((done) => (resolve = done))
  return { promise, resolve }
}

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
    // Also drops a once-implementation a failed test left queued.
    jest.mocked(queueMovementDigests).mockReset()
    jest.mocked(sleep).mockReset().mockResolvedValue(undefined)
  })

  const addEmailSubscriber = (id = 'fan') => {
    t.insert('users', {
      id,
      name: 'Fan Person',
      username: id,
      data: {},
    })
    t.insert('private_users', {
      id,
      data: {
        id,
        email: `${id}@example.test`,
        notificationPreferences: {
          market_movements: ['email', 'browser'],
          opt_out_all: [],
        },
      },
    })
  }

  const insertDigest = (userId: string, extra: Record<string, unknown> = {}) =>
    t.insert('movement_digests', {
      id: userId,
      day: instanceDateString(new Date(NOW)),
      user_id: userId,
      movement_ids: [],
      email_job: {
        to: `${userId}@example.test`,
        subject: `Digest for ${userId}`,
        template: 'market-movement-bulk',
        data: {},
        origin: 'https://example.test',
      } satisfies EmailJob,
      ...extra,
    })

  const addWaitingDigest = (userId: string, sendingAt: number) => {
    addEmailSubscriber(userId)
    insertDigest(userId)
    insertDigest(userId, {
      id: `${userId}-yesterday`,
      day: instanceDateString(new Date(NOW - DAY_MS)),
      state: 'sending',
      sending_at: sendingAt,
    })
  }

  const digestStates = () =>
    t.query(
      `select id, state from movement_digests where day = '${instanceDateString(
        new Date(NOW)
      )}' order by id`
    )

  const inlineEnv = (send: jest.Mock): Env => ({
    ...t.run(getEnv),
    EMAIL_FROM: 'site@example.test',
    EMAIL: { send },
  })

  const inlineQueue = (
    send: jest.Mock,
    ids: string[],
    deadlineAt: number,
    leaseOwner?: string
  ) =>
    runWithContext({ env: inlineEnv(send), waitUntil: () => {} }, () =>
      queueReal(ids, { invocationDeadlineAt: deadlineAt, leaseOwner })
    )

  // Each sleep moves the clock on, and each older claim that has run out by
  // then was refused just before its deadline, so the newer digest can go.
  const sleepThroughRefusedClaims = (clock: jest.SpyInstance<number, []>) =>
    jest.mocked(sleep).mockImplementation(async (ms) => {
      const now = Date.now() + ms
      t.sqlite.exec(
        `update movement_digests set state = 'failed', email_job = 'null'
         where state = 'sending' and sending_at <= ${now - 3 * HOUR_MS}`
      )
      clock.mockReturnValue(now)
    })

  const consumeDigest = async (
    env: Env,
    digestId: string,
    attempts = 1,
    repair?: DigestClaimRepair
  ) => {
    const message = {
      body: repair ? { digestId, repair } : { digestId },
      attempts,
      ack: jest.fn(),
      retry: jest.fn(),
    }
    await t.run(() =>
      handleEmailBatch(
        { messages: [message] } as never,
        env,
        Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
      )
    )
    return message
  }

  it('emails the latest unseen movement on each market', async () => {
    addEmailSubscriber()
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
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      await expect(
        t.run(() =>
          deliverMovementDigest(
            { EMAIL_FROM: 'site@example.test' } as Env,
            ids[0]
          )
        )
      ).resolves.toEqual({ kind: 'provider-retry', retryAt: NOW + MINUTE_MS })
      expect(t.query('select state, email_job from movement_digests')).toEqual([
        { state: 'pending', email_job },
      ])
      clock.mockReturnValue(NOW + MINUTE_MS)
      await t.run(() =>
        deliverMovementDigest({ EMAIL_DELIVERY: 'log' } as Env, ids[0])
      )
    } finally {
      clock.mockRestore()
    }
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

  it('defers queued and inline digests until a sender is configured', async () => {
    addEmailSubscriber()
    market('high', 5)
    movement('n1', 'high', HOUR_MS, false, 0.6)
    await t.run(() => sendUnseenMarketMovementNotifications({ startedAt: NOW }))
    const [[ids]] = jest.mocked(queueMovementDigests).mock.calls
    const [digestId] = ids
    const digests = () =>
      t.query('select state, sending_at, email_job from movement_digests')
    const deliveries = () =>
      t.query(`
      select notification_id from contract_movement_notifications
      where destination = 'email'
    `)
    const pending = digests()
    expect(pending).toEqual([
      { state: 'pending', sending_at: null, email_job: expect.any(String) },
    ])

    // A message queued before the sender was removed is acknowledged, not
    // retried into the dead-letter queue, and the digest is never claimed.
    const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
    const blankSender: Env = {
      ...t.run(getEnv),
      EMAIL_FROM: '  ',
      EMAIL: { send },
    }
    const message = await consumeDigest(blankSender, digestId)
    expect(message.ack).toHaveBeenCalledTimes(1)
    expect(message.retry).not.toHaveBeenCalled()
    expect(digests()).toEqual(pending)

    // Neither the queue nor the inline path takes digests without a sender.
    const sendBatch = jest.fn()
    for (const env of [
      blankSender,
      { ...blankSender, EMAIL_QUEUE: { sendBatch } } as unknown as Env,
    ]) {
      await expect(
        runWithContext({ env, waitUntil: () => {} }, () => queueReal(ids))
      ).resolves.toBeUndefined()
    }
    expect(sendBatch).not.toHaveBeenCalled()
    expect(digests()).toEqual(pending)
    expect(deliveries()).toEqual([])
    expect(send).not.toHaveBeenCalled()

    const configured = {
      ...blankSender,
      EMAIL_FROM: 'site@example.test',
      EMAIL_QUEUE: { sendBatch },
    } as unknown as Env
    jest.mocked(queueMovementDigests).mockImplementationOnce(queueReal)
    await runWithContext({ env: configured, waitUntil: () => {} }, () =>
      sendUnseenMarketMovementNotifications({ startedAt: NOW + DAY_MS })
    )
    expect(sendBatch).toHaveBeenCalledTimes(1)
    expect(sendBatch).toHaveBeenCalledWith([{ body: { digestId } }])
    const [enqueuedMessages] = sendBatch.mock.calls[0]
    const restored = await consumeDigest(
      configured,
      enqueuedMessages[0].body.digestId
    )
    expect(restored.ack).toHaveBeenCalledTimes(1)
    expect(restored.retry).not.toHaveBeenCalled()
    await t.run(() => deliverMovementDigest(configured, digestId))
    expect(send).toHaveBeenCalledTimes(1)
    expect(digests()).toEqual([
      { state: 'sent', sending_at: expect.any(Number), email_job: 'null' },
    ])
    expect(deliveries()).toEqual([{ notification_id: 'n1' }])
  })

  it('publishes 51 digest IDs as batches of 50 and 1', async () => {
    const sendBatch = jest.fn()
    const env: Env = {
      ...t.run(getEnv),
      EMAIL_FROM: 'site@example.test',
      EMAIL_QUEUE: { send: jest.fn(), sendBatch, metrics: jest.fn() },
    }
    const ids = Array.from({ length: 51 }, (_, i) => `digest-${i}`)
    for (const id of ids) insertDigest(id)
    await runWithContext({ env, waitUntil: () => {} }, () =>
      queueReal(ids, { invocationDeadlineAt: NOW + MINUTE_MS * 5 })
    )
    expect(sendBatch.mock.calls).toEqual([
      [ids.slice(0, 50).map((digestId) => ({ body: { digestId } }))],
      [[{ body: { digestId: ids[50] } }]],
    ])
  })

  it('replays an unconfirmed batch only after its reservation expires', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    addEmailSubscriber()
    insertDigest('fan')
    let publishStarted = () => {}
    const started = new Promise<void>((resolve) => (publishStarted = resolve))
    const sendBatch = jest
      .fn()
      .mockResolvedValue(undefined)
      .mockImplementationOnce(() => {
        publishStarted()
        return new Promise((resolve) => setTimeout(resolve, 31_000))
      })
    const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
    const env: Env = {
      ...t.run(getEnv),
      EMAIL_FROM: 'site@example.test',
      EMAIL: { send },
      EMAIL_QUEUE: { send: jest.fn(), sendBatch, metrics: jest.fn() },
    }
    const day = instanceDateString(new Date(NOW))
    const queueRunId = 'same-run'
    const publish = () =>
      runWithContext({ env, waitUntil: () => {} }, async () => {
        const ids = await pruneAndListPendingMovementDigests(
          t.db,
          day,
          queueRunId
        )
        await queueReal(ids, {
          invocationDeadlineAt: NOW + 30 * MINUTE_MS,
          queueRunId,
        })
      })

    jest.useFakeTimers({ doNotFake: [...REAL_IO_TIMERS] })
    try {
      // A hung producer is reported as a failure, not as the time limit.
      const failed = expect(publish()).rejects.toMatchObject({
        name: 'Error',
        message: 'Timed out publishing movement digests to the email queue',
      })
      await started
      jest.advanceTimersByTime(30_000)
      await failed
      expect(
        await pruneAndListPendingMovementDigests(t.db, day, queueRunId)
      ).toEqual(['fan'])
      jest.advanceTimersByTime(1000)
      await publish()
      expect(sendBatch).toHaveBeenCalledTimes(1)
      clock.mockReturnValue(NOW + 2 * MINUTE_MS)
      await publish()
    } finally {
      jest.useRealTimers()
      clock.mockRestore()
    }

    expect(sendBatch.mock.calls).toEqual([
      [[{ body: { digestId: 'fan' } }]],
      [[{ body: { digestId: 'fan' } }]],
    ])
    for (const [batch] of sendBatch.mock.calls) {
      const message = await consumeDigest(env, batch[0].body.digestId)
      expect(message.ack).toHaveBeenCalledTimes(1)
    }
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('lists digests this run already published last, not never', async () => {
    addEmailSubscriber('a')
    insertDigest('a', { queue_published_run_id: 'run' })
    addEmailSubscriber('b')
    insertDigest('b')
    const day = instanceDateString(new Date(NOW))

    // A retry of the run reaches what it didn't publish first, then publishes
    // again what's still pending, in case its message went to the DLQ.
    expect(await pruneAndListPendingMovementDigests(t.db, day, 'run')).toEqual([
      'b',
      'a',
    ])
    // Another run, or the inline path, keeps the usual order.
    for (const runId of ['later-run', undefined]) {
      expect(
        await pruneAndListPendingMovementDigests(t.db, day, runId)
      ).toEqual(['a', 'b'])
    }
  })

  it('honors a provider cooldown during producer replay and early delivery', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      addEmailSubscriber()
      insertDigest('fan')
      const sendBatch = jest.fn()
      const send = jest
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('Daily quota exceeded'), {
            code: 'E_DAILY_LIMIT_EXCEEDED',
          })
        )
        .mockResolvedValue({ messageId: 'sent' })
      const env: Env = {
        ...t.run(getEnv),
        EMAIL_FROM: 'site@example.test',
        EMAIL: { send },
        EMAIL_QUEUE: { send: jest.fn(), sendBatch, metrics: jest.fn() },
      }
      const day = instanceDateString(new Date(NOW))
      const queueRunId = 'same-run'
      const publish = (ids: string[]) =>
        runWithContext({ env, waitUntil: () => {} }, () =>
          queueReal(ids, { queueRunId })
        )

      await publish(['fan'])
      expect((await consumeDigest(env, 'fan')).retry).toHaveBeenCalledWith({
        delaySeconds: 3600,
      })
      clock.mockReturnValue(NOW + 5 * MINUTE_MS)
      expect(
        await pruneAndListPendingMovementDigests(t.db, day, queueRunId)
      ).toEqual([])
      await publish(['fan'])
      expect(sendBatch).toHaveBeenCalledTimes(1)
      expect((await consumeDigest(env, 'fan')).retry).toHaveBeenCalledWith({
        delaySeconds: 55 * 60,
      })
      expect(send).toHaveBeenCalledTimes(1)
      clock.mockReturnValue(NOW + HOUR_MS)
      expect(
        await pruneAndListPendingMovementDigests(t.db, day, queueRunId)
      ).toEqual(['fan'])
      expect((await consumeDigest(env, 'fan')).ack).toHaveBeenCalled()
      expect((await consumeDigest(env, 'fan')).ack).toHaveBeenCalled()
      expect(send).toHaveBeenCalledTimes(2)
    } finally {
      clock.mockRestore()
    }
  })

  it('reconciles eligible stale publications after the daily publisher has completed', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    const sendBatch = jest.fn()
    const env: Env = {
      ...t.run(getEnv),
      EMAIL_FROM: 'site@example.test',
      EMAIL_QUEUE: { send: jest.fn(), sendBatch, metrics: jest.fn() },
    }
    const inContext = <T>(fn: () => T) =>
      runWithContext({ env, waitUntil: () => {} }, fn)
    try {
      insertDigest('lost')
      await inContext(() => queueReal(['lost'], { queueRunId: 'daily' }))
      sendBatch.mockClear()
      insertDigest('unpublished')
      insertDigest('oldest', { queue_published_at: NOW - HOUR_MS })
      insertDigest('cooling', {
        queue_published_at: NOW - HOUR_MS,
        retry_not_before_at: NOW + HOUR_MS,
      })
      insertDigest('recent-refusal', {
        queue_published_at: NOW - HOUR_MS,
        retry_not_before_at: NOW - 5 * MINUTE_MS,
      })
      insertDigest('expired', {
        day: instanceDateString(new Date(NOW - 4 * DAY_MS)),
      })
      insertDigest('superseded', {
        id: 'old',
        day: instanceDateString(new Date(NOW - DAY_MS)),
      })
      insertDigest('superseded', { state: 'sent' })
      insertDigest('sending', { state: 'sending', sending_at: NOW })
      await inContext(() => recoverPendingMovementDigests({}))
      expect(sendBatch).toHaveBeenCalledWith(
        ['unpublished', 'oldest'].map((digestId) => ({ body: { digestId } }))
      )
      await inContext(() => recoverPendingMovementDigests({}))
      expect(sendBatch).toHaveBeenCalledTimes(1)
      clock.mockReturnValue(NOW + 30 * MINUTE_MS)
      await inContext(() => recoverPendingMovementDigests({}))
      expect(sendBatch).toHaveBeenLastCalledWith(
        ['recent-refusal', 'lost', 'oldest', 'unpublished'].map((digestId) => ({
          body: { digestId },
        }))
      )
      expect(
        t.query(
          "select queue_published_run_id, queue_published_at from movement_digests where id = 'lost'"
        )
      ).toEqual([
        {
          queue_published_run_id: 'daily',
          queue_published_at: NOW + 30 * MINUTE_MS,
        },
      ])
    } finally {
      clock.mockRestore()
    }
  })

  it('reserves digests across publishers while recovery can help a leased daily job', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    const sendBatch = jest.fn().mockImplementationOnce(() => recover())
    const env: Env = {
      ...t.run(getEnv),
      EMAIL_FROM: 'site@example.test',
      EMAIL_QUEUE: { send: jest.fn(), sendBatch, metrics: jest.fn() },
    }
    const inContext = <T>(fn: () => T) =>
      runWithContext({ env, waitUntil: () => {} }, fn)
    const recover = () => inContext(() => recoverPendingMovementDigests({}))
    try {
      // The daily job is publishing only its reserved row. Recovery can work
      // on a second row even while the daily job's scheduler lease is held.
      insertDigest('daily')
      insertDigest('unpublished')
      t.insert('scheduler_info', {
        job_name: 'send-unseen-notifications',
        lease_until: NOW + MINUTE_MS,
      })
      await inContext(() => queueReal(['daily'], { queueRunId: 'daily-run' }))
      expect(sendBatch.mock.calls).toEqual([
        [[{ body: { digestId: 'daily' } }]],
        [[{ body: { digestId: 'unpublished' } }]],
      ])
      await recover()
      expect(sendBatch).toHaveBeenCalledTimes(2)
      expect(
        t.query('select queue_publish_token from movement_digests')
      ).toEqual([{ queue_publish_token: null }, { queue_publish_token: null }])
    } finally {
      clock.mockRestore()
    }
  })

  it.each([18, 19])(
    'restores a repaired digest upgrading from migration %i',
    (through) => {
      const sqlite = emptySqlite()
      applySqliteMigrations(sqlite, { through })
      const day = t.run(() => oldestPendingDigestDay(NOW))
      const add = sqlite.prepare(
        `insert into movement_digests
        (id, day, user_id, email_job, movement_ids, state, queue_published_run_id, retry_not_before_at)
        values (?, ?, ?, '{}', '[]', ?, ?, ?)`
      )
      add.all('repaired', day, 'repaired', 'pending', 'daily', NOW - 1)
      add.all('legacy', day, 'legacy', 'pending', 'daily', null)
      add.all('sent', day, 'sent', 'sent', 'daily', NOW - 1)
      if (through === 19) {
        sqlite.exec(
          `update movement_digests set queue_published_at = ${NOW}
         where queue_published_run_id is not null`
        )
      }
      applySqliteMigrations(sqlite, { after: through })
      expect(
        sqlite
          .prepare(
            `select id, queue_published_run_id, queue_published_at
         from movement_digests where day = ? order by id`
          )
          .all(day)
      ).toEqual([
        {
          id: 'legacy',
          queue_published_run_id: 'daily',
          queue_published_at: expect.any(Number),
        },
        {
          id: 'repaired',
          queue_published_run_id: null,
          queue_published_at: null,
        },
        {
          id: 'sent',
          queue_published_run_id: 'daily',
          queue_published_at: through === 19 ? NOW : null,
        },
      ])
    }
  )

  it("queues only each member's latest unexpired digest", async () => {
    addEmailSubscriber()
    market('high', 5)
    movement('n1', 'high', HOUR_MS, false, 0.6)
    const olderDigest = (id: string, userId: string, daysAgo: number) =>
      t.insert('movement_digests', {
        id,
        day: instanceDateString(new Date(NOW - daysAgo * DAY_MS)),
        user_id: userId,
        email_job: {},
        movement_ids: [],
      })
    olderDigest('fan-yesterday', 'fan', 1)
    // Nothing new for this member today. Only their newest older digest goes.
    olderDigest('other-three-days', 'other', 3)
    olderDigest('other-two-days', 'other', 2)
    olderDigest('expired-four-days', 'expired', 4)

    await t.run(() => sendUnseenMarketMovementNotifications({ startedAt: NOW }))

    const [today] = t.query<{ id: string }>(
      `select id from movement_digests
       where user_id = 'fan' and id != 'fan-yesterday'`
    )
    expect(jest.mocked(queueMovementDigests).mock.calls).toEqual([
      [['other-two-days', today.id], {}],
    ])
    expect(
      t.query(
        `select id, state, email_job from movement_digests
         where id != '${today.id}' order by id`
      )
    ).toEqual([
      { id: 'expired-four-days', state: 'failed', email_job: 'null' },
      { id: 'fan-yesterday', state: 'failed', email_job: 'null' },
      { id: 'other-three-days', state: 'failed', email_job: 'null' },
      { id: 'other-two-days', state: 'pending', email_job: '{}' },
    ])
  })

  // A member whose digest from yesterday is still to go out when today's
  // daily run finds a new movement for them.
  const withYesterdaysDigest = (extra: Record<string, unknown> = {}) => {
    addEmailSubscriber()
    market('high', 5)
    movement('n1', 'high', HOUR_MS, false, 0.6)
    t.insert('movement_digests', {
      id: 'yesterday',
      day: instanceDateString(new Date(NOW - DAY_MS)),
      user_id: 'fan',
      movement_ids: [],
      email_job: {
        to: 'fan@example.test',
        subject: "Yesterday's digest",
        template: 'market-movement-bulk',
        data: {},
        origin: 'https://example.test',
      } satisfies EmailJob,
      ...extra,
    })
    const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
    const env = {
      ...t.run(getEnv),
      EMAIL_FROM: 'site@example.test',
      EMAIL: { send },
    } as Env
    const todaysDigest = () => {
      const [[ids]] = jest.mocked(queueMovementDigests).mock.calls
      expect(ids).toHaveLength(1)
      expect(ids[0]).not.toBe('yesterday')
      return ids[0]
    }
    const subjects = () => send.mock.calls.map(([email]) => email.subject)
    const digests = () =>
      t.query(
        `select id = 'yesterday' as yesterday, state, email_job = 'null' as dropped
         from movement_digests order by day`
      )
    return { send, env, todaysDigest, subjects, digests }
  }

  it('drops an older digest rate limited after a newer one exists', async () => {
    const { send, env, todaysDigest, subjects, digests } =
      withYesterdaysDigest()
    send.mockImplementationOnce(async () => {
      // The old claim is still in flight when the daily job runs.
      await sendUnseenMarketMovementNotifications({ startedAt: NOW })
      throw Object.assign(new Error('Rate limited'), {
        code: 'E_RATE_LIMIT_EXCEEDED',
      })
    })

    const first = await consumeDigest(env, 'yesterday')
    expect(first.ack).toHaveBeenCalledTimes(1)
    expect(first.retry).not.toHaveBeenCalled()
    expect(digests()).toEqual([
      { yesterday: 1, state: 'failed', dropped: 1 },
      { yesterday: 0, state: 'pending', dropped: 0 },
    ])

    expect((await consumeDigest(env, todaysDigest())).ack).toHaveBeenCalled()
    expect(subjects()).toEqual([
      "Yesterday's digest",
      'Questions you follow are moving',
    ])
  })

  it.each([
    'E_RECIPIENT_SUPPRESSED',
    'E_VALIDATION_ERROR',
    'E_CONTENT_TOO_LARGE',
  ])(
    'drops a digest refused with %s, and still sends the next one',
    async (code) => {
      const { send, env, todaysDigest, subjects, digests } =
        withYesterdaysDigest()
      send.mockRejectedValueOnce(Object.assign(new Error('Refused'), { code }))
      const error = jest.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const refused = await consumeDigest(env, 'yesterday')
        expect(refused.ack).toHaveBeenCalledTimes(1)
        expect(JSON.parse(error.mock.calls[0][0])).toMatchObject({
          message: 'Movement digest rejected',
          code,
        })
      } finally {
        error.mockRestore()
      }
      // Failed, not uncertain: a refused digest never went out.
      expect(digests()).toEqual([{ yesterday: 1, state: 'failed', dropped: 1 }])

      await t.run(() =>
        sendUnseenMarketMovementNotifications({ startedAt: NOW })
      )
      expect((await consumeDigest(env, todaysDigest())).ack).toHaveBeenCalled()
      expect(subjects()).toEqual([
        "Yesterday's digest",
        'Questions you follow are moving',
      ])
    }
  )

  it("doesn't send a newer digest right after an older one went out", async () => {
    const { send, env, todaysDigest, subjects, digests } =
      withYesterdaysDigest()
    send.mockImplementationOnce(async () => {
      await sendUnseenMarketMovementNotifications({ startedAt: NOW })
      return { messageId: 'sent' }
    })

    await consumeDigest(env, 'yesterday')
    const today = await consumeDigest(env, todaysDigest())
    expect(today.ack).toHaveBeenCalledTimes(1)
    expect(today.retry).not.toHaveBeenCalled()
    expect(subjects()).toEqual(["Yesterday's digest"])
    expect(digests()).toEqual([
      { yesterday: 1, state: 'sent', dropped: 1 },
      { yesterday: 0, state: 'failed', dropped: 1 },
    ])
  })

  it('keeps a new digest pending until a slow refusal repair releases it', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      const sendingAt = NOW - 12 * MINUTE_MS
      const { env, todaysDigest, send, digests } = withYesterdaysDigest({
        state: 'sending',
        sending_at: sendingAt,
      })
      await t.run(() =>
        sendUnseenMarketMovementNotifications({ startedAt: NOW })
      )
      const id = todaysDigest()
      expect((await consumeDigest(env, id)).retry).toHaveBeenCalledWith({
        delaySeconds: 600,
      })
      expect(send).not.toHaveBeenCalled()
      await t.run(() =>
        repairMovementDigestRefusal({
          kind: 'repair-movement-digest-refusal',
          digestId: 'yesterday',
          sendingAt,
          retryNotBeforeAt: NOW,
        })
      )
      expect((await consumeDigest(env, id, 2)).ack).toHaveBeenCalled()
      expect(digests()).toEqual([
        { yesterday: 1, state: 'failed', dropped: 1 },
        { yesterday: 0, state: 'sent', dropped: 1 },
      ])
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      clock.mockRestore()
    }
  })

  it('publishes a fresh message to recheck an older claim', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      const { env, todaysDigest, subjects, digests } = withYesterdaysDigest({
        state: 'sending',
        sending_at: NOW - 12_345,
      })
      await t.run(() =>
        sendUnseenMarketMovementNotifications({ startedAt: NOW })
      )
      const id = todaysDigest()
      const publish = jest
        .fn()
        .mockRejectedValueOnce(new Error('queue unavailable'))
      const queued: Env = {
        ...env,
        EMAIL_QUEUE: {
          send: publish,
          sendBatch: jest.fn(),
          metrics: jest.fn(),
        },
      }

      // A failed publish still waits for the deadline, not spending the
      // message's retries while the older claim is live.
      const publishedAt = () =>
        t.query(
          `select queue_published_at from movement_digests where id = '${id}'`
        )
      const failedPublish = await consumeDigest(queued, id)
      expect(failedPublish.retry).toHaveBeenCalledWith({ delaySeconds: 600 })
      expect(failedPublish.ack).not.toHaveBeenCalled()
      expect(publishedAt()).toEqual([{ queue_published_at: null }])
      expect(digests()).toEqual([
        { yesterday: 1, state: 'sending', dropped: 0 },
        { yesterday: 0, state: 'pending', dropped: 0 },
      ])

      const waiting = await consumeDigest(queued, id, 11)
      expect(publish).toHaveBeenLastCalledWith(
        { digestId: id },
        { delaySeconds: 600 }
      )
      expect(waiting.ack).toHaveBeenCalledTimes(1)
      expect(waiting.retry).not.toHaveBeenCalled()
      // Recovery leaves it alone while the fresh message waits.
      expect(publishedAt()).toEqual([{ queue_published_at: NOW }])

      // The older attempt was definitively refused before the follow-up.
      t.sqlite.exec(
        `update movement_digests set state = 'failed', email_job = 'null' where id = 'yesterday'`
      )
      clock.mockReturnValue(NOW + 600_000)
      expect((await consumeDigest(queued, id)).ack).toHaveBeenCalledTimes(1)
      expect((await consumeDigest(queued, id)).ack).toHaveBeenCalledTimes(1)
      expect(publish).toHaveBeenCalledTimes(2)
      expect(subjects()).toEqual(['Questions you follow are moving'])
    } finally {
      clock.mockRestore()
    }
  })

  it('retries at the deadline without a queue producer and drops the digest if the older claim expires', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      const sendingAt = NOW - 3 * HOUR_MS + 1
      const { env, todaysDigest, subjects, digests } = withYesterdaysDigest({
        state: 'sending',
        sending_at: sendingAt,
      })
      await t.run(() =>
        sendUnseenMarketMovementNotifications({ startedAt: NOW })
      )
      const id = todaysDigest()

      const waiting = await consumeDigest(env, id)
      expect(waiting.retry).toHaveBeenCalledWith({ delaySeconds: 1 })
      expect(waiting.ack).not.toHaveBeenCalled()

      expect((await consumeDigest(env, id)).retry).toHaveBeenCalled()
      await expireDigestClaims(t.db)
      clock.mockReturnValue(NOW + 1)
      expect((await consumeDigest(env, id)).ack).toHaveBeenCalledTimes(1)
      expect(subjects()).toEqual([])
      expect(digests()).toEqual([
        { yesterday: 1, state: 'sending', dropped: 0 },
        { yesterday: 0, state: 'failed', dropped: 1 },
      ])

      const yesterday = () =>
        t.query(
          `select state, sending_at, delivery_outcome_at from movement_digests
           where id = 'yesterday'`
        )
      expect(yesterday()).toEqual([
        { state: 'sending', sending_at: sendingAt, delivery_outcome_at: null },
      ])

      clock.mockReturnValue(sendingAt + 3 * HOUR_MS)
      await expireDigestClaims(t.db)
      expect(yesterday()).toEqual([
        {
          state: 'uncertain',
          sending_at: sendingAt,
          delivery_outcome_at: null,
        },
      ])
    } finally {
      clock.mockRestore()
    }
  })

  it.each([
    {
      older: 'refused during the wait',
      during: 'failed',
      todays: { state: 'sent', email: ['Questions you follow are moving'] },
    },
    {
      older: 'still repairable after ten minutes',
      during: 'sending',
      todays: { state: 'pending', email: [] },
    },
  ])(
    'sends the others inline, then waits once for an older claim $older',
    async ({ during, todays }) => {
      const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
      try {
        const { env, subjects } = withYesterdaysDigest({
          state: 'sending',
          sending_at: NOW,
        })
        jest.mocked(queueMovementDigests).mockImplementation(queueReal)
        const otherSubjects = Array.from({ length: 50 }, (_, i) => {
          const id = `other-${i}`
          addEmailSubscriber(id)
          insertDigest(id)
          return `Digest for ${id}`
        })
        jest.mocked(sleep).mockImplementationOnce(async (ms) => {
          // Everyone else went out before the wait.
          expect(subjects().sort()).toEqual(otherSubjects.sort())
          expect(ms).toBe(10 * MINUTE_MS)
          if (during === 'failed') {
            t.sqlite.exec(
              `update movement_digests set state = 'failed', email_job = 'null' where id = 'yesterday'`
            )
          }
          clock.mockReturnValue(NOW + ms)
        })

        const run = runWithContext({ env, waitUntil: () => {} }, () =>
          sendUnseenMarketMovementNotifications({ startedAt: NOW })
        )
        // A digest that still waits stays pending, without deferring the job.
        await run

        expect(queueMovementDigests).toHaveBeenCalledTimes(1)
        expect(sleep).toHaveBeenCalledTimes(1)
        expect(subjects().sort()).toEqual(
          [...otherSubjects, ...todays.email].sort()
        )
        const [digest] = t.query<{ id: string; state: string }>(
          `select id, state from movement_digests
           where user_id = 'fan' and id != 'yesterday'`
        )
        expect(digest?.state).toBe(todays.state)

        if (during === 'sending') {
          clock.mockReturnValue(NOW + 12 * MINUTE_MS)
          await repairMovementDigestRefusal({
            kind: 'repair-movement-digest-refusal',
            digestId: 'yesterday',
            sendingAt: NOW,
            retryNotBeforeAt: Date.now(),
          })
          clock.mockReturnValue(NOW + 22 * MINUTE_MS)
          await runWithContext({ env, waitUntil: () => {} }, () =>
            Promise.all([
              recoverPendingMovementDigests({}),
              // Only losing the lease to recovery may defer the daily send.
              queueReal([digest.id]).catch((err) => {
                if (
                  !(err instanceof JobDeferredError) ||
                  !/Inline movement digest delivery busy/.test(err.message)
                )
                  throw err
              }),
            ])
          )
          expect(subjects().sort()).toEqual(
            [...otherSubjects, 'Questions you follow are moving'].sort()
          )
          expect(sleep).toHaveBeenCalledTimes(1)
        }
      } finally {
        clock.mockRestore()
      }
    }
  )

  it.each(['cutoff', 'provider throttling'])(
    'stops inline recovery at %s and resumes eligible digests on the next run',
    async (stop) => {
      const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
      const cutoff = NOW + 2 * MINUTE_MS
      try {
        for (const id of ['first', 'next', 'suppressed-by-cooldown']) {
          addEmailSubscriber(id)
          insertDigest(id, {
            retry_not_before_at:
              id === 'suppressed-by-cooldown' ? NOW + 15 * MINUTE_MS : null,
          })
        }
        addWaitingDigest('waiting', NOW)
        const send = jest
          .fn()
          .mockImplementationOnce(async () => {
            if (stop === 'provider throttling')
              throw Object.assign(new Error('Rate limited'), {
                code: 'E_RATE_LIMIT_EXCEEDED',
              })
            clock.mockReturnValue(cutoff)
            return { messageId: 'sent' }
          })
          .mockResolvedValue({ messageId: 'sent' })
        const env: Env = {
          ...t.run(getEnv),
          EMAIL_FROM: 'site@example.test',
          EMAIL: { send },
        }
        const recover = (invocationDeadlineAt: number) =>
          runWithContext({ env, waitUntil: () => {} }, () =>
            recoverPendingMovementDigests({ invocationDeadlineAt })
          )
        await recover(cutoff + INLINE_CLAIM_RESERVE_MS)
        expect(send.mock.calls.map(([email]) => email.to)).toEqual([
          'first@example.test',
        ])

        clock.mockReturnValue(NOW + 15 * MINUTE_MS)
        await recover(NOW + 30 * MINUTE_MS)
        expect(send.mock.calls.slice(1).map(([email]) => email.to)).toEqual([
          ...(stop === 'provider throttling' ? ['first@example.test'] : []),
          'next@example.test',
          'suppressed-by-cooldown@example.test',
        ])
        expect(digestStates()).toEqual([
          { id: 'first', state: 'sent' },
          { id: 'next', state: 'sent' },
          { id: 'suppressed-by-cooldown', state: 'sent' },
          { id: 'waiting', state: 'pending' },
        ])
        expect(sleep).not.toHaveBeenCalled()
      } finally {
        clock.mockRestore()
      }
    }
  )

  it('stops the first pass at the cutoff and leaves unvisited and waiting digests pending', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      addWaitingDigest('waiting', NOW)
      addEmailSubscriber('first')
      insertDigest('first')
      addEmailSubscriber('unvisited')
      insertDigest('unvisited')
      const cutoff = NOW + 5 * MINUTE_MS
      const send = jest.fn(async () => {
        clock.mockReturnValue(cutoff)
        return { messageId: 'sent' }
      })

      await expect(
        inlineQueue(
          send,
          ['waiting', 'first', 'unvisited'],
          cutoff + INLINE_CLAIM_RESERVE_MS
        )
      ).rejects.toThrow(
        new JobDeferredError(
          'Movement digests deferred at the time limit (2 pending)'
        )
      )
      expect(send).toHaveBeenCalledTimes(1)
      expect(sleep).not.toHaveBeenCalled()
      expect(digestStates()).toEqual([
        { id: 'first', state: 'sent' },
        { id: 'unvisited', state: 'pending' },
        { id: 'waiting', state: 'pending' },
      ])
    } finally {
      clock.mockRestore()
    }
  })

  it('sends each waiting digest as its claim runs out, earliest first, and defers one that runs out at the cutoff', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      addWaitingDigest('at-cutoff', NOW - 3 * HOUR_MS + 8 * MINUTE_MS)
      addWaitingDigest('later', NOW - 3 * HOUR_MS + 5 * MINUTE_MS)
      addWaitingDigest('earlier', NOW - 3 * HOUR_MS + 3 * MINUTE_MS)
      sleepThroughRefusedClaims(clock)
      const send = jest.fn().mockResolvedValue({ messageId: 'sent' })

      const run = inlineQueue(
        send,
        ['at-cutoff', 'later', 'earlier'],
        NOW + 8 * MINUTE_MS + INLINE_CLAIM_RESERVE_MS
      )
      await expect(run).rejects.toBeInstanceOf(JobDeferredError)
      await expect(run).rejects.toThrow(
        'Movement digests deferred at the time limit (1 pending)'
      )
      expect(jest.mocked(sleep).mock.calls).toEqual([
        [3 * MINUTE_MS],
        [2 * MINUTE_MS],
      ])
      expect(send.mock.calls.map(([email]) => email.to)).toEqual([
        'earlier@example.test',
        'later@example.test',
      ])
      expect(digestStates()).toEqual([
        { id: 'at-cutoff', state: 'pending' },
        { id: 'earlier', state: 'sent' },
        { id: 'later', state: 'sent' },
      ])
    } finally {
      clock.mockRestore()
    }
  })

  it("doesn't let a claim that runs out near the cutoff hold back an earlier one", async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      // The cutoff is NOW + 10 minutes: B's claim runs out a second before it.
      addWaitingDigest('a', NOW - 3 * HOUR_MS + MINUTE_MS)
      addWaitingDigest('b', NOW - 3 * HOUR_MS + 10 * MINUTE_MS - 1000)
      sleepThroughRefusedClaims(clock)
      // Each send takes two seconds.
      const send = jest.fn(async (_email: { to: string }) => {
        clock.mockReturnValue(Date.now() + 2000)
        return { messageId: 'sent' }
      })

      await inlineQueue(
        send,
        ['b', 'a'],
        NOW + 10 * MINUTE_MS + INLINE_CLAIM_RESERVE_MS
      )

      expect(jest.mocked(sleep).mock.calls).toEqual([
        [MINUTE_MS],
        [9 * MINUTE_MS - 3000],
      ])
      expect(send.mock.calls.map(([email]) => email.to)).toEqual([
        'a@example.test',
        'b@example.test',
      ])
      expect(digestStates()).toEqual([
        { id: 'a', state: 'sent' },
        { id: 'b', state: 'sent' },
      ])
    } finally {
      clock.mockRestore()
    }
  })

  it('leaves a digest that still waits after its sleep pending, and finishes', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      addWaitingDigest('early-wake', NOW - 3 * HOUR_MS + 5 * MINUTE_MS)
      // The sleep ends without the clock reaching the claim's deadline.
      const send = jest.fn()

      await inlineQueue(send, ['early-wake'], NOW + 14 * MINUTE_MS)
      expect(sleep).toHaveBeenCalledWith(5 * MINUTE_MS)
      expect(send).not.toHaveBeenCalled()
      expect(digestStates()).toEqual([{ id: 'early-wake', state: 'pending' }])
    } finally {
      clock.mockRestore()
    }
  })

  it('gives up on a send after 2 minutes, records it as uncertain and goes on', async () => {
    addEmailSubscriber('slow')
    insertDigest('slow')
    addEmailSubscriber('next')
    insertDigest('next')
    let sendStarted = () => {}
    const started = new Promise<void>((resolve) => (sendStarted = resolve))
    const send = jest
      .fn()
      .mockResolvedValue({ messageId: 'sent' })
      .mockImplementationOnce(() => {
        sendStarted()
        return new Promise(() => {})
      })
    jest.useFakeTimers({ doNotFake: [...REAL_IO_TIMERS] })
    try {
      const run = inlineQueue(
        send,
        ['slow', 'next'],
        Date.now() + 14 * MINUTE_MS
      )
      await started
      jest.advanceTimersByTime(2 * MINUTE_MS - 1)
      await Promise.resolve()
      expect(send).toHaveBeenCalledTimes(1)
      jest.advanceTimersByTime(1)
      await run
    } finally {
      jest.useRealTimers()
    }
    expect(send).toHaveBeenCalledTimes(2)
    expect(digestStates()).toEqual([
      { id: 'next', state: 'sent' },
      { id: 'slow', state: 'uncertain' },
    ])
  })

  it('gives up on a queued send after 2 minutes, records it as uncertain and acks', async () => {
    addEmailSubscriber()
    insertDigest('fan')
    let sendStarted = () => {}
    const started = new Promise<void>((resolve) => (sendStarted = resolve))
    const send = jest.fn(() => {
      sendStarted()
      return new Promise<never>(() => {})
    })

    jest.useFakeTimers({ doNotFake: [...REAL_IO_TIMERS] })
    try {
      const run = consumeDigest(
        { ...t.run(getEnv), EMAIL_FROM: 'site@example.test', EMAIL: { send } },
        'fan'
      )
      await started
      jest.advanceTimersByTime(2 * MINUTE_MS - 1)
      await Promise.resolve()
      expect(digestStates()).toEqual([{ id: 'fan', state: 'sending' }])
      jest.advanceTimersByTime(1)
      const message = await run
      expect(message.ack).toHaveBeenCalledTimes(1)
      expect(message.retry).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
    expect(digestStates()).toEqual([{ id: 'fan', state: 'uncertain' }])
  })

  // A send the provider refuses as rate limited after `ms`.
  const refusedAfter = (ms: number) => {
    let sendStarted = () => {}
    const started = new Promise<void>((resolve) => (sendStarted = resolve))
    const send = jest.fn(() => {
      sendStarted()
      const refusal = Object.assign(new Error('Rate limited'), {
        code: 'E_RATE_LIMIT_EXCEEDED',
      })
      return new Promise<never>((_, reject) =>
        setTimeout(() => reject(refusal), ms)
      )
    })
    return { send, started }
  }

  it('leaves inline digests pending for the recovery cron once the provider refuses one after 30 seconds', async () => {
    addEmailSubscriber('fan')
    insertDigest('fan')
    addEmailSubscriber('pal')
    insertDigest('pal')
    const { send, started } = refusedAfter(31_000)
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})

    jest.useFakeTimers({ doNotFake: [...REAL_IO_TIMERS] })
    try {
      const run = inlineQueue(send, ['fan', 'pal'], Date.now() + 14 * MINUTE_MS)
      await started
      jest.advanceTimersByTime(31_000)
      await run
      expect(send).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toContainEqual(
        expect.objectContaining({
          message:
            'Movement digests paused for email delivery; the recovery cron sends the rest',
          digestId: 'fan',
          pending: 2,
        })
      )
    } finally {
      jest.useRealTimers()
      warn.mockRestore()
    }
    expect(digestStates()).toEqual([
      { id: 'fan', state: 'pending' },
      { id: 'pal', state: 'pending' },
    ])
    expect(
      t.query(
        'select id, retry_not_before_at is not null as cooling from movement_digests order by id'
      )
    ).toEqual([
      { id: 'fan', cooling: 1 },
      { id: 'pal', cooling: 0 },
    ])
  })

  it('backs off a queued digest it could not process, so D1 trouble does not use up its retries', async () => {
    addEmailSubscriber()
    insertDigest('fan')
    const send = jest.fn()
    const d1Down = jest
      .spyOn(t.db, 'multi')
      .mockRejectedValueOnce(new Error('D1_ERROR: Network connection lost'))
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const message = await consumeDigest(
        { ...t.run(getEnv), EMAIL_FROM: 'site@example.test', EMAIL: { send } },
        'fan',
        3
      )
      expect(message.retry).toHaveBeenCalledWith({ delaySeconds: 90 })
      expect(message.ack).not.toHaveBeenCalled()
    } finally {
      d1Down.mockRestore()
      error.mockRestore()
    }
    expect(send).not.toHaveBeenCalled()
    expect(digestStates()).toEqual([{ id: 'fan', state: 'pending' }])
  })

  it.each([false, true])(
    'hands off a definitive refusal when its reset fails (write committed: %s)',
    async (committed) => {
      addEmailSubscriber()
      insertDigest('fan', { queue_published_at: NOW - MINUTE_MS })
      const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
      const write = t.db.oneOrNone.bind(t.db)
      const reset = jest
        .spyOn(t.db, 'oneOrNone')
        .mockImplementationOnce(async (...args) => {
          if (committed) await write(...args)
          throw new Error('D1 reply lost')
        })
      const create = jest.fn()
      const send = jest
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('Rate limited'), {
            code: 'E_RATE_LIMIT_EXCEEDED',
          })
        )
        .mockResolvedValue({ messageId: 'sent' })
      const env = {
        ...t.run(getEnv),
        JOBS: { create },
        EMAIL_FROM: 'site@example.test',
        EMAIL: { send },
      } as unknown as Env
      try {
        const message = await consumeDigest(env, 'fan')
        expect(message.ack).toHaveBeenCalledTimes(1)
        expect(message.retry).not.toHaveBeenCalled()
        const params: DigestRefusalRepair = {
          kind: 'repair-movement-digest-refusal',
          digestId: 'fan',
          sendingAt: NOW,
          retryNotBeforeAt: NOW + MINUTE_MS,
        }
        expect(create).toHaveBeenCalledWith({
          id: `digest-refusal-fan-${NOW}`,
          params,
        })
        await t.run(() => repairMovementDigestRefusal(params))
        await t.run(() => repairMovementDigestRefusal(params))
        expect(
          t.query('select state, retry_not_before_at from movement_digests')
        ).toEqual([{ state: 'pending', retry_not_before_at: NOW + MINUTE_MS }])
        expect(send).toHaveBeenCalledTimes(1)
        clock.mockReturnValue(NOW + MINUTE_MS)
        expect((await consumeDigest(env, 'fan')).ack).toHaveBeenCalled()
        await t.run(() => repairMovementDigestRefusal(params))
        expect(digestStates()).toEqual([{ id: 'fan', state: 'sent' }])
        expect(send).toHaveBeenCalledTimes(2)
      } finally {
        reset.mockRestore()
        clock.mockRestore()
      }
    }
  )

  it.each([
    'first queue publish',
    'second reset',
    'second queue publish',
    'exhausted',
  ])(
    'recovers a refusal after a failed reset and Workflow creation (%s)',
    async (outcome) => {
      addEmailSubscriber()
      insertDigest('fan', { queue_published_at: NOW - MINUTE_MS })
      const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
      const reset = jest
        .spyOn(t.db, 'oneOrNone')
        .mockRejectedValueOnce(new Error('D1 write failed'))
      if (outcome === 'second queue publish' || outcome === 'exhausted')
        reset.mockRejectedValueOnce(new Error('D1 still unavailable'))
      const send = jest
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('Rate limited'), {
            code: 'E_RATE_LIMIT_EXCEEDED',
          })
        )
        .mockResolvedValue({ messageId: 'sent' })
      const publish = jest.fn().mockResolvedValue(undefined)
      if (outcome !== 'first queue publish')
        publish.mockRejectedValueOnce(new Error('queue unavailable'))
      if (outcome === 'exhausted')
        publish.mockRejectedValueOnce(new Error('queue still unavailable'))
      const env = {
        ...t.run(getEnv),
        JOBS: { create: jest.fn().mockRejectedValue(new Error('unavailable')) },
        EMAIL_FROM: 'site@example.test',
        EMAIL: { send },
        EMAIL_QUEUE: {
          send: publish,
          sendBatch: jest.fn(),
          metrics: jest.fn(),
        },
      } as unknown as Env
      const error = jest.spyOn(console, 'error').mockImplementation(() => {})
      const repair = { sendingAt: NOW, retryNotBeforeAt: NOW + MINUTE_MS }
      try {
        const refused = await consumeDigest(env, 'fan', 2)
        expect(publish).toHaveBeenCalledWith(
          { digestId: 'fan', repair },
          { delaySeconds: 60 }
        )
        const usedReset = outcome === 'second reset'
        expect(t.query('select state from movement_digests')).toEqual([
          { state: usedReset ? 'pending' : 'sending' },
        ])
        const queuedRepair = usedReset ? undefined : repair
        if (usedReset || outcome === 'exhausted') {
          expect(refused.retry).toHaveBeenCalledWith({ delaySeconds: 60 })
          expect(refused.ack).not.toHaveBeenCalled()
        } else {
          expect(refused.ack).toHaveBeenCalledTimes(1)
          expect(refused.retry).not.toHaveBeenCalled()
        }

        if (outcome === 'exhausted') {
          expect(
            error.mock.calls.map(([line]) => JSON.parse(line).message)
          ).toContain('Movement digest refusal repair exhausted')
          clock.mockReturnValue(NOW + 3 * HOUR_MS)
          await expireDigestClaims(t.db)
          expect(digestStates()).toEqual([{ id: 'fan', state: 'uncertain' }])
          expect(send).toHaveBeenCalledTimes(1)
          return
        }

        // The original or fresh message honors the persisted cooldown.
        clock.mockReturnValue(NOW + 30_000)
        const repaired = await consumeDigest(env, 'fan', 1, queuedRepair)
        expect(repaired.retry).toHaveBeenCalledWith({ delaySeconds: 30 })
        expect(
          t.query(
            'select state, retry_not_before_at, queue_published_at from movement_digests'
          )
        ).toEqual([
          {
            state: 'pending',
            retry_not_before_at: NOW + MINUTE_MS,
            queue_published_at: NOW - MINUTE_MS,
          },
        ])

        clock.mockReturnValue(NOW + MINUTE_MS)
        expect(
          (await consumeDigest(env, 'fan', 2, queuedRepair)).ack
        ).toHaveBeenCalledTimes(1)
        expect(digestStates()).toEqual([{ id: 'fan', state: 'sent' }])
        expect(send).toHaveBeenCalledTimes(2)
      } finally {
        reset.mockRestore()
        clock.mockRestore()
        error.mockRestore()
      }
    }
  )

  it.each([
    { deadlineInMs: 215_001, sends: false },
    { deadlineInMs: INLINE_START_RESERVE_MS + 1, sends: true },
  ])(
    'starts an inline send only with time to hand off a slow refusal ($deadlineInMs ms left)',
    async ({ deadlineInMs, sends }) => {
      addEmailSubscriber('fan')
      insertDigest('fan')
      const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
      const advance = (ms: number) => clock.mockReturnValue(Date.now() + ms)
      const multi = t.db.multi.bind(t.db)
      const slowClaim = jest
        .spyOn(t.db, 'multi')
        .mockImplementation(async (sql, values) => {
          const result = await multi(sql, values)
          if (sql.includes('returning email_job')) advance(29_999)
          return result
        })
      const oneOrNone = t.db.oneOrNone.bind(t.db)
      const reset = jest
        .spyOn(t.db, 'oneOrNone')
        .mockImplementation(async (sql, values) => {
          if (sql.startsWith('update movement_digests set')) {
            advance(31_000)
            throw new Error('D1 reply lost')
          }
          return oneOrNone(sql, values)
        })
      const send = jest.fn(async () => {
        advance(119_999)
        throw Object.assign(new Error('Rate limited'), {
          code: 'E_RATE_LIMIT_EXCEEDED',
        })
      })
      const create = jest.fn().mockResolvedValue(undefined)
      const env = {
        ...t.run(getEnv),
        JOBS: { create },
        EMAIL_FROM: 'site@example.test',
        EMAIL: { send },
      } as unknown as Env
      const error = jest.spyOn(console, 'error').mockImplementation(() => {})
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const run = runWithContext({ env, waitUntil: () => {} }, () =>
          queueReal(['fan'], { invocationDeadlineAt: NOW + deadlineInMs })
        )
        if (sends) {
          // The extended reserve leaves enough time for Workflow creation.
          // The refusal leaves the digest for the recovery cron.
          await expect(run).resolves.toBeUndefined()
          expect(create).toHaveBeenCalledTimes(1)
        } else {
          await expect(run).rejects.toThrow(
            'Movement digests deferred at the time limit (1 pending)'
          )
          expect(send).not.toHaveBeenCalled()
        }
      } finally {
        slowClaim.mockRestore()
        reset.mockRestore()
        clock.mockRestore()
        error.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it('moves on when republishing a digest waiting for an older claim hangs', async () => {
    addWaitingDigest('fan', NOW)
    let publishStarted = () => {}
    const started = new Promise<void>((resolve) => (publishStarted = resolve))
    const publish = jest.fn(() => {
      publishStarted()
      return new Promise<never>(() => {})
    })
    const env: Env = {
      ...t.run(getEnv),
      EMAIL_FROM: 'site@example.test',
      EMAIL_QUEUE: { send: publish, sendBatch: jest.fn(), metrics: jest.fn() },
    }
    jest.useFakeTimers({ doNotFake: [...REAL_IO_TIMERS] })
    try {
      const run = consumeDigest(env, 'fan')
      await started
      jest.advanceTimersByTime(30_000)
      const waiting = await run
      expect(waiting.retry).toHaveBeenCalledWith({
        delaySeconds: expect.any(Number),
      })
      expect(waiting.ack).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  it('retries a queued digest refused by the provider after 30 seconds', async () => {
    addEmailSubscriber()
    market('q', 1)
    movement('late', 'q', HOUR_MS, false, 0.6)
    insertDigest('fan', { movement_ids: ['late'] })
    const { send, started } = refusedAfter(31_000)

    jest.useFakeTimers({ doNotFake: [...REAL_IO_TIMERS] })
    try {
      const run = consumeDigest(
        {
          ...t.run(getEnv),
          EMAIL_FROM: 'site@example.test',
          EMAIL: { send },
        },
        'fan'
      )
      await started
      jest.advanceTimersByTime(31_000)
      const message = await run
      expect(message.retry).toHaveBeenCalledWith({ delaySeconds: 60 })
      expect(message.ack).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
    expect(digestStates()).toEqual([{ id: 'fan', state: 'pending' }])
    expect(
      t.query('select destination from contract_movement_notifications')
    ).toEqual([{ destination: 'browser' }])
  })

  it.each([29_000, 31_000])(
    'rechecks the inline send budget after a claim taking %i ms',
    async (claimMs) => {
      addEmailSubscriber('fan')
      insertDigest('fan')
      const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
      const multi = t.db.multi.bind(t.db)
      const slowDb = jest
        .spyOn(t.db, 'multi')
        .mockImplementation(async (sql, values) => {
          const result = await multi(sql, values)
          const delay = sql.includes('returning email_job') ? claimMs : 30_000
          clock.mockReturnValue(Date.now() + delay)
          return result
        })
      // A send that finishes just inside its 2-minute timeout.
      const send = jest.fn(async () => {
        clock.mockReturnValue(Date.now() + 119_000)
        return { messageId: 'sent' }
      })
      try {
        const sendDeadline = NOW + INLINE_CLAIM_RESERVE_MS + 1000
        const deadline = sendDeadline + D1_OPERATION_BUDGET_MS
        // slowDb also gives the lease acquire its full 30 seconds.
        const run = inlineQueue(send, ['fan'], deadline)
        if (claimMs === 29_000) {
          await run
          expect(send).toHaveBeenCalledTimes(1)
          expect(Date.now()).toBe(deadline - 118_000)
          expect(digestStates()).toEqual([{ id: 'fan', state: 'sent' }])
        } else {
          await expect(run).rejects.toThrow(
            new JobDeferredError(
              'Movement digests deferred at the time limit (1 pending)'
            )
          )
          expect(send).not.toHaveBeenCalled()
          expect(
            t.query('select state, sending_at from movement_digests')
          ).toEqual([{ state: 'pending', sending_at: null }])
        }
      } finally {
        slowDb.mockRestore()
        clock.mockRestore()
      }
    }
  )

  it('can take over an expired inline lease and release only its own lease', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const leaseKey = 'inline-movement-digest-delivery'
    try {
      addEmailSubscriber('fan')
      insertDigest('fan')
      t.insert('scheduler_info', {
        job_name: leaseKey,
        lease_until: NOW + MINUTE_MS,
        lease_owner: 'abandoned',
      })
      const readLease = () =>
        t.db.manyOrNone(
          'select lease_owner, lease_until from scheduler_info where job_name = $1',
          [leaseKey]
        )
      const send = jest.fn(async () => {
        expect(await readLease()).toEqual([
          {
            lease_owner: expect.not.stringMatching(/^abandoned$/),
            lease_until: NOW + 15 * MINUTE_MS + D1_OPERATION_BUDGET_MS,
          },
        ])
        // A successor takes the lease after expiry before this release runs.
        const successorUntil = NOW + 30 * MINUTE_MS
        clock.mockReturnValue(NOW + 16 * MINUTE_MS)
        await t.db.none(
          'update scheduler_info set lease_owner = $1, lease_until = $2 where job_name = $3',
          ['successor', successorUntil, leaseKey]
        )
        return { messageId: 'sent' }
      })

      await expect(
        inlineQueue(send, ['fan'], NOW + 15 * MINUTE_MS)
      ).rejects.toThrow(
        new JobDeferredError('Inline movement digest delivery busy (1 pending)')
      )
      expect(send).not.toHaveBeenCalled()
      clock.mockReturnValue(NOW + MINUTE_MS)
      await inlineQueue(send, ['fan'], NOW + 15 * MINUTE_MS)
      expect(send).toHaveBeenCalledTimes(1)
      expect(await readLease()).toEqual([
        { lease_owner: 'successor', lease_until: NOW + 30 * MINUTE_MS },
      ])
    } finally {
      clock.mockRestore()
      warn.mockRestore()
    }
  })

  it('lets a retry of the same run take back its inline lease', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const leaseKey = 'inline-movement-digest-delivery'
    try {
      addEmailSubscriber('fan')
      insertDigest('fan')
      // An earlier attempt of the daily run was evicted while holding it.
      t.insert('scheduler_info', {
        job_name: leaseKey,
        lease_until: NOW + 10 * MINUTE_MS,
        lease_owner: 'daily-run',
        lease_attempt: 'evicted-attempt',
      })
      const readLease = () =>
        t.db.one(
          'select lease_owner, lease_until, lease_attempt from scheduler_info where job_name = $1',
          [leaseKey]
        )
      let heldLease: Awaited<ReturnType<typeof readLease>> | undefined
      const send = jest.fn(async () => {
        heldLease = await readLease()
        return { messageId: 'sent' }
      })

      await expect(
        inlineQueue(send, ['fan'], NOW + 15 * MINUTE_MS, 'another-run')
      ).rejects.toThrow(
        new JobDeferredError('Inline movement digest delivery busy (1 pending)')
      )
      expect(send).not.toHaveBeenCalled()
      await inlineQueue(send, ['fan'], NOW + 15 * MINUTE_MS, 'daily-run')
      expect(send).toHaveBeenCalledTimes(1)
      expect(heldLease).toEqual({
        lease_owner: 'daily-run',
        lease_until: NOW + 15 * MINUTE_MS + D1_OPERATION_BUDGET_MS,
        lease_attempt: expect.any(String),
      })
      expect(heldLease?.lease_attempt).not.toBe('evicted-attempt')
      expect(digestStates()).toEqual([{ id: 'fan', state: 'sent' }])
      expect(await readLease()).toEqual({
        lease_owner: null,
        lease_until: null,
        lease_attempt: null,
      })
    } finally {
      clock.mockRestore()
      warn.mockRestore()
    }
  })

  it('keeps a newer lease when an earlier attempt of the same run releases', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    for (const id of ['first', 'second']) {
      addEmailSubscriber(id)
      insertDigest(id)
    }
    const readAttempt = () =>
      t.db.one<{ lease_attempt: string | null }>(
        'select lease_attempt from scheduler_info where job_name = $1',
        ['inline-movement-digest-delivery']
      )
    const firstStarted = signal()
    const firstFinish = signal()
    const secondStarted = signal()
    const secondFinish = signal()
    const send = jest
      .fn()
      .mockImplementationOnce(async () => {
        firstStarted.resolve()
        await firstFinish.promise
        return { messageId: 'first-sent' }
      })
      .mockImplementationOnce(async () => {
        secondStarted.resolve()
        await secondFinish.promise
        return { messageId: 'second-sent' }
      })
    const deadlineAt = NOW + 15 * MINUTE_MS
    const first = inlineQueue(send, ['first'], deadlineAt, 'daily-run')
    let second: Promise<void> | undefined
    try {
      await Promise.race([firstStarted.promise, first])
      const initial = await readAttempt()
      second = inlineQueue(send, ['second'], deadlineAt, 'daily-run')
      await Promise.race([secondStarted.promise, second])
      const successor = await readAttempt()
      expect(successor.lease_attempt).toEqual(expect.any(String))
      expect(successor).not.toEqual(initial)

      firstFinish.resolve()
      await first
      expect(await readAttempt()).toEqual(successor)
      secondFinish.resolve()
      await second
      expect(await readAttempt()).toEqual({ lease_attempt: null })
      expect(digestStates()).toEqual([
        { id: 'first', state: 'sent' },
        { id: 'second', state: 'sent' },
      ])
    } finally {
      firstFinish.resolve()
      secondFinish.resolve()
      await Promise.allSettled([first, second])
      clock.mockRestore()
    }
  })

  it('releases the inline lease when the reply to taking it is lost', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      addEmailSubscriber('fan')
      insertDigest('fan')
      const multi = t.db.multi.bind(t.db)
      const lostReply = jest
        .spyOn(t.db, 'multi')
        .mockImplementationOnce(async (sql, values) => {
          await multi(sql, values)
          throw new Error('D1 reply lost')
        })
      const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
      await expect(
        inlineQueue(send, ['fan'], NOW + 15 * MINUTE_MS)
      ).rejects.toThrow('D1 reply lost')
      lostReply.mockRestore()
      expect(send).not.toHaveBeenCalled()
      expect(
        t.query(
          "select lease_owner, lease_until from scheduler_info where job_name = 'inline-movement-digest-delivery'"
        )
      ).toEqual([{ lease_owner: null, lease_until: null }])

      // Recovery need not wait for the lost lease to run out.
      await runWithContext({ env: inlineEnv(send), waitUntil: () => {} }, () =>
        recoverPendingMovementDigests({})
      )
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      clock.mockRestore()
      warn.mockRestore()
    }
  })

  it('rejects an inline acquire that reaches D1 after the timeout and cleanup', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    jest.useFakeTimers({ doNotFake: [...REAL_IO_TIMERS] })
    const multi = t.db.multi.bind(t.db)
    const sqlite = t.sqlite as typeof t.sqlite & Pick<DatabaseSync, 'function'>
    let databaseTime = new Date().getTime()
    sqlite.function('unixepoch', { varargs: true }, () => databaseTime / 1000)
    const resumeWrite = signal()
    const writeStarted = signal()
    let lateWrite: Promise<unknown[][]> | undefined
    const delayedAcquire = jest
      .spyOn(t.db, 'multi')
      .mockImplementationOnce((query, values) => {
        const write = resumeWrite.promise.then(() => multi(query, values))
        lateWrite = write
        writeStarted.resolve()
        return write
      })
    try {
      addEmailSubscriber('fan')
      insertDigest('fan')
      const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
      const timedOut = expect(
        inlineQueue(send, ['fan'], NOW + 15 * MINUTE_MS)
      ).rejects.toThrow('Timed out acquiring the inline movement digest lease')
      await writeStarted.promise
      jest.advanceTimersByTime(D1_OPERATION_BUDGET_MS)
      await timedOut

      // The cleanup completed with no lease to clear. The original statement
      // now reaches D1 and must be rejected by the database-side cutoff.
      databaseTime += D1_OPERATION_BUDGET_MS
      resumeWrite.resolve()
      const [inserted, [status]] = (await lateWrite) as [
        unknown[],
        { late: unknown }[]
      ]
      expect(inserted).toEqual([])
      expect(status.late).toBeTruthy()
      expect(send).not.toHaveBeenCalled()
      databaseTime = new Date().getTime()
      await inlineQueue(send, ['fan'], NOW + 15 * MINUTE_MS, 'next-run')
      expect(digestStates()).toEqual([{ id: 'fan', state: 'sent' }])
    } finally {
      resumeWrite.resolve()
      await lateWrite?.catch(() => {})
      delayedAcquire.mockRestore()
      jest.useRealTimers()
      clock.mockRestore()
    }
  })

  it('reports an inline acquire that D1 reaches past its cutoff as a timeout', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      addEmailSubscriber('fan')
      insertDigest('fan')
      // D1 runs the acquire more than 25 seconds after it was sent.
      const sqlite = t.sqlite as typeof t.sqlite &
        Pick<DatabaseSync, 'function'>
      sqlite.function(
        'unixepoch',
        { varargs: true },
        () => (new Date().getTime() + 26_000) / 1000
      )
      const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
      const run = inlineQueue(send, ['fan'], NOW + 15 * MINUTE_MS)
      await expect(run).rejects.toThrow(
        'Timed out acquiring the inline movement digest lease'
      )
      await expect(run).rejects.not.toBeInstanceOf(JobDeferredError)
      expect(send).not.toHaveBeenCalled()
      expect(
        t.query(
          "select job_name from scheduler_info where job_name = 'inline-movement-digest-delivery'"
        )
      ).toEqual([])
    } finally {
      clock.mockRestore()
    }
  })

  it('logs why inline recovery left digests pending', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      addEmailSubscriber('fan')
      insertDigest('fan')
      // A sender evicted while holding the lease leaves it until it runs out.
      t.insert('scheduler_info', {
        job_name: 'inline-movement-digest-delivery',
        lease_until: NOW + 15 * MINUTE_MS,
        lease_owner: 'evicted',
      })
      const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
      await runWithContext({ env: inlineEnv(send), waitUntil: () => {} }, () =>
        recoverPendingMovementDigests({})
      )
      expect(send).not.toHaveBeenCalled()
      expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
        expect.objectContaining({
          message:
            'Inline movement digest delivery busy; leaving digests pending',
          leaseUntil: NOW + 15 * MINUTE_MS,
        }),
      ])
    } finally {
      clock.mockRestore()
      warn.mockRestore()
    }
  })

  it.each([true, false])(
    'keeps the contention outcome when the lease status read crosses cutoff (daily run: %s)',
    async (dailyRunActive) => {
      const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      const info = jest.spyOn(console, 'info').mockImplementation(() => {})
      const prepare = t.sqlite.prepare.bind(t.sqlite)
      const prepareSpy = jest.spyOn(t.sqlite, 'prepare')
      try {
        addEmailSubscriber('fan')
        insertDigest('fan')
        const leaseUntil = NOW + 15 * MINUTE_MS
        t.insert('scheduler_info', {
          job_name: 'inline-movement-digest-delivery',
          lease_until: leaseUntil,
          lease_owner: 'other-run',
        })
        if (dailyRunActive) {
          t.insert('scheduler_info', {
            job_name: 'send-unseen-notifications',
            lease_until: leaseUntil,
            lease_owner: 'daily-run',
          })
        }

        const cutoff = new Date().getTime() + D1_OPERATION_BUDGET_MS - 5000
        const beforeCutoff = cutoff - 1000
        const afterCutoff = cutoff + 1000
        let databaseTime = beforeCutoff
        const clockReads: number[] = []
        const sqlite = t.sqlite as typeof t.sqlite &
          Pick<DatabaseSync, 'function'>
        // Keep the clock fixed within each statement, like SQLite's built-in
        // clock, even if the upsert evaluates the expression multiple times.
        prepareSpy.mockImplementation((sql) => {
          if (sql.includes(' as late,')) databaseTime = afterCutoff
          return prepare(sql)
        })
        sqlite.function('unixepoch', { varargs: true }, () => {
          clockReads.push(databaseTime)
          return databaseTime / 1000
        })
        const send = jest.fn()
        await runWithContext(
          { env: inlineEnv(send), waitUntil: () => {} },
          () => recoverPendingMovementDigests({ runId: 'recovery-run' })
        )
        expect(clockReads[0]).toBe(beforeCutoff)
        expect(clockReads.at(-1)).toBe(afterCutoff)
        expect(send).not.toHaveBeenCalled()
        if (dailyRunActive) {
          expect(info.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
            expect.objectContaining({
              message:
                'Inline movement digest recovery yields to the daily run',
            }),
          ])
          expect(warn).not.toHaveBeenCalled()
        } else {
          expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
            expect.objectContaining({
              message:
                'Inline movement digest delivery busy; leaving digests pending',
              leaseUntil,
            }),
          ])
          expect(info).not.toHaveBeenCalled()
        }
      } finally {
        prepareSpy.mockRestore()
        clock.mockRestore()
        warn.mockRestore()
        info.mockRestore()
      }
    }
  )

  it('leaves inline recovery to the daily run while it holds its lease', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    const info = jest.spyOn(console, 'info').mockImplementation(() => {})
    try {
      addEmailSubscriber('fan')
      insertDigest('fan', { day: instanceDateString(new Date(NOW - DAY_MS)) })
      // The daily run is still building today's digests.
      t.insert('scheduler_info', {
        job_name: 'send-unseen-notifications',
        lease_until: NOW + MINUTE_MS,
        lease_owner: 'daily-run',
      })
      const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
      const recover = () =>
        runWithContext({ env: inlineEnv(send), waitUntil: () => {} }, () =>
          recoverPendingMovementDigests({})
        )
      await recover()
      expect(send).not.toHaveBeenCalled()
      expect(
        t.query(
          "select job_name from scheduler_info where job_name = 'inline-movement-digest-delivery'"
        )
      ).toEqual([])
      expect(info.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
        expect.objectContaining({
          message: 'Inline movement digest recovery yields to the daily run',
        }),
      ])

      clock.mockReturnValue(NOW + 2 * MINUTE_MS)
      await recover()
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      clock.mockRestore()
      info.mockRestore()
    }
  })

  it('stops recovery from claiming an older digest after the daily run starts', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    const yesterday = instanceDateString(new Date(NOW - DAY_MS))
    addEmailSubscriber('first')
    insertDigest('first', { day: yesterday })
    addEmailSubscriber('next')
    insertDigest('next', { id: 'next-yesterday', day: yesterday })
    const beganSending = signal()
    const finishSending = signal()
    const send = jest
      .fn()
      .mockImplementationOnce(async () => {
        beganSending.resolve()
        await finishSending.promise
        return { messageId: 'sent' }
      })
      .mockResolvedValue({ messageId: 'sent' })
    const recovery = runWithContext(
      { env: inlineEnv(send), waitUntil: () => {} },
      () => recoverPendingMovementDigests({ runId: 'recovery-run' })
    )
    try {
      await Promise.race([beganSending.promise, recovery])
      const deadlineAt = NOW + 15 * MINUTE_MS
      t.insert('scheduler_info', {
        job_name: 'send-unseen-notifications',
        lease_until: deadlineAt,
        lease_owner: 'daily-run',
      })
      finishSending.resolve()
      await recovery
      expect(send).toHaveBeenCalledTimes(1)
      expect(
        t.query(
          "select state from movement_digests where id = 'next-yesterday'"
        )
      ).toEqual([{ state: 'pending' }])

      insertDigest('next')
      await inlineQueue(send, ['next'], deadlineAt, 'daily-run')
      expect(send.mock.calls.map(([email]) => email.to)).toEqual([
        'first@example.test',
        'next@example.test',
      ])
      expect(digestStates()).toEqual([{ id: 'next', state: 'sent' }])
    } finally {
      finishSending.resolve()
      await recovery.catch(() => {})
      clock.mockRestore()
    }
  })

  it('lists members whose last digest went out longest ago, or never, first', async () => {
    const yesterday = instanceDateString(new Date(NOW - DAY_MS))
    for (const userId of ['a-recent', 'b-long-ago', 'c-never', 'd-uncertain']) {
      addEmailSubscriber(userId)
      insertDigest(userId)
    }
    const sentBefore = (userId: string, at: number, state = 'sent') => {
      insertDigest(userId, {
        id: `${userId}-before`,
        day: yesterday,
        state: 'sending',
        sending_at: at - 1000,
      })
      t.sqlite
        .prepare(
          'update movement_digests set state = ?, delivery_outcome_at = ? where id = ?'
        )
        .all(state, state === 'sent' ? at : null, `${userId}-before`)
    }
    sentBefore('a-recent', NOW - HOUR_MS)
    sentBefore('b-long-ago', NOW - 2 * DAY_MS)
    sentBefore('d-uncertain', NOW - 3 * DAY_MS, 'uncertain')

    expect(
      await pruneAndListPendingMovementDigests(
        t.db,
        instanceDateString(new Date(NOW - 3 * DAY_MS))
      )
    ).toEqual(['c-never', 'd-uncertain', 'b-long-ago', 'a-recent'])
  })

  it('serves the ninth group before repeating the first after digest cleanup', async () => {
    const groups = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']
    groups.forEach(addEmailSubscriber)
    const sentTo: string[] = []
    for (let offset = 0; offset < groups.length; offset++) {
      const now = Date.parse('2026-07-15T20:00:00Z') + offset * DAY_MS
      const day = instanceDateString(new Date(now))
      await deleteFinishedRecords(t.db, now)
      for (const group of groups) {
        insertDigest(group, { id: `${group}-${day}`, day })
      }
      const [first] = await pruneAndListPendingMovementDigests(t.db, day)
      const group = first[0]
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
      try {
        const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
        await inlineQueue(send, [first], now + 15 * MINUTE_MS)
        expect(send).toHaveBeenCalledTimes(1)
        sentTo.push(group)
      } finally {
        clock.mockRestore()
      }
    }
    expect(sentTo).toEqual(groups)
    expect(
      t.query("select id from movement_digests where id = 'a-2026-07-15'")
    ).toEqual([])
  })

  it('stops a slow second pass before starting another digest', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(NOW)
    try {
      addWaitingDigest('a', NOW - 3 * HOUR_MS + 7 * MINUTE_MS)
      addWaitingDigest('b', NOW - 3 * HOUR_MS + 7 * MINUTE_MS)
      jest.mocked(sleep).mockImplementationOnce(async (ms) => {
        t.sqlite.exec(
          `update movement_digests set state = 'failed', email_job = 'null'
           where id in ('a-yesterday', 'b-yesterday')`
        )
        clock.mockReturnValue(NOW + ms)
      })
      const send = jest.fn(async () => {
        clock.mockReturnValue(NOW + 9 * MINUTE_MS)
        return { messageId: 'sent' }
      })

      await expect(
        inlineQueue(
          send,
          ['a', 'b'],
          NOW + 9 * MINUTE_MS + INLINE_CLAIM_RESERVE_MS
        )
      ).rejects.toThrow(
        new JobDeferredError(
          'Movement digests deferred at the time limit (1 pending)'
        )
      )
      expect(sleep).toHaveBeenCalledTimes(1)
      expect(sleep).toHaveBeenCalledWith(7 * MINUTE_MS)
      expect(send).toHaveBeenCalledTimes(1)
      expect(digestStates()).toEqual([
        { id: 'a', state: 'sent' },
        { id: 'b', state: 'pending' },
      ])
    } finally {
      clock.mockRestore()
    }
  })

  it.each([
    { state: 'sent', remainingMs: 5000 },
    { state: 'sent', remainingMs: 0 },
    { state: 'uncertain', remainingMs: 5000 },
  ])(
    'uses the $state provider outcome time with $remainingMs ms left in the cooldown',
    async ({ state, remainingMs }) => {
      const outcomeAt = NOW - 12 * HOUR_MS + remainingMs
      const sendingAt = outcomeAt - 10_000
      const clock = jest.spyOn(Date, 'now').mockReturnValue(sendingAt)
      try {
        const { send, env, todaysDigest, subjects } = withYesterdaysDigest()
        send.mockImplementationOnce(async () => {
          clock.mockReturnValue(outcomeAt)
          if (state === 'uncertain') throw new Error('provider response lost')
          return { messageId: 'sent' }
        })

        await consumeDigest(env, 'yesterday')
        expect(
          t.query(
            `select state, sending_at, delivery_outcome_at from movement_digests
           where id = 'yesterday'`
          )
        ).toEqual([
          { state, sending_at: sendingAt, delivery_outcome_at: outcomeAt },
        ])

        clock.mockReturnValue(NOW)
        await t.run(() =>
          sendUnseenMarketMovementNotifications({ startedAt: NOW })
        )
        expect(
          (await consumeDigest(env, todaysDigest())).ack
        ).toHaveBeenCalledTimes(1)
        expect(subjects()).toEqual(
          remainingMs > 0
            ? ["Yesterday's digest"]
            : ["Yesterday's digest", 'Questions you follow are moving']
        )
      } finally {
        clock.mockRestore()
      }
    }
  )

  it.each([
    { state: 'sent', hoursAgo: 13, sendsToday: true },
    { state: 'sent', hoursAgo: 11, sendsToday: false },
    { state: 'uncertain', hoursAgo: 1, sendsToday: false },
  ])(
    'uses the claim time for a legacy digest ($state $hoursAgo hours ago)',
    async ({ state, hoursAgo, sendsToday }) => {
      const { env, todaysDigest, subjects } = withYesterdaysDigest({
        state,
        sending_at: Date.now() - hoursAgo * HOUR_MS,
      })
      await t.run(() =>
        sendUnseenMarketMovementNotifications({ startedAt: NOW })
      )
      expect((await consumeDigest(env, todaysDigest())).ack).toHaveBeenCalled()
      expect(subjects()).toEqual(
        sendsToday ? ['Questions you follow are moving'] : []
      )
    }
  )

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
      [['two-days'], {}],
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
      expect(queueMovementDigests).toHaveBeenCalledWith(['digest'], {})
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
