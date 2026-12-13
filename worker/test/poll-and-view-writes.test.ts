import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from 'cloudflare:test'
import { beforeAll, expect, it } from 'vitest'

import { castpollvote } from 'api/cast-poll-vote'
import { recordContractView } from 'api/record-contract-view'
import {
  pollPollResolutions,
  resolveClosedPoll,
} from 'scheduler/jobs/poll-poll-resolutions'
import type { PollContract } from 'common/contract'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { creatorOf, DAY_MS, seedMarket } from './fixtures'
import { captureLogs, member, operatorMember, type Member } from './helpers'

type Statement = Parameters<Env['DB']['batch']>[0][number]
const workerEnv = env as unknown as Env
let operator: Member
let voter: Member

beforeAll(async () => {
  captureLogs()
  operator = await operatorMember()
  voter = await member('poll_write_voter')
})

async function inWorker<T>(action: () => Promise<T>, db = workerEnv.DB) {
  const ctx = createExecutionContext()
  try {
    return await runWithContext(
      {
        env: { ...workerEnv, DB: db },
        waitUntil: (promise) => ctx.waitUntil(promise),
      },
      action
    )
  } finally {
    await waitOnExecutionContext(ctx)
  }
}

// Intercept only the staged write batch. Reads and the final write still use D1.
function beforeBatch(
  change: (
    statements: Statement[],
    sql: (stmt: Statement) => string
  ) => Promise<Statement[]>
) {
  const prepared = new WeakMap<Statement, string>()
  return {
    prepare(sql: string) {
      const stmt = workerEnv.DB.prepare(sql)
      prepared.set(stmt, sql)
      return stmt
    },
    async batch(statements: Statement[]) {
      return workerEnv.DB.batch(
        await change(statements, (stmt) => prepared.get(stmt) ?? '')
      )
    },
  } as Env['DB']
}

const poll = (id: string, closeTime: number) =>
  seedMarket(creatorOf(operator, 'Operator'), id, {
    outcomeType: 'POLL',
    answers: ['Yes', 'No'],
    closeTime,
  }) as Promise<PollContract>
const auth = () => ({
  uid: voter.id,
  role: null,
  creds: { kind: 'session' as const },
})
const request = new Request('https://maniflare.test')

it('refuses a ballot if the deadline passes between reading and committing', async () => {
  const contract = await poll('vote-at-deadline', Date.now() + DAY_MS)
  let crossedDeadline = false
  const db = beforeBatch(async (statements, sql) => {
    if (statements.some((stmt) => sql(stmt).startsWith('update "contracts"'))) {
      await env.DB.prepare(
        `update contracts set data = json_set(data, '$.closeTime', ?)
         where id = ?`
      )
        .bind(Date.now() - 1000, contract.id)
        .run()
      crossedDeadline = true
    }
    return statements
  })
  await expect(
    inWorker(
      () =>
        castpollvote(
          { contractId: contract.id, voteId: contract.options[0].id },
          auth(),
          request
        ),
      db
    )
  ).rejects.toMatchObject({ code: 403, message: 'This poll is closed' })
  expect(crossedDeadline).toBe(true)
  expect(
    await env.DB.prepare('select 1 from votes where contract_id = ?')
      .bind(contract.id)
      .first()
  ).toBeNull()
  expect(
    await env.DB.prepare(
      'select unique_bettor_count from contracts where id = ?'
    )
      .bind(contract.id)
      .first()
  ).toEqual({ unique_bettor_count: 0 })
})

it('discards a stale tally or deadline and notifies once after a successful resolution', async () => {
  const closed = Date.now() - 1000
  const contract = await poll('guarded-resolution', closed)
  const snapshot = {
    data: contract,
    close_time: closed,
    unique_bettor_count: 0,
  }
  const [yes, no] = contract.options
  const update = (values: Partial<PollContract>) =>
    env.DB.prepare(
      'update contracts set data = json_patch(data, ?) where id = ?'
    )
      .bind(JSON.stringify(values), contract.id)
      .run()
  const resolve = (s: typeof snapshot) =>
    inWorker(() => resolveClosedPoll(createSupabaseDirectClient(), s))
  const resolution = () =>
    env.DB.prepare('select resolution_time from contracts where id = ?')
      .bind(contract.id)
      .first('resolution_time')
  const countNotifications = () =>
    env.DB.prepare(
      `select count(*) as count from user_notifications
     where data ->> '$.sourceId' = ? and data ->> '$.reason' = 'your_poll_closed'`
    )
      .bind(contract.id)
      .first('count')
  const options = [{ ...yes, votes: 1 }, no]
  await update({ uniqueBettorCount: 1, options })
  await resolve(snapshot)
  expect(await resolution()).toBeNull()
  await update({ closeTime: Date.now() + DAY_MS })
  await resolve({
    ...snapshot,
    data: { ...contract, options },
    unique_bettor_count: 1,
  })
  expect(await resolution()).toBeNull()
  expect(await countNotifications()).toBe(0)

  await update({ closeTime: closed })
  await inWorker(pollPollResolutions)
  await inWorker(pollPollResolutions)
  expect(await resolution()).toEqual(expect.any(Number))
  expect(
    await env.DB.prepare(
      `select data -> '$.resolutions' from contracts where id = ?`
    )
      .bind(contract.id)
      .first()
  ).toEqual({ "data -> '$.resolutions'": JSON.stringify([yes.id]) })
  expect(await countNotifications()).toBe(1)
})

it('limits a long winning label in the notification and keeps the full poll option', async () => {
  const label = '🌦'.repeat(600)
  const contract = (await seedMarket(
    creatorOf(operator, 'Operator'),
    'long-poll-winner',
    {
      outcomeType: 'POLL',
      answers: [label, 'No'],
      closeTime: Date.now() - 1000,
    }
  )) as PollContract
  const [winner, other] = contract.options
  await env.DB.prepare(
    `update contracts set data = json_set(data, '$.options', json(?)) where id = ?`
  )
    .bind(JSON.stringify([{ ...winner, votes: 1 }, other]), contract.id)
    .run()

  await inWorker(pollPollResolutions)
  expect(
    await env.DB.prepare(
      `select resolution_time, data ->> '$.options[0].text' as label
         from contracts where id = ?`
    )
      .bind(contract.id)
      .first()
  ).toEqual({ resolution_time: expect.any(Number), label })
  const text = await env.DB.prepare(
    `select data ->> '$.sourceText' as text from user_notifications
     where data ->> '$.sourceId' = ? and data ->> '$.reason' = 'your_poll_closed'`
  )
    .bind(contract.id)
    .first('text')
  expect(text).toBe(`'${'🌦'.repeat(500)}…' won with 1 votes`)
})

it("leaves a poll for the next run when its notifications can't be saved, and resolves the others", async () => {
  const closed = Date.now() - 1000
  const failing = await poll('notify-fails-once', closed)
  const other = await poll('notify-alongside', closed)
  const resolution = (id: string) =>
    env.DB.prepare('select resolution_time from contracts where id = ?')
      .bind(id)
      .first('resolution_time')
  const countNotifications = (id: string) =>
    env.DB.prepare(
      `select count(*) as count from user_notifications
       where data ->> '$.sourceId' = ? and data ->> '$.reason' = 'your_poll_closed'`
    )
      .bind(id)
      .first('count')
  let failed = false
  const db = beforeBatch(async (statements, sql) => {
    if (failed) return statements
    return statements.map((stmt) => {
      const query = sql(stmt)
      if (
        !query.startsWith('insert into "user_notifications"') ||
        !query.includes(failing.id)
      )
        return stmt
      failed = true
      // Let D1 reject the insert after running the earlier statements.
      return workerEnv.DB.prepare(
        'insert into user_notifications (user_id, notification_id, data) values (null, null, null)'
      )
    })
  })

  await expect(inWorker(pollPollResolutions, db)).rejects.toThrow(
    "closed polls couldn't be resolved"
  )
  expect(failed).toBe(true)
  expect(await resolution(failing.id)).toBeNull()
  expect(await countNotifications(failing.id)).toBe(0)
  expect(await resolution(other.id)).toEqual(expect.any(Number))
  expect(await countNotifications(other.id)).toBe(1)

  await inWorker(pollPollResolutions)
  await inWorker(pollPollResolutions)
  for (const { id } of [failing, other]) {
    expect(await resolution(id)).toEqual(expect.any(Number))
    expect(await countNotifications(id)).toBe(1)
  }
})

it('rolls back the market page total when its per-user write fails', async () => {
  const contract = await seedMarket(
    creatorOf(operator, 'Operator'),
    'failed-view'
  )
  const db = beforeBatch(async (statements, sql) =>
    statements.map((stmt) =>
      sql(stmt).startsWith('insert into user_contract_views')
        ? workerEnv.DB.prepare('insert into _assertions (ok) values (0)')
        : stmt
    )
  )
  const view = (binding: Env['DB']) =>
    inWorker(async () => {
      const result = await recordContractView(
        { userId: voter.id, contractId: contract.id, kind: 'page' },
        auth(),
        request
      )
      if (!('continue' in result)) throw new Error('Missing view continuation')
      await result.continue?.()
    }, binding)
  const viewCount = () =>
    env.DB.prepare('select view_count from contracts where id = ?')
      .bind(contract.id)
      .first('view_count')
  await expect(view(db)).rejects.toThrow('assertions_ok')
  expect(await viewCount()).toBe(0)
  expect(
    await env.DB.prepare(
      'select 1 from user_contract_views where contract_id = ?'
    )
      .bind(contract.id)
      .first()
  ).toBeNull()
  await view(workerEnv.DB)
  expect(await viewCount()).toBe(1)
})
