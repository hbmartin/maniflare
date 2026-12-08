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
// Kept back from the invocation's time limit: room for one send started just
// before the cutoff, then for the scheduler to record the outcome and release
// the lease.
const CRON_FINISH_RESERVE_MS = MINUTE_MS
// One send's longest wait for the email binding, well inside the reserve.
const DIGEST_SEND_TIMEOUT_MS = 30 * 1000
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
  oldestDay: string
) {
  // Members whose last digest went out longest ago, or never, come first, so
  // a run that stops at its time limit doesn't leave out the same ones daily.
  const [, pending] = await db.multi<{ id: string }>(
    `update movement_digests set state = 'failed', email_job = 'null'
     where state = 'pending' and (day < $1 or ${newerDigestExists});
     select id from movement_digests
     where state = 'pending' and day >= $1
     order by (
       select max(coalesce(prev.delivery_outcome_at, prev.sending_at))
       from movement_digests prev indexed by movement_digests_user_id_day
       where prev.user_id = movement_digests.user_id
         and prev.state in ('sent', 'uncertain')
     ) nulls first, day, user_id`,
    [oldestDay]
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
  invocationDeadlineAt?: number
) {
  const { env } = getContext()
  // Digests aren't logged like other email: they stay pending, and a daily
  // run after EMAIL_FROM is set sends them.
  if (missingSender(env)) {
    log.warn('Movement digests wait for EMAIL_FROM', { count: ids.length })
    return
  }
  if (env.EMAIL_QUEUE) {
    for (const batch of chunk(ids, 50)) {
      await env.EMAIL_QUEUE.sendBatch(
        batch.map((digestId) => ({ body: { digestId } }))
      )
    }
    return
  }
  const cutoff = (invocationDeadlineAt ?? Infinity) - CRON_FINISH_RESERVE_MS
  const waiting: { id: string; retryAt: number }[] = []
  for (const [index, id] of ids.entries()) {
    if (Date.now() >= cutoff)
      throw deferral(ids.length - index + waiting.length)
    const result = await deliverInline(env, id)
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
    if (await deliverInline(env, id)) {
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

async function deliverInline(env: Env, id: string) {
  const result = await deliverMovementDigest(env, id)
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
  id: string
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

  try {
    await deliverWithTimeout(env, job)
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? err.code : undefined
    if (
      err instanceof EmailConfigurationError ||
      code === 'E_RATE_LIMIT_EXCEEDED' ||
      code === 'E_DAILY_LIMIT_EXCEEDED'
    ) {
      // If a newer digest replaced this one while it was going out, drop it.
      const reset = await db.oneOrNone<{ state: string }>(
        `update movement_digests set
           state = case when ${newerDigestExists} then 'failed' else 'pending' end,
           email_job = case when ${newerDigestExists} then 'null' else email_job end
         where id = $1 and state = 'sending'
         returning state`,
        [id]
      )
      if (err instanceof EmailConfigurationError) {
        log.warn('Movement digest email delivery is unavailable', {
          digestId: id,
          missingBinding: err.missingBinding,
        })
      }
      if (reset?.state !== 'pending') return undefined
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

// Past the timeout the email may still go out, so the caller records the
// digest as uncertain.
async function deliverWithTimeout(env: Env, job: EmailJob) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Email send timed out')),
      DIGEST_SEND_TIMEOUT_MS
    )
  })
  const send = deliverEmail(env, job)
  // A failure after the timeout changes nothing: the digest is uncertain.
  send.catch(() => {})
  try {
    await Promise.race([send, timeout])
  } finally {
    clearTimeout(timer)
  }
}

async function failDigest(db: SupabaseDirectClient, id: string) {
  await db.none(
    `update movement_digests set state = 'failed', email_job = 'null'
     where id = $1 and state = 'sending'`,
    [id]
  )
}
