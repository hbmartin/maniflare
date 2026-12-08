import type { MessageBatch } from '@cloudflare/workers-types'

import { withTimeout } from 'shared/jobs/budget'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { deliverEmail, sendFailureFields, type QueuedEmail } from './send'
import {
  deliverMovementDigest,
  QUEUED_DIGEST_RESERVE_MS,
  QUEUED_EMAIL_TIMEOUT_MS,
  QUEUE_PUBLISH_TIMEOUT_MS,
} from './movement-digests'

// Email Service error codes worth trying again, and after how long. Any
// other code (a bad address, a refused recipient, too large) won't succeed
// on a retry, so the email is dropped and logged.
const RETRY_DELAY_SECONDS: Record<string, number> = {
  E_RATE_LIMIT_EXCEEDED: 60,
  E_DAILY_LIMIT_EXCEEDED: 60 * 60,
  E_INTERNAL_SERVER_ERROR: 60,
}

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
      try {
        const result = await deliverMovementDigest(env, job.digestId)
        if (result?.kind === 'wait-for-older') {
          const delaySeconds = Math.max(
            1,
            Math.ceil((result.retryAt - Date.now()) / 1000)
          )
          if (env.EMAIL_QUEUE) {
            try {
              // A fresh message preserves the retry budget for the actual send.
              await withTimeout(
                env.EMAIL_QUEUE.send(job, { delaySeconds }),
                QUEUE_PUBLISH_TIMEOUT_MS,
                () => new Error('Timed out requeuing a waiting movement digest')
              )
              message.ack()
            } catch (err) {
              // Still wait for the deadline: retrying at once would use up
              // the budget while the older claim is live.
              log.warn('Could not requeue a waiting movement digest', {
                digestId: job.digestId,
                ...sendFailureFields(err),
              })
              message.retry({ delaySeconds })
            }
          } else {
            message.retry({ delaySeconds })
          }
        } else if (result?.kind === 'provider-retry') {
          message.retry({
            delaySeconds: Math.max(
              1,
              Math.ceil((result.retryAt - Date.now()) / 1000)
            ),
          })
        } else {
          message.ack()
        }
      } catch (err) {
        log.error('Could not process a queued movement digest', {
          digestId: job.digestId,
          ...sendFailureFields(err),
        })
        // Back off, so a short D1 outage doesn't use up every retry.
        message.retry({ delaySeconds: 30 * message.attempts })
      }
      continue
    }
    try {
      await withTimeout(
        deliverEmail(env, job),
        QUEUED_EMAIL_TIMEOUT_MS,
        () => new Error('Email send timed out')
      )
      message.ack()
    } catch (err) {
      const fields = sendFailureFields(err)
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

const CUTOFF_RETRY_DELAY_SECONDS = 30

async function deferUnstartedMessages(
  messages: MessageBatch<QueuedEmail>['messages'],
  env: Env,
  deadlineAt: number
) {
  const digests = messages.filter(({ body }) => 'digestId' in body)
  const remainingMs = deadlineAt - Date.now() - 5000
  let republished = false
  if (env.EMAIL_QUEUE && digests.length > 0 && remainingMs > 0) {
    try {
      await withTimeout(
        env.EMAIL_QUEUE.sendBatch(
          digests.map(({ body }) => ({
            body,
            delaySeconds: CUTOFF_RETRY_DELAY_SECONDS,
          }))
        ),
        Math.min(QUEUE_PUBLISH_TIMEOUT_MS, remainingMs),
        () => new Error('Timed out deferring movement digests')
      )
      republished = true
    } catch (err) {
      log.warn('Could not republish unstarted movement digests', {
        count: digests.length,
        ...sendFailureFields(err),
      })
    }
  }
  for (const message of messages) {
    if (republished && 'digestId' in message.body) message.ack()
    else message.retry({ delaySeconds: CUTOFF_RETRY_DELAY_SECONDS })
  }
}
