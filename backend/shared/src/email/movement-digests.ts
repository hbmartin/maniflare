import { chunk, sortBy } from 'lodash'

import type { PrivateUser } from 'common/user'
import { getNotificationDestinationsForUser } from 'common/user-notification-preferences'
import { HOUR_MS, MINUTE_MS, sleep } from 'common/util/time'
import { normalizeEmail } from 'shared/auth/membership'
import { JobDeferredError } from 'shared/jobs/budget'
import { log } from 'shared/monitoring/log'
import { getContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import {
  createSupabaseDirectClient,
  type SupabaseDirectClient,
} from 'shared/supabase/init'
import {
  deliverEmail,
  EmailConfigurationError,
  missingSender,
  type EmailJob,
} from './send'

const CLAIM_TIMEOUT_MS = 10 * MINUTE_MS
// Long enough for a slow refusal to come back and be retried, and well
// inside the claim timeout, so a claim never outlives its send.
const DIGEST_SEND_TIMEOUT_MS = 2 * MINUTE_MS
const QUEUE_PUBLISH_TIMEOUT_MS = 30 * 1000
const QUEUE_BATCH_SIZE = 50
// D1 caps a query or batch at 30s. Leave that much time for the scheduler's
// outcome write and another 5s for getting back to it.
const D1_OPERATION_BUDGET_MS = 30 * 1000
const SCHEDULER_RESERVE_MS = D1_OPERATION_BUDGET_MS + 5000
const INLINE_SEND_RESERVE_MS =
  DIGEST_SEND_TIMEOUT_MS + D1_OPERATION_BUDGET_MS + SCHEDULER_RESERVE_MS
const INLINE_CLAIM_RESERVE_MS = D1_OPERATION_BUDGET_MS + INLINE_SEND_RESERVE_MS
const QUEUE_BATCH_RESERVE_MS =
  QUEUE_PUBLISH_TIMEOUT_MS + D1_OPERATION_BUDGET_MS + SCHEDULER_RESERVE_MS
/**
 * Room in a queue consumer's invocation to claim and send a digest, then
 * record the outcome: two D1 operations around one send.
 */
export const QUEUED_DIGEST_RESERVE_MS =
  2 * D1_OPERATION_BUDGET_MS + DIGEST_SEND_TIMEOUT_MS + 5000
// A member gets at most one digest every 12 hours.
const DIGEST_GAP_MS = 12 * HOUR_MS

// A newer digest supersedes earlier ones even after it has been processed.
const newerDigestExists = `exists (
  select 1 from movement_digests newer
  where newer.user_id = movement_digests.user_id
    and newer.day > movement_digests.day
)`

export async function pruneAndListPendingMovementDigests(
  db: SupabaseDirectClient,
  oldestDay: string,
  queueRunId?: string
) {
  // Members whose last digest went out longest ago, or never, come first, so
  // a run that stops at its time limit doesn't leave out the same ones daily.
  // A retry of the same run publishes what it didn't reach first, then again
  // what it published that's still pending, in case that message was lost.
  // The claim makes sure a digest published twice is sent once.
  const [, pending] = await db.multi<{ id: string }>(
    `update movement_digests set state = 'failed', email_job = 'null'
     where state = 'pending' and (day < $1 or ${newerDigestExists});
     select d.id from movement_digests d
     left join private_users pu on pu.id = d.user_id
     where d.state = 'pending' and d.day >= $1
     order by ($2 is not null and d.queue_published_run_id is $2),
       pu.last_movement_digest_outcome_at nulls first, d.day, d.user_id`,
    [oldestDay, queueRunId ?? null]
  )
  return pending.map(({ id }) => id)
}

/** Mark a delivery whose sender stopped responding. Never take over its claim. */
export async function expireDigestClaims(db: SupabaseDirectClient) {
  const expireAtOrBefore = Date.now() - CLAIM_TIMEOUT_MS
  const expired = await db.map(
    `select id from movement_digests where state = 'sending' and sending_at <= $1`,
    [expireAtOrBefore],
    (row) => row.id as string
  )
  for (const id of expired) {
    await finishDigest(db, id, 'uncertain', { expireAtOrBefore })
    log.warn('Movement digest send outcome unknown', { digestId: id })
  }
}

export async function queueMovementDigests(
  ids: string[],
  {
    invocationDeadlineAt = Infinity,
    queueRunId,
  }: { invocationDeadlineAt?: number; queueRunId?: string } = {}
) {
  const { env } = getContext()
  // Digests aren't logged like other email: they stay pending, and a daily
  // run after EMAIL_FROM is set sends them.
  if (missingSender(env)) {
    log.warn('Movement digests wait for EMAIL_FROM', { count: ids.length })
    return
  }
  if (env.EMAIL_QUEUE) {
    const cutoff = invocationDeadlineAt - QUEUE_BATCH_RESERVE_MS
    const db = queueRunId ? createSupabaseDirectClient() : undefined
    let remaining = ids.length
    for (const batch of chunk(ids, QUEUE_BATCH_SIZE)) {
      if (Date.now() >= cutoff) throw deferral(remaining)
      // A hung producer is a failure, not the time limit: report it as one.
      // The Workflow retries it either way.
      await withTimeout(
        env.EMAIL_QUEUE.sendBatch(
          batch.map((digestId) => ({ body: { digestId } }))
        ),
        QUEUE_PUBLISH_TIMEOUT_MS,
        () =>
          new Error(
            `Timed out publishing movement digests to the email queue (${remaining} pending)`
          )
      )
      // The consumer may already be processing the accepted messages. Keep
      // the checkpoint even if it has claimed a digest or is about to retry it.
      if (db) {
        await db.none(
          'update movement_digests set queue_published_run_id = $1 where id in ($2:list)',
          [queueRunId, batch]
        )
      }
      remaining -= batch.length
    }
    return
  }
  const cutoff = invocationDeadlineAt - INLINE_CLAIM_RESERVE_MS
  const waiting: { id: string; retryAt: number }[] = []
  for (const [index, id] of ids.entries()) {
    const pendingCount = ids.length - index + waiting.length
    if (Date.now() >= cutoff) throw deferral(pendingCount)
    const result = await deliverInline(env, id, {
      invocationDeadlineAt,
      pendingCount,
    })
    if (result) waiting.push({ id, retryAt: result.retryAt })
  }
  // Send each waiting digest once its older claim expires, earliest first,
  // so a claim that expires late doesn't hold back the others. An older
  // digest can't be claimed again once a newer one exists, so each waits once.
  const byRetryAt = sortBy(waiting, ({ retryAt }) => retryAt)
  let stillWaiting = 0
  for (const [index, { id, retryAt }] of byRetryAt.entries()) {
    const rest = byRetryAt.length - index + stillWaiting
    if (retryAt >= cutoff) throw deferral(rest)
    const delay = retryAt - Date.now()
    if (delay > 0) await sleep(delay)
    if (Date.now() >= cutoff) throw deferral(rest)
    if (
      await deliverInline(env, id, { invocationDeadlineAt, pendingCount: rest })
    ) {
      log.warn('Movement digest still waits for an older claim', {
        digestId: id,
      })
      stillWaiting++
    }
  }
  if (stillWaiting > 0) throw deferral(stillWaiting)
}

const deferral = (count: number) =>
  new JobDeferredError(
    `Movement digests deferred at the time limit (${count} pending)`
  )

type InlineDigestBudget = {
  invocationDeadlineAt: number
  pendingCount: number
}

async function deliverInline(env: Env, id: string, budget: InlineDigestBudget) {
  const result = await deliverMovementDigest(env, id, budget)
  if (result?.kind === 'provider-retry') {
    throw new Error(
      'Movement digests deferred: email is rate limited or unavailable; the rest stay pending for the next run'
    )
  }
  return result
}

async function finishDigest(
  db: SupabaseDirectClient,
  id: string,
  state: 'sent' | 'uncertain',
  {
    outcomeAt,
    expireAtOrBefore,
  }: { outcomeAt?: number; expireAtOrBefore?: number }
) {
  await db.multi(
    `insert into contract_movement_notifications (
       contract_id, answer_id, user_id, prev_val, new_val,
       prev_val_start_time, new_val_start_time, destination, notification_id
     )
     select m.contract_id, m.answer_id, m.user_id, m.prev_val, m.new_val,
       m.prev_val_start_time, m.new_val_start_time, $2, m.notification_id
     from movement_digests d join json_each(d.movement_ids) chosen
     join contract_movement_notifications m on m.notification_id = chosen.value
       and m.user_id = d.user_id and m.destination = 'browser'
     where d.id = $1 and d.state = 'sending' and ($4 is null or d.sending_at <= $4);
     update movement_digests set
       state = $3, email_job = 'null', delivery_outcome_at = $5
     where id = $1 and state = 'sending' and ($4 is null or sending_at <= $4)`,
    [
      id,
      state === 'sent' ? 'email' : 'email-uncertain',
      state,
      expireAtOrBefore ?? null,
      outcomeAt ?? null,
    ]
  )
}

type DigestRetry =
  | { kind: 'provider-retry'; delaySeconds: number }
  | { kind: 'wait-for-older'; retryAt: number }

/** Returns undefined when the queue message can be acknowledged. */
export async function deliverMovementDigest(
  env: Env,
  id: string,
  inlineBudget?: InlineDigestBudget
): Promise<DigestRetry | undefined> {
  // Queued before the sender was removed. Leave it pending, unclaimed: a
  // daily run queues it again once there is a sender.
  if (missingSender(env)) {
    log.warn('Movement digest waits for EMAIL_FROM', { digestId: id })
    return undefined
  }
  const db = createSupabaseDirectClient()
  const now = Date.now()
  const liveOlderClaims = `from movement_digests older indexed by movement_digests_user_id_day
    where older.user_id = movement_digests.user_id
      and older.day < movement_digests.day
      and older.state = 'sending' and older.sending_at > $3`
  // An expired claim may have sent. For it and legacy rows, only the
  // claim timestamp is available.
  const olderDigestWentOut = `exists (
    select 1 from movement_digests older indexed by movement_digests_user_id_day
    where older.user_id = movement_digests.user_id
      and older.day < movement_digests.day
      and (
        (older.state in ('sent', 'uncertain')
          and coalesce(older.delivery_outcome_at, older.sending_at) > $4)
        or (older.state = 'sending' and older.sending_at <= $3 and older.sending_at > $4)
      )
  )`
  const [, claims, [digest]] = (await db.multi(
    `update movement_digests set state = 'failed', email_job = 'null'
     where id = $1 and state = 'pending'
       and (${newerDigestExists} or ${olderDigestWentOut});
     update movement_digests set state = 'sending', sending_at = $2
     where id = $1 and state = 'pending' and not exists (select 1 ${liveOlderClaims})
     returning email_job, (
       select pu.data from private_users pu join users u on u.id = pu.id
       where pu.id = movement_digests.user_id and u.deactivated_time is null
     ) as data;
     select (select max(older.sending_at) ${liveOlderClaims}) as older_sending_at
     from movement_digests where id = $1 and state = 'pending'`,
    [id, now, now - CLAIM_TIMEOUT_MS, now - DIGEST_GAP_MS]
  )) as [
    unknown[],
    { email_job: EmailJob; data: PrivateUser | null }[],
    { older_sending_at: number | null }[]
  ]
  const claimed = claims[0]
  if (!claimed) {
    const olderSendingAt = digest?.older_sending_at
    if (olderSendingAt == null) return undefined
    // Wait out the older claim in one step rather than polling: it rarely
    // ends early, and a daily digest a few minutes late is harmless.
    return {
      kind: 'wait-for-older',
      retryAt: olderSendingAt + CLAIM_TIMEOUT_MS,
    }
  }

  const { data: privateUser, email_job: job } = claimed
  if (
    !privateUser?.email ||
    normalizeEmail(privateUser.email) !== normalizeEmail(job.to) ||
    !getNotificationDestinationsForUser(privateUser, 'market_movements')
      .sendToEmail
  ) {
    await failDigest(db, id)
    return undefined
  }

  if (
    inlineBudget &&
    Date.now() >= inlineBudget.invocationDeadlineAt - INLINE_SEND_RESERVE_MS
  ) {
    const state = await resetDigestClaim(db, id, now)
    if (state === 'pending') throw deferral(inlineBudget.pendingCount)
    return undefined
  }

  try {
    await withTimeout(
      deliverEmail(env, job),
      DIGEST_SEND_TIMEOUT_MS,
      () => new Error('Email send timed out')
    )
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? err.code : undefined
    if (
      err instanceof EmailConfigurationError ||
      code === 'E_RATE_LIMIT_EXCEEDED' ||
      code === 'E_DAILY_LIMIT_EXCEEDED'
    ) {
      const state = await resetDigestClaim(db, id, now)
      if (err instanceof EmailConfigurationError) {
        log.warn('Movement digest email delivery is unavailable', {
          digestId: id,
          missingBinding: err.missingBinding,
        })
      }
      if (state !== 'pending') return undefined
      return {
        kind: 'provider-retry',
        delaySeconds: code === 'E_DAILY_LIMIT_EXCEEDED' ? 60 * 60 : 60,
      }
    }
    if (
      err instanceof TypeError ||
      code === 'E_SENDER_DOMAIN_NOT_AVAILABLE' ||
      code === 'E_RECIPIENT_NOT_ALLOWED'
    ) {
      await failDigest(db, id)
      log.error('Movement digest rejected', { digestId: id, code })
      return undefined
    }
    await finishDigest(db, id, 'uncertain', { outcomeAt: Date.now() })
    log.warn('Movement digest send outcome unknown', { digestId: id, code })
    return undefined
  }

  await finishDigest(db, id, 'sent', { outcomeAt: Date.now() })
  return undefined
}

// Bindings can still finish after the timeout. The caller handles the
// unknown outcome according to whether this was publishing or sending.
async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  timeoutError: () => Error
) {
  const settled = Promise.resolve(operation)
  // A failure after the timeout changes nothing the caller already decided.
  settled.catch(() => {})
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(timeoutError()), timeoutMs)
  })
  try {
    return await Promise.race([settled, timeout])
  } finally {
    clearTimeout(timer)
  }
}

async function resetDigestClaim(
  db: SupabaseDirectClient,
  id: string,
  sendingAt: number
) {
  // If a newer digest replaced this one after the claim, drop it.
  const row = await db.oneOrNone<{ state: 'pending' | 'failed' }>(
    `update movement_digests set
       state = case when ${newerDigestExists} then 'failed' else 'pending' end,
       email_job = case when ${newerDigestExists} then 'null' else email_job end,
       sending_at = null
     where id = $1 and state = 'sending' and sending_at = $2
     returning state`,
    [id, sendingAt]
  )
  return row?.state
}

async function failDigest(db: SupabaseDirectClient, id: string) {
  await db.none(
    `update movement_digests set state = 'failed', email_job = 'null'
     where id = $1 and state = 'sending'`,
    [id]
  )
}
