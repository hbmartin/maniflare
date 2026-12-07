import type { PrivateUser } from 'common/user'
import { getNotificationDestinationsForUser } from 'common/user-notification-preferences'
import { HOUR_MS, MINUTE_MS } from 'common/util/time'
import { normalizeEmail } from 'shared/auth/membership'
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
  const [, pending] = await db.multi<{ id: string }>(
    `update movement_digests set state = 'failed', email_job = 'null'
     where state = 'pending' and (day < $1 or ${newerDigestExists});
     select id from movement_digests
     where state = 'pending' and day >= $1
     order by day, user_id`,
    [oldestDay]
  )
  return pending.map(({ id }) => id)
}

/** Mark a delivery whose sender stopped responding. Never take over its claim. */
export async function expireDigestClaims(db: SupabaseDirectClient) {
  const expired = await db.map(
    `select id from movement_digests where state = 'sending' and sending_at < $1`,
    [Date.now() - CLAIM_TIMEOUT_MS],
    (row) => row.id as string
  )
  for (const id of expired) {
    await finishDigest(db, id, 'uncertain', Date.now() - CLAIM_TIMEOUT_MS)
    log.warn('Movement digest send outcome unknown', { digestId: id })
  }
}

export async function queueMovementDigests(ids: string[]) {
  const { env } = getContext()
  // Digests aren't logged like other email: they stay pending, and a daily
  // run after EMAIL_FROM is set sends them.
  if (missingSender(env)) {
    log.warn('Movement digests wait for EMAIL_FROM', { count: ids.length })
    return
  }
  if (env.EMAIL_QUEUE) {
    await env.EMAIL_QUEUE.sendBatch(
      ids.map((digestId) => ({ body: { digestId } }))
    )
    return
  }
  for (const id of ids) {
    if ((await deliverMovementDigest(env, id)) !== undefined)
      throw new Error(
        'Movement digests deferred: email is rate limited or unavailable; the rest stay pending for the next run'
      )
  }
}

async function finishDigest(
  db: SupabaseDirectClient,
  id: string,
  state: 'sent' | 'uncertain',
  expireBefore?: number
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
     where d.id = $1 and d.state = 'sending' and ($4 is null or d.sending_at < $4);
     update movement_digests set state = $3, email_job = 'null'
     where id = $1 and state = 'sending' and ($4 is null or sending_at < $4)`,
    [
      id,
      state === 'sent' ? 'email' : 'email-uncertain',
      state,
      expireBefore ?? null,
    ]
  )
}

/**
 * Returns a retry delay for failures known to have prevented delivery, or
 * while the member's older digest is still going out.
 */
export async function deliverMovementDigest(
  env: Env,
  id: string
): Promise<number | undefined> {
  // Queued before the sender was removed. Leave it pending, unclaimed: a
  // daily run queues it again once there is a sender.
  if (missingSender(env)) {
    log.warn('Movement digest waits for EMAIL_FROM', { digestId: id })
    return undefined
  }
  const db = createSupabaseDirectClient()
  const now = Date.now()
  // The member's older digest may be going out now (claimed since $3), or
  // may have gone out since $4. A claim from before $3 stopped responding
  // and probably went out.
  const olderDigestInFlight = `exists (
    select 1 from movement_digests older
    where older.user_id = movement_digests.user_id
      and older.day < movement_digests.day
      and older.state = 'sending' and older.sending_at >= $3
  )`
  const olderDigestWentOut = `exists (
    select 1 from movement_digests older
    where older.user_id = movement_digests.user_id
      and older.day < movement_digests.day
      and older.state in ('sending', 'sent', 'uncertain')
      and older.sending_at >= $4
      and not (older.state = 'sending' and older.sending_at >= $3)
  )`
  const [, claims, [digest]] = await db.multi(
    `update movement_digests set state = 'failed', email_job = 'null'
     where id = $1 and state = 'pending'
       and (${newerDigestExists} or ${olderDigestWentOut});
     update movement_digests set state = 'sending', sending_at = $2
     where id = $1 and state = 'pending' and not ${olderDigestInFlight}
     returning email_job, (
       select pu.data from private_users pu join users u on u.id = pu.id
       where pu.id = movement_digests.user_id and u.deactivated_time is null
     ) as data;
     select state from movement_digests where id = $1`,
    [id, now, now - CLAIM_TIMEOUT_MS, now - DIGEST_GAP_MS]
  )
  const claimed = claims[0] as
    | { email_job: EmailJob; data: PrivateUser | null }
    | undefined
  // Still pending: the older digest is going out. Decide once it has.
  if (!claimed) return digest?.state === 'pending' ? 60 : undefined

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
    await deliverEmail(env, job)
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
      return code === 'E_DAILY_LIMIT_EXCEEDED' ? 60 * 60 : 60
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
    await finishDigest(db, id, 'uncertain')
    log.warn('Movement digest send outcome unknown', { digestId: id, code })
    return undefined
  }

  await finishDigest(db, id, 'sent')
  return undefined
}

async function failDigest(db: SupabaseDirectClient, id: string) {
  await db.none(
    `update movement_digests set state = 'failed', email_job = 'null'
     where id = $1 and state = 'sending'`,
    [id]
  )
}
