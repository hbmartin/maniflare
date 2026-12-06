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
import { exports } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'

import type { JobStatus } from 'common/api/admin-types'
import { seasonAt } from 'common/leagues'
import { HOUR_MS, MINUTE_MS } from 'common/util/time'
import type { EmailJob } from 'shared/email/send'
import type { Env } from 'shared/runtime/env'
import worker from '../api-only'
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
async function fire(scheduledTime: number) {
  const ctx = createExecutionContext()
  await worker.scheduled(
    createScheduledController({ scheduledTime, cron: '* * * * *' }),
    workerEnv,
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

  // Last: its market and bet would count in the stats above.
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
})
