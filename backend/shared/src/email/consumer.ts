import type { Message, MessageBatch } from '@cloudflare/workers-types'

import { withTimeout } from 'shared/jobs/budget'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import {
  deliverEmail,
  EmailSendTimeoutError,
  sendFailureFields,
  type DigestMessage,
  type QueuedEmail,
} from './send'
import {
  deliverMovementDigest,
  DigestRefusalHandoffError,
  markDigestsRequeued,
  QUEUED_DIGEST_RESERVE_MS,
  QUEUED_EMAIL_TIMEOUT_MS,
  QUEUE_PUBLISH_TIMEOUT_MS,
  repairMovementDigestRefusal,
} from './movement-digests'

// Email Service error codes worth trying again, and after how long. Any
// other code (a bad address, a refused recipient, too large) won't succeed
// on a retry, so the email is dropped and logged.
const RETRY_DELAY_SECONDS: Record<string, number> = {
  E_RATE_LIMIT_EXCEEDED: 60,
  E_DAILY_LIMIT_EXCEEDED: 60 * 60,
  E_INTERNAL_SERVER_ERROR: 60,
}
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
  const stopAt = invocationDeadlineAt - QUEUED_DIGEST_RESERVE_MS
  for (const [index, message] of batch.messages.entries()) {
    if (Date.now() >= stopAt) {
      await deferUnstartedMessages(
        batch.messages.slice(index),
        env,
        invocationDeadlineAt
      )
      return
    }
    const job = message.body
    if ('digestId' in job) {
      await handleDigest(message, job, env, invocationDeadlineAt)
      continue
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
      if (err instanceof EmailSendTimeoutError) {
        // It may still have gone out, and a retry could send it twice.
        log.error('email send outcome unknown', {
          to: job.to,
          template: job.template,
          ...fields,
        })
        message.ack()
        continue
      }
      const { code } = fields
      const delay =
        typeof code === 'string'
          ? RETRY_DELAY_SECONDS[code]
          : // No code: a network failure, unless the message was malformed.
          err instanceof TypeError
          ? undefined
          : 30 * message.attempts
      if (delay !== undefined) {
        log.warn('email send failed; retrying', {
          to: job.to,
          attempt: message.attempts,
          ...fields,
        })
        message.retry({ delaySeconds: delay })
      } else {
        log.error('email not sent', {
          to: job.to,
          template: job.template,
          ...fields,
        })
        message.ack()
      }
    }
  }
}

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
      // Without the claim's time, a retry couldn't reset it: carry it along.
      const { sendingAt, retryNotBeforeAt } = err.repair
      try {
        const published = await publishFresh(
          env,
          { digestId, repair: { sendingAt, retryNotBeforeAt } },
          REPAIR_DELAY_SECONDS
        )
        if (published) {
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
          messages.map(({ body }) =>
            publishFresh(
              env,
              body,
              CUTOFF_RETRY_DELAY_SECONDS,
              Math.min(QUEUE_PUBLISH_TIMEOUT_MS, remainingMs)
            )
          )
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
