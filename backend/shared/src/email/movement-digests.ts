import { chunk, sortBy } from 'lodash'

import { instanceDateString } from 'common/instance-timezone'
import type { PrivateUser } from 'common/user'
import { getNotificationDestinationsForUser } from 'common/user-notification-preferences'
import { DAY_MS, HOUR_MS, MINUTE_MS, sleep } from 'common/util/time'
import { normalizeEmail } from 'shared/auth/membership'
import type { JobName } from 'shared/jobs/catalog'
import { JobDeferredError, withTimeout } from 'shared/jobs/budget'
import type { JobContext } from 'shared/jobs/run-job'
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
  EmailSendTimeoutError,
  missingSender,
  sendFailureFields,
  type DigestClaimRepair,
  type EmailJob,
} from './send'

const CLAIM_TIMEOUT_MS = 10 * MINUTE_MS
// A claim still sending after this long is taken as dead. It outlasts a
// refusal repair: the Workflow's 60 one-minute retries, or the queue's 10.
const CLAIM_EXPIRY_MS = 3 * HOUR_MS
// Give slow refusals time to come back before recording an unknown outcome.
export const QUEUED_EMAIL_TIMEOUT_MS = 2 * MINUTE_MS
export const QUEUE_PUBLISH_TIMEOUT_MS = 30_000
const WORKFLOW_CREATE_TIMEOUT_MS = 30_000
const QUEUE_BATCH_SIZE = 50
// D1 caps a query or batch at 30s. Leave that much time for the scheduler's
// outcome write and another 5s for getting back to it.
const D1_OPERATION_BUDGET_MS = 30 * 1000
const SCHEDULER_RESERVE_MS = D1_OPERATION_BUDGET_MS + 5000
// Room to send, record the outcome or hand off a failed refusal write, and
// get back to the scheduler.
const INLINE_SEND_RESERVE_MS =
  QUEUED_EMAIL_TIMEOUT_MS +
  D1_OPERATION_BUDGET_MS +
  WORKFLOW_CREATE_TIMEOUT_MS +
  SCHEDULER_RESERVE_MS
const INLINE_CLAIM_RESERVE_MS = D1_OPERATION_BUDGET_MS + INLINE_SEND_RESERVE_MS
const QUEUE_BATCH_RESERVE_MS =
  QUEUE_PUBLISH_TIMEOUT_MS + D1_OPERATION_BUDGET_MS + SCHEDULER_RESERVE_MS
/**
 * Room to replay a carried refusal repair, claim and send a digest, record
 * the outcome, and hand off a failed refusal write to a Workflow or, failing
 * that, to the queue. Three such messages fit in one batch.
 */
export const QUEUED_DIGEST_RESERVE_MS =
  3 * D1_OPERATION_BUDGET_MS +
  QUEUED_EMAIL_TIMEOUT_MS +
  WORKFLOW_CREATE_TIMEOUT_MS +
  QUEUE_PUBLISH_TIMEOUT_MS +
  5000
// A member gets at most one digest every 12 hours.
const DIGEST_GAP_MS = 12 * HOUR_MS
const PENDING_DIGEST_DAYS = 3
const RECOVERY_GRACE_MS = 30 * MINUTE_MS
const RECOVERY_BATCH_LIMIT = 500

export const oldestPendingDigestDay = (now: number) =>
  instanceDateString(new Date(now - PENDING_DIGEST_DAYS * DAY_MS))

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
       and (d.retry_not_before_at is null or d.retry_not_before_at <= $3)
     order by ($2 is not null and d.queue_published_run_id is $2),
       pu.last_movement_digest_outcome_at nulls first, d.day, d.user_id`,
    [oldestDay, queueRunId ?? null, Date.now()]
  )
  return pending.map(({ id }) => id)
}

/** Mark a delivery whose sender stopped responding. Never take over its claim. */
export async function expireDigestClaims(db: SupabaseDirectClient) {
  const expireAtOrBefore = Date.now() - CLAIM_EXPIRY_MS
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
    return publishMovementDigests(
      env.EMAIL_QUEUE,
      ids,
      invocationDeadlineAt,
      queueRunId
    )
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

async function publishMovementDigests(
  queue: NonNullable<Env['EMAIL_QUEUE']>,
  ids: string[],
  invocationDeadlineAt: number,
  queueRunId?: string
) {
  const cutoff = invocationDeadlineAt - QUEUE_BATCH_RESERVE_MS
  const db = createSupabaseDirectClient()
  let remaining = ids.length
  for (const batch of chunk(ids, QUEUE_BATCH_SIZE)) {
    if (Date.now() >= cutoff) throw deferral(remaining)
    await withTimeout(
      queue.sendBatch(batch.map((digestId) => ({ body: { digestId } }))),
      QUEUE_PUBLISH_TIMEOUT_MS,
      () =>
        new Error(
          `Timed out publishing movement digests to the email queue (${remaining} pending)`
        )
    )
    await markDigestsPublished(db, batch, queueRunId)
    remaining -= batch.length
  }
}

async function markDigestsPublished(
  db: SupabaseDirectClient,
  ids: string[],
  queueRunId?: string
) {
  // Publication can race delivery or another producer. Preserve the daily
  // run's marker when reconciling, and never move the timestamp backwards.
  await db.none(
    `update movement_digests set
       queue_published_run_id = coalesce($1, queue_published_run_id),
       queue_published_at = max(coalesce(queue_published_at, $2), $2)
     where id in ($3:list)`,
    [queueRunId ?? null, Date.now(), ids]
  )
}

/**
 * Records the fresh queue message the consumer published for each digest,
 * so recovery doesn't publish another while it waits. Best effort: the claim
 * makes sure a digest published twice is sent once.
 */
export async function markDigestsRequeued(ids: string[], deadlineAt: number) {
  const timeoutMs = Math.min(
    D1_OPERATION_BUDGET_MS,
    deadlineAt - Date.now() - 5000
  )
  if (ids.length === 0 || timeoutMs <= 0) return
  try {
    await withTimeout(
      markDigestsPublished(createSupabaseDirectClient(), ids),
      timeoutMs,
      () => new Error('Timed out recording requeued movement digests')
    )
  } catch (err) {
    log.warn('Could not record requeued movement digests', {
      count: ids.length,
      ...sendFailureFields(err),
    })
  }
}

// The only other publisher. It publishes every pending digest itself, and
// leaves the digests it inserts unpublished for a moment.
const DAILY_DIGEST_JOB: JobName = 'send-unseen-notifications'

export async function recoverPendingMovementDigests({
  invocationDeadlineAt = Infinity,
}: Pick<JobContext, 'invocationDeadlineAt'>) {
  const { env } = getContext()
  if (!env.EMAIL_QUEUE || missingSender(env)) return

  const now = Date.now()
  const db = createSupabaseDirectClient()
  // A Workflow keeps its job's lease between retries, so this also waits
  // out a daily run that's about to try again.
  const dailyRun = await db.oneOrNone(
    `select 1 from scheduler_info where job_name = $1 and lease_until > $2`,
    [DAILY_DIGEST_JOB, now]
  )
  if (dailyRun) {
    log('Movement digest recovery waits for the daily run')
    return
  }
  const pending = await db.map(
    `select id from movement_digests
     where state = 'pending' and day >= $1 and not ${newerDigestExists}
       and (retry_not_before_at is null or retry_not_before_at <= $2)
       and (
         queue_published_at is null
         or (queue_published_at <= $3 and (retry_not_before_at is null or retry_not_before_at <= $3))
       )
     order by queue_published_at nulls first, day, id
     limit $4`,
    [
      oldestPendingDigestDay(now),
      now,
      now - RECOVERY_GRACE_MS,
      RECOVERY_BATCH_LIMIT,
    ],
    (row) => row.id as string
  )
  if (pending.length > 0) {
    await publishMovementDigests(env.EMAIL_QUEUE, pending, invocationDeadlineAt)
    log('Republished pending movement digests', { count: pending.length })
  }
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
  | { kind: 'provider-retry'; retryAt: number }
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
     update movement_digests set
       state = 'sending', sending_at = $2, retry_not_before_at = null
     where id = $1 and state = 'pending' and not exists (select 1 ${liveOlderClaims})
       and (retry_not_before_at is null or retry_not_before_at <= $2)
     returning email_job, (
       select pu.data from private_users pu join users u on u.id = pu.id
       where pu.id = movement_digests.user_id and u.deactivated_time is null
     ) as data;
     select retry_not_before_at,
       (select max(older.sending_at) ${liveOlderClaims}) as older_sending_at
     from movement_digests where id = $1 and state = 'pending'`,
    [id, now, now - CLAIM_TIMEOUT_MS, now - DIGEST_GAP_MS]
  )) as [
    unknown[],
    { email_job: EmailJob; data: PrivateUser | null }[],
    { retry_not_before_at: number | null; older_sending_at: number | null }[]
  ]
  const claimed = claims[0]
  if (!claimed) {
    if (digest?.retry_not_before_at != null && digest.retry_not_before_at > now)
      return { kind: 'provider-retry', retryAt: digest.retry_not_before_at }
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
      QUEUED_EMAIL_TIMEOUT_MS,
      () => new EmailSendTimeoutError()
    )
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? err.code : undefined
    if (
      err instanceof EmailConfigurationError ||
      code === 'E_RATE_LIMIT_EXCEEDED' ||
      code === 'E_DAILY_LIMIT_EXCEEDED'
    ) {
      const retryAt =
        Date.now() + (code === 'E_DAILY_LIMIT_EXCEEDED' ? HOUR_MS : MINUTE_MS)
      if (err instanceof EmailConfigurationError) {
        log.warn('Movement digest email delivery is unavailable', {
          digestId: id,
          missingBinding: err.missingBinding,
        })
      }
      const retry = { kind: 'provider-retry', retryAt } as const
      try {
        const state = await resetDigestClaim(db, id, now, retryAt)
        return state === 'pending' ? retry : undefined
      } catch (writeError) {
        await startDigestRefusalRepair(
          env,
          {
            kind: 'repair-movement-digest-refusal',
            digestId: id,
            sendingAt: now,
            retryNotBeforeAt: retryAt,
          },
          inlineBudget,
          writeError
        )
        return inlineBudget ? retry : undefined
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

export type DigestRefusalRepair = {
  kind: 'repair-movement-digest-refusal'
  digestId: string
} & DigestClaimRepair

/**
 * A refusal whose reset failed and that no Workflow took. The claim is still
 * sending: whoever catches this carries `repair` on, or it expires unsent.
 */
export class DigestRefusalHandoffError extends Error {
  constructor(readonly repair: DigestRefusalRepair, readonly reason: unknown) {
    super('Could not hand off a refused movement digest for repair')
    this.name = 'DigestRefusalHandoffError'
  }
}

async function startDigestRefusalRepair(
  env: Env,
  repair: DigestRefusalRepair,
  inlineBudget: InlineDigestBudget | undefined,
  writeError: unknown
) {
  const { digestId, sendingAt } = repair
  const remainingMs = inlineBudget
    ? inlineBudget.invocationDeadlineAt - Date.now() - SCHEDULER_RESERVE_MS
    : Infinity
  if (!env.JOBS || remainingMs <= 0) {
    log.error('Could not hand off movement digest refusal', {
      digestId,
      ...sendFailureFields(writeError),
    })
    throw new DigestRefusalHandoffError(repair, writeError)
  }
  try {
    await withTimeout(
      env.JOBS.create({
        id: `digest-refusal-${digestId}-${sendingAt}`,
        params: repair,
      }),
      Math.min(WORKFLOW_CREATE_TIMEOUT_MS, remainingMs),
      () => new Error('Timed out starting movement digest refusal repair')
    )
  } catch (err) {
    if (!(err instanceof Error && err.message.includes('already_exists'))) {
      log.error('Could not hand off movement digest refusal', {
        digestId,
        ...sendFailureFields(err),
      })
      throw new DigestRefusalHandoffError(repair, err)
    }
  }
  log.warn('Handed off movement digest refusal for repair', { digestId })
}

/**
 * Clears a queue publication by default, so recovery publishes the digest
 * again. A repair carried by a queue message keeps it: that message is it.
 */
export async function repairMovementDigestRefusal(
  { digestId, sendingAt, retryNotBeforeAt }: DigestRefusalRepair,
  { clearPublication = true } = {}
) {
  // A lost reset response may have already made this digest pending.
  // Match the original claim so replay cannot touch a later attempt.
  await resetDigestClaim(
    createSupabaseDirectClient(),
    digestId,
    sendingAt,
    retryNotBeforeAt,
    clearPublication
  )
}

async function resetDigestClaim(
  db: SupabaseDirectClient,
  id: string,
  sendingAt: number,
  retryNotBeforeAt?: number,
  clearPublication = false
) {
  // If a newer digest replaced this one after the claim, drop it.
  const row = await db.oneOrNone<{ state: 'pending' | 'failed' }>(
    `update movement_digests set
       state = case when ${newerDigestExists} then 'failed' else 'pending' end,
       email_job = case when ${newerDigestExists} then 'null' else email_job end,
       sending_at = null,
       retry_not_before_at = case when ${newerDigestExists} then null else $3 end,
       queue_published_at = case when $4 then null else queue_published_at end
     where id = $1 and state = 'sending' and sending_at = $2
     returning state`,
    [id, sendingAt, retryNotBeforeAt ?? null, clearPublication]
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
