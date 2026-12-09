import { chunk, sortBy } from 'lodash'

import { instanceDateString } from 'common/instance-timezone'
import type { PrivateUser } from 'common/user'
import { getNotificationDestinationsForUser } from 'common/user-notification-preferences'
import { DAY_MS, HOUR_MS, MINUTE_MS, sleep } from 'common/util/time'
import { normalizeEmail } from 'shared/auth/membership'
import { NOW_MS } from 'shared/db/sql'
import {
  D1_OPERATION_BUDGET_MS,
  JobDeferredError,
  withTimeout,
  WORKFLOW_STEP_TIMEOUT_MS,
} from 'shared/jobs/budget'
import type { JobName } from 'shared/jobs/catalog'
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
  isPermanentEmailRefusal,
  missingSender,
  sendFailureFields,
  type DigestClaimRepair,
  type EmailJob,
} from './send'

const OLDER_CLAIM_RECHECK_MS = 10 * MINUTE_MS
// A claim still sending after this long is taken as dead. It outlasts a
// refusal repair: the Workflow's 60 one-minute retries, or the queue's 10.
const CLAIM_EXPIRY_MS = 3 * HOUR_MS
// Give slow refusals time to come back before recording an unknown outcome.
export const QUEUED_EMAIL_TIMEOUT_MS = 2 * MINUTE_MS
export const QUEUE_PUBLISH_TIMEOUT_MS = 30_000
const WORKFLOW_CREATE_TIMEOUT_MS = 30_000
const REFUSAL_RETRY_PAUSE_MS = 1000
const REFUSAL_RESET_RETRY_MS = 9000
const REFUSAL_HANDOFF_RETRY_MS = 10_000
const REFUSAL_RETRY_BUDGET_MS =
  REFUSAL_RETRY_PAUSE_MS + REFUSAL_RESET_RETRY_MS + REFUSAL_HANDOFF_RETRY_MS
const QUEUE_BATCH_SIZE = 50
// D1 caps a query or batch at 30s. Leave that much time for the scheduler's
// outcome write and another 5s for getting back to it.
const SCHEDULER_RESERVE_MS = D1_OPERATION_BUDGET_MS + 5000
// Room to send, record the outcome or hand off a failed refusal write, and
// get back to the scheduler.
const INLINE_SEND_RESERVE_MS =
  QUEUED_EMAIL_TIMEOUT_MS +
  D1_OPERATION_BUDGET_MS +
  WORKFLOW_CREATE_TIMEOUT_MS +
  REFUSAL_RETRY_BUDGET_MS +
  SCHEDULER_RESERVE_MS
const INLINE_CLAIM_RESERVE_MS = D1_OPERATION_BUDGET_MS + INLINE_SEND_RESERVE_MS
const QUEUE_BATCH_RESERVE_MS =
  QUEUE_PUBLISH_TIMEOUT_MS + 2 * D1_OPERATION_BUDGET_MS + SCHEDULER_RESERVE_MS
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
  REFUSAL_RETRY_BUDGET_MS +
  5000
// A member gets at most one digest every 12 hours.
const DIGEST_GAP_MS = 12 * HOUR_MS
const PENDING_DIGEST_DAYS = 3
const RECOVERY_GRACE_MS = 30 * MINUTE_MS
const PUBLICATION_LEASE_MS = 2 * MINUTE_MS
const RECOVERY_BATCH_LIMIT = 500
// An internal scheduler_info key shared by both inline senders.
const INLINE_DIGEST_LEASE = 'inline-movement-digest-delivery'
// The daily job that builds digests and sends them without an email queue.
const DAILY_DIGEST_JOB: JobName = 'send-unseen-notifications'
// The inline lease and claim queries bind the scheduler time as $2.
const dailyDigestLeaseActive = `exists (
  select 1 from scheduler_info
  where job_name = '${DAILY_DIGEST_JOB}' and lease_until > $2
)`

export const oldestPendingDigestDay = (now: number) =>
  instanceDateString(new Date(now - PENDING_DIGEST_DAYS * DAY_MS))

// A newer digest supersedes earlier ones even after it has been processed.
const newerDigestExists = `exists (
  select 1 from movement_digests newer
  where newer.user_id = movement_digests.user_id
    and newer.day > movement_digests.day
)`

const readyPendingDigest = `
  state = 'pending' and day >= $1 and not ${newerDigestExists}
  and (retry_not_before_at is null or retry_not_before_at <= $2)
`

const liveOlderClaims = `from movement_digests older indexed by movement_digests_user_id_day
  where older.user_id = movement_digests.user_id
    and older.day < movement_digests.day
    and older.state = 'sending' and older.sending_at > $3`

// Both publishers check this again when reserving, since an earlier selection
// can race with the other publisher, a repair, or a delivery.
const canPublishDigest = `${readyPendingDigest}
  and (queue_publish_lease_until is null or queue_publish_lease_until <= $2)
  and (
    queue_published_at is null
    or (queue_published_at <= $3 and (retry_not_before_at is null or retry_not_before_at <= $3))
  )`

export async function pruneAndListPendingMovementDigests(
  db: SupabaseDirectClient,
  oldestDay: string,
  queueRunId?: string
) {
  // Members whose last digest went out longest ago, or never, come first, so
  // a run that stops at its time limit doesn't leave out the same ones daily.
  // A retry of the same run prioritizes digests it didn't reach. The publisher
  // checks which previously published digests have waited long enough to retry.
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
    leaseOwner,
  }: {
    invocationDeadlineAt?: number
    queueRunId?: string
    /** The run sending inline, so a retry of it can take back its lease. */
    leaseOwner?: string
  } = {}
) {
  const { env } = getContext()
  // Digests aren't logged like other email: they stay pending, and a daily
  // run after EMAIL_FROM is set sends them.
  if (missingSender(env)) {
    log.warn('Movement digests wait for EMAIL_FROM', { count: ids.length })
    return
  }
  if (env.EMAIL_QUEUE) {
    await publishMovementDigests(
      env.EMAIL_QUEUE,
      ids,
      invocationDeadlineAt,
      queueRunId
    )
    return
  }
  const deadlineAt = inlineInvocationDeadline(invocationDeadlineAt)
  // Reserve a D1 operation for acquiring the lease and another for releasing it.
  if (
    Date.now() >=
    deadlineAt - INLINE_CLAIM_RESERVE_MS - 2 * D1_OPERATION_BUDGET_MS
  )
    throw deferral(ids.length)
  const lease = await withInlineDigestLease(
    { owner: leaseOwner, deadlineAt, recovery: false },
    (deliveryDeadlineAt) => deliverInlineDigests(env, ids, deliveryDeadlineAt)
  )
  if (lease.kind !== 'ran')
    throw new JobDeferredError(
      `Inline movement digest delivery busy (${ids.length} pending)`
    )
}

async function deliverInlineDigests(
  env: Env,
  ids: string[],
  invocationDeadlineAt: number
) {
  // When email is refused or unavailable, the rest stay pending and the
  // recovery cron sends them once it goes through again.
  const cutoff = invocationDeadlineAt - INLINE_CLAIM_RESERVE_MS
  const waiting: { id: string; retryAt: number }[] = []
  for (const [index, id] of ids.entries()) {
    const pendingCount = ids.length - index + waiting.length
    if (Date.now() >= cutoff) throw deferral(pendingCount)
    const result = await deliverMovementDigest(env, id, {
      invocationDeadlineAt,
      pendingCount,
    })
    if (result?.kind === 'provider-retry') {
      pauseForEmailDelivery(id, pendingCount)
      return
    }
    if (result) waiting.push({ id, retryAt: result.retryAt })
  }
  // Recheck waiting digests once each, in order of their next attempt. One
  // that still waits stays pending for the recovery cron.
  const byRetryAt = sortBy(waiting, ({ retryAt }) => retryAt)
  let stillWaiting = 0
  for (const [index, { id, retryAt }] of byRetryAt.entries()) {
    const rest = byRetryAt.length - index + stillWaiting
    if (retryAt >= cutoff) throw deferral(rest)
    const delay = retryAt - Date.now()
    if (delay > 0) await sleep(delay)
    if (Date.now() >= cutoff) throw deferral(rest)
    const result = await deliverMovementDigest(env, id, {
      invocationDeadlineAt,
      pendingCount: rest,
    })
    if (result?.kind === 'provider-retry') {
      pauseForEmailDelivery(id, rest)
      return
    }
    if (result) {
      log.warn('Movement digest still waits for an older claim', {
        digestId: id,
      })
      stillWaiting++
    }
  }
}

const pauseForEmailDelivery = (digestId: string, pending: number) =>
  log.warn(
    'Movement digests paused for email delivery; the recovery cron sends the rest',
    { digestId, pending }
  )

async function publishMovementDigests(
  queue: NonNullable<Env['EMAIL_QUEUE']>,
  ids: string[],
  invocationDeadlineAt: number,
  queueRunId?: string
) {
  const cutoff = invocationDeadlineAt - QUEUE_BATCH_RESERVE_MS
  const db = createSupabaseDirectClient()
  let remaining = ids.length
  let published = 0
  for (const batch of chunk(ids, QUEUE_BATCH_SIZE)) {
    const now = Date.now()
    if (now >= cutoff) throw deferral(remaining)
    const token = crypto.randomUUID()
    const reserved = await db.map(
      `update movement_digests
       set queue_publish_token = $5, queue_publish_lease_until = $6
       where id in ($4:list) and ${canPublishDigest}
       returning id`,
      [
        ...publicationEligibility(now),
        batch,
        token,
        now + PUBLICATION_LEASE_MS,
      ],
      (row) => row.id as string
    )
    remaining -= batch.length
    if (!reserved.length) continue
    const reservedIds = new Set(reserved)
    const messages = batch
      .filter((digestId) => reservedIds.has(digestId))
      .map((digestId) => ({ body: { digestId } }))
    let started = false
    try {
      const operation = queue.sendBatch(messages)
      started = true
      await withTimeout(
        operation,
        QUEUE_PUBLISH_TIMEOUT_MS,
        () =>
          new Error('Timed out publishing movement digests to the email queue')
      )
    } catch (err) {
      // Leave ambiguous publishes reserved until the lease expires. The
      // producer can write successfully even when its response is lost.
      if (!started || isQueuePublicationRefused(err)) {
        await db
          .none(
            `update movement_digests
             set queue_publish_token = null, queue_publish_lease_until = null
             where id in ($1:list) and queue_publish_token = $2`,
            [reserved, token]
          )
          .catch((releaseError) => {
            log.warn(
              'Could not release movement digest publication reservation',
              {
                ...sendFailureFields(releaseError),
              }
            )
          })
      }
      throw err
    }
    await db.none(
      `update movement_digests set
         queue_published_run_id = coalesce($1, queue_published_run_id),
         queue_published_at = max(coalesce(queue_published_at, $2), $2),
         queue_publish_token = null, queue_publish_lease_until = null
       where id in ($3:list) and queue_publish_token = $4`,
      [queueRunId ?? null, Date.now(), reserved, token]
    )
    published += reserved.length
  }
  return published
}

function isQueuePublicationRefused(err: unknown) {
  return (
    err instanceof Error &&
    /Too Many Requests|Storage Limit Exceeded/i.test(err.message)
  )
}

function publicationEligibility(now: number) {
  return [oldestPendingDigestDay(now), now, now - RECOVERY_GRACE_MS]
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
      createSupabaseDirectClient().none(
        `update movement_digests
         set queue_published_at = max(coalesce(queue_published_at, $1), $1)
         where id in ($2:list)`,
        [Date.now(), ids]
      ),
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

export async function recoverPendingMovementDigests({
  invocationDeadlineAt = Infinity,
  runId,
}: Pick<JobContext, 'invocationDeadlineAt'> &
  Partial<Pick<JobContext, 'runId'>>) {
  const { env } = getContext()
  if (missingSender(env)) return
  if (!env.EMAIL_QUEUE) {
    const deadlineAt = inlineInvocationDeadline(invocationDeadlineAt)
    // Recovery also needs a D1 operation to select the pending digests.
    if (
      Date.now() >=
      deadlineAt - INLINE_CLAIM_RESERVE_MS - 3 * D1_OPERATION_BUDGET_MS
    )
      return
    const lease = await withInlineDigestLease(
      { owner: runId, deadlineAt, recovery: true },
      (deliveryDeadlineAt) => recoverInlineDigests(env, deliveryDeadlineAt)
    )
    if (lease.kind === 'busy') {
      log.warn(
        'Inline movement digest delivery busy; leaving digests pending',
        {
          leaseUntil: lease.leaseUntil,
        }
      )
    } else if (lease.kind === 'daily-run') {
      log('Inline movement digest recovery yields to the daily run')
    }
    return
  }

  const db = createSupabaseDirectClient()
  const pending = await db.map(
    `select id from movement_digests where ${canPublishDigest}
     order by queue_published_at nulls first, day, id
     limit $4`,
    [...publicationEligibility(Date.now()), RECOVERY_BATCH_LIMIT],
    (row) => row.id as string
  )
  if (pending.length > 0) {
    const published = await publishMovementDigests(
      env.EMAIL_QUEUE,
      pending,
      invocationDeadlineAt
    )
    if (published)
      log('Republished pending movement digests', { count: published })
  }
}

async function recoverInlineDigests(env: Env, invocationDeadlineAt: number) {
  const now = Date.now()
  const cutoff = invocationDeadlineAt - INLINE_CLAIM_RESERVE_MS
  if (now >= cutoff - D1_OPERATION_BUDGET_MS) return

  // Recovery's lease acquisition and each claim check daily priority. This
  // check saves the scan if the daily job started after recovery acquired.
  const db = createSupabaseDirectClient()
  const ids = await db.map(
    `select id from movement_digests where ${readyPendingDigest}
     and not exists (select 1 ${liveOlderClaims})
     and not ${dailyDigestLeaseActive}
     order by day, id limit $4`,
    [
      oldestPendingDigestDay(now),
      now,
      now - CLAIM_EXPIRY_MS,
      RECOVERY_BATCH_LIMIT,
    ],
    (row) => row.id as string
  )
  for (const [index, id] of ids.entries()) {
    if (Date.now() >= cutoff) return
    try {
      // Check each digest once. The delivery claim rechecks the selection.
      const result = await deliverMovementDigest(env, id, {
        invocationDeadlineAt,
        pendingCount: ids.length - index,
        yieldToDaily: true,
      })
      if (result?.kind === 'provider-retry') {
        log.warn('Inline movement digest recovery paused for email delivery', {
          digestId: id,
        })
        return
      }
    } catch (err) {
      if (err instanceof JobDeferredError) return
      throw err
    }
  }
}

const inlineInvocationDeadline = (invocationDeadlineAt: number) =>
  Math.min(invocationDeadlineAt, Date.now() + WORKFLOW_STEP_TIMEOUT_MS)

/**
 * Runs `send` while holding the lease both inline senders share. `owner`
 * names the run, as in runJob: a retry of a Workflow step takes back the
 * lease its earlier attempt left behind, instead of finding it busy and
 * ending the run unsent. Each attempt releases only its own hold. Without
 * the lease, it says what held it: another sender, or for recovery, the
 * daily run.
 */
async function withInlineDigestLease(
  {
    owner,
    deadlineAt,
    recovery,
  }: { owner: string | undefined; deadlineAt: number; recovery: boolean },
  send: (deliveryDeadlineAt: number) => Promise<void>
): Promise<InlineLeaseOutcome> {
  const db = createSupabaseDirectClient()
  const leaseOwner = owner ?? crypto.randomUUID()
  const attempt = crypto.randomUUID()
  const release = async () => {
    try {
      await withTimeout(
        db.none(
          `update scheduler_info
           set lease_until = null, lease_owner = null, lease_attempt = null
           where job_name = $1 and lease_owner = $2 and lease_attempt = $3`,
          [INLINE_DIGEST_LEASE, leaseOwner, attempt]
        ),
        D1_OPERATION_BUDGET_MS,
        () => new Error('Timed out releasing the inline movement digest lease')
      )
    } catch (err) {
      log.warn('Could not release the inline movement digest lease', {
        ...sendFailureFields(err),
      })
    }
  }
  // D1 uses wall time for this cutoff. Leave room for the database's clock
  // to pass it before cleanup runs, even if the acquire reply fails early.
  const acquireTimeoutAt = new Date().getTime() + D1_OPERATION_BUDGET_MS
  const timedOut = () =>
    new Error('Timed out acquiring the inline movement digest lease')
  let result: [acquired: unknown[], status: InlineLeaseStatus[]]
  try {
    // The same batch reads why an acquire found no lease to take.
    result = (await withTimeout(
      db.multi(
        `insert into scheduler_info (job_name, lease_until, lease_owner, lease_attempt)
         select $1, $3, $4, $5 where ${NOW_MS} < $6
           and (not $7 or not ${dailyDigestLeaseActive})
         on conflict (job_name) do update
           set lease_until = excluded.lease_until,
             lease_owner = excluded.lease_owner,
             lease_attempt = excluded.lease_attempt
         where coalesce(scheduler_info.lease_until, 0) <= $2
           or scheduler_info.lease_owner = excluded.lease_owner
         returning job_name;
         select ${NOW_MS} >= $6 as late,
           ($7 and ${dailyDigestLeaseActive}) as daily_run,
           (select lease_until from scheduler_info
            where job_name = $1 and lease_until > $2
              and lease_owner is not $4) as busy_until`,
        [
          INLINE_DIGEST_LEASE,
          Date.now(),
          deadlineAt + D1_OPERATION_BUDGET_MS,
          leaseOwner,
          attempt,
          acquireTimeoutAt - 5000,
          recovery,
        ]
      ),
      D1_OPERATION_BUDGET_MS,
      timedOut
    )) as typeof result
  } catch (err) {
    // A write can still arrive after the caller gets an error. Wait until
    // D1 would reject it, then clear any lease this attempt acquired.
    const remainingMs = acquireTimeoutAt - new Date().getTime()
    if (remainingMs > 0) await sleep(remainingMs)
    await release()
    throw err
  }
  const [acquired, [status]] = result
  if (acquired.length === 0) {
    // The status query can cross the cutoff after the write lost to a lease.
    // Use the same lease eligibility as the acquire to confirm contention.
    if (status?.daily_run) return { kind: 'daily-run' }
    if (status?.busy_until != null)
      return { kind: 'busy', leaseUntil: status.busy_until }
    if (status?.late) throw timedOut()
    throw new Error(
      'Inline movement digest lease was neither acquired nor held'
    )
  }
  try {
    await send(deadlineAt - D1_OPERATION_BUDGET_MS)
  } finally {
    await release()
  }
  return { kind: 'ran' }
}

type InlineLeaseStatus = {
  late: number
  daily_run: number
  busy_until: number | null
}

type InlineLeaseOutcome =
  | { kind: 'ran' }
  | { kind: 'busy'; leaseUntil: number }
  | { kind: 'daily-run' }

const deferral = (count: number) =>
  new JobDeferredError(
    `Movement digests deferred at the time limit (${count} pending)`
  )

type InlineDigestBudget = {
  invocationDeadlineAt: number
  pendingCount: number
  yieldToDaily?: true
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
  // A daily run can start after recovery lists candidates. Cover both
  // mutations and read the same lease in the atomic claim batch.
  const yieldToDaily = inlineBudget?.yieldToDaily
  const canRecover = yieldToDaily ? `and not ${dailyDigestLeaseActive}` : ''
  const [, claims, [digest], dailyLease] = (await db.multi(
    `update movement_digests set state = 'failed', email_job = 'null'
     where id = $1 and state = 'pending'
       and (${newerDigestExists} or ${olderDigestWentOut}) ${canRecover};
     update movement_digests set
       state = 'sending', sending_at = $2, retry_not_before_at = null
     where id = $1 and state = 'pending' and not exists (select 1 ${liveOlderClaims})
       and (retry_not_before_at is null or retry_not_before_at <= $2) ${canRecover}
     returning email_job, (
       select pu.data from private_users pu join users u on u.id = pu.id
       where pu.id = movement_digests.user_id and u.deactivated_time is null
     ) as data;
     select retry_not_before_at,
       (select max(older.sending_at) ${liveOlderClaims}) as older_sending_at
     from movement_digests where id = $1 and state = 'pending'${
       yieldToDaily ? `; select ${dailyDigestLeaseActive} as active` : ''
     }`,
    [id, now, now - CLAIM_EXPIRY_MS, now - DIGEST_GAP_MS]
  )) as [
    pruned: unknown[],
    claims: { email_job: EmailJob; data: PrivateUser | null }[],
    pending: {
      retry_not_before_at: number | null
      older_sending_at: number | null
    }[],
    dailyLease?: { active: number }[]
  ]
  if (dailyLease?.[0].active)
    throw new JobDeferredError('Daily movement digest run has priority')
  const claimed = claims[0]
  if (!claimed) {
    if (digest?.retry_not_before_at != null && digest.retry_not_before_at > now)
      return { kind: 'provider-retry', retryAt: digest.retry_not_before_at }
    const olderSendingAt = digest?.older_sending_at
    if (olderSendingAt == null) return undefined
    // A refusal repair can resolve the blocker before the claim expires.
    return {
      kind: 'wait-for-older',
      retryAt: Math.min(
        olderSendingAt + CLAIM_EXPIRY_MS,
        now + OLDER_CLAIM_RECHECK_MS
      ),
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
        const repair: DigestRefusalRepair = {
          kind: 'repair-movement-digest-refusal',
          digestId: id,
          sendingAt: now,
          retryNotBeforeAt: retryAt,
        }
        try {
          await startDigestRefusalRepair(env, repair, inlineBudget, writeError)
        } catch (handoffError) {
          if (
            !inlineBudget ||
            !(handoffError instanceof DigestRefusalHandoffError)
          )
            throw handoffError
          const repaired = await retryDigestRefusalHandoff(
            repair,
            inlineBudget.invocationDeadlineAt - SCHEDULER_RESERVE_MS,
            true,
            async (timeoutMs) => {
              await startDigestRefusalRepair(
                env,
                repair,
                inlineBudget,
                writeError,
                timeoutMs
              )
              return true
            }
          )
          if (repaired === 'exhausted') throw handoffError
        }
        return inlineBudget ? retry : undefined
      }
    }
    if (isPermanentEmailRefusal(err)) {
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
  writeError: unknown,
  timeoutMs = WORKFLOW_CREATE_TIMEOUT_MS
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
      Math.min(timeoutMs, remainingMs),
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
 * The last chance to preserve the refusal before this invocation loses its
 * claim metadata. Both operations are safe to replay if a reply comes late.
 */
export async function retryDigestRefusalHandoff(
  repair: DigestRefusalRepair,
  deadlineAt: number,
  clearPublication: boolean,
  handoff: (timeoutMs: number) => Promise<boolean>
) {
  const { digestId, sendingAt } = repair
  const remaining = (maximum: number) =>
    Math.min(maximum, deadlineAt - Date.now())
  if (remaining(REFUSAL_RETRY_PAUSE_MS + 1) > REFUSAL_RETRY_PAUSE_MS) {
    await sleep(REFUSAL_RETRY_PAUSE_MS)
  }
  const resetMs = remaining(REFUSAL_RESET_RETRY_MS)
  let resetError: unknown
  let handoffError: unknown
  if (resetMs > 0) {
    try {
      await withTimeout(
        repairMovementDigestRefusal(repair, { clearPublication }),
        resetMs,
        () => new Error('Timed out retrying the movement digest refusal reset')
      )
      return 'reset'
    } catch (err) {
      resetError = err
    }
  }
  const handoffMs = remaining(REFUSAL_HANDOFF_RETRY_MS)
  if (handoffMs > 0) {
    try {
      if (await handoff(handoffMs)) {
        log.warn('Handed off movement digest refusal on final attempt', {
          digestId,
          sendingAt,
        })
        return 'handed-off'
      }
    } catch (err) {
      handoffError = err
    }
  }
  log.error('Movement digest refusal repair exhausted', {
    digestId,
    sendingAt,
    retryNotBeforeAt: repair.retryNotBeforeAt,
    reset: sendFailureFields(resetError),
    handoff: sendFailureFields(handoffError),
  })
  return 'exhausted'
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
       queue_published_at = case when $4 then null else queue_published_at end,
       queue_published_run_id = case when $4 then null else queue_published_run_id end,
       queue_publish_token = case when $4 then null else queue_publish_token end,
       queue_publish_lease_until = case when $4 then null else queue_publish_lease_until end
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
