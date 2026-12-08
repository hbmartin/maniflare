import {
  createExecutionContext,
  createMessageBatch,
  createScheduledController,
  env,
  getQueueResult,
  introspectWorkflow,
  introspectWorkflowInstance,
  waitOnExecutionContext,
} from 'cloudflare:test'
import { exports, type WorkflowStep } from 'cloudflare:workers'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import type { JobStatus } from 'common/api/admin-types'
import { seasonAt } from 'common/leagues'
import { HOUR_MS, MINUTE_MS } from 'common/util/time'
import { QUEUED_EMAIL_RESERVE_MS } from 'shared/email/consumer'
import type { EmailJob } from 'shared/email/send'
import {
  JobDeferredError,
  QUEUE_CONSUMER_WALL_TIME_MS,
} from 'shared/jobs/budget'
import type { Env } from 'shared/runtime/env'
import worker from '../api-only'
import { JobWorkflow } from '../background'
import { backgroundOrigin } from '../origin'
import { creatorOf, seedBet, seedMarket } from './fixtures'
import {
  apiCall,
  call,
  captureLogs,
  json,
  logsOf,
  member,
  ORIGIN,
  operatorMember,
  seed,
  settle,
  type Member,
} from './helpers'

// The cron trigger's minute, the jobs Workflow, the admin Jobs and Stats
// endpoints, browser events, unsubscribe links and the email queue, through
// the Worker. The steps share one database and run in order.

// 02:30 in Los Angeles (PDT): refresh-achievements (a Workflow job) is due,
// and so are the every-minute inline jobs.
const AT = Date.parse('2026-07-15T09:30:00Z')

type SchedulerRow = {
  job_name: string
  last_slot: number | null
  last_start_time: number | null
  last_end_time: number | null
  lease_until: number | null
  last_error: string | null
}
// The Worker's handlers take the backend's Env, which types the Durable
// Object stubs more loosely than the generated test Env.
const workerEnv = env as unknown as Env

/** One firing of the cron trigger, waiting for what it left running. */
async function fire(scheduledTime: number, cronEnv = workerEnv) {
  const ctx = createExecutionContext()
  await worker.scheduled(
    createScheduledController({ scheduledTime, cron: '* * * * *' }),
    cronEnv,
    ctx
  )
  await waitOnExecutionContext(ctx)
}

const schedulerRow = (job: string) =>
  env.DB.prepare(`select * from scheduler_info where job_name = ?`)
    .bind(job)
    .first<SchedulerRow>()

beforeAll(captureLogs)

describe('scheduled jobs', () => {
  let operator: Member
  let alice: Member

  beforeAll(async () => {
    operator = await operatorMember()
    alice = await member('alice')
  })

  it('runs the minute’s inline jobs and starts its Workflow jobs', async () => {
    const instance = await introspectWorkflowInstance(
      env.JOBS,
      `refresh-achievements-${AT}`
    )
    try {
      await fire(AT)

      // An inline job ran in the invocation.
      const inline = await schedulerRow('expire-limit-orders')
      expect(inline).toMatchObject({
        last_slot: AT,
        lease_until: null,
        last_error: null,
      })
      expect(inline?.last_end_time).toEqual(expect.any(Number))
      // A job not due wasn't touched.
      expect(await schedulerRow('send-unseen-notifications')).toBeNull()

      await instance.waitForStatus('complete')
      expect(await instance.getOutput()).toBe('done')
      const row = await schedulerRow('refresh-achievements')
      expect(row).toMatchObject({ last_slot: AT, last_error: null })
      expect(row?.last_end_time).toEqual(expect.any(Number))
    } finally {
      await instance.dispose()
    }
  })

  it("starts a new instance's leagues in the current month's season", async () => {
    // auto-leagues-cycle ran in the firing above.
    const seasons = await env.DB.prepare(
      `select season, status, end_time from leagues_season_end_times`
    ).all<{ season: number; status: string; end_time: number }>()
    expect(seasons.results).toEqual([
      {
        season: seasonAt(Date.now()),
        status: 'active',
        end_time: expect.any(Number),
      },
    ])
    expect(seasons.results[0].end_time).toBeGreaterThan(Date.now())
  })

  it('runs a firing delivered twice once', async () => {
    const before = await schedulerRow('expire-limit-orders')
    await fire(AT)
    expect(await schedulerRow('expire-limit-orders')).toEqual(before)
  })

  it('lists the jobs for Admins, with their last runs', async () => {
    const { jobs } = await json<{ jobs: JobStatus[] }>(
      await apiCall(operator, 'admin-jobs')
    )
    const job = jobs.find((j) => j.name === 'refresh-achievements')
    expect(job).toMatchObject({
      schedule: '0 30 2 * * *',
      mode: 'workflow',
      running: false,
      lastError: null,
    })
    expect(job?.lastEndTime).toEqual(expect.any(Number))
    await json(await apiCall(alice, 'admin-jobs'), 403)
  })

  it('runs a job now, for Admins', async () => {
    const workflows = await introspectWorkflow(env.JOBS)
    try {
      const { instanceId } = await json<{ instanceId: string }>(
        await apiCall(operator, 'admin-run-job', { name: 'unban-users' })
      )
      expect(instanceId).toMatch(/^unban-users-manual-[0-9a-f-]+$/)
      const [instance] = await workflows.get()
      await instance.waitForStatus('complete')
      expect(await instance.getOutput()).toBe('done')
    } finally {
      await workflows.dispose()
    }

    await json(await apiCall(operator, 'admin-run-job', { name: 'nope' }), 404)
    await json(
      await apiCall(alice, 'admin-run-job', { name: 'unban-users' }),
      403
    )

    // Not while it runs.
    await env.DB.prepare(
      `update scheduler_info set lease_until = ? where job_name = 'unban-users'`
    )
      .bind(Date.now() + MINUTE_MS)
      .run()
    await json(
      await apiCall(operator, 'admin-run-job', { name: 'unban-users' }),
      409
    )
    await env.DB.prepare(
      `update scheduler_info set lease_until = null where job_name = 'unban-users'`
    ).run()
  })

  it('lets go of a job once its Workflow run has failed for good', async () => {
    const workflows = await introspectWorkflow(env.JOBS)
    try {
      await workflows.modifyAll(async (m) => {
        await m.disableRetryDelays()
        await m.mockStepError(
          { name: 'refresh-achievements' },
          new Error('D1 was unhappy')
        )
      })
      await json(
        await apiCall(operator, 'admin-run-job', {
          name: 'refresh-achievements',
        })
      )
      const [instance] = await workflows.get()
      await instance.waitForStatus('errored')
      expect(await schedulerRow('refresh-achievements')).toMatchObject({
        lease_until: null,
      })
    } finally {
      await workflows.dispose()
    }
  })

  it.each([
    ['unban-users', 1, 'errored'],
    ['refresh-achievements', 2, 'complete'],
  ] as const)(
    'applies the retry policy to %s when its step times out',
    async (job, timeouts, status) => {
      const workflows = await introspectWorkflow(env.JOBS)
      try {
        await workflows.modifyAll(async (m) => {
          await m.disableRetryDelays()
          await m.forceStepTimeout({ name: job }, timeouts)
        })
        await json(await apiCall(operator, 'admin-run-job', { name: job }))
        const [instance] = await workflows.get()
        await instance.waitForStatus(status)
        expect(await schedulerRow(job)).toMatchObject({ lease_until: null })
      } finally {
        await workflows.dispose()
      }
    }
  )

  it('counts activity for Admins', async () => {
    const stats = await json(await apiCall(operator, 'admin-stats'))
    expect(stats).toMatchObject({
      users: 2,
      newUsers: { day: 2, week: 2, month: 2 },
      bets: { day: 0, week: 0, month: 0 },
      pendingInvitations: 0,
    })
    await json(await apiCall(alice, 'admin-stats'), 403)
  })

  it('takes batches of browser events', async () => {
    const events = [
      { name: 'view market', contractId: 'c1' },
      { name: 'click' },
    ]
    expect(
      await json(await apiCall(alice, 'track-events', { events }))
    ).toEqual({ success: true })
    const tooMany = Array.from({ length: 51 }, () => ({ name: 'click' }))
    await json(await apiCall(alice, 'track-events', { events: tooMany }), 400)
    await json(await apiCall(null, 'track-events', { events }), 401)
  })

  it('answers unsubscribe links without a session', async () => {
    const response = await call(
      `/api/unsubscribe?id=${alice.id}&type=opt_out_all&sig=v1.wrong`
    )
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('notification settings')
  })

  it('remembers where requests come to, for links made without one', async () => {
    // The requests above came to ORIGIN.
    expect(await env.KV.get('instance-origin')).toBe(ORIGIN)
    expect(await backgroundOrigin(workerEnv)).toBe(ORIGIN)
    // Requests elsewhere that the API didn't accept as a member's, cookie or
    // not, change nothing.
    const elsewhere = 'https://maniflare.someone.workers.dev'
    for (const path of ['/api/v0/me', '/api/health', '/api/auth/get-session'])
      await exports.default.fetch(
        new Request(elsewhere + path, {
          headers: { cookie: 'maniflare.session_token=made.up' },
        })
      )
    await settle()
    expect(await env.KV.get('instance-origin')).toBe(ORIGIN)
    // INSTANCE_URL, when set, says instead.
    expect(
      await backgroundOrigin({
        ...workerEnv,
        INSTANCE_URL: 'https://markets.example.com',
      })
    ).toBe('https://markets.example.com')
  })

  it('sends queued emails (to the log, here)', async () => {
    const before = logsOf('email').length
    const batch = createMessageBatch<EmailJob>('maniflare-email', [
      {
        id: 'm1',
        timestamp: new Date(),
        attempts: 1,
        body: {
          to: 'alice@example.test',
          subject: 'Your question has closed',
          template: 'market-close',
          data: {
            name: 'Alice',
            question: 'Will it?',
            volume: 'M100',
            url: 'https://maniflare.test/alice/will-it',
          },
          origin: 'https://maniflare.test',
        },
      },
    ])
    const ctx = createExecutionContext()
    await worker.queue(batch, workerEnv, ctx)
    const result = await getQueueResult(batch, ctx)
    expect(result.explicitAcks).toEqual(['m1'])
    const [logged] = logsOf('email').slice(before)
    expect(logged).toMatchObject({
      to: 'alice@example.test',
      subject: 'Your question has closed',
    })
    expect(logged.text).toContain(
      'Will it?: https://maniflare.test/alice/will-it'
    )
  })

  it('renders a queued email with the origin it was queued from, without reading KV', async () => {
    const before = logsOf('email').length
    const kvGet = vi.fn()
    const batch = createMessageBatch<EmailJob>('maniflare-email', [
      {
        id: 'queued-origin',
        timestamp: new Date(),
        attempts: 1,
        body: {
          to: 'alice@example.test',
          subject: 'Your question has closed',
          template: 'market-close',
          data: {
            name: 'Alice',
            question: 'Will it?',
            volume: 'M100',
            url: 'https://maniflare.test/alice/will-it',
          },
          origin: 'https://queued.example',
        },
      },
    ])
    const ctx = createExecutionContext()
    await worker.queue(
      batch,
      {
        ...workerEnv,
        INSTANCE_URL: undefined,
        KV: { get: kvGet } as unknown as Env['KV'],
      },
      ctx
    )
    expect((await getQueueResult(batch, ctx)).explicitAcks).toEqual([
      'queued-origin',
    ])
    expect(kvGet).not.toHaveBeenCalled()
    const [logged] = logsOf('email').slice(before)
    expect(logged.text).toContain('https://queued.example')
  })

  it('accounts for startup time and hands back a message at the cutoff without reading KV', async () => {
    const start = Date.now()
    const cutoff = start + QUEUE_CONSUMER_WALL_TIME_MS - QUEUED_EMAIL_RESERVE_MS
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(cutoff)
      .mockReturnValueOnce(start)
    const kvGet = vi.fn()
    const send = vi.fn()
    const publish = vi.fn()
    const batch = createMessageBatch<EmailJob>('maniflare-email', [
      {
        id: 'at-cutoff',
        timestamp: new Date(start),
        attempts: 1,
        body: {
          to: 'alice@example.test',
          subject: 'Your question has closed',
          template: 'market-close',
          data: {},
          origin: ORIGIN,
        },
      },
    ])
    const ctx = createExecutionContext()
    try {
      await worker.queue(
        batch,
        {
          ...workerEnv,
          INSTANCE_URL: undefined,
          KV: { get: kvGet } as unknown as Env['KV'],
          EMAIL: { send },
          EMAIL_QUEUE: { send: publish, sendBatch: vi.fn(), metrics: vi.fn() },
        },
        ctx
      )
      const outcome = await getQueueResult(batch, ctx)
      // A fresh message, so being left out doesn't use up a retry.
      expect(outcome.explicitAcks).toEqual(['at-cutoff'])
      expect(outcome.retryMessages).toEqual([])
      expect(publish).toHaveBeenCalledWith(
        {
          ...batch.messages[0].body,
          deliveryId: 'at-cutoff',
          firstQueuedAt: start,
          previousAttempts: 0,
        },
        { delaySeconds: 30 }
      )
      expect(kvGet).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
  })

  // Run after the stats check, which would count this market and bet.
  it('ends a season, resuming a rollover left unfinished, and pays once', async () => {
    const season = seasonAt(Date.now())
    const run = (sql: string, ...params: unknown[]) =>
      env.DB.prepare(sql)
        .bind(...params)
        .run()
    // Alice bet this season, in a league of her own. She was unbanned once,
    // so her data holds isBannedFromPosting: false.
    await seedMarket(creatorOf(operator, 'Operator'), 'season-market')
    await seedBet(alice, 'season-market', {
      createdTime: Date.now() - 2 * HOUR_MS,
    })
    await run(
      `update users set data = json_set(data, '$.isBannedFromPosting', json('false'))
       where id = ?`,
      alice.id
    )
    await run(
      `insert into leagues (user_id, season, division, cohort)
       values (?, ?, 1, 'alices-cohort')`,
      alice.id,
      season
    )
    // Publish standings before the cutoff, then simulate an interrupted rollover.
    await run(
      `update leagues set mana_earned = 120, rank_snapshot = 1
       where user_id = ? and season = ?`,
      alice.id,
      season
    )
    await run(
      `insert into leagues_season_end_times (season, end_time, status, standings_published_at)
       values (?, ?, 'processing', ?)
       on conflict (season) do update
       set end_time = excluded.end_time, status = excluded.status,
           standings_published_at = excluded.standings_published_at`,
      season,
      Date.now() - HOUR_MS,
      Date.now() - HOUR_MS - MINUTE_MS
    )
    // Current odds now differ from the published standings.
    await run(`update contracts set data = json_set(data, '$.resolution', 'NO')
       where id = 'season-market'`)

    const seasons = () =>
      env.DB.prepare(
        `select season, status from leagues_season_end_times order by season`
      )
        .all<{ season: number; status: string }>()
        .then((r) => r.results)
    const leagueOf = (s: number) =>
      env.DB.prepare(
        `select division, mana_earned from leagues where user_id = ? and season = ?`
      )
        .bind(alice.id, s)
        .first<{ division: number; mana_earned: number }>()
    const prizes = () =>
      env.DB.prepare(
        `select amount from txns where category = 'LEAGUE_PRIZE' and to_id = ?`
      )
        .bind(alice.id)
        .all<{ amount: number }>()
        .then((r) => r.results.map((t) => t.amount))

    await fire(AT + 10 * MINUTE_MS)
    expect(await seasons()).toEqual([
      { season, status: 'complete' },
      { season: season + 1, status: 'active' },
    ])
    expect((await leagueOf(season))?.mana_earned).toBe(120)
    expect(await leagueOf(season + 1)).toMatchObject({ division: 3 })
    expect(await prizes()).toEqual([100])

    // The next run finds nothing left to do.
    await fire(AT + 20 * MINUTE_MS)
    expect(await prizes()).toEqual([100])
  })

  it('budgets a delayed digest run from handler entry and records a cron deferral', async () => {
    // 13:00 in Los Angeles, delivered the following morning.
    const scheduledTime = Date.parse('2026-07-15T20:00:00Z')
    const invokedAt = scheduledTime + 18 * HOUR_MS
    const market = await seedMarket(
      creatorOf(operator, 'Operator'),
      'cron-digest'
    )
    const recipients = [operator, alice]
    for (const { id } of recipients) {
      await env.DB.prepare(
        `update private_users set data = json_set(
           data, '$.notificationPreferences.market_movements', json('["email"]')
         ) where id = ?`
      )
        .bind(id)
        .run()
      const notificationId = `digest-${id}`
      await seed('user_notifications', {
        user_id: id,
        notification_id: notificationId,
        data: {
          id: notificationId,
          userId: id,
          isSeen: false,
          sourceContractTitle: market.question,
          sourceContractSlug: market.slug,
          sourceContractCreatorUsername: operator.username,
          data: { val_start: 0.4, val_end: 0.6 },
        },
      })
      await seed('contract_movement_notifications', {
        contract_id: market.id,
        user_id: id,
        prev_val: 0.4,
        new_val: 0.6,
        destination: 'browser',
        notification_id: notificationId,
        created_time: scheduledTime - 12 * HOUR_MS,
      })
    }

    const clock = vi.spyOn(Date, 'now').mockReturnValue(invokedAt)
    // Advance through background setup and the first send without real waits.
    // The job starts 5m30s before the limit, just inside the inline cutoff
    // with time reserved for acquiring and releasing the lease.
    const startedAt = invokedAt + 9.5 * MINUTE_MS
    const origin = vi
      .fn(() => ORIGIN)
      .mockImplementationOnce(() => {
        clock.mockReturnValue(startedAt)
        return ORIGIN
      })
    const send = vi.fn(async () => {
      clock.mockReturnValue(invokedAt + 14 * MINUTE_MS)
      return { messageId: 'sent' }
    })
    try {
      await fire(scheduledTime, {
        ...workerEnv,
        JOBS: undefined,
        EMAIL_QUEUE: undefined,
        EMAIL_DELIVERY: undefined,
        EMAIL_FROM: 'site@example.test',
        EMAIL: { send },
        get INSTANCE_URL() {
          return origin()
        },
      })

      expect(send).toHaveBeenCalledTimes(1)
      const { results } = await env.DB.prepare(
        `select day, state from movement_digests order by state`
      ).all()
      expect(results).toEqual([
        { day: '2026-07-15', state: 'pending' },
        { day: '2026-07-15', state: 'sent' },
      ])
      expect(await schedulerRow('send-unseen-notifications')).toMatchObject({
        last_slot: scheduledTime,
        last_start_time: startedAt,
        lease_until: null,
        last_error: 'Movement digests deferred at the time limit (1 pending)',
      })
    } finally {
      clock.mockRestore()
    }
  })

  it('resumes publishing after a Workflow deferral with the email queue enabled', async () => {
    const startedAt = Date.parse('2026-07-20T20:00:00Z')
    const job = 'send-unseen-notifications'
    const instanceId = `${job}-${startedAt}`
    const ids = Array.from(
      { length: 51 },
      (_, i) => `workflow-digest-${String(i).padStart(2, '0')}`
    )
    for (const id of ids) {
      await seed('movement_digests', {
        id,
        day: '2026-07-20',
        user_id: id,
        email_job: {},
        movement_ids: [],
      })
    }

    const clock = vi.spyOn(Date, 'now').mockReturnValue(startedAt)
    const sendBatch = vi
      .fn()
      .mockResolvedValue(undefined)
      .mockImplementationOnce(async () => {
        clock.mockReturnValue(startedAt + 30 * MINUTE_MS - 90_000)
      })
    const workflowEnv: Env = {
      ...workerEnv,
      INSTANCE_URL: ORIGIN,
      EMAIL_FROM: 'site@example.test',
      EMAIL_QUEUE: { send: vi.fn(), sendBatch, metrics: vi.fn() },
    }
    // Drive the real step callback with a controlled retry and producer.
    const step = {
      async do(
        _name: string,
        configOrCleanup: unknown,
        runAttempt?: () => Promise<unknown>
      ) {
        if (typeof configOrCleanup === 'function') return configOrCleanup()
        if (!runAttempt) throw new Error('Expected a Workflow attempt')
        const first = runAttempt()
        await expect(first).rejects.toBeInstanceOf(JobDeferredError)
        expect(await schedulerRow(job)).toMatchObject({
          last_error: 'Movement digests deferred at the time limit (1 pending)',
        })
        expect(sendBatch).toHaveBeenCalledTimes(1)
        const checkpoint = await env.DB.prepare(
          'select count(*) as count from movement_digests where queue_published_run_id = ?'
        )
          .bind(instanceId)
          .first<{ count: number }>()
        expect(checkpoint?.count).toBe(50)

        clock.mockReturnValue(startedAt + 35 * MINUTE_MS)
        return runAttempt()
      },
    } as unknown as WorkflowStep

    const ctx = createExecutionContext()
    try {
      await expect(
        JobWorkflow.prototype.run.call(
          { ctx, env: workflowEnv },
          {
            payload: { job, startedAt },
            timestamp: new Date(startedAt),
            instanceId,
            workflowName: 'maniflare-jobs',
          },
          step
        )
      ).resolves.toBe('done')
      // The retry publishes only the digest the first attempt didn't reach.
      // The other fifty still have a fresh publication timestamp.
      const body = (digestId: string) => ({ body: { digestId } })
      expect(sendBatch.mock.calls).toEqual([
        [ids.slice(0, 50).map(body)],
        [[body(ids[50])]],
      ])
      expect(await schedulerRow(job)).toMatchObject({
        last_error: null,
        lease_until: null,
      })
    } finally {
      await waitOnExecutionContext(ctx)
      clock.mockRestore()
    }
  })

  it('republishes a pending digest from an earlier successful run on the recovery cron', async () => {
    const now = Date.parse('2026-08-03T20:07:00Z')
    const digestId = 'cron-recovery-digest'
    await seed('movement_digests', {
      id: digestId,
      day: '2026-08-03',
      user_id: digestId,
      email_job: {},
      movement_ids: [],
      queue_published_at: now - HOUR_MS,
      queue_published_run_id: 'daily',
    })
    const sendBatch = vi.fn()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      await fire(now, {
        ...workerEnv,
        INSTANCE_URL: ORIGIN,
        EMAIL_FROM: 'site@example.test',
        EMAIL_QUEUE: { send: vi.fn(), sendBatch, metrics: vi.fn() },
      })
      expect(sendBatch).toHaveBeenCalledWith([{ body: { digestId } }])
      expect(await schedulerRow('recover-movement-digests')).toMatchObject({
        last_slot: now,
        last_error: null,
      })
    } finally {
      clock.mockRestore()
    }
  })

  it('sends a waiting digest on the recovery cron after an older refusal is repaired', async () => {
    const daily = Date.parse('2026-08-05T20:00:00Z')
    const recipient = await member('inline_recovery')
    const digestId = 'inline-recovery-today'
    const olderId = 'inline-recovery-older'
    const job: EmailJob = {
      to: 'inline_recovery@example.test',
      subject: 'Waiting movement digest',
      template: 'market-movement-bulk',
      data: {},
      origin: ORIGIN,
    }
    await env.DB.prepare(
      `update private_users set data = json_set(
         data, '$.notificationPreferences.market_movements', json('["email"]')
       ) where id = ?`
    )
      .bind(recipient.id)
      .run()
    await seed('movement_digests', [
      {
        id: digestId,
        day: '2026-08-05',
        user_id: recipient.id,
        email_job: job,
        movement_ids: [],
      },
      {
        id: olderId,
        day: '2026-08-04',
        user_id: recipient.id,
        email_job: job,
        movement_ids: [],
        state: 'sending',
        sending_at: daily,
      },
    ])
    const send = vi.fn().mockResolvedValue({ messageId: 'sent' })
    const inlineEnv: Env = {
      ...workerEnv,
      INSTANCE_URL: ORIGIN,
      EMAIL_FROM: 'site@example.test',
      EMAIL_DELIVERY: 'email',
      EMAIL_QUEUE: undefined,
      EMAIL: { send },
    }
    const clock = vi.spyOn(Date, 'now').mockReturnValue(daily + 7 * MINUTE_MS)
    try {
      await fire(Date.now(), inlineEnv)
      expect(send).not.toHaveBeenCalled()

      clock.mockReturnValue(daily + 12 * MINUTE_MS)
      await env.DB.prepare(
        "update movement_digests set state = 'failed', email_job = 'null' where id = ?"
      )
        .bind(olderId)
        .run()
      clock.mockReturnValue(daily + 22 * MINUTE_MS)
      await fire(Date.now(), inlineEnv)
      expect(send).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ to: job.to, subject: job.subject })
      )
      expect(
        await env.DB.prepare('select state from movement_digests where id = ?')
          .bind(digestId)
          .first()
      ).toEqual({ state: 'sent' })
      expect(await schedulerRow('recover-movement-digests')).toMatchObject({
        last_slot: Date.now(),
        last_error: null,
      })
    } finally {
      clock.mockRestore()
    }
  })

  it.each([
    { first: 'daily', day: '2026-08-06', recoveryOffset: 7 },
    { first: 'recovery', day: '2026-08-07', recoveryOffset: -8 },
  ])(
    'serializes inline digest sends when $first starts first',
    async ({ day, recoveryOffset }) => {
      const daily = Date.parse(`${day}T20:00:00Z`)
      const recovery = daily + recoveryOffset * MINUTE_MS
      const recipients = [
        `digest_a_${day.slice(-2)}`,
        `digest_b_${day.slice(-2)}`,
      ]
      for (const name of recipients) {
        const recipient = await member(name)
        await env.DB.prepare(
          `update private_users set data = json_set(
           data, '$.notificationPreferences.market_movements', json('["email"]')
         ) where id = ?`
        )
          .bind(recipient.id)
          .run()
        const job: EmailJob = {
          to: `${name}@example.test`,
          subject: 'Pending movement digest',
          template: 'market-movement-bulk',
          data: {},
          origin: ORIGIN,
        }
        await seed('movement_digests', {
          id: name,
          day,
          user_id: recipient.id,
          email_job: job,
          movement_ids: [],
        })
      }

      let sending = () => {}
      const started = new Promise<void>((resolve) => (sending = resolve))
      let finish = () => {}
      const releaseSend = new Promise<void>((resolve) => (finish = resolve))
      const send = vi
        .fn()
        .mockImplementationOnce(async () => {
          sending()
          await releaseSend
          throw Object.assign(new Error('Rate limited'), {
            code: 'E_RATE_LIMIT_EXCEEDED',
          })
        })
        .mockResolvedValue({ messageId: 'sent' })
      const inlineEnv: Env = {
        ...workerEnv,
        INSTANCE_URL: ORIGIN,
        JOBS: undefined,
        EMAIL_FROM: 'site@example.test',
        EMAIL_DELIVERY: 'email',
        EMAIL_QUEUE: undefined,
        EMAIL: { send },
      }

      const clock = vi
        .spyOn(Date, 'now')
        .mockReturnValue(Math.min(daily, recovery))
      const firstRun = fire(Date.now(), inlineEnv)
      try {
        await Promise.race([
          started,
          firstRun.then(() => {
            throw new Error('Expected the first run to start a send')
          }),
        ])
        clock.mockReturnValue(Math.max(daily, recovery))
        await fire(Date.now(), inlineEnv)
        expect(send).toHaveBeenCalledTimes(1)
        if (recoveryOffset < 0) {
          expect(await schedulerRow('send-unseen-notifications')).toMatchObject(
            {
              last_error: 'Inline movement digest delivery busy (1 pending)',
            }
          )
        }

        finish()
        await firstRun
        const lease = await schedulerRow('inline-movement-digest-delivery')
        expect(lease).toMatchObject({ lease_until: null })
        clock.mockReturnValue(daily + 22 * MINUTE_MS)
        await fire(Date.now(), inlineEnv)
        expect(
          send.mock.calls
            .slice(1)
            .map(([email]) => email.to)
            .sort()
        ).toEqual(recipients.map((name) => `${name}@example.test`))
        const { results } = await env.DB.prepare(
          'select state from movement_digests where id in (?, ?)'
        )
          .bind(...recipients)
          .all()
        expect(results).toEqual([{ state: 'sent' }, { state: 'sent' }])
      } finally {
        finish()
        // Don't let a late failure here hide the assertion that failed.
        await firstRun.catch(() => {})
        clock.mockRestore()
      }
    }
  )

  it('runs the refusal repair Workflow against D1', async () => {
    const sendingAt = Date.now()
    const digestId = 'refusal-workflow-digest'
    const retryNotBeforeAt = sendingAt + HOUR_MS
    await seed('movement_digests', {
      id: digestId,
      day: '2026-08-04',
      user_id: digestId,
      email_job: {},
      movement_ids: [],
      state: 'sending',
      sending_at: sendingAt,
      queue_published_at: sendingAt - MINUTE_MS,
    })
    const id = `digest-refusal-${digestId}-${sendingAt}`
    const instance = await introspectWorkflowInstance(env.JOBS, id)
    try {
      await env.JOBS.create({
        id,
        params: {
          kind: 'repair-movement-digest-refusal',
          digestId,
          sendingAt,
          retryNotBeforeAt,
        },
      })
      await instance.waitForStatus('complete')
      expect(
        await env.DB.prepare(
          'select state, sending_at, retry_not_before_at, queue_published_at from movement_digests where id = ?'
        )
          .bind(digestId)
          .first()
      ).toEqual({
        state: 'pending',
        sending_at: null,
        retry_not_before_at: retryNotBeforeAt,
        queue_published_at: null,
      })
    } finally {
      await instance.dispose()
    }
  })
})
