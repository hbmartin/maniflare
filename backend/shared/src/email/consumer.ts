import type { Message, MessageBatch } from '@cloudflare/workers-types'

import { DAY_MS } from 'common/util/time'
import { D1_OPERATION_BUDGET_MS, withTimeout } from 'shared/jobs/budget'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  deliverEmail,
  EmailConfigurationError,
  EmailSendTimeoutError,
  isPermanentEmailRefusal,
  sendFailureFields,
  type DigestMessage,
  type QueuedEmail,
  type QueuedEmailJob,
} from './send'
import {
  deliverMovementDigest,
  DigestRefusalHandoffError,
  markDigestsRequeued,
  QUEUED_DIGEST_RESERVE_MS,
  QUEUED_EMAIL_TIMEOUT_MS,
  QUEUE_PUBLISH_TIMEOUT_MS,
  repairMovementDigestRefusal,
  retryDigestRefusalHandoff,
} from './movement-digests'

// These refusals confirm the provider did not accept the email.
const RETRY_DELAY_SECONDS = new Map([
  ['E_RATE_LIMIT_EXCEEDED', 60],
  ['E_DAILY_LIMIT_EXCEEDED', 60 * 60],
])
const EMAIL_MAX_AGE_MS = 14 * DAY_MS
const EMAIL_CLAIM_RETENTION_MS = 15 * DAY_MS
// Room for a claim's reply and the write that starts its send. A claim that
// hasn't started by then may be taken by another delivery.
export const QUEUED_EMAIL_CLAIM_LEASE_MS = 2 * D1_OPERATION_BUDGET_MS + 5000
// Room to claim, start, send, record a refusal, and hand it to a copy.
export const QUEUED_EMAIL_RESERVE_MS =
  3 * D1_OPERATION_BUDGET_MS +
  QUEUED_EMAIL_TIMEOUT_MS +
  QUEUE_PUBLISH_TIMEOUT_MS +
  5000
// Give D1 a minute before replaying a refused digest's reset.
const REPAIR_DELAY_SECONDS = 60
const CUTOFF_RETRY_DELAY_SECONDS = 30

/** The email queue's consumer: sends each email, retrying what may yet go. */
export async function handleEmailBatch(
  batch: MessageBatch<QueuedEmail>,
  env: Env,
  invocationDeadlineAt: number
) {
  // Hand back what's left rather than start a send the invocation can't
  // finish: a batch killed at its time limit retries every unacked message.
  for (const [index, message] of batch.messages.entries()) {
    const job = message.body
    const reserve =
      'digestId' in job ? QUEUED_DIGEST_RESERVE_MS : QUEUED_EMAIL_RESERVE_MS
    if (Date.now() >= invocationDeadlineAt - reserve) {
      await deferUnstartedMessages(
        batch.messages.slice(index),
        env,
        invocationDeadlineAt
      )
      return
    }
    if ('digestId' in job) {
      await handleDigest(message, job, env, invocationDeadlineAt)
    } else {
      await handleOrdinaryEmail(message, job, env)
    }
  }
}

function queueIdentity(message: Message<QueuedEmail>, job: QueuedEmailJob) {
  return {
    deliveryId: job.deliveryId ?? message.id,
    firstQueuedAt: job.firstQueuedAt ?? message.timestamp.getTime(),
  }
}

function queuedEmailExpired(firstQueuedAt: number, deliveryId: string) {
  if (Date.now() < firstQueuedAt + EMAIL_MAX_AGE_MS) return false
  log.warn('queued email expired', { deliveryId })
  return true
}

async function handleOrdinaryEmail(
  message: Message<QueuedEmail>,
  job: QueuedEmailJob,
  env: Env
) {
  const { deliveryId, firstQueuedAt } = queueIdentity(message, job)
  if (queuedEmailExpired(firstQueuedAt, deliveryId)) {
    message.ack()
    return
  }

  // A claim holds the email for a lease, until the write that starts its
  // send. Before that, a lost reply or an evicted Worker only delays it. Once
  // started, the claim stays sealed across redelivery, even if the outcome is
  // unknown: only a copy carrying its token, sent on by a delivery that knows
  // the email didn't go, can reopen it.
  const claimToken = crypto.randomUUID()
  let db: ReturnType<typeof createSupabaseDirectClient>
  try {
    db = createSupabaseDirectClient()
    const now = Date.now()
    const [claimed, [existing]] = await withTimeout(
      db.multi<{ retry_at: number | null }>(
        `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
         values ($1, $2, $3, $4)
         on conflict (id) do update set claim_token = $2, retry_at = $3
         where queued_email_deliveries.retry_at <= $5
           or queued_email_deliveries.claim_token = $6
         returning retry_at;
         select retry_at from queued_email_deliveries where id = $1`,
        [
          deliveryId,
          claimToken,
          now + QUEUED_EMAIL_CLAIM_LEASE_MS,
          firstQueuedAt + EMAIL_CLAIM_RETENTION_MS,
          now,
          job.claimToken ?? null,
        ]
      ),
      D1_OPERATION_BUDGET_MS,
      () => new Error('Timed out claiming queued email')
    )
    if (claimed.length === 0) {
      if (existing?.retry_at != null) {
        message.retry({ delaySeconds: secondsUntil(existing.retry_at) })
      } else {
        log.warn('Queued email already claimed; dropping this copy', {
          deliveryId,
          attempt: message.attempts,
        })
        message.ack()
      }
      return
    }
  } catch (err) {
    log.warn('Could not claim queued email', {
      deliveryId,
      ...sendFailureFields(err),
    })
    message.retry({ delaySeconds: d1BackoffSeconds(message.attempts) })
    return
  }

  try {
    const started = await withTimeout(
      db.oneOrNone(
        `update queued_email_deliveries set retry_at = null
         where id = $1 and claim_token = $2
         returning id`,
        [deliveryId, claimToken]
      ),
      D1_OPERATION_BUDGET_MS,
      () => new Error('Timed out starting queued email')
    )
    if (!started) {
      // Another delivery took the claim after this one's lease ran out.
      message.retry({
        delaySeconds: secondsUntil(Date.now() + QUEUED_EMAIL_CLAIM_LEASE_MS),
      })
      return
    }
  } catch (err) {
    log.warn('Could not start queued email', {
      deliveryId,
      ...sendFailureFields(err),
    })
    await reopenInCopy(message, job, env, {
      claimToken,
      delaySeconds: d1BackoffSeconds(message.attempts),
      failure: 'Could not start queued email',
    })
    return
  }

  try {
    await withTimeout(
      deliverEmail(env, job),
      QUEUED_EMAIL_TIMEOUT_MS,
      () => new EmailSendTimeoutError()
    )
    message.ack()
  } catch (err) {
    const fields = sendFailureFields(err)
    const { code } = fields
    const delay =
      err instanceof EmailConfigurationError
        ? 30 * message.attempts
        : typeof code === 'string'
        ? RETRY_DELAY_SECONDS.get(code)
        : undefined
    if (delay !== undefined) {
      const retryAt = Date.now() + delay * 1000
      log.warn('email send failed; retrying', {
        to: job.to,
        deliveryId,
        attempt: message.attempts,
        ...fields,
      })
      try {
        await withTimeout(
          db.none(
            'update queued_email_deliveries set retry_at = $3 where id = $1 and claim_token = $2',
            [deliveryId, claimToken, retryAt]
          ),
          D1_OPERATION_BUDGET_MS,
          () => new Error('Timed out recording queued email refusal')
        )
      } catch (writeError) {
        log.warn('Could not record queued email refusal', {
          deliveryId,
          ...sendFailureFields(writeError),
        })
        await reopenInCopy(message, job, env, {
          claimToken,
          delaySeconds: secondsUntil(retryAt),
          failure: 'Could not record queued email refusal',
        })
        return
      }
      message.retry({ delaySeconds: secondsUntil(retryAt) })
      return
    }

    log.error(
      isPermanentEmailRefusal(err)
        ? 'email not sent'
        : 'email send outcome unknown',
      { to: job.to, deliveryId, template: job.template, ...fields }
    )
    message.ack()
  }
}

/**
 * For an email this delivery knows wasn't sent, when D1 couldn't record
 * that: a fresh copy carrying the claim's token reopens the claim, whether
 * the write went through or not. Without a copy the message is retried,
 * which helps only if the write went through after all.
 */
async function reopenInCopy(
  message: Message<QueuedEmail>,
  job: QueuedEmailJob,
  env: Env,
  {
    claimToken,
    delaySeconds,
    failure,
  }: { claimToken: string; delaySeconds: number; failure: string }
) {
  const identity = queueIdentity(message, job)
  try {
    if (
      await publishFresh(env, { ...job, ...identity, claimToken }, delaySeconds)
    ) {
      message.ack()
      return
    }
  } catch (err) {
    log.warn('Could not publish a copy of a queued email', {
      deliveryId: identity.deliveryId,
      ...sendFailureFields(err),
    })
  }
  log.error(`${failure}; it may not be sent`, {
    to: job.to,
    deliveryId: identity.deliveryId,
    template: job.template,
  })
  message.retry({
    delaySeconds: Math.max(delaySeconds, d1BackoffSeconds(message.attempts)),
  })
}

// An ordinary email that runs out of retries is lost, so wait out hours of D1
// trouble rather than minutes: 10 retries span about 5 hours.
const d1BackoffSeconds = (attempts: number) =>
  Math.min(60 * 2 ** (Math.max(attempts, 1) - 1), 60 * 60)

async function handleDigest(
  message: Message<QueuedEmail>,
  job: DigestMessage,
  env: Env,
  deadlineAt: number
) {
  const { digestId, repair } = job
  try {
    if (repair) {
      await repairMovementDigestRefusal(
        { kind: 'repair-movement-digest-refusal', digestId, ...repair },
        { clearPublication: false }
      )
    }
    const result = await deliverMovementDigest(env, digestId)
    if (result?.kind === 'wait-for-older') {
      const delaySeconds = secondsUntil(result.retryAt)
      let requeued = false
      try {
        // A fresh message preserves the retry budget for the actual send.
        requeued = await publishFresh(env, job, delaySeconds)
      } catch (err) {
        log.warn('Could not requeue a waiting movement digest', {
          digestId,
          ...sendFailureFields(err),
        })
      }
      if (requeued) {
        message.ack()
        await markDigestsRequeued([digestId], deadlineAt)
      } else {
        // Still wait for the deadline: retrying at once would use up the
        // budget while the older claim is live.
        message.retry({ delaySeconds })
      }
    } else if (result?.kind === 'provider-retry') {
      message.retry({ delaySeconds: secondsUntil(result.retryAt) })
    } else {
      message.ack()
    }
  } catch (err) {
    if (err instanceof DigestRefusalHandoffError) {
      const { sendingAt, retryNotBeforeAt } = err.repair
      const handoff = (timeoutMs: number) =>
        publishFresh(
          env,
          { digestId, repair: { sendingAt, retryNotBeforeAt } },
          REPAIR_DELAY_SECONDS,
          timeoutMs
        )
      try {
        if (await handoff(QUEUE_PUBLISH_TIMEOUT_MS)) {
          log.warn('Queued movement digest refusal for repair', { digestId })
          message.ack()
          return
        }
      } catch (publishError) {
        log.error('Could not queue movement digest refusal for repair', {
          digestId,
          ...sendFailureFields(publishError),
        })
      }
      const repaired = await retryDigestRefusalHandoff(
        err.repair,
        deadlineAt - 5000,
        false,
        handoff
      )
      if (repaired === 'reset') {
        message.retry({ delaySeconds: secondsUntil(retryNotBeforeAt) })
        return
      }
      if (repaired === 'handed-off') {
        message.ack()
        return
      }
    }
    log.error('Could not process a queued movement digest', {
      digestId,
      ...sendFailureFields(err),
    })
    // Back off, so a short D1 outage doesn't use up every retry.
    message.retry({ delaySeconds: 30 * message.attempts })
  }
}

const secondsUntil = (at: number) =>
  Math.max(1, Math.ceil((at - Date.now()) / 1000))

/** Publishes a fresh message for one being handled. False without a queue. */
async function publishFresh(
  env: Env,
  body: QueuedEmail,
  delaySeconds: number,
  timeoutMs = QUEUE_PUBLISH_TIMEOUT_MS
) {
  if (!env.EMAIL_QUEUE) return false
  await withTimeout(
    env.EMAIL_QUEUE.send(body, { delaySeconds }),
    timeoutMs,
    () => new Error('Timed out publishing to the email queue')
  )
  return true
}

/**
 * Hands back the messages the invocation won't start, each as a fresh
 * message, so being left out doesn't use up its retries. One that can't be
 * published is retried.
 */
async function deferUnstartedMessages(
  messages: readonly Message<QueuedEmail>[],
  env: Env,
  deadlineAt: number
) {
  const remainingMs = deadlineAt - Date.now() - 5000
  // One message at a time: a batch takes at most 256 KB, and an email up to
  // 128 KB.
  const outcomes =
    remainingMs > 0
      ? await Promise.allSettled(
          messages.map(async (message) => {
            const { body } = message
            const identity =
              'digestId' in body ? undefined : queueIdentity(message, body)
            if (
              identity &&
              queuedEmailExpired(identity.firstQueuedAt, identity.deliveryId)
            )
              return true
            return publishFresh(
              env,
              identity ? { ...body, ...identity } : body,
              CUTOFF_RETRY_DELAY_SECONDS,
              Math.min(QUEUE_PUBLISH_TIMEOUT_MS, remainingMs)
            )
          })
        )
      : []
  const requeuedDigests: string[] = []
  const failures: unknown[] = []
  messages.forEach((message, index) => {
    const outcome = outcomes[index]
    if (outcome?.status === 'fulfilled' && outcome.value) {
      message.ack()
      if ('digestId' in message.body)
        requeuedDigests.push(message.body.digestId)
    } else {
      if (outcome?.status === 'rejected') failures.push(outcome.reason)
      message.retry({ delaySeconds: CUTOFF_RETRY_DELAY_SECONDS })
    }
  })
  if (failures.length > 0) {
    log.warn('Could not republish unstarted emails', {
      count: failures.length,
      ...sendFailureFields(failures[0]),
    })
  }
  await markDigestsRequeued(requeuedDigests, deadlineAt)
}
